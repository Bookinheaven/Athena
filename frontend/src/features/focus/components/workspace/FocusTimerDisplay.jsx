import React, { useMemo, useState } from "react";
import { Clock, Plus, Minus, Target, Coffee } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { useFocusTimer } from "../../hooks/useFocusTimer.js";
import { INITIAL_STATE } from "../../runtime/focusReducer.js";

const RADIUS = 45;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const STATIC_TIMER_REF = { current: null };

export const FocusTimerDisplay = ({
  runtime,
  timeLeft: timeLeftProp,
  elapsed: elapsedProp,
  currentSegment,
  isIdle,
  isRunning,
  plannedDuration,
  onSelectDuration,
  totalFocusSegments,
  completedFocusSegments,
  totalBreakSegments,
  completedBreakSegments,
  config = {},
}) => {
  const [showCustomInput, setShowCustomInput] = useState(false);
  const [customMinutes, setCustomMinutes] = useState(25);

  const dialSize = config?.dialSize || "standard";
  const showRing = config?.showRing !== false;
  const ringBehavior = config?.ringBehavior || (Object.prototype.hasOwnProperty.call(config || {}, "ringBehavior") ? "countdown" : "fill");
  const ringThickness = config?.ringThickness || "standard";
  const showRingGlow = config?.showRingGlow !== false;
  const showPhaseBadge = config?.showPhaseBadge !== false;
  const showDurationPresets = config?.showDurationPresets !== false;
  const showSegmentCounters = config?.showSegmentCounters !== false;
  const showAmbientGlow = config?.showAmbientGlow !== false;
  const glowIntensity = config?.glowIntensity || "standard";
  const glowSpread = config?.glowSpread || "standard";

  const ringStrokeWidth =
    ringThickness === "thin" ? 2.5 : ringThickness === "bold" ? 6 : 4;

  const glowOpacityClass =
    glowIntensity === "subtle"
      ? "opacity-15"
      : glowIntensity === "vivid"
        ? "opacity-40"
        : "opacity-25";

  const glowSpreadClass =
    glowSpread === "tight"
      ? "inset-1 blur-2xl"
      : glowSpread === "wide"
        ? "-inset-12 blur-[96px]"
        : "-inset-6 blur-[72px]";

  const dialContainerClass =
    dialSize === "compact"
      ? "w-40 h-40 sm:w-48 sm:h-48"
      : dialSize === "large"
        ? "w-60 h-60 sm:w-72 sm:h-72 md:w-80 md:h-80"
        : "w-52 h-52 sm:w-64 sm:h-64 md:w-72 md:h-72";

  const useInternalTimer = Boolean(runtime) && typeof elapsedProp !== "number";
  const liveTimer = useFocusTimer({
    timerRef: useInternalTimer ? runtime.timerRef : STATIC_TIMER_REF,
    runtimeState: useInternalTimer ? runtime.state : INITIAL_STATE,
  });

  const elapsed = typeof elapsedProp === "number" ? elapsedProp : liveTimer.elapsed;
  const timeLeft =
    typeof timeLeftProp === "number"
      ? timeLeftProp
      : isIdle && elapsed === 0
        ? plannedDuration
        : liveTimer.timeLeft;

  const dialTimeClass =
    dialSize === "compact"
      ? timeLeft >= 3600
        ? "text-2xl sm:text-3xl"
        : "text-3xl sm:text-4xl"
      : dialSize === "large"
        ? timeLeft >= 3600
          ? "text-4xl sm:text-5xl md:text-6xl"
          : "text-5xl sm:text-6xl md:text-7xl"
        : null;

  const total = currentSegment?.totalDuration || plannedDuration || 1500;
  const isBreak = currentSegment?.type === "break";

  // Calculate circular SVG progress stroke
  const strokeOffset = useMemo(() => {
    const remaining = Math.max(0, total - elapsed);
    const ratio = total > 0 ? remaining / total : 1;
    return ringBehavior === "countdown"
      ? CIRCUMFERENCE * (1 - ratio)
      : CIRCUMFERENCE * ratio;
  }, [total, elapsed, ringBehavior]);

  // Format time HH:MM:SS or MM:SS
  const formatTime = (totalSeconds) => {
    const s = Math.max(0, Math.floor(totalSeconds));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n) => n.toString().padStart(2, "0");
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  };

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
      <div
        className={`relative ${
          showRing ? dialContainerClass : "py-2 px-4"
        } flex items-center justify-center my-1 sm:my-2`}
      >
        {showAmbientGlow && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute rounded-full motion-safe:transition-all motion-safe:duration-1000 ${
              showRing ? glowSpreadClass : "-inset-4 blur-[64px]"
            } ${glowOpacityClass} ${
              isBreak ? "bg-emerald-500" : "bg-primary"
            }`}
          />
        )}

        {showRing && (
          <svg
            className="absolute inset-0 w-full h-full transform -rotate-90 overflow-visible"
            viewBox="0 0 100 100"
          >
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              className="stroke-border/60"
              strokeWidth={ringStrokeWidth}
              fill="none"
            />

            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              className={isBreak ? "stroke-emerald-500" : "stroke-primary"}
              strokeWidth={ringStrokeWidth}
              fill="none"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={strokeOffset}
              strokeLinecap="round"
              style={{
                filter: showRingGlow
                  ? isBreak
                    ? "drop-shadow(0 0 10px color-mix(in srgb, var(--success, #10b981) 40%, transparent))"
                    : "drop-shadow(0 0 12px color-mix(in srgb, var(--primary) 38%, transparent))"
                  : undefined,
                transition:
                  isRunning && elapsed > 0
                    ? "stroke-dashoffset 1s linear, stroke 0.3s ease"
                    : "stroke 0.3s ease",
              }}
            />
          </svg>
        )}

        <div className="relative z-10 flex flex-col items-center justify-center text-center">
          {showPhaseBadge && (
            <span
              className={`text-[11px] font-bold uppercase tracking-widest px-3 py-0.5 rounded-full mb-1 border ${
                isBreak
                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20"
                  : "bg-primary/10 text-primary border-primary/20"
              }`}
            >
              {isBreak ? "Break Interval" : "Deep Focus"}
            </span>
          )}

          <div
            className={`font-black tracking-tight tabular-nums drop-shadow-sm select-none ${
              dialTimeClass ||
              (timeLeft >= 3600 ? "text-3xl sm:text-4xl md:text-5xl" : "text-4xl sm:text-5xl md:text-6xl")
            } ${isBreak ? "text-emerald-400" : "text-foreground"}`}
          >
            {formatTime(timeLeft)}
          </div>

          {showSegmentCounters && (
            <div className="flex items-center gap-3 mt-2 text-xs font-semibold text-muted-foreground">
              <span className="flex items-center gap-1">
                <Target size={12} className={isBreak ? "text-muted-foreground" : "text-primary"} />
                {completedFocusSegments} / {totalFocusSegments}
              </span>
              {totalBreakSegments > 0 && (
                <span className="flex items-center gap-1">
                  <Coffee size={12} className={isBreak ? "text-emerald-400" : "text-muted-foreground"} />
                  {completedBreakSegments} / {totalBreakSegments}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Duration picker before start */}
      {showDurationPresets && isIdle && elapsed === 0 && (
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
