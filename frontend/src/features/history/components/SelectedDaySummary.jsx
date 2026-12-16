import React from "react";
import { formatDisplayDate } from "../utils/dateUtils.js";
import { Badge } from "@/components/ui/badge";

/**
 * Compact day summary — the opening line of a journal record.
 *
 * Hierarchy:
 *   Tuesday, September 29, 2026          [state label]
 *   No planned work · 14 sessions · 6m focused
 *
 * NOT a KPI dashboard. NOT four giant number cards.
 */
export const SelectedDaySummary = React.memo(function SelectedDaySummary({ productDate, stats, occurrenceCount, sessionCount }) {
  const routinesPlanned = stats?.routinesPlanned ?? 0;
  const routinesCompleted = stats?.routinesCompleted ?? 0;
  const routinesSkipped = stats?.routinesSkipped ?? 0;
  const effectiveRoutinesPlanned = Math.max(0, routinesPlanned - routinesSkipped);

  const tasksPlanned = stats?.tasksPlanned ?? occurrenceCount ?? 0;
  const tasksCompleted = stats?.tasksCompleted ?? 0;
  const tasksPartiallyCompleted = stats?.tasksPartiallyCompleted ?? 0;
  const tasksRescheduled = stats?.tasksRescheduled ?? 0;
  const tasksCancelled = stats?.tasksCancelled ?? 0;
  const effectiveTasksPlanned = Math.max(0, tasksPlanned - tasksRescheduled - tasksCancelled);

  const effectivePlanned = stats?.effectivePlanned ?? (effectiveTasksPlanned + effectiveRoutinesPlanned);
  const hasEffectivePlan = effectivePlanned > 0;
  const planUnavailable = Boolean(stats?.planUnavailable);
  const focusUnavailable = Boolean(stats?.focusUnavailable);
  const rawFocus = stats?.totalFocusMinutes;
  const totalFocusMinutes =
    rawFocus === null || rawFocus === undefined ? null : Number(rawFocus);

  const focusDisplay =
    totalFocusMinutes === null
      ? null
      : totalFocusMinutes >= 60
      ? `${Math.floor(totalFocusMinutes / 60)}h ${totalFocusMinutes % 60}m`
      : `${totalFocusMinutes}m`;

  const stateLabel =
    stats?.state === "successful" || stats?.state === "green"
      ? "All done"
      : stats?.state === "partial" || stats?.state === "yellow"
      ? "Partial"
      : stats?.state === "failed" || stats?.state === "red"
      ? "Missed"
      : null;

  const stateLabelColor =
    stats?.state === "successful" || stats?.state === "green"
      ? "text-success"
      : stats?.state === "partial" || stats?.state === "yellow"
      ? "text-warning"
      : stats?.state === "failed" || stats?.state === "red"
      ? "text-destructive"
      : "text-muted-foreground";

  // Build the secondary line as dot-separated fragments
  const fragments = [];

  if (hasEffectivePlan) {
    if (effectiveTasksPlanned > 0 && effectiveRoutinesPlanned > 0) {
      fragments.push(`${tasksCompleted}/${effectiveTasksPlanned} tasks done`);
      fragments.push(`${routinesCompleted}/${effectiveRoutinesPlanned} routines done`);
    } else if (effectiveRoutinesPlanned > 0) {
      fragments.push(`${routinesCompleted}/${effectiveRoutinesPlanned} routines done`);
    } else {
      fragments.push(`${tasksCompleted}/${effectiveTasksPlanned} tasks done`);
      if (tasksPartiallyCompleted > 0) {
        fragments.push(`${tasksPartiallyCompleted} partial`);
      }
    }
  } else {
    fragments.push(planUnavailable ? "Plan status unavailable" : "No planned work");
  }

  if (sessionCount != null && sessionCount > 0) {
    fragments.push(`${sessionCount} ${sessionCount === 1 ? "session" : "sessions"}`);
  }

  if (focusUnavailable) {
    fragments.push("focus total unavailable");
  } else if (totalFocusMinutes !== null && totalFocusMinutes > 0) {
    fragments.push(`${focusDisplay} focused`);
  }

  const stateBadgeStyles = {
    "All done": "bg-success/10 text-success border-success/25",
    "Partial": "bg-warning/10 text-warning border-warning/30 border-dashed",
    "Missed": "bg-destructive/10 text-destructive border-destructive/25 border-dotted",
  };

  return (
    <div className="pb-4 border-b border-border/60 space-y-3">
      {/* Primary: Date + state */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-4">
        <h2 className="text-xl font-bold tracking-tight text-foreground leading-snug">
          {formatDisplayDate(productDate)}
        </h2>
        {stateLabel && (
          <Badge
            variant="outline"
            className={`text-xs font-semibold px-2.5 py-0.5 rounded-full border shrink-0 ${stateLabelColor} ${
              stateBadgeStyles[stateLabel] || "bg-muted text-muted-foreground border-border"
            }`}
          >
            {stateLabel}
          </Badge>
        )}
      </div>

      {/* Secondary: dot-separated inline stats */}
      <p className="text-xs sm:text-sm text-muted-foreground/90 font-medium">
        {fragments.join(" · ")}
      </p>

      {/* Quick visual stat pills */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {focusUnavailable ? (
          <div
            data-testid="day-focus-unavailable"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-muted/40 border border-border/60 text-xs font-medium text-muted-foreground"
          >
            <span className="font-mono font-semibold text-foreground">—</span> focus total unavailable
          </div>
        ) : (
          totalFocusMinutes !== null &&
          totalFocusMinutes > 0 && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-primary/10 border border-primary/20 text-xs font-medium text-primary">
              <span className="w-1.5 h-1.5 rounded-full bg-primary" />
              <span className="font-mono font-semibold">{focusDisplay}</span> focused
            </div>
          )
        )}
        {hasEffectivePlan && effectivePlanned > 0 && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-muted/40 border border-border/60 text-xs font-medium text-foreground">
            <span className="w-1.5 h-1.5 rounded-full bg-success shrink-0" aria-hidden="true" />
            <span className="font-mono font-semibold tabular-nums">{tasksCompleted + routinesCompleted}/{effectivePlanned}</span> commitments done
          </div>
        )}
        {sessionCount != null && sessionCount > 0 && (
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-muted/40 border border-border/60 text-xs font-medium text-muted-foreground">
            <span className="font-mono font-semibold text-foreground">{sessionCount}</span> {sessionCount === 1 ? "session" : "sessions"}
          </div>
        )}
      </div>
    </div>
  );
});
