import React from "react";
import { AlertCircle, Clock, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

const ROUTINE_STATUS_LABEL = {
  completed: "Completed",
  skipped: "Skipped",
  missed: "Missed",
  partially_completed: "Partial",
  partial: "Partial",
  pending: "Pending",
};

const ROUTINE_STATUS_COLOR = {
  completed: "text-success",
  skipped: "text-muted-foreground",
  missed: "text-destructive",
  partially_completed: "text-warning",
  partial: "text-warning",
  pending: "text-muted-foreground/75",
};

/**
 * Compact day-level audit list of RoutineOccurrences for the selected History date.
 * Displays only verified backend status and metadata without inferring missing outcomes.
 */
export const RoutineOccurrenceList = React.memo(function RoutineOccurrenceList({
  routineOccurrences = [],
  isLoading = false,
  error = null,
  refreshError = null,
  onRetry,
}) {
  if (isLoading) {
    return (
      <div data-testid="routines-loading-skeleton" className="space-y-px">
        {[1, 2].map((i) => (
          <div key={i} className="h-9 bg-muted/20 rounded motion-safe:animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        data-testid="routines-error-state"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-destructive/30 bg-destructive/5 text-xs"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-0.5">
            <p className="font-semibold text-foreground">Couldn't load routine outcomes</p>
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
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (!routineOccurrences.length) {
    return (
      <p className="text-sm text-muted-foreground py-2">
        No routines scheduled for this day.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {refreshError && (
        <div
          role="status"
          data-testid="routines-refresh-error"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-warning/30 bg-warning/10 text-xs text-foreground"
        >
          <span>Couldn't refresh routine outcomes — showing cached data ({refreshError}).</span>
          {onRetry && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onRetry}
              className="rounded-md gap-1 shrink-0"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Retry
            </Button>
          )}
        </div>
      )}

      <div className="space-y-px">
        {routineOccurrences.map((occ) => {
          const occId = occ._id || occ.id;
          const title =
            occ.snapshotTitle ||
            occ.titleSnapshot ||
            occ.routineTitle ||
            occ.title ||
            "Untitled Routine";

          const rawStatus =
            typeof occ.status === "string" && occ.status.trim()
              ? occ.status.trim()
              : null;
          const normalizedStatusKey = rawStatus ? rawStatus.toLowerCase() : null;
          const statusLabel = normalizedStatusKey
            ? ROUTINE_STATUS_LABEL[normalizedStatusKey] || rawStatus
            : "Status unavailable";
          const statusColor = normalizedStatusKey
            ? ROUTINE_STATUS_COLOR[normalizedStatusKey] || "text-muted-foreground"
            : "text-muted-foreground/70 italic";

          const totalSteps =
            occ.totalSteps != null && Number.isFinite(Number(occ.totalSteps))
              ? Number(occ.totalSteps)
              : Array.isArray(occ.steps) && occ.steps.length > 0
              ? occ.steps.length
              : null;
          const completedSteps =
            occ.completedSteps != null && Number.isFinite(Number(occ.completedSteps))
              ? Number(occ.completedSteps)
              : Array.isArray(occ.steps) && occ.steps.length > 0
              ? occ.steps.filter((s) => s?.status === "completed").length
              : null;

          const estimatedMinutes =
            occ.estimatedMinutes != null &&
            Number.isFinite(Number(occ.estimatedMinutes)) &&
            Number(occ.estimatedMinutes) > 0
              ? Math.round(Number(occ.estimatedMinutes))
              : null;

          return (
            <div
              key={occId}
              data-testid={`routine-occurrence-${occId}`}
              className="flex items-center justify-between gap-4 py-2 px-0 border-b border-border/40 last:border-0 group hover:bg-muted/20 hover:-mx-2 hover:px-2 rounded motion-safe:transition-colors"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-foreground truncate" title={title}>
                    {title}
                  </span>
                  {estimatedMinutes !== null && (
                    <span className="text-[11px] font-mono text-muted-foreground shrink-0 tabular-nums">
                      ~{estimatedMinutes}m
                    </span>
                  )}
                </div>

                {(totalSteps !== null && totalSteps > 1 && completedSteps !== null) ||
                occ.targetTime ? (
                  <div className="flex items-center gap-2.5 mt-0.5 text-xs text-muted-foreground flex-wrap">
                    {totalSteps !== null && totalSteps > 1 && completedSteps !== null && (
                      <span className="tabular-nums">
                        {completedSteps}/{totalSteps} steps
                      </span>
                    )}
                    {occ.targetTime && (
                      <span className="flex items-center gap-1 tabular-nums">
                        <Clock className="w-2.5 h-2.5" aria-hidden="true" />
                        {occ.targetTime}
                      </span>
                    )}
                  </div>
                ) : null}
              </div>

              <span className={`text-xs font-medium shrink-0 ${statusColor}`}>
                {statusLabel}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
});
