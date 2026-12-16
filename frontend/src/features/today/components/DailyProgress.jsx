import React, { useState, useEffect, useRef } from "react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { formatMinutes } from "../hooks/useTodayData.js";
import {
  TrendingUp,
  TrendingDown,
  Check,
  X,
  Loader2,
  AlertCircle,
  SlidersHorizontal,
  RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";

export const TERMINAL_REC_STATUSES = new Set([
  "accepted",
  "rejected",
  "dismissed",
  "superseded",
  "expired",
]);

export function shouldDisplayAdaptiveRecommendation({
  adaptiveEnabled = true,
  adaptiveTarget = null,
  targetMinutes = 25,
  isDismissed = false,
  isSettled = false,
  justApplied = false,
} = {}) {
  const recEnabled =
    adaptiveEnabled !== false &&
    adaptiveTarget?.adaptiveTargetEnabled !== false;
  const recStatus = adaptiveTarget?.recommendationStatus || null;
  return Boolean(
    recEnabled &&
      adaptiveTarget &&
      adaptiveTarget.status === "recommended" &&
      adaptiveTarget.direction !== "none" &&
      adaptiveTarget.proposedTargetMinutes !== targetMinutes &&
      !TERMINAL_REC_STATUSES.has(recStatus) &&
      !isDismissed &&
      !isSettled &&
      !justApplied
  );
}

export async function runAdaptiveAction(fn, ...args) {
  if (!fn) return { ok: true };
  try {
    const res = await fn(...args);
    if (res === false || (res && res.ok === false)) {
      return { ok: false, error: res?.error || "Action failed." };
    }
    return { ok: true, res };
  } catch (err) {
    return { ok: false, error: err?.message || "Action failed." };
  }
}

export default function DailyProgress({
  focusMinutes = 0,
  targetMinutes = 25,
  progressPercent = 0,
  remainingMinutes = 0,
  adaptiveTarget = null,
  adaptiveTargetEnabled = true,
  isUnavailable = false,
  refreshError = null,
  onApplyTarget = null,
  onDismissTarget = null,
  onPresentTarget = null,
  onRetry = null,
}) {
  const [isApplying, setIsApplying] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);
  const [isAdjustOpen, setIsAdjustOpen] = useState(false);
  const [justApplied, setJustApplied] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const [isSettled, setIsSettled] = useState(false);
  const [actionError, setActionError] = useState("");
  const presentedIdsRef = useRef(new Set());

  const recommendationId = adaptiveTarget?.recommendationId || null;
  const recommendationStatus = adaptiveTarget?.recommendationStatus || null;
  const adjustPanelId = `adaptive-target-adjust-${recommendationId || "default"}`;
  const adaptiveEnabled =
    adaptiveTargetEnabled !== false &&
    adaptiveTarget?.adaptiveTargetEnabled !== false;

  useEffect(() => {
    setActionError("");
    setIsAdjustOpen(false);
    if (TERMINAL_REC_STATUSES.has(recommendationStatus)) {
      setIsSettled(recommendationStatus === "accepted");
      setIsDismissed(
        recommendationStatus === "dismissed" ||
          recommendationStatus === "rejected"
      );
    } else if (adaptiveTarget?.status === "recommended") {
      setIsSettled(false);
      setIsDismissed(false);
    }
  }, [recommendationId, recommendationStatus, adaptiveTarget?.status]);

  const handleDismiss = async () => {
    if (isDismissing || isApplying) return;
    setActionError("");
    setIsDismissing(true);
    try {
      const outcome = await runAdaptiveAction(
        onDismissTarget && recommendationId ? onDismissTarget : null,
        recommendationId
      );
      if (!outcome.ok) {
        setActionError(outcome.error || "Could not dismiss recommendation.");
        return;
      }
      setIsDismissed(true);
    } finally {
      setIsDismissing(false);
    }
  };

  const currentTarget = targetMinutes || 25;
  const isIncrease = adaptiveTarget?.direction === "increase";
  const proposed =
    adaptiveTarget?.proposedTargetMinutes ||
    (isIncrease ? currentTarget + 5 : Math.max(15, currentTarget - 5));
  const minTarget = adaptiveTarget?.evidence?.minTargetMinutes ?? 20;
  const maxTarget = adaptiveTarget?.evidence?.maxTargetMinutes ?? 90;
  const medianMinutes = adaptiveTarget?.evidence?.medianFocusMinutes ?? 0;

  const [selectedTarget, setSelectedTarget] = useState(proposed);

  useEffect(() => {
    if (adaptiveTarget?.proposedTargetMinutes) {
      setSelectedTarget(adaptiveTarget.proposedTargetMinutes);
    }
  }, [adaptiveTarget?.proposedTargetMinutes]);

  // Compute smart presets so user doesn't have to click accept +5m repeatedly
  const presets = React.useMemo(() => {
    if (!adaptiveTarget) return [];
    if (isIncrease) {
      const step1 = proposed;
      const step2 = Math.min(maxTarget, currentTarget + 15);
      const paceTarget =
        medianMinutes >= currentTarget + 20
          ? Math.min(maxTarget, Math.max(step1, Math.round(medianMinutes / 5) * 5))
          : null;
      const list = [step1, step2, paceTarget].filter(
        (v) => v !== null && v > currentTarget && v <= maxTarget
      );
      return Array.from(new Set(list)).sort((a, b) => a - b);
    } else {
      const step1 = proposed;
      const step2 = Math.max(minTarget, currentTarget - 15);
      const list = [step1, step2, minTarget].filter(
        (v) => v < currentTarget && v >= minTarget
      );
      return Array.from(new Set(list)).sort((a, b) => b - a);
    }
  }, [adaptiveTarget, isIncrease, proposed, currentTarget, maxTarget, minTarget, medianMinutes]);

  const handleStepDown = () => {
    setSelectedTarget((prev) => Math.max(minTarget, (prev || proposed) - 5));
  };

  const handleStepUp = () => {
    setSelectedTarget((prev) => Math.min(maxTarget, (prev || proposed) + 5));
  };

  const handleApply = async (targetToApply = selectedTarget) => {
    const finalTarget = Number(targetToApply) || proposed;
    if (!onApplyTarget || !finalTarget || isApplying || isDismissing) return;
    setActionError("");
    setIsApplying(true);
    try {
      const outcome = await runAdaptiveAction(onApplyTarget, finalTarget, recommendationId);
      if (!outcome.ok) {
        console.error("Failed to apply recommended target:", outcome.error);
        setActionError(outcome.error || "Failed to update daily target.");
        return;
      }
      setIsSettled(true);
      setJustApplied(true);
      setTimeout(() => setJustApplied(false), 5000);
    } finally {
      setIsApplying(false);
    }
  };

  const hasRecommendation = shouldDisplayAdaptiveRecommendation({
    adaptiveEnabled,
    adaptiveTarget,
    targetMinutes,
    isDismissed,
    isSettled,
    justApplied,
  });

  useEffect(() => {
    if (
      hasRecommendation &&
      onPresentTarget &&
      recommendationId &&
      recommendationStatus === "generated" &&
      !presentedIdsRef.current.has(recommendationId)
    ) {
      presentedIdsRef.current.add(recommendationId);
      onPresentTarget(recommendationId);
    }
  }, [hasRecommendation, onPresentTarget, recommendationId, recommendationStatus]);

  if (isUnavailable) {
    return (
      <Card className="md:col-span-7 lg:col-span-8 border-border bg-card shadow-xs rounded-2xl overflow-hidden">
        <CardContent className="p-5 sm:p-6 flex flex-col justify-between h-full gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Today's Progress
            </span>
            <span className="text-xs font-medium text-warning">Unavailable</span>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 py-1">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <AlertCircle className="w-4 h-4 text-warning shrink-0" />
              <span>Could not load daily focus progress and target.</span>
            </div>
            {onRetry && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
                className="h-7 px-2.5 text-xs rounded-lg gap-1 shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="md:col-span-7 lg:col-span-8 border-border bg-card shadow-xs rounded-2xl overflow-hidden transition-colors">
      <CardContent className="p-5 sm:p-6 flex flex-col justify-between h-full space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Today's Progress
            </span>
            {adaptiveTarget?.lastTargetReason && adaptiveTarget.lastTargetReason !== "no_change" && (
              <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-secondary text-muted-foreground border border-border/40">
                Adaptive
              </span>
            )}
          </div>
          <span className="text-sm font-semibold text-foreground tabular-nums">
            {formatMinutes(focusMinutes)} / {formatMinutes(targetMinutes)}
          </span>
        </div>

        <div className="space-y-2">
          <div className="h-3 w-full bg-secondary/80 rounded-full overflow-hidden border border-border/40 p-0.5">
            <div
              className="h-full bg-primary rounded-full motion-safe:transition-[width] motion-safe:duration-500 ease-out"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground font-medium tabular-nums">
            <span>{progressPercent}% of daily target</span>
            <span>
              {remainingMinutes > 0
                ? `${formatMinutes(remainingMinutes)} remaining`
                : "Target completed"}
            </span>
          </div>
          {refreshError && (
            <div className="flex items-center justify-between gap-2 pt-1 text-xs text-warning">
              <span>Could not refresh progress — showing last loaded data.</span>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="font-medium hover:underline cursor-pointer shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          )}
        </div>

        {/* Feedback confirmation banner when target was just updated */}
        {justApplied && (
          <div className="p-3 rounded-xl bg-success/10 border border-success/20 flex items-center justify-between text-xs text-success motion-safe:animate-in motion-safe:fade-in">
            <div className="flex items-center gap-2">
              <Check className="h-4 w-4 shrink-0" />
              <span className="font-medium">
                Daily target set to {formatMinutes(targetMinutes)} for today.
              </span>
            </div>
          </div>
        )}

        {/* Compact Adaptive Target Recommendation Callout */}
        {hasRecommendation && (
          <div
            className={cn(
              "px-3.5 py-2.5 rounded-xl border transition-colors motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200 space-y-2.5",
              isIncrease
                ? "bg-primary/8 border-primary/20 hover:border-primary/30"
                : "bg-warning/10 border-warning/25 hover:border-warning/35"
            )}
          >
            {/* Compact primary bar: Trend indicator, recommendation copy, Adjust, Accept, Dismiss */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <div
                  className={cn(
                    "w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border",
                    isIncrease
                      ? "bg-primary/15 text-primary border-primary/25"
                      : "bg-warning/15 text-warning border-warning/25"
                  )}
                >
                  {isIncrease ? (
                    <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <TrendingDown className="h-3.5 w-3.5 shrink-0" />
                  )}
                </div>

                <p className="text-xs font-semibold text-foreground leading-snug min-w-0">
                  {adaptiveTarget.summary}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsAdjustOpen((prev) => !prev)}
                  aria-expanded={isAdjustOpen}
                  aria-controls={adjustPanelId}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground rounded-lg gap-1"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Adjust
                </Button>

                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleApply(selectedTarget ?? proposed)}
                  disabled={isApplying || isDismissing}
                  className={cn(
                    "h-7 px-2.5 text-xs font-medium cursor-pointer rounded-lg shadow-2xs transition-colors tabular-nums",
                    isIncrease
                      ? "bg-primary text-primary-foreground hover:bg-primary/90"
                      : "bg-warning hover:bg-warning/90 text-warning-foreground"
                  )}
                >
                  {isApplying ? (
                    <Loader2 className="h-3 w-3 animate-spin mr-1" />
                  ) : (
                    <Check className="h-3 w-3 mr-1" />
                  )}
                  {`Accept ${selectedTarget ?? proposed}m`}
                </Button>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={handleDismiss}
                  disabled={isDismissing || isApplying}
                  aria-label="Dismiss adaptive target recommendation"
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground rounded-lg cursor-pointer"
                >
                  {isDismissing ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <>
                      <X className="h-3.5 w-3.5 sm:mr-1" />
                      <span className="hidden sm:inline">Dismiss</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Expandable Adjust drawer: rationale, presets, and custom duration stepper */}
            {isAdjustOpen && (
              <div
                id={adjustPanelId}
                className="pt-2.5 border-t border-border/40 space-y-2.5"
              >
                {adaptiveTarget.explanation && (
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {adaptiveTarget.explanation}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-muted-foreground mr-1">
                    Target options:
                  </span>

                  {presets.map((presetVal) => {
                    const isSelected = (selectedTarget ?? proposed) === presetVal;
                    let label = `${presetVal}m`;
                    if (presetVal === proposed) {
                      label = `${presetVal}m (${isIncrease ? "+5m" : "-5m"})`;
                    } else if (
                      medianMinutes >= currentTarget + 20 &&
                      presetVal >= Math.min(maxTarget, 60)
                    ) {
                      label = `${presetVal}m (Pace)`;
                    } else {
                      const diff = presetVal - currentTarget;
                      label = `${presetVal}m (${diff > 0 ? `+${diff}m` : `${diff}m`})`;
                    }

                    return (
                      <button
                        key={presetVal}
                        type="button"
                        onClick={() => setSelectedTarget(presetVal)}
                        className={cn(
                          "text-xs font-medium px-2 py-0.5 rounded-md border transition-colors cursor-pointer tabular-nums",
                          isSelected
                            ? isIncrease
                              ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                              : "bg-warning text-warning-foreground border-warning shadow-2xs"
                            : "bg-background/80 text-foreground/80 border-border/80 hover:bg-muted/70 hover:text-foreground"
                        )}
                      >
                        {label}
                      </button>
                    );
                  })}

                  {/* Custom Stepper */}
                  <div className="flex items-center border border-border/70 rounded-md bg-background/60 overflow-hidden ml-1">
                    <button
                      type="button"
                      onClick={handleStepDown}
                      disabled={(selectedTarget ?? proposed) <= minTarget}
                      aria-label="Decrease target by 5 minutes"
                      className="px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                      title="Decrease target by 5m"
                    >
                      -
                    </button>
                    <span className="px-2 text-xs font-mono font-medium tabular-nums text-foreground">
                      {selectedTarget ?? proposed}m
                    </span>
                    <button
                      type="button"
                      onClick={handleStepUp}
                      disabled={(selectedTarget ?? proposed) >= maxTarget}
                      aria-label="Increase target by 5 minutes"
                      className="px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground hover:bg-muted/50 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                      title="Increase target by 5m"
                    >
                      +
                    </button>
                  </div>
                </div>
              </div>
            )}

            {actionError && (
              <div
                role="alert"
                className="flex items-center gap-1.5 text-xs text-destructive font-medium pt-0.5"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
