import React, { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  Sparkles,
  Send,
  Square,
  AlertCircle,
  Loader2,
  Settings as SettingsIcon,
  RotateCcw,
  Pin,
  PinOff,
  X,
} from "lucide-react";
import aiService from "@services/aiService";
import { useAuth } from "@contexts/AuthContext";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  MAX_ASK_QUESTION_LENGTH,
  SUGGESTED_QUESTIONS,
  validateQuestion,
  mapAiError,
} from "../utils/askAthenaHelpers";
import { AskAthenaResponseCard } from "./AskAthenaResponseCard";

export const AskAthenaSheet = ({
  open,
  onOpenChange,
  pinned = false,
  onTogglePin = null,
  isDesktop = false,
}) => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const userId = user?.id;

  const [question, setQuestion] = useState("");
  const [validationError, setValidationError] = useState("");
  const [entries, setEntries] = useState([]); // in-memory only; cleared on close & account switch
  const [isGenerating, setIsGenerating] = useState(false);

  const [statusLoading, setStatusLoading] = useState(false);
  const [availability, setAvailability] = useState(null); // { providerEnabled, consentEnabled, available } | null
  const [statusError, setStatusError] = useState(false);

  const activeRequestRef = useRef(null);
  const statusRequestRef = useRef(null);
  const inFlightRef = useRef(false);
  const inputRef = useRef(null);
  const endRef = useRef(null);

  const abortActiveRequest = useCallback(() => {
    if (activeRequestRef.current) {
      activeRequestRef.current.abort();
      activeRequestRef.current = null;
    }
    inFlightRef.current = false;
  }, []);

  const abortStatusRequest = useCallback(() => {
    if (statusRequestRef.current) {
      statusRequestRef.current.abort();
      statusRequestRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(async () => {
    abortStatusRequest();
    const controller = new AbortController();
    statusRequestRef.current = controller;
    setStatusLoading(true);
    setStatusError(false);

    try {
      const res = await aiService.getStatus({ signal: controller.signal });
      if (controller.signal.aborted) return;
      if (res?.status && typeof res.status === "object") {
        setAvailability({
          providerEnabled: Boolean(res.status.providerEnabled),
          consentEnabled: Boolean(res.status.consentEnabled),
          available: Boolean(res.status.available),
        });
      } else {
        setAvailability(null);
        setStatusError(true);
      }
    } catch (err) {
      if (err?.name === "AbortError" || controller.signal.aborted) return;
      setAvailability(null);
      setStatusError(true);
    } finally {
      if (statusRequestRef.current === controller) {
        statusRequestRef.current = null;
      }
      if (!controller.signal.aborted) {
        setStatusLoading(false);
      }
    }
  }, [abortStatusRequest]);

  // Clear in-memory conversation and cancel active requests whenever closed or account switches.
  useEffect(() => {
    if (!open) {
      abortActiveRequest();
      abortStatusRequest();
      setIsGenerating(false);
      setEntries([]);
      setQuestion("");
      setValidationError("");
      setAvailability(null);
      setStatusError(false);
      return;
    }

    refreshStatus();
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => {
      clearTimeout(focusTimer);
    };
  }, [open, userId, abortActiveRequest, abortStatusRequest, refreshStatus]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      abortActiveRequest();
      abortStatusRequest();
    };
  }, [abortActiveRequest, abortStatusRequest]);

  useEffect(() => {
    if (entries.length > 0 && endRef.current?.scrollIntoView) {
      endRef.current.scrollIntoView({ behavior: "auto", block: "end" });
    }
  }, [entries.length, isGenerating]);

  const submitQuestion = useCallback(
    async (rawInput, { retryEntryId = null } = {}) => {
      if (inFlightRef.current) return;

      const check = validateQuestion(rawInput);
      if (!check.ok) {
        setValidationError(check.error);
        return;
      }

      if (availability && !availability.providerEnabled) {
        setValidationError("Ask Athena is currently disabled on this server.");
        return;
      }

      if (availability && availability.providerEnabled && !availability.consentEnabled) {
        setValidationError(
          "Enable Ask Athena consent in Settings before asking a question."
        );
        return;
      }

      setValidationError("");
      if (!retryEntryId) {
        setQuestion("");
      }

      const entryId = retryEntryId || `entry_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const controller = new AbortController();
      activeRequestRef.current = controller;
      inFlightRef.current = true;
      setIsGenerating(true);

      setEntries((prev) => {
        if (retryEntryId) {
          return prev.map((item) =>
            item.id === retryEntryId
              ? { ...item, status: "loading", response: null, error: null }
              : item
          );
        }
        return [
          ...prev,
          {
            id: entryId,
            question: check.value,
            status: "loading",
            response: null,
            error: null,
          },
        ];
      });

      try {
        const data = await aiService.ask(check.value, { signal: controller.signal });
        if (controller.signal.aborted || activeRequestRef.current !== controller) return;

        setEntries((prev) =>
          prev.map((item) =>
            item.id === entryId
              ? { ...item, status: "done", response: data, error: null }
              : item
          )
        );
      } catch (err) {
        if (activeRequestRef.current !== controller && err?.name === "AbortError") {
          return;
        }
        const mapped = mapAiError(err);
        setEntries((prev) =>
          prev.map((item) =>
            item.id === entryId
              ? { ...item, status: "error", response: null, error: mapped }
              : item
          )
        );
        if (mapped.code === "AI_DISABLED") {
          setAvailability((curr) => ({
            providerEnabled: false,
            consentEnabled: curr?.consentEnabled ?? false,
            available: false,
          }));
        } else if (mapped.code === "AI_CONSENT_REQUIRED") {
          setAvailability((curr) => ({
            providerEnabled: curr?.providerEnabled ?? true,
            consentEnabled: false,
            available: false,
          }));
        }
      } finally {
        if (activeRequestRef.current === controller) {
          activeRequestRef.current = null;
          inFlightRef.current = false;
          setIsGenerating(false);
        }
      }
    },
    [availability]
  );

  const handleCancelGeneration = () => {
    abortActiveRequest();
    setIsGenerating(false);
    setEntries((prev) =>
      prev.map((item) =>
        item.status === "loading"
          ? {
              ...item,
              status: "error",
              error: {
                code: "AI_REQUEST_ABORTED",
                title: "Request cancelled",
                message: "You cancelled this request.",
                retryable: true,
                cancelled: true,
                action: null,
              },
            }
          : item
      )
    );
  };

  const handleOpenSettings = () => {
    onOpenChange(false);
    navigate("/settings/ai");
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!isGenerating) {
        submitQuestion(question);
      }
    }
  };

  const serverUnavailable = availability?.providerEnabled === false;
  const consentMissing =
    availability?.providerEnabled === true && availability?.consentEnabled === false;
  const inputBlocked = serverUnavailable || consentMissing;

  let statusBadge = (
    <Badge variant="outline" className="text-[10px]">
      Checking…
    </Badge>
  );
  if (!statusLoading) {
    if (serverUnavailable) {
      statusBadge = (
        <Badge variant="outline" className="text-[10px]">
          Unavailable
        </Badge>
      );
    } else if (consentMissing) {
      statusBadge = (
        <Badge variant="outline" className="text-[10px]">
          Consent required
        </Badge>
      );
    } else if (availability?.available) {
      statusBadge = (
        <Badge variant="secondary" className="text-[10px]">
          Ready
        </Badge>
      );
    } else if (statusError) {
      statusBadge = (
        <Badge variant="outline" className="text-[10px]">
          Status unavailable
        </Badge>
      );
    }
  }

  const isDocked = Boolean(open && pinned && isDesktop);

  const headerTitle = isDocked ? (
    <h2 className="text-sm font-semibold text-foreground leading-none">Ask Athena</h2>
  ) : (
    <SheetTitle className="text-sm font-semibold text-foreground leading-none">
      Ask Athena
    </SheetTitle>
  );

  const headerDescription = isDocked ? (
    <p className="text-[11px] text-muted-foreground mt-1">
      Pinned beside your workspace. Conversations are not saved.
    </p>
  ) : (
    <SheetDescription className="text-[11px] text-muted-foreground mt-1">
      Read-only assistant grounded in your workspace snapshot. Conversations are not saved.
    </SheetDescription>
  );

  const headerContent = (
    <div className="px-4 py-3 border-b border-border/70 shrink-0 space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
          <span className="h-7 w-7 rounded-lg bg-primary/15 text-primary flex items-center justify-center shrink-0">
            <Sparkles className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex items-center gap-2 flex-wrap">
            {headerTitle}
            {statusBadge}
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {typeof onTogglePin === "function" && (
            <Button
              type="button"
              variant={pinned ? "secondary" : "ghost"}
              size="icon-sm"
              onClick={onTogglePin}
              aria-pressed={Boolean(pinned)}
              aria-label={pinned ? "Unpin Ask Athena panel" : "Pin Ask Athena to layout"}
              title={pinned ? "Unpin panel" : "Pin to layout"}
              className="hidden lg:inline-flex h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              {pinned ? (
                <PinOff className="h-3.5 w-3.5" />
              ) : (
                <Pin className="h-3.5 w-3.5" />
              )}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => onOpenChange(false)}
            aria-label="Close Ask Athena"
            title="Close"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      </div>
      {headerDescription}
    </div>
  );

  const panelBody = (
    <>
      {isDocked ? headerContent : <SheetHeader className="p-0 gap-0">{headerContent}</SheetHeader>}

      {/* Scrollable Content */}
        <div
          className="flex-1 overflow-y-auto px-4 py-4 space-y-4 min-h-0"
          aria-live="polite"
        >
          {/* Availability / Consent banners (strictly distinct) */}
          {!statusLoading && serverUnavailable && (
            <div
              role="status"
              className="rounded-xl border border-border bg-secondary/40 px-3.5 py-3 text-xs space-y-1.5"
            >
              <div className="font-semibold text-foreground">
                Ask Athena is unavailable on this server
              </div>
              <p className="text-muted-foreground leading-relaxed">
                AI assistance is currently disabled by the server configuration. Your personal consent preference is stored separately in Settings.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleOpenSettings}
                className="gap-1.5 mt-1"
              >
                <SettingsIcon className="h-3.5 w-3.5" />
                <span>Open AI settings</span>
              </Button>
            </div>
          )}

          {!statusLoading && consentMissing && (
            <div
              role="status"
              className="rounded-xl border border-border bg-secondary/40 px-3.5 py-3 text-xs space-y-1.5"
            >
              <div className="font-semibold text-foreground">
                Permission needed to answer questions
              </div>
              <p className="text-muted-foreground leading-relaxed">
                Enable Ask Athena in Settings to authorize sharing bounded, read-only productivity context with the configured AI provider.
              </p>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={handleOpenSettings}
                className="gap-1.5 mt-1"
              >
                <SettingsIcon className="h-3.5 w-3.5" />
                <span>Manage consent in Settings</span>
              </Button>
            </div>
          )}

          {/* Welcome State */}
          {entries.length === 0 && (
            <div className="space-y-4 py-2">
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-foreground">
                  Ask about your day, tasks, or focus
                </h3>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Athena pulls verified facts from your tasks, schedule, routines, and recent focus sessions, and keeps suggestions clearly separated.
                </p>
              </div>

              <div className="space-y-2">
                <span className="text-[11px] font-medium text-muted-foreground block">
                  Suggested questions
                </span>
                <div className="grid grid-cols-1 gap-2">
                  {SUGGESTED_QUESTIONS.map((suggested) => (
                    <button
                      key={suggested}
                      type="button"
                      disabled={isGenerating || inputBlocked}
                      onClick={() => submitQuestion(suggested)}
                      className="w-full text-left px-3 py-2.5 rounded-xl border border-border/70 bg-card hover:bg-secondary/50 hover:border-border text-xs font-medium text-foreground motion-safe:transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {suggested}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* In-memory conversation entries */}
          {entries.map((entry) => (
            <div key={entry.id} className="space-y-2.5">
              <div className="flex justify-end">
                <div className="max-w-[88%] rounded-2xl rounded-tr-md bg-primary text-primary-foreground px-3.5 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words">
                  {entry.question}
                </div>
              </div>

              {entry.status === "loading" && (
                <div
                  role="status"
                  className="rounded-xl border border-border/70 bg-card px-3.5 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin text-primary shrink-0" />
                    <span>Checking your workspace context and generating a response…</span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCancelGeneration}
                    className="gap-1.5 shrink-0 h-7 px-2.5 text-[11px]"
                  >
                    <Square className="h-3 w-3" />
                    <span>Cancel</span>
                  </Button>
                </div>
              )}

              {entry.status === "error" && entry.error && (
                <div
                  role="alert"
                  className={`rounded-xl border px-3.5 py-3 text-xs space-y-2 ${
                    entry.error.cancelled
                      ? "border-border bg-secondary/40 text-foreground"
                      : "border-destructive/30 bg-destructive/10 text-destructive"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold">{entry.error.title}</div>
                      <p
                        className={
                          entry.error.cancelled
                            ? "text-muted-foreground leading-relaxed"
                            : "text-foreground/85 leading-relaxed"
                        }
                      >
                        {entry.error.message}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pl-6">
                    {entry.error.action === "open_settings" && (
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={handleOpenSettings}
                        className="h-7 px-2.5 text-[11px] gap-1.5"
                      >
                        <SettingsIcon className="h-3 w-3" />
                        <span>Open Settings</span>
                      </Button>
                    )}
                    {entry.error.retryable && !inputBlocked && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isGenerating}
                        onClick={() => submitQuestion(entry.question, { retryEntryId: entry.id })}
                        className="h-7 px-2.5 text-[11px] gap-1.5"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Retry</span>
                      </Button>
                    )}
                  </div>
                </div>
              )}

              {entry.status === "done" && entry.response && (
                <AskAthenaResponseCard response={entry.response} />
              )}
            </div>
          ))}
          <div ref={endRef} />
        </div>

        {/* Input Composer */}
        <div className="border-t border-border/70 bg-background/60 p-3.5 shrink-0 space-y-2">
          <div className="relative">
            <label htmlFor="ask-athena-input" className="sr-only">
              Ask Athena a question
            </label>
            <Textarea
              id="ask-athena-input"
              ref={inputRef}
              value={question}
              maxLength={MAX_ASK_QUESTION_LENGTH}
              rows={2}
              disabled={isGenerating || inputBlocked}
              onChange={(e) => {
                setQuestion(e.target.value);
                if (validationError) setValidationError("");
              }}
              onKeyDown={handleKeyDown}
              placeholder={
                serverUnavailable
                  ? "Ask Athena is currently unavailable on this server."
                  : consentMissing
                    ? "Enable consent in Settings to ask a question."
                    : "Ask about today's plan, tasks, or focus…"
              }
              aria-invalid={Boolean(validationError)}
              aria-describedby={validationError ? "ask-athena-validation" : "ask-athena-hint"}
              className="min-h-[68px] max-h-36 resize-none pr-12 text-xs sm:text-[13px] bg-card"
            />
            {isGenerating ? (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                onClick={handleCancelGeneration}
                aria-label="Cancel request"
                className="absolute bottom-2 right-2 h-8 w-8"
              >
                <Square className="h-3.5 w-3.5" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="default"
                size="icon-sm"
                disabled={inputBlocked || !question.trim()}
                onClick={() => submitQuestion(question)}
                aria-label="Send question"
                className="absolute bottom-2 right-2 h-8 w-8"
              >
                <Send className="h-3.5 w-3.5" />
              </Button>
            )}
          </div>

          {validationError ? (
            <p
              id="ask-athena-validation"
              role="alert"
              className="text-[11px] text-destructive"
            >
              {validationError}
            </p>
          ) : (
            <div
              id="ask-athena-hint"
              className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground"
            >
              <span>Enter to send · Shift+Enter for newline</span>
              <span className="tabular-nums">
                {question.length}/{MAX_ASK_QUESTION_LENGTH}
              </span>
            </div>
          )}
        </div>
    </>
  );

  if (!open) {
    return null;
  }

  if (isDocked) {
    return (
      <aside
        aria-label="Ask Athena assistant"
        data-slot="ask-athena-docked"
        className="flex flex-col w-[380px] xl:w-[410px] shrink-0 h-full min-h-0 border-l border-border/80 bg-popover text-popover-foreground z-20 motion-safe:transition-[width] motion-safe:duration-200"
      >
        {panelBody}
      </aside>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full sm:max-w-lg p-0 gap-0 flex flex-col bg-popover text-popover-foreground border-l border-border/80 motion-reduce:transition-none"
      >
        {panelBody}
      </SheetContent>
    </Sheet>
  );
};

export default AskAthenaSheet;
