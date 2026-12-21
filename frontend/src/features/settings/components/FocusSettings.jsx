import React, { useState, useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { Target, RotateCcw, Check, Volume2, Timer, ShieldCheck, Loader2, AlertCircle, ArrowUpRight, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useAuth } from "@contexts/AuthContext";
import { useFocusSettings } from "@/features/focus/hooks/useFocusSettings";
import { useClockAppearance } from "@/features/focus/hooks/useClockAppearance";
import { ClockAppearanceSettings } from "@/features/focus/components/settings/ClockAppearanceSettings";
import streakService from "@services/streakService";
import { APP_CONFIG } from "@/config/branding";

export function validateFocusDurationMinutesInput(rawInput, fallbackSeconds = 1500) {
  const fallbackMinutes = Math.round((fallbackSeconds ?? 1500) / 60);
  const trimmed = String(rawInput ?? "").trim();
  if (!/^\d+$/.test(trimmed)) {
    return {
      valid: false,
      error: "Enter a whole number between 5 and 240 minutes.",
      fallbackMinutes,
    };
  }
  const minutes = Number.parseInt(trimmed, 10);
  if (minutes < 5 || minutes > 240) {
    return {
      valid: false,
      error: "Duration must be between 5 and 240 minutes.",
      fallbackMinutes,
    };
  }
  return {
    valid: true,
    minutes,
    seconds: minutes * 60,
  };
}

export const FocusSettings = () => {
  const { user } = useAuth();
  const userId = user?.id;
  const { settings, setSetting, saveSettingsToBackend, resetSettings, isLoading } =
    useFocusSettings(userId);
  const {
    clockAppearance,
    updateClockAppearance,
    resetClockAppearance,
    isDefaultClockAppearance,
  } = useClockAppearance(userId);

  const [saveStatus, setSaveStatus] = useState("idle"); // 'idle' | 'saving' | 'saved' | 'error'
  const [saveError, setSaveError] = useState("");
  const [showResetModal, setShowResetModal] = useState(false);
  const [isResetting, setIsResetting] = useState(false);

  const [customDurationInput, setCustomDurationInput] = useState(() =>
    String(Math.round((settings.focusDuration ?? 1500) / 60))
  );
  const [durationInputError, setDurationInputError] = useState("");

  const saveTimerRef = useRef(null);
  const saveOpSeqRef = useRef(0);
  const lastFailedActionRef = useRef(null);
  const skipNextBlurCommitRef = useRef(false);

  // Streak & Adaptive Target Settings
  const [targetMinutes, setTargetMinutes] = useState(25);
  const [minTargetMinutes, setMinTargetMinutes] = useState(20);
  const [maxTargetMinutes, setMaxTargetMinutes] = useState(90);
  const [adaptiveEnabled, setAdaptiveEnabled] = useState(true);

  useEffect(() => {
    setCustomDurationInput(String(Math.round((settings.focusDuration ?? 1500) / 60)));
    setDurationInputError("");
  }, [settings.focusDuration]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    streakService
      .fetchStreak()
      .then((data) => {
        if (data) {
          if (data.dailyTargetMinutes) setTargetMinutes(data.dailyTargetMinutes);
          if (data.minTargetMinutes) setMinTargetMinutes(data.minTargetMinutes);
          if (data.maxTargetMinutes) setMaxTargetMinutes(data.maxTargetMinutes);
          if (typeof data.adaptiveTargetEnabled === "boolean") {
            setAdaptiveEnabled(data.adaptiveTargetEnabled);
          }
        }
      })
      .catch(() => {});
  }, [userId]);

  const markSaved = (opSeq) => {
    if (opSeq !== saveOpSeqRef.current) return;
    lastFailedActionRef.current = null;
    setSaveError("");
    setSaveStatus("saved");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      setSaveStatus((curr) => (curr === "saved" ? "idle" : curr));
    }, 1800);
  };

  const markError = (opSeq, message, retryFn = null) => {
    if (opSeq !== saveOpSeqRef.current) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    lastFailedActionRef.current = retryFn;
    setSaveError(message || "Failed to save settings.");
    setSaveStatus("error");
  };

  const beginSave = () => {
    saveOpSeqRef.current += 1;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSaveError("");
    setSaveStatus("saving");
    return saveOpSeqRef.current;
  };

  const handleTargetChange = async (minutes) => {
    const clamped = Math.max(minTargetMinutes, Math.min(minutes, maxTargetMinutes));
    if (clamped === targetMinutes) return;
    const prevTarget = targetMinutes;
    setTargetMinutes(clamped);
    const opSeq = beginSave();
    try {
      await streakService.updateTargetSettings({
        dailyTargetMinutes: clamped,
        minTargetMinutes,
        maxTargetMinutes,
      });
      markSaved(opSeq);
    } catch (err) {
      console.error("Failed to update daily target:", err);
      setTargetMinutes(prevTarget);
      markError(opSeq, err?.message || "Failed to update daily target.", () =>
        handleTargetChange(minutes)
      );
    }
  };

  const handleMinTargetChange = async (val) => {
    const newMin = Math.max(5, Math.min(Number(val) || 20, maxTargetMinutes));
    const newTarget = Math.max(newMin, targetMinutes);
    if (newMin === minTargetMinutes && newTarget === targetMinutes) return;
    const prevMin = minTargetMinutes;
    const prevTarget = targetMinutes;
    setMinTargetMinutes(newMin);
    setTargetMinutes(newTarget);
    const opSeq = beginSave();
    try {
      await streakService.updateTargetSettings({
        dailyTargetMinutes: newTarget,
        minTargetMinutes: newMin,
        maxTargetMinutes,
      });
      markSaved(opSeq);
    } catch (err) {
      console.error("Failed to update min target:", err);
      setMinTargetMinutes(prevMin);
      setTargetMinutes(prevTarget);
      markError(opSeq, err?.message || "Failed to update minimum target.", () =>
        handleMinTargetChange(val)
      );
    }
  };

  const handleMaxTargetChange = async (val) => {
    const newMax = Math.max(minTargetMinutes, Math.min(Number(val) || 90, 360));
    const newTarget = Math.min(newMax, targetMinutes);
    if (newMax === maxTargetMinutes && newTarget === targetMinutes) return;
    const prevMax = maxTargetMinutes;
    const prevTarget = targetMinutes;
    setMaxTargetMinutes(newMax);
    setTargetMinutes(newTarget);
    const opSeq = beginSave();
    try {
      await streakService.updateTargetSettings({
        dailyTargetMinutes: newTarget,
        minTargetMinutes,
        maxTargetMinutes: newMax,
      });
      markSaved(opSeq);
    } catch (err) {
      console.error("Failed to update max target:", err);
      setMaxTargetMinutes(prevMax);
      setTargetMinutes(prevTarget);
      markError(opSeq, err?.message || "Failed to update maximum target.", () =>
        handleMaxTargetChange(val)
      );
    }
  };

  const handleAdaptiveToggle = async () => {
    const prev = adaptiveEnabled;
    const next = !prev;
    setAdaptiveEnabled(next);
    const opSeq = beginSave();
    try {
      await streakService.updateTargetSettings({
        adaptiveTargetEnabled: next,
      });
      try {
        localStorage.setItem("app_adaptive_target_enabled", String(next));
        if (userId) {
          localStorage.setItem(`app_adaptive_target_enabled_${userId}`, String(next));
        }
      } catch {
        /* ignore */
      }
      markSaved(opSeq);
    } catch (err) {
      console.error("Failed to update adaptive target preference:", err);
      setAdaptiveEnabled(prev);
      markError(opSeq, err?.message || "Failed to update adaptive setting.", handleAdaptiveToggle);
    }
  };

  const persistSessionSetting = async (patch) => {
    const opSeq = beginSave();
    for (const [k, v] of Object.entries(patch)) {
      setSetting(k, v);
    }
    const res = await saveSettingsToBackend(patch);
    if (res?.ok === false) {
      markError(
        opSeq,
        res?.error?.message || "Could not save settings. Changes were reverted.",
        () => persistSessionSetting(patch)
      );
      return false;
    }
    markSaved(opSeq);
    return true;
  };

  const handleToggle = async (key) => {
    const updated = !settings[key];
    await persistSessionSetting({ [key]: updated });
  };

  const handleBreakDurationChange = async (seconds) => {
    if (settings.breakDuration === seconds) return;
    await persistSessionSetting({ breakDuration: seconds });
  };

  const handleFocusDurationChange = async (seconds) => {
    const num = Number(seconds);
    if (!Number.isInteger(num) || num < 300 || num > 14400) return false;
    if ((settings.focusDuration ?? 1500) === num) return true;
    return await persistSessionSetting({ focusDuration: num });
  };

  const commitCustomDuration = async (rawValue = customDurationInput) => {
    const validation = validateFocusDurationMinutesInput(
      rawValue,
      settings.focusDuration ?? 1500
    );
    if (!validation.valid) {
      setDurationInputError(validation.error);
      setCustomDurationInput(String(validation.fallbackMinutes));
      return false;
    }
    setDurationInputError("");
    setCustomDurationInput(String(validation.minutes));
    if (validation.seconds === (settings.focusDuration ?? 1500)) {
      return true;
    }
    return await handleFocusDurationChange(validation.seconds);
  };

  const handleBreaksNumberChange = async (count) => {
    if (settings.breaksNumber === count) return;
    await persistSessionSetting({ breaksNumber: count });
  };

  const handleResetConfirm = async () => {
    setIsResetting(true);
    const opSeq = beginSave();
    try {
      await resetSettings();
      resetClockAppearance();
      markSaved(opSeq);
    } catch (err) {
      console.error("Failed to reset settings:", err);
      markError(opSeq, err?.message || "Failed to reset settings.", handleResetConfirm);
    } finally {
      setIsResetting(false);
      setShowResetModal(false);
    }
  };

  return (
    <>
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-foreground tracking-tight">
              Focus &amp; Session Settings
            </h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              Configure your daily commitment, default timer lengths, and session automation.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {saveStatus === "saving" && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-secondary text-muted-foreground text-xs font-medium border border-border/60">
                <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
                <span>Saving...</span>
              </span>
            )}
            {saveStatus === "saved" && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-success/10 text-success text-xs font-medium border border-success/25 motion-safe:animate-in motion-safe:fade-in"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Saved</span>
              </span>
            )}
            {saveStatus === "error" && (
              <div
                role="alert"
                className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-destructive/10 text-destructive text-xs font-medium border border-destructive/20"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{saveError || "Save failed"}</span>
                {lastFailedActionRef.current && (
                  <button
                    type="button"
                    onClick={() => lastFailedActionRef.current?.()}
                    className="underline font-semibold hover:opacity-80 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowResetModal(true)}
              disabled={isLoading || isResetting}
              className="text-xs border-border/80 text-muted-foreground hover:text-foreground cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
              Reset Defaults
            </Button>
          </div>
        </div>

        {/* Daily Focus Commitment & Adaptive Target */}
        <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-xs space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-secondary flex items-center justify-center text-foreground">
                <Target className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">Daily Focus Commitment</h3>
                <p className="text-xs text-muted-foreground">
                  Configure your baseline commitment, target presets, and adaptive boundary limits.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-mono font-semibold px-2.5 py-1 rounded-lg bg-primary/10 text-primary border border-primary/20 tabular-nums">
                {targetMinutes} min / day
              </span>
            </div>
          </div>

          <div className="space-y-5 pt-1">
            {/* Target Presets & Quick Buttons */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <label className="font-medium text-foreground">Target Presets</label>
                <span className="text-muted-foreground text-[11px]">
                  Floor: {minTargetMinutes}m — Cap: {maxTargetMinutes}m
                </span>
              </div>

              <div className="flex flex-wrap gap-2">
                {[20, 25, 30, 35, 45, 60, 90, 120].map((mins) => {
                  const isSelected = targetMinutes === mins;
                  const isOutOfBounds = mins < minTargetMinutes || mins > maxTargetMinutes;
                  return (
                    <button
                      key={mins}
                      type="button"
                      disabled={isOutOfBounds}
                      onClick={() => handleTargetChange(mins)}
                      className={`h-8 px-3 rounded-lg text-xs font-mono font-medium border transition-all cursor-pointer ${
                        isSelected
                          ? "bg-primary text-primary-foreground border-primary shadow-2xs"
                          : isOutOfBounds
                          ? "opacity-35 cursor-not-allowed bg-muted/40 border-border/40 text-muted-foreground"
                          : "bg-secondary/40 text-foreground border-border/60 hover:bg-secondary hover:text-foreground"
                      }`}
                    >
                      {mins}m
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Interactive Slider & Stepper */}
            <div className="space-y-2 p-3.5 rounded-xl bg-muted/30 border border-border/50">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">Fine-Tune Commitment</span>
                <div className="flex items-center gap-1.5 font-mono text-xs">
                  <button
                    type="button"
                    onClick={() => handleTargetChange(targetMinutes - 5)}
                    disabled={targetMinutes <= minTargetMinutes}
                    className="h-6 w-6 rounded flex items-center justify-center border border-border/70 hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 cursor-pointer"
                  >
                    -
                  </button>
                  <span className="px-2 font-semibold text-foreground tabular-nums">
                    {targetMinutes}m
                  </span>
                  <button
                    type="button"
                    onClick={() => handleTargetChange(targetMinutes + 5)}
                    disabled={targetMinutes >= maxTargetMinutes}
                    className="h-6 w-6 rounded flex items-center justify-center border border-border/70 hover:bg-muted text-muted-foreground hover:text-foreground disabled:opacity-30 cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>

              <input
                type="range"
                min={minTargetMinutes}
                max={maxTargetMinutes}
                step={5}
                value={targetMinutes}
                onChange={(e) => handleTargetChange(Number(e.target.value))}
                className="w-full accent-primary h-1.5 bg-secondary rounded-lg appearance-none cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-muted-foreground font-mono">
                <span>{minTargetMinutes}m (min)</span>
                <span>{maxTargetMinutes}m (max)</span>
              </div>
            </div>

            {/* Target Boundaries (Min & Max Floors/Ceilings) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-1">
              <div className="p-3.5 rounded-xl border border-border/50 bg-card space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-foreground">Minimum Target Floor</label>
                  <span className="text-xs font-mono text-muted-foreground">{minTargetMinutes}m</span>
                </div>
                <p className="text-[11px] text-muted-foreground leading-normal">
                  Guarantees {APP_CONFIG.shortName} never steps your daily target below this momentum baseline.
                </p>
                <div className="flex gap-1.5 pt-1">
                  {[10, 15, 20, 25, 30].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => handleMinTargetChange(val)}
                      className={`h-7 px-2 rounded text-[11px] font-mono border transition-all cursor-pointer ${
                        minTargetMinutes === val
                          ? "bg-foreground text-background border-foreground font-semibold"
                          : "bg-secondary/40 text-muted-foreground border-border/60 hover:text-foreground"
                      }`}
                    >
                      {val}m
                    </button>
                  ))}
                </div>
              </div>

              <div className="p-3.5 rounded-xl border border-border/50 bg-card space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-foreground">Maximum Target Ceiling</label>
                  <span className="text-xs font-mono text-muted-foreground">{maxTargetMinutes}m</span>
                </div>
                <p className="text-[11px] text-muted-foreground leading-normal">
                  Caps adaptive scaling to prevent burnout and protect sustainable momentum.
                </p>
                <div className="flex gap-1.5 pt-1 flex-wrap">
                  {[60, 90, 120, 180, 240].map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => handleMaxTargetChange(val)}
                      className={`h-7 px-2 rounded text-[11px] font-mono border transition-all cursor-pointer ${
                        maxTargetMinutes === val
                          ? "bg-foreground text-background border-foreground font-semibold"
                          : "bg-secondary/40 text-muted-foreground border-border/60 hover:text-foreground"
                      }`}
                    >
                      {val}m
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Adaptive Toggle */}
            <div className="pt-2 border-t border-border/40">
              <ToggleRow
                label="Adaptive Focus Target Recommendations"
                description={`Allow ${APP_CONFIG.shortName} to suggest personalized adjustments on your Today dashboard based on your 7-day focus pace.`}
                checked={adaptiveEnabled}
                onChange={handleAdaptiveToggle}
              />
            </div>
          </div>
        </div>

        {/* Clock Appearance (Standard & Zen modes) */}
        <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="h-8 w-8 rounded-lg bg-secondary flex items-center justify-center text-foreground">
                <Clock className="h-4 w-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-foreground">Clock Appearance</h3>
                <p className="text-xs text-muted-foreground">
                  Customize the timer face, ring, glow, and labels for Standard and Zen modes.
                </p>
              </div>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isDefaultClockAppearance}
              onClick={resetClockAppearance}
              className="h-8 gap-1.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Clock
            </Button>
          </div>

          <ClockAppearanceSettings
            value={clockAppearance}
            onChange={updateClockAppearance}
            idPrefix="settings-focus-clock"
          />
        </div>

        {/* Break Cadence Section */}
        <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-xs space-y-5">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-secondary flex items-center justify-center text-foreground">
              <Timer className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">Break Timing & Structure</h3>
              <p className="text-xs text-muted-foreground">
                Set break interval length and repetition target per session.
              </p>
            </div>
          </div>

          <div className="space-y-4 pt-1">
            {/* Default Focus Duration Presets */}
            <div className="space-y-2">
              <div className="flex items-center justify-between max-w-md">
                <label className="text-xs font-medium text-foreground">
                  Default Focus Duration
                </label>
                <span className="text-[11px] text-muted-foreground">
                  Applies to unscheduled sessions
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 max-w-md">
                <div className="grid grid-cols-4 gap-2.5 flex-1 min-w-[260px]">
                  {[15, 25, 45, 60].map((mins) => {
                    const secs = mins * 60;
                    const isSelected = (settings.focusDuration ?? 1500) === secs;
                    return (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => handleFocusDurationChange(secs)}
                        className={`h-9 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-secondary/40 text-foreground border-border/60 hover:bg-secondary"
                        }`}
                      >
                        {mins} min
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={5}
                    max={240}
                    step={5}
                    aria-label="Custom default focus minutes"
                    value={customDurationInput}
                    onChange={(e) => {
                      setDurationInputError("");
                      setCustomDurationInput(e.target.value);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        skipNextBlurCommitRef.current = true;
                        return commitCustomDuration((e.currentTarget ?? e.target)?.value);
                      }
                    }}
                    onBlur={(e) => {
                      if (skipNextBlurCommitRef.current) {
                        skipNextBlurCommitRef.current = false;
                        return;
                      }
                      return commitCustomDuration((e.currentTarget ?? e.target)?.value);
                    }}
                    className="h-9 w-16 px-2 rounded-lg border border-border/60 bg-secondary/40 text-xs font-mono text-foreground text-center tabular-nums"
                  />
                  <span className="text-[11px] text-muted-foreground">min</span>
                </div>
              </div>
              {durationInputError && (
                <p role="alert" className="text-[11px] font-medium text-destructive">
                  {durationInputError}
                </p>
              )}
            </div>

            {/* Break Duration Presets */}
            <div className="space-y-2 pt-2">
              <label className="text-xs font-medium text-foreground">Break Duration</label>
              <div className="grid grid-cols-4 gap-2.5 max-w-md">
                {[3, 5, 10, 15].map((mins) => {
                  const secs = mins * 60;
                  const isSelected = settings.breakDuration === secs;
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => handleBreakDurationChange(secs)}
                      className={`h-9 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-secondary/40 text-foreground border-border/60 hover:bg-secondary"
                      }`}
                    >
                      {mins} min
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Breaks per session */}
            <div className="space-y-2 pt-2">
              <label className="text-xs font-medium text-foreground">Breaks Target Per Session</label>
              <div className="grid grid-cols-5 gap-2 max-w-md">
                {[2, 3, 4, 5, 6].map((num) => {
                  const isSelected = settings.breaksNumber === num;
                  return (
                    <button
                      key={num}
                      type="button"
                      onClick={() => handleBreaksNumberChange(num)}
                      className={`h-9 rounded-lg text-xs font-mono font-medium border transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-secondary/40 text-foreground border-border/60 hover:bg-secondary"
                      }`}
                    >
                      {num}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Automation & Behavior */}
        <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-xs space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-secondary flex items-center justify-center text-foreground">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-foreground">Workflow Automation</h3>
              <p className="text-xs text-muted-foreground">
                Automate transition triggers and safety confirmations.
              </p>
            </div>
          </div>

          <div className="divide-y divide-border/40">
            <ToggleRow
              label="Auto-Start Breaks"
              description="Automatically start the break countdown when a focus segment finishes."
              checked={settings.autoStartBreaks ?? true}
              onChange={() => handleToggle("autoStartBreaks")}
            />
            <ToggleRow
              label="Skip All Breaks"
              description="Run continuous focus sessions without scheduling break intervals."
              checked={settings.skipBreaks ?? false}
              onChange={() => handleToggle("skipBreaks")}
            />
            <ToggleRow
              label="Confirm Reset Action"
              description="Ask for confirmation before resetting active session timer progress."
              checked={settings.confirmReset ?? true}
              onChange={() => handleToggle("confirmReset")}
            />
          </div>
        </div>

        {/* Audio Alerts Cross-Link (avoids duplicating NotificationSettings toggles) */}
        <Link
          to="/settings/notifications"
          className="flex items-center justify-between gap-4 rounded-2xl border border-border/60 bg-card/70 px-5 py-4 hover:bg-secondary/35 motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-secondary flex items-center justify-center text-foreground shrink-0">
              <Volume2 className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-semibold text-foreground">Sound &amp; Desktop Alerts</h3>
              <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                Manage transition chimes and browser notifications in Audio &amp; Alerts.
              </p>
            </div>
          </div>
          <ArrowUpRight className="h-4 w-4 text-muted-foreground shrink-0" />
        </Link>

        {/* Architectural Note */}
        <div className="rounded-xl border border-border/40 bg-muted/30 px-4 py-3 text-xs text-muted-foreground leading-relaxed">
          <span className="font-semibold text-foreground">Note: </span>
          Scheduled tasks and routine blocks override the default focus duration during active sessions.
        </div>
      </div>

      <ConfirmModal
        isOpen={showResetModal}
        title="Reset Focus Settings"
        message="Are you sure you want to restore all session settings to their original factory defaults?"
        onConfirm={handleResetConfirm}
        onCancel={() => setShowResetModal(false)}
        type="warning"
      />
    </>
  );
};

function ToggleRow({ label, description, checked, onChange }) {
  return (
    <div className="flex items-center justify-between py-3">
      <div className="space-y-0.5 pr-4">
        <p className="text-xs font-medium text-foreground">{label}</p>
        <p className="text-[11px] text-muted-foreground">{description}</p>
      </div>

      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={checked}
        onClick={onChange}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent motion-safe:transition-colors motion-safe:duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          checked ? "bg-primary" : "bg-muted"
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-background shadow-sm ring-0 motion-safe:transition motion-safe:duration-200 ease-in-out ${
            checked ? "translate-x-4" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

export default FocusSettings;
