import React from "react";
import { Target, Coffee, PauseCircle, Clock } from "lucide-react";
import { useFocusTimer } from "../../../../hooks/useFocusTimer.js";
import { INITIAL_STATE } from "../../../../runtime/focusReducer.js";

const STATIC_TIMER_REF = { current: null };

const DEFAULT_METRICS = ["focusSegments", "breakSegments", "pauses", "elapsed"];
const VALID_METRICS = new Set(DEFAULT_METRICS);

export const SessionStatsWidget = ({
  runtime,
  timerData,
  totalFocusSegments,
  completedFocusSegments,
  totalBreakSegments,
  completedBreakSegments,
  config = {},
}) => {
  const { sessionStats, state } = runtime;
  const hasExternalTimerData = typeof timerData?.elapsed === "number";
  const liveTimer = useFocusTimer({
    timerRef: !hasExternalTimerData && runtime ? runtime.timerRef : STATIC_TIMER_REF,
    runtimeState: !hasExternalTimerData && runtime ? runtime.state : INITIAL_STATE,
  });
  const elapsed = hasExternalTimerData ? timerData.elapsed : liveTimer.elapsed;

  const formatSecs = (secs) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}m ${s}s`;
  };

  const plannedMins = Math.round((state.plannedDuration || 1500) / 60);
  const showHeader = config?.showHeader !== false;
  const heading = config?.customTitle?.trim() || "Session Metrics";
  const showGoalPill = config?.showGoalPill !== false;
  const tileStyle = config?.tileStyle || "minimal";
  const columns = config?.columns || "auto";
  const rawMetrics = Array.isArray(config?.visibleMetrics)
    ? config.visibleMetrics.filter((m) => VALID_METRICS.has(m))
    : [];
  const activeMetrics = rawMetrics.length > 0 ? rawMetrics : DEFAULT_METRICS;
  const visibleSet = new Set(activeMetrics);

  const gridColsClass =
    columns === "1"
      ? "grid-cols-1"
      : columns === "2"
        ? "grid-cols-2"
        : columns === "4"
          ? "grid-cols-2 sm:grid-cols-4"
          : activeMetrics.length === 1
            ? "grid-cols-1"
            : "grid-cols-2";

  const tileClass =
    tileStyle === "card"
      ? "p-3 rounded-xl bg-secondary/30 border border-border/30 flex flex-col justify-between"
      : "py-1.5 px-1 flex flex-col justify-between border-b border-border/25 last:border-b-0";

  return (
    <div className="flex flex-col h-full bg-transparent">
      {showHeader && (
        <div className="flex items-center justify-between mb-3 pb-2 border-b border-border/40 shrink-0">
          <div className="flex items-center gap-2">
            <Target size={15} className="text-primary" />
            <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              {heading}
            </span>
          </div>
          {showGoalPill && (
            <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-secondary text-foreground">
              {plannedMins}m Goal
            </span>
          )}
        </div>
      )}

      <div className={`grid gap-3 flex-1 ${gridColsClass}`}>
        {visibleSet.has("focusSegments") && (
          <div className={tileClass}>
            <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
              <Target size={13} className="text-primary" /> Focus Segments
            </span>
            <span className="text-lg font-black text-foreground mt-1 tabular-nums">
              {completedFocusSegments} / {totalFocusSegments}
            </span>
          </div>
        )}

        {visibleSet.has("breakSegments") && (
          <div className={tileClass}>
            <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
              <Coffee size={13} className="text-emerald-400" /> Break Segments
            </span>
            <span className="text-lg font-black text-foreground mt-1 tabular-nums">
              {completedBreakSegments} / {totalBreakSegments}
            </span>
          </div>
        )}

        {visibleSet.has("pauses") && (
          <div className={tileClass}>
            <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
              <PauseCircle size={13} className="text-amber-400" /> Pauses Taken
            </span>
            <span className="text-lg font-black text-foreground mt-1 tabular-nums">
              {sessionStats?.pauseCount || 0}
            </span>
          </div>
        )}

        {visibleSet.has("elapsed") && (
          <div className={tileClass}>
            <span className="text-[11px] font-medium text-muted-foreground flex items-center gap-1.5">
              <Clock size={13} className="text-blue-400" /> Elapsed Focus
            </span>
            <span className="text-lg font-black text-foreground mt-1 tabular-nums">
              {formatSecs(elapsed || 0)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
};

export default SessionStatsWidget;
