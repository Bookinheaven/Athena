import React from "react";
import { AlertCircle, ArrowRight, Clock, RotateCcw } from "lucide-react";
import { formatTimeOnly } from "../utils/dateUtils.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

/**
 * Planned task history list.
 * Each row looks like a historical record, not a dashboard card.
 *
 * Layout:
 *   Task Title                      Outcome
 *   [priority if high] [metadata]
 */

const OUTCOME_LABEL = {
  completed: "Completed",
  partially_completed: "Partial",
  missed: "Missed",
  rescheduled: "Rescheduled",
  cancelled: "Cancelled",
  pending: "Pending",
};

const OUTCOME_COLOR = {
  completed: "text-success",
  partially_completed: "text-warning",
  missed: "text-destructive",
  rescheduled: "text-muted-foreground",
  cancelled: "text-muted-foreground/50",
  pending: "text-muted-foreground/50",
};

export const TaskOccurrenceList = React.memo(function TaskOccurrenceList({
  occurrences = [],
  isLoading = false,
  error = null,
  refreshError = null,
  onRetry,
}) {
  if (isLoading) {
    return (
      <div className="space-y-px">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-9 bg-muted/20 rounded motion-safe:animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        data-testid="occurrences-error-state"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-destructive/30 bg-destructive/5 text-xs"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-foreground">Couldn't load planned tasks</p>
            <p className="text-muted-foreground">{error}</p>
          </div>
        </div>
        {onRetry && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="rounded-lg text-xs gap-1.5 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (!occurrences.length) {
    return (
      <p className="text-sm text-muted-foreground py-2">
        No tasks were planned for this day.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {refreshError && (
        <div
          role="status"
          data-testid="occurrences-refresh-error"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-warning/30 bg-warning/10 text-xs text-foreground"
        >
          <span>Couldn't refresh planned tasks — showing cached data ({refreshError}).</span>
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onRetry}
              className="rounded-md gap-1 shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Retry
            </Button>
          )}
        </div>
      )}

      <div className="space-y-px">
        {occurrences.map((occ) => {
          const occId = occ._id || occ.id;
          const title =
            occ.taskSnapshot?.title ||
            occ.taskTitle ||
            occ.snapshotTitle ||
            (typeof occ.taskId === "object" ? occ.taskId?.title : null) ||
            "Untitled / Deleted Task";
          const rawPriority =
            occ.taskSnapshot?.priority ||
            occ.snapshotPriority ||
            occ.taskPriority ||
            (typeof occ.taskId === "object" ? occ.taskId?.priority : null);
          const isHighPriority =
            typeof rawPriority === "string" &&
            rawPriority.trim().toLowerCase() === "high";
          const rawEstimated =
            occ.taskSnapshot?.estimatedMinutes ??
            occ.snapshotEstimatedMinutes ??
            (typeof occ.taskId === "object" ? occ.taskId?.estimatedMinutes : null);
          const estimatedMinutes =
            rawEstimated != null && Number.isFinite(Number(rawEstimated)) && Number(rawEstimated) > 0
              ? Math.round(Number(rawEstimated))
              : null;
          const outcome = occ.outcome || "pending";
          const outcomeLabel = OUTCOME_LABEL[outcome] || outcome;
          const outcomeColor = OUTCOME_COLOR[outcome] || "text-muted-foreground";
          const isArchived = Boolean(
            !occ.taskId && (occ.taskSnapshot || occ.snapshotTitle || occ.isTaskDeleted)
          );

          return (
            <div
              key={occId}
              data-testid={`task-occurrence-${occId}`}
              className="flex items-center justify-between gap-4 py-2 px-0 border-b border-border/40 last:border-0 group hover:bg-muted/20 hover:-mx-2 hover:px-2 rounded motion-safe:transition-colors"
            >
              {/* Left: title + meta */}
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="text-sm font-medium text-foreground truncate"
                    title={title}
                  >
                    {title}
                  </span>
                  {isHighPriority && (
                    <Badge variant="destructive" className="text-[10px] uppercase font-semibold h-4 px-1.5 shrink-0">
                      High
                    </Badge>
                  )}
                  {estimatedMinutes !== null && (
                    <span className="text-[11px] font-mono text-muted-foreground shrink-0 tabular-nums">
                      ~{estimatedMinutes}m
                    </span>
                  )}
                  {isArchived && (
                    <span className="text-[10px] text-muted-foreground/40 italic shrink-0">
                      archived
                    </span>
                  )}
                </div>

                {/* Secondary metadata */}
                <div className="flex items-center gap-2.5 mt-0.5 text-xs text-muted-foreground flex-wrap">
                  {occ.rescheduledToDate && (
                    <span className="flex items-center gap-1">
                      <ArrowRight className="w-2.5 h-2.5" />
                      {occ.rescheduledToDate}
                    </span>
                  )}
                  {occ.completedAt && (
                    <span className="flex items-center gap-1">
                      <Clock className="w-2.5 h-2.5" />
                      {formatTimeOnly(occ.completedAt)}
                    </span>
                  )}
                  {occ.notes && (
                    <span
                      className="truncate max-w-[200px] text-muted-foreground/60"
                      title={occ.notes}
                    >
                      {occ.notes}
                    </span>
                  )}
                </div>
              </div>

              {/* Right: outcome */}
              <span
                className={`text-xs font-medium shrink-0 ${outcomeColor}`}
              >
                {outcome === "rescheduled" && occ.rescheduledToDate
                  ? `Rescheduled → ${occ.rescheduledToDate}`
                  : outcomeLabel}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
});
