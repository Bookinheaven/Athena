import React, { useState, useEffect } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  StopCircle,
  SkipForward,
  Loader2,
  Coffee,
} from "lucide-react";
import { PHASES } from "../../runtime/constants.js";

const PAUSE_REASONS = [
  { id: "Meeting", icon: "👥" },
  { id: "Phone Call", icon: "📞" },
  { id: "Emergency", icon: "🚨" },
  { id: "Lunch", icon: "🍱" },
  { id: "Break", icon: "☕" },
  { id: "Custom", icon: "✏️" },
];

const PRESET_REASON_IDS = new Set(
  PAUSE_REASONS.filter((r) => r.id !== "Custom").map((r) => r.id)
);

export const FocusControls = ({
  phase,
  isRunning,
  isPaused,
  isCompleting,
  currentSegment,
  activePauseReason = null,
  onStart,
  onPause,
  onResume,
  onStop,
  onReset,
  onSkipBreak,
  onSelectPauseReason,
  isZenMode = false,
  config = {},
}) => {
  const [isCustomOpen, setIsCustomOpen] = useState(false);
  const [customReason, setCustomReason] = useState("");
  const compactLayout = Boolean(config?.compactLayout);
  const showBreakReadyHint = config?.showBreakReadyHint !== false;
  const showShortcutHints = config?.showShortcutHints !== false;
  const showPauseReasons = config?.showPauseReasons !== false;
  const dockStyle = config?.dockStyle || "pill";
  const alignment = config?.alignment || "center";
  const alignItemsClass =
    alignment === "left"
      ? "items-start"
      : alignment === "right"
        ? "items-end"
        : "items-center";
  const dockSurfaceClass =
    dockStyle === "minimal"
      ? "bg-transparent border border-transparent shadow-none"
      : dockStyle === "soft"
        ? "bg-secondary/45 border border-border/40 shadow-none"
        : "bg-card border border-border/80 shadow-md";
  const isBreak = currentSegment?.type === "break";
  const canSkipBreak = Boolean(
    isBreak &&
      !isCompleting &&
      !currentSegment?.completedAt &&
      (phase
        ? phase === PHASES.READY || phase === PHASES.RUNNING || phase === PHASES.PAUSED
        : true)
  );
  const isBreakReady = isBreak && !isRunning && !isPaused && !isCompleting;

  useEffect(() => {
    if (!isPaused) {
      setIsCustomOpen(false);
      setCustomReason("");
    }
  }, [isPaused]);

  const hasCustomSelectedReason = Boolean(
    activePauseReason && !PRESET_REASON_IDS.has(activePauseReason)
  );

  const handleReasonClick = (reasonId) => {
    if (reasonId === "Custom") {
      setIsCustomOpen((open) => !open);
      return;
    }
    setIsCustomOpen(false);
    onSelectPauseReason?.(reasonId);
  };

  const handleCustomSubmit = (e) => {
    e?.preventDefault?.();
    const trimmed = customReason.trim();
    if (!trimmed) return;
    onSelectPauseReason?.(trimmed);
    setIsCustomOpen(false);
    setCustomReason("");
  };

  return (
    <div
      className={`flex flex-col ${alignItemsClass} justify-center select-none w-full max-w-md mx-auto ${
        compactLayout ? "gap-2 mt-1 sm:mt-2" : "gap-3 sm:gap-4 mt-2 sm:mt-4"
      }`}
    >
      <div
        className={`flex flex-wrap items-center justify-center ${dockSurfaceClass} max-w-full ${
          compactLayout
            ? "gap-1.5 p-1 rounded-2xl sm:rounded-full"
            : "gap-2 sm:gap-3 p-1.5 rounded-3xl sm:rounded-full"
        }`}
      >
        {isCompleting ? (
          <div className="flex items-center gap-2.5 px-8 py-3 rounded-full bg-primary/80 text-primary-foreground font-bold text-sm shadow-sm cursor-wait">
            <Loader2 size={18} className="motion-safe:animate-spin" />
            <span>Completing...</span>
          </div>
        ) : isRunning ? (
          <button
            type="button"
            onClick={onPause}
            className="flex items-center gap-2.5 px-7 sm:px-9 py-3 min-h-[44px] rounded-full bg-primary text-primary-foreground font-bold text-sm shadow-sm hover:opacity-95 motion-safe:active:scale-95 motion-safe:transition-all cursor-pointer"
          >
            <Pause size={18} fill="currentColor" />
            <span>Pause</span>
          </button>
        ) : isPaused ? (
          <button
            type="button"
            onClick={onResume}
            className="flex items-center gap-2.5 px-9 py-3.5 rounded-full bg-primary text-primary-foreground font-bold text-sm shadow-sm hover:opacity-95 motion-safe:active:scale-95 motion-safe:transition-all"
          >
            <Play size={18} fill="currentColor" />
            <span>Resume</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStart}
            className={`flex items-center gap-2.5 px-9 py-3.5 rounded-full font-bold text-sm shadow-sm hover:opacity-95 motion-safe:active:scale-95 motion-safe:transition-all ${
              isBreak
                ? "bg-success text-success-foreground hover:bg-success/90"
                : "bg-primary text-primary-foreground"
            }`}
          >
            {isBreak ? (
              <>
                <Coffee size={18} />
                <span>Start Break</span>
              </>
            ) : (
              <>
                <Play size={18} fill="currentColor" />
                <span>Start Focus</span>
              </>
            )}
          </button>
        )}

        {canSkipBreak && (
          <button
            type="button"
            onClick={onSkipBreak}
            disabled={!canSkipBreak}
            className="flex items-center justify-center w-11 h-11 rounded-full bg-secondary/80 hover:bg-secondary text-muted-foreground hover:text-foreground transition-all active:scale-95 disabled:opacity-40 disabled:pointer-events-none"
            title="Skip Break"
            aria-label="Skip Break"
          >
            <SkipForward size={17} />
          </button>
        )}

        {(isRunning || isPaused) && (
          <button
            type="button"
            onClick={onStop}
            className="flex items-center justify-center w-11 h-11 rounded-full bg-secondary/80 hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-all active:scale-95"
            title="Stop & Discard Session"
          >
            <StopCircle size={17} />
          </button>
        )}

        <button
          type="button"
          onClick={onReset}
          className="flex items-center justify-center w-11 h-11 rounded-full bg-secondary/80 hover:bg-secondary text-muted-foreground hover:text-foreground transition-all active:scale-95"
          title="Reset Session (R)"
        >
          <RotateCcw size={17} />
        </button>
      </div>

      {/* Transition / break ready cue */}
      {showBreakReadyHint && isBreakReady && (
        <p className="text-xs font-medium text-success text-center">
          Break ready — start when you are ready or skip to the next focus block.
        </p>
      )}

      {/* Pause reasons selector */}
      {showPauseReasons && isPaused && (
        <div className="w-full flex flex-col items-center gap-2 pt-2 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-2 motion-safe:duration-300">
          <span className="text-[11px] font-bold text-muted-foreground uppercase tracking-wider">
            {activePauseReason
              ? `Paused · ${activePauseReason}`
              : "Paused · Select Pause Reason (Optional)"}
          </span>
          <div className="flex flex-wrap items-center justify-center gap-1.5">
            {PAUSE_REASONS.map((r) => {
              const isSelected =
                r.id === "Custom"
                  ? isCustomOpen || hasCustomSelectedReason
                  : activePauseReason === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleReasonClick(r.id)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold motion-safe:transition-colors border ${
                    isSelected
                      ? "bg-primary text-primary-foreground border-primary shadow-sm"
                      : "bg-secondary/60 text-muted-foreground border-border/60 hover:text-foreground hover:bg-secondary"
                  }`}
                >
                  <span>{r.icon}</span>
                  <span>{r.id}</span>
                </button>
              );
            })}
          </div>
          {isCustomOpen && (
            <form
              onSubmit={handleCustomSubmit}
              className="flex items-center gap-1.5 w-full max-w-xs pt-1"
            >
              <input
                type="text"
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setIsCustomOpen(false);
                  }
                }}
                placeholder="Reason for pausing..."
                aria-label="Custom pause reason"
                maxLength={100}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-secondary/50 border border-border/60 text-xs text-foreground placeholder:text-muted-foreground/60 outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                type="submit"
                disabled={!customReason.trim()}
                className="px-2.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold disabled:opacity-40"
              >
                Save
              </button>
            </form>
          )}
        </div>
      )}

      {/* Keyboard shortcuts reminder */}
      {showShortcutHints && (
        <div className="text-[11px] text-muted-foreground/70 text-center tracking-wide mt-1 sm:mt-2 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
          <span>
            <kbd className="px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono text-[10px]">
              Space
            </kbd>{" "}
            Start/Pause
          </span>
          <span aria-hidden="true">•</span>
          <span>
            <kbd className="px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono text-[10px]">
              R
            </kbd>{" "}
            Reset
          </span>
          <span aria-hidden="true">•</span>
          <span>
            <kbd className="px-1.5 py-0.5 rounded bg-secondary text-muted-foreground font-mono text-[10px]">
              Z
            </kbd>{" "}
            {isZenMode ? "Exit Zen" : "Zen"}
          </span>
        </div>
      )}
    </div>
  );
};

export default FocusControls;
