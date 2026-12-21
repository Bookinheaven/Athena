import { useMemo } from "react";
import {
  Clock,
  Target,
  CheckCircle2,
  Repeat,
  Brain,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { formatMinutes } from "../hooks/useTodayData.js";
import { computeDayWorkloadSummary } from "../utils/daySummary.js";

export default function DayAtAGlance({
  todayTasks = [],
  routineOccurrences = [],
  completedTasksCount = 0,
  totalTasksCount = 0,
  completedRoutinesCount = 0,
  totalRoutinesCount = 0,
  targetMinutes = 25,
  remainingFocusMinutes = 0,
  streakUnavailable = false,
  streakRefreshError = null,
  insight = null,
  insightUnavailable = false,
  insightRefreshError = null,
  routinesUnavailable = false,
  onRetry = null,
}) {
  const workload = useMemo(
    () => computeDayWorkloadSummary({ todayTasks, routineOccurrences }),
    [todayTasks, routineOccurrences]
  );

  const hasCompletionItems = totalTasksCount > 0 || totalRoutinesCount > 0;
  const sessionsCount = Number(insight?.sessions || 0);
  const focusBlocksCount = Number(insight?.focus_blocks || 0);
  const longestMinutes = insight?.longest_focus
    ? Math.round(insight.longest_focus / 60)
    : 0;

  return (
    <section className="space-y-3.5" aria-label="Day at a Glance">
      <div className="flex items-center min-h-8">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Day at a Glance
        </h2>
      </div>

      <Card className="border-border bg-card shadow-xs rounded-2xl">
        <CardContent className="p-5 space-y-4">
          {/* 1. Estimated Remaining Workload (distinct from focus target) */}
          <div className="space-y-1 pb-3.5 border-b border-border/50">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground flex items-center gap-2 font-medium">
                <Clock className="w-4 h-4 text-muted-foreground/80 shrink-0" />
                Remaining Workload
              </span>
              <span className="font-semibold text-foreground tabular-nums">
                {workload.totalRemainingItems === 0
                  ? "Clear"
                  : workload.hasAnyEstimate
                  ? `~${formatMinutes(workload.estimatedMinutes)}`
                  : "Unestimated"}
              </span>
            </div>
            <p className="text-xs text-muted-foreground pl-6 tabular-nums leading-relaxed">
              {workload.totalRemainingItems === 0
                ? "No remaining planned tasks or routines."
                : !workload.hasAnyEstimate
                ? `Time estimates not set for ${workload.totalRemainingItems} remaining ${
                    workload.totalRemainingItems === 1 ? "item" : "items"
                  }.`
                : workload.hasIncompleteEstimates
                ? `Across ${workload.estimatedItemsCount} of ${workload.totalRemainingItems} remaining items (${workload.missingEstimatesCount} unestimated).`
                : `Across ${workload.totalRemainingItems} remaining ${
                    workload.totalRemainingItems === 1 ? "item" : "items"
                  }.`}
              {routinesUnavailable && " Routine estimates unavailable."}
            </p>
          </div>

          {/* 2. Daily Focus Target (independent from estimated workload) */}
          <div className="space-y-1.5 pb-3.5 border-b border-border/50">
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground flex items-center gap-2 font-medium">
                <Target className="w-4 h-4 text-muted-foreground/80 shrink-0" />
                Daily Focus Goal
              </span>
              {streakUnavailable ? (
                <span className="text-xs font-medium text-warning">Unavailable</span>
              ) : (
                <span className="font-semibold text-foreground tabular-nums">
                  {remainingFocusMinutes > 0
                    ? `${formatMinutes(remainingFocusMinutes)} left`
                    : "Goal reached"}
                </span>
              )}
            </div>

            {streakUnavailable ? (
              <div className="flex items-center justify-between gap-2 pl-6 text-xs text-muted-foreground">
                <span>Could not load daily focus goal.</span>
                {onRetry && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={onRetry}
                    className="h-6 px-2 text-xs rounded-md gap-1 shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry
                  </Button>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-2 pl-6 text-xs text-muted-foreground tabular-nums">
                <span>Daily target: {formatMinutes(targetMinutes)}</span>
                {streakRefreshError && onRetry && (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="text-warning hover:underline font-medium cursor-pointer"
                  >
                    Refresh failed
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 3. Completion Mix (only shown for active collections) */}
          {hasCompletionItems && (
            <div className="space-y-2 pb-3.5 border-b border-border/50">
              {totalTasksCount > 0 && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground flex items-center gap-2 font-medium">
                    <CheckCircle2 className="w-4 h-4 text-muted-foreground/80 shrink-0" />
                    Tasks Done
                  </span>
                  <span className="font-semibold text-foreground tabular-nums">
                    {completedTasksCount} of {totalTasksCount}
                  </span>
                </div>
              )}

              {totalRoutinesCount > 0 && (
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground flex items-center gap-2 font-medium">
                    <Repeat className="w-4 h-4 text-muted-foreground/80 shrink-0" />
                    Routines Done
                  </span>
                  <span className="font-semibold text-foreground tabular-nums">
                    {completedRoutinesCount === totalRoutinesCount
                      ? "All done"
                      : `${completedRoutinesCount} of ${totalRoutinesCount}`}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* 4. Focus Reflection */}
          <div className="flex items-center gap-3 pt-0.5">
            <div className="flex size-8 items-center justify-center bg-primary/10 text-primary rounded-lg shrink-0">
              <Brain className="w-4 h-4" />
            </div>

            <div className="min-w-0 flex-1 space-y-1.5">
              {insightUnavailable ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 text-warning shrink-0" />
                    <span>Could not load today's focus insights.</span>
                  </p>
                  {onRetry && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onRetry}
                      className="h-7 px-2.5 text-xs rounded-lg gap-1"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <p className="text-xs sm:text-sm font-medium text-muted-foreground leading-relaxed tabular-nums">
                    {sessionsCount > 0 && longestMinutes > 0
                      ? `Completed ${sessionsCount} focus ${
                          sessionsCount === 1 ? "session" : "sessions"
                        }${
                          focusBlocksCount > sessionsCount
                            ? ` (${focusBlocksCount} focus blocks)`
                            : ""
                        }. Longest stretch: ${formatMinutes(longestMinutes)}.`
                      : sessionsCount > 0
                      ? `Completed ${sessionsCount} focus ${
                          sessionsCount === 1 ? "session" : "sessions"
                        } today.`
                      : "Complete a focus session today to start building today's summary."}
                  </p>
                  {insightRefreshError && (
                    <div className="flex items-center justify-between gap-2 text-xs text-warning">
                      <span>Could not refresh insights.</span>
                      {onRetry && (
                        <button
                          type="button"
                          onClick={onRetry}
                          className="font-medium hover:underline cursor-pointer"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
