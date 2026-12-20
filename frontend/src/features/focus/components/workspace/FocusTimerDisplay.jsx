import React, { useState } from "react";
import { Clock, Plus, Minus } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { useFocusTimer } from "../../hooks/useFocusTimer.js";
import { INITIAL_STATE } from "../../runtime/focusReducer.js";
import {
  PREVIEW_SAMPLE_TIMER,
  renderClockFace,
  resolveClockTheme,
} from "./timerClockThemes.jsx";

const STATIC_TIMER_REF = { current: null };

export const FocusTimerDisplay = ({
  runtime,
  timeLeft: timeLeftProp,
  elapsed: elapsedProp,
  currentSegment,
  isIdle,
  isRunning,
  isPaused: isPausedProp,
  isCompleted: isCompletedProp,
  plannedDuration,
  onSelectDuration,
  totalFocusSegments,
  completedFocusSegments,
  totalBreakSegments,
  completedBreakSegments,
  config = {},
  previewMode = false,
}) => {
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [customMinutes, setCustomMinutes] = useState(25);

  const clockTheme = resolveClockTheme(config?.clockTheme);
  const dialSize = config?.dialSize || "standard";
  const showRing = config?.showRing !== false;
  const ringBehavior =
    config?.ringBehavior ||
    (Object.prototype.hasOwnProperty.call(config || {}, "ringBehavior")
      ? "countdown"
      : "fill");
  const ringThickness = config?.ringThickness || "standard";
  const showRingGlow = config?.showRingGlow !== false;
  const showPhaseBadge = config?.showPhaseBadge !== false;
  const showDurationPresets = config?.showDurationPresets !== false;
  const showSegmentCounters = config?.showSegmentCounters !== false;
  const showAmbientGlow = config?.showAmbientGlow !== false;
  const glowIntensity = config?.glowIntensity || "standard";
  const glowSpread = config?.glowSpread || "standard";

  const useInternalTimer =
    !previewMode && Boolean(runtime) && typeof elapsedProp !== "number";
  const liveTimer = useFocusTimer({
    timerRef: useInternalTimer ? runtime.timerRef : STATIC_TIMER_REF,
    runtimeState: useInternalTimer ? runtime.state : INITIAL_STATE,
  });

  const elapsed = previewMode
    ? PREVIEW_SAMPLE_TIMER.elapsed
    : typeof elapsedProp === "number"
      ? elapsedProp
      : liveTimer.elapsed;
  const timeLeft = previewMode
    ? PREVIEW_SAMPLE_TIMER.timeLeft
    : typeof timeLeftProp === "number"
      ? timeLeftProp
      : isIdle && elapsed === 0
        ? plannedDuration
        : liveTimer.timeLeft;

  const total = previewMode
    ? PREVIEW_SAMPLE_TIMER.total
    : currentSegment?.totalDuration || plannedDuration || 1500;
  const isBreak = previewMode ? false : currentSegment?.type === "break";
  const effectiveIsRunning = previewMode ? false : Boolean(isRunning);
  const effectiveIsIdle = previewMode ? false : Boolean(isIdle);
  const isCompleted = previewMode
    ? false
    : typeof isCompletedProp === "boolean"
      ? isCompletedProp
      : Boolean(runtime?.isCompleted) ||
        (!effectiveIsIdle && !effectiveIsRunning && total > 0 && timeLeft === 0);
  const isPaused = previewMode
    ? false
    : !isCompleted &&
      (typeof isPausedProp === "boolean"
        ? isPausedProp
        : Boolean(runtime?.isPaused) ||
          (!effectiveIsRunning && !effectiveIsIdle && elapsed > 0 && timeLeft > 0));

  const presetDurations = [
    { label: "15m", seconds: 15 * 60, title: "Short Focus" },
    { label: "25m", seconds: 25 * 60, title: "Pomodoro" },
    { label: "45m", seconds: 45 * 60, title: "Deep Work" },
  ];

  const handleApplyCustom = () => {
    const clampedMinutes = Math.max(5, Math.min(360, Number(customMinutes) || 25));
    setCustomMinutes(clampedMinutes);
    onSelectDuration(clampedMinutes * 60);
    setShowCustomInput(false);
  };

  return (
    <div className="flex flex-col items-center justify-center relative w-full select-none">
      {renderClockFace({
        clockTheme,
        dialSize,
        timeLeft,
        elapsed,
        total,
        isBreak,
        isRunning: effectiveIsRunning,
        isPaused,
        isIdle: effectiveIsIdle,
        isCompleted,
        previewMode,
        showPhaseBadge,
        showSegmentCounters,
        showRing,
        ringBehavior,
        ringThickness,
        showRingGlow,
        showAmbientGlow,
        glowIntensity,
        glowSpread,
        completedFocusSegments,
        totalFocusSegments,
        completedBreakSegments,
        totalBreakSegments,
      })}

      {/* Duration picker before start (never rendered in previewMode) */}
      {!previewMode && showDurationPresets && effectiveIsIdle && elapsed === 0 && (
        <div className="mt-2 sm:mt-4 flex flex-col items-center gap-2.5 sm:gap-3">
          <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
            {presetDurations.map((p) => {
              const isSelected = plannedDuration === p.seconds && !showCustomInput;
              return (
                <Button
                  key={p.seconds}
                  type="button"
                  variant={isSelected ? "default" : "secondary"}
                  size="sm"
                  onClick={() => {
                    setShowCustomInput(false);
                    onSelectDuration(p.seconds);
                  }}
                  className={`h-7 px-3 rounded-xl text-xs font-bold transition-all ${
                    isSelected
                      ? "shadow-xs"
                      : "text-muted-foreground hover:text-foreground border border-border/40"
                  }`}
                >
                  {p.label}
                </Button>
              );
            })}
            <Button
              type="button"
              variant={showCustomInput ? "default" : "secondary"}
              size="sm"
              onClick={() => setShowCustomInput(!showCustomInput)}
              className={`h-7 px-3 rounded-xl text-xs font-bold gap-1 transition-all ${
                showCustomInput
                  ? "shadow-xs"
                  : "text-muted-foreground hover:text-foreground border border-border/40"
              }`}
            >
              <Clock className="w-3 h-3" />
              <span>Custom</span>
            </Button>
          </div>

          {showCustomInput && (
            <div className="flex items-center gap-2 p-1.5 px-2 bg-secondary/50 border border-border/60 rounded-2xl shadow-xs animate-in fade-in-50 zoom-in-95 duration-150">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setCustomMinutes((m) => Math.max(5, m - 5))}
                className="h-7 w-7 rounded-xl hover:bg-background/60 active:scale-95 text-foreground shrink-0"
                title="Decrease 5 min"
              >
                <Minus className="w-3.5 h-3.5" />
              </Button>

              <div className="relative flex items-center">
                <Input
                  type="number"
                  min="5"
                  max="360"
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(Math.max(1, Number(e.target.value) || 1))}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") handleApplyCustom();
                  }}
                  aria-label="Custom duration in minutes"
                  className="h-7 w-16 text-center font-bold text-xs pr-6 rounded-xl bg-background/60 border-border/60 focus-visible:ring-1 tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                />
                <span className="text-[10px] font-semibold text-muted-foreground absolute right-2 pointer-events-none select-none">
                  min
                </span>
              </div>

              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => setCustomMinutes((m) => Math.min(360, m + 5))}
                className="h-7 w-7 rounded-xl hover:bg-background/60 active:scale-95 text-foreground shrink-0"
                title="Increase 5 min"
              >
                <Plus className="w-3.5 h-3.5" />
              </Button>

              <Button
                type="button"
                size="sm"
                onClick={handleApplyCustom}
                className="h-7 px-2.5 rounded-xl font-bold text-xs shadow-2xs shrink-0"
              >
                Set
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default FocusTimerDisplay;
