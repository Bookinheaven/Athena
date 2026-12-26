import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Sparkles,
  ShieldCheck,
  AlertCircle,
  Loader2,
  Check,
  RotateCcw,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "@contexts/AuthContext";
import userService from "@services/userService";
import aiService from "@services/aiService";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export const AiSettings = () => {
  const { user } = useAuth();
  const userId = user?.id;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [consentEnabled, setConsentEnabled] = useState(false);
  const [providerEnabled, setProviderEnabled] = useState(null); // null = unknown
  const [statusError, setStatusError] = useState(false);

  const [saveState, setSaveState] = useState("idle"); // 'idle' | 'saving' | 'resetting' | 'saved' | 'error'
  const [saveError, setSaveError] = useState("");
  const noticeTimerRef = useRef(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const loadSettings = useCallback(async (signal) => {
    setLoading(true);
    setLoadError("");
    setStatusError(false);

    try {
      const [settingsRes, statusRes] = await Promise.allSettled([
        userService.getSettings("ai"),
        aiService.getStatus({ signal }),
      ]);

      if (signal?.aborted) return;

      if (settingsRes.status === "fulfilled") {
        setConsentEnabled(Boolean(settingsRes.value?.settings?.enabled));
      } else {
        setLoadError("Could not load your Ask Athena preference. Please try again.");
      }

      if (statusRes.status === "fulfilled") {
        setProviderEnabled(Boolean(statusRes.value?.status?.providerEnabled));
      } else {
        setProviderEnabled(null);
        setStatusError(true);
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadSettings(controller.signal);
    return () => controller.abort();
  }, [userId, loadSettings]);

  const scheduleSavedClear = () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      setSaveState((curr) => (curr === "saved" ? "idle" : curr));
    }, 2200);
  };

  // Never flip the switch optimistically: only reflect confirmed server state.
  const handleToggleConsent = async () => {
    if (saveState === "saving" || saveState === "resetting" || loading || Boolean(loadError)) {
      return;
    }
    const nextValue = !consentEnabled;
    const seq = ++requestSeqRef.current;
    setSaveError("");
    setSaveState("saving");

    try {
      const res = await userService.updateSettings({ enabled: nextValue }, "ai");
      if (seq !== requestSeqRef.current) return;
      const confirmed = res?.settings?.enabled;
      if (typeof confirmed !== "boolean") {
        throw new Error("Unexpected response from server.");
      }
      setConsentEnabled(confirmed);
      setSaveState("saved");
      scheduleSavedClear();
    } catch {
      if (seq !== requestSeqRef.current) return;
      setSaveError("Could not update your AI preference. No changes were confirmed.");
      setSaveState("error");
    }
  };

  const handleReset = async () => {
    if (saveState === "saving" || saveState === "resetting" || loading) {
      return;
    }
    const seq = ++requestSeqRef.current;
    setSaveError("");
    setSaveState("resetting");

    try {
      const res = await userService.resetSettings("ai");
      if (seq !== requestSeqRef.current) return;
      const confirmed = res?.settings?.enabled;
      setConsentEnabled(Boolean(confirmed));
      setSaveState("saved");
      scheduleSavedClear();
    } catch {
      if (seq !== requestSeqRef.current) return;
      setSaveError("Could not reset your AI preference. Please try again.");
      setSaveState("error");
    }
  };

  const isBusy = saveState === "saving" || saveState === "resetting";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground tracking-tight">
            Ask Athena
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Control whether Athena may share bounded productivity context with the configured AI provider.
          </p>
        </div>

        {saveState === "saved" && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-success/10 text-success text-xs font-medium border border-success/25 motion-safe:animate-in motion-safe:fade-in"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Saved</span>
          </span>
        )}
      </div>

      {/* Server Availability Card (distinct from user consent) */}
      <div className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="h-9 w-9 rounded-xl bg-secondary/70 border border-border/60 flex items-center justify-center shrink-0">
            <Sparkles className="h-4 w-4 text-primary" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-foreground">
                Server availability
              </span>
              {loading ? (
                <Badge variant="outline">Checking…</Badge>
              ) : providerEnabled === true ? (
                <Badge variant="secondary">Available</Badge>
              ) : providerEnabled === false ? (
                <Badge variant="outline">Unavailable on server</Badge>
              ) : (
                <Badge variant="outline">Status unknown</Badge>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
              {loading
                ? "Checking whether Ask Athena is configured on this server."
                : providerEnabled === false
                  ? "Ask Athena is currently disabled on this server. Enabling your consent saves your preference, but questions cannot be answered until the server enables AI."
                  : providerEnabled === true
                    ? "The server has an AI provider configured. Questions are only answered when your personal consent below is enabled."
                    : statusError
                      ? "Could not check server availability right now."
                      : "Server availability will be checked when you ask a question."}
            </p>
          </div>
        </div>
      </div>

      {/* Consent Toggle Card */}
      <div className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5 space-y-4">
        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 text-xs text-muted-foreground py-2"
          >
            <Loader2 className="h-4 w-4 motion-safe:animate-spin" />
            <span>Loading Ask Athena preference…</span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-xs text-destructive"
          >
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{loadError}</span>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => loadSettings()}
              className="gap-1.5"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Retry</span>
            </Button>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <label
                  htmlFor="ai-consent-switch"
                  className="text-sm font-semibold text-foreground block cursor-pointer"
                >
                  Allow Ask Athena to use my workspace context
                </label>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  When enabled, Athena sends relevant, bounded, read-only productivity context
                  (today&apos;s task counts, unfinished task titles, schedule blocks, routines, and
                  recent focus totals) to the configured AI provider solely to answer your question.
                  This preference is stored on your account and defaults to off.
                </p>
              </div>

              <button
                id="ai-consent-switch"
                type="button"
                role="switch"
                aria-checked={consentEnabled}
                aria-label="Allow Ask Athena to use my workspace context"
                disabled={isBusy}
                onClick={handleToggleConsent}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border motion-safe:transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background ${
                  consentEnabled
                    ? "bg-primary border-primary"
                    : "bg-muted border-border"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`inline-block h-4 w-4 rounded-full bg-background shadow-sm motion-safe:transition-transform ${
                    consentEnabled ? "translate-x-5.5" : "translate-x-1"
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-muted-foreground bg-secondary/40 border border-border/50 rounded-xl px-3 py-2.5">
              <ShieldCheck className="h-4 w-4 text-primary shrink-0" />
              <span>
                Read-only: Ask Athena cannot create, edit, delete, or schedule tasks. Note
                contents, task descriptions, credentials, and conversation history are not shared
                or persisted.
              </span>
            </div>

            {saveError && (
              <div
                role="alert"
                className="flex items-center gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-border/60">
              <span className="text-[11px] text-muted-foreground" aria-live="polite">
                {saveState === "saving"
                  ? "Saving preference…"
                  : saveState === "resetting"
                    ? "Resetting to default…"
                    : consentEnabled
                      ? providerEnabled === false
                        ? "Consent enabled (waiting for server AI availability)"
                        : "Consent enabled on your account"
                      : "Disabled by default"}
              </span>

              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleReset}
                disabled={isBusy || !consentEnabled}
                className="gap-1.5"
              >
                {saveState === "resetting" ? (
                  <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" />
                )}
                <span>Reset to default</span>
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default AiSettings;
