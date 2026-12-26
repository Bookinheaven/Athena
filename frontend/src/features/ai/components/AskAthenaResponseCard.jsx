import React from "react";
import {
  AlertTriangle,
  Database,
  Lightbulb,
  Clock,
  Info,
  CheckSquare,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  formatGroundedFactValue,
  formatTimeWindow,
  getSourceLabel,
} from "../utils/askAthenaHelpers";

const PRIORITY_VARIANT = Object.freeze({
  high: "default",
  medium: "secondary",
  low: "outline",
});

export const AskAthenaResponseCard = ({ response }) => {
  if (!response) return null;

  const {
    activitySummary = null,
    summary,
    groundedFacts = [],
    suggestions = [],
    warnings = [],
    meta = {},
  } = response;

  const hasTruncation = Boolean(meta.truncated || activitySummary?.truncated);
  const showContextIncomplete = hasTruncation || warnings.length > 0;
  const focusSummary = activitySummary?.focus || null;
  const todaySummary = activitySummary?.today || null;
  const tasksSummary = activitySummary?.tasks || null;
  const taskItems = Array.isArray(tasksSummary?.items) ? tasksSummary.items : [];
  const tasksToday = taskItems.filter((t) => t.isPlannedToday);
  const otherTasks = taskItems.filter((t) => !t.isPlannedToday);
  const missingMetrics = Array.isArray(activitySummary?.missingMetrics)
    ? activitySummary.missingMetrics
    : [];

  const renderTaskRow = (task) => {
    const dateParts = [];
    if (task.plannedDate) dateParts.push(`planned ${task.plannedDate}`);
    if (task.dueDate) dateParts.push(`due ${task.dueDate}`);
    return (
      <li
        key={task.id}
        className="flex flex-col gap-0.5 rounded-md border border-border/60 bg-background/80 px-2.5 py-1.5 text-[11px]"
      >
        <span className="inline-flex items-start gap-1.5 min-w-0 font-medium text-foreground">
          <CheckSquare className="h-3 w-3 text-primary shrink-0 mt-0.5" />
          <span className="min-w-0 break-words leading-snug">{task.title}</span>
        </span>
        <span className="pl-[18px] text-[10px] text-muted-foreground tabular-nums leading-snug">
          {task.status} · {task.priority}
          {dateParts.length > 0 ? ` · ${dateParts.join(", ")}` : ""}
          {task.isOverdue === true ? (
            <span className="text-warning font-medium"> · overdue</span>
          ) : null}
        </span>
      </li>
    );
  };

  return (
    <div className="space-y-3.5 text-left" data-slot="ask-athena-response">
      {/* Backend Warnings / Incomplete Context */}
      {showContextIncomplete && (
        <section
          aria-label="Context incomplete"
          className="rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 space-y-1.5"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
            <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
            <span>Context incomplete</span>
          </div>
          {hasTruncation && warnings.length === 0 && (
            <p className="text-xs text-muted-foreground leading-relaxed">
              Some Athena records were truncated to fit context limits. Verify key totals in your workspace.
            </p>
          )}
          {warnings.length > 0 && (
            <ul className="space-y-1 text-xs text-muted-foreground leading-relaxed list-disc pl-4">
              {warnings.map((warning, idx) => (
                <li key={idx}>{warning}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* 1. Your Athena activity — deterministic backend factual report */}
      <section
        aria-label="Your Athena activity"
        className="rounded-xl border border-border/80 bg-secondary/35 px-3.5 py-3 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-primary shrink-0" />
            <h4 className="text-[11px] font-semibold text-foreground uppercase tracking-wide">
              Your Athena activity
            </h4>
            <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">
              Verified data
            </Badge>
          </div>
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground tabular-nums">
            <Clock className="h-3 w-3 shrink-0" />
            <span>
              {activitySummary?.productDate || meta.productDate || "Snapshot"}
              {(activitySummary?.timezone || meta.timezone)
                ? ` (${activitySummary?.timezone || meta.timezone})`
                : ""}
            </span>
          </span>
        </div>

        {(todaySummary?.headline || focusSummary?.headline) && (
          <div className="rounded-lg border border-border/60 bg-background/80 px-3 py-2.5 space-y-2">
            {todaySummary?.headline && (
              <p className="text-xs text-foreground leading-relaxed">
                {todaySummary.headline}
              </p>
            )}
            {focusSummary?.headline && (
              <div className="space-y-1.5">
                <p className="text-xs text-foreground leading-relaxed">
                  {focusSummary.headline}
                </p>
                <div className="flex flex-wrap gap-1.5 text-[10px] tabular-nums">
                  {typeof focusSummary.sessionsCompleted === "number" && (
                    <Badge variant="secondary" className="h-4 px-1.5 text-[9px]">
                      {focusSummary.sessionsCompleted} completed
                    </Badge>
                  )}
                  {typeof focusSummary.sessionsAbandoned === "number" && (
                    <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
                      {focusSummary.sessionsAbandoned} abandoned
                    </Badge>
                  )}
                  {typeof focusSummary.sessionsOtherOutcome === "number" &&
                    focusSummary.sessionsOtherOutcome > 0 && (
                      <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
                        {focusSummary.sessionsOtherOutcome} other/unknown
                      </Badge>
                    )}
                  {focusSummary.actualFocusFormatted && (
                    <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
                      {focusSummary.actualFocusFormatted} actual focus
                    </Badge>
                  )}
                  {focusSummary.actualBreakFormatted && (
                    <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
                      {focusSummary.actualBreakFormatted} actual break
                    </Badge>
                  )}
                </div>
              </div>
            )}
            {missingMetrics.length > 0 && (
              <p className="text-[10px] text-muted-foreground leading-relaxed">
                {`Unavailable: ${missingMetrics.join(", ")}.`}
              </p>
            )}
          </div>
        )}

        {tasksSummary && (
          <div className="rounded-lg border border-border/60 bg-background/70 px-3 py-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                {`Unfinished tasks (${tasksSummary.totalMatching} total${
                  typeof tasksSummary.unfinishedTodayCount === "number"
                    ? ` · ${tasksSummary.unfinishedTodayCount} today`
                    : ""
                })`}
              </span>
              {tasksSummary.truncated && (
                <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
                  {`Showing ${tasksSummary.returnedCount} of ${tasksSummary.totalMatching}`}
                </Badge>
              )}
            </div>
            {taskItems.length === 0 ? (
              <p className="text-xs text-muted-foreground">No unfinished tasks.</p>
            ) : (
              <div className="space-y-2">
                {tasksToday.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-medium text-muted-foreground block">
                      Unfinished today
                    </span>
                    <ul className="space-y-1">{tasksToday.map(renderTaskRow)}</ul>
                  </div>
                )}
                {otherTasks.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-medium text-muted-foreground block">
                      Other unfinished tasks
                    </span>
                    <ul className="space-y-1">{otherTasks.map(renderTaskRow)}</ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {groundedFacts.length === 0 ? (
          !todaySummary?.headline &&
          !focusSummary?.headline &&
          !tasksSummary && (
            <p className="text-xs text-muted-foreground leading-relaxed">
              No specific Athena data records were cited for this answer.
            </p>
          )
        ) : (
          <ul className="space-y-1.5">
            {groundedFacts.map((fact) => {
              const formattedValue = formatGroundedFactValue(fact);
              const sourceLabel = getSourceLabel(fact.source);
              const windowLabel = formatTimeWindow(fact.timeWindow);
              return (
                <li
                  key={fact.id}
                  className="rounded-lg border border-border/60 bg-background/80 px-3 py-2 space-y-1"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-xs font-medium text-foreground leading-snug">
                      {fact.label}
                    </span>
                    <span className="text-xs font-semibold text-foreground tabular-nums text-right shrink-0 max-w-[55%]">
                      {formattedValue}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] text-muted-foreground">
                    <span>{sourceLabel}</span>
                    <span className="inline-flex items-center gap-1.5">
                      {windowLabel && <span className="tabular-nums">{windowLabel}</span>}
                      {fact.truncated && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
                          Partial
                        </Badge>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 2. AI interpretation — model-generated commentary (explicitly unverified) */}
      <section
        aria-label="AI interpretation"
        className="rounded-xl border border-border/70 bg-card px-3.5 py-3 space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
            AI interpretation
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Info className="h-3 w-3 shrink-0" />
            <span>AI-generated · not verified</span>
          </span>
        </div>
        <p className="text-xs sm:text-[13px] text-foreground leading-relaxed whitespace-pre-wrap">
          {summary}
        </p>
      </section>

      {/* 3. Recommendations — grounded in verified backend task records */}
      {suggestions.length > 0 && (
        <section
          aria-label="Recommendations"
          className="rounded-xl border border-border/70 bg-card px-3.5 py-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <Lightbulb className="h-3.5 w-3.5 text-primary shrink-0" />
              <h4 className="text-[11px] font-semibold text-foreground uppercase tracking-wide">
                Recommendations
              </h4>
            </div>
            <span className="text-[10px] text-muted-foreground">Suggestions only</span>
          </div>

          <ul className="space-y-2">
            {suggestions.map((suggestion, idx) => (
              <li
                key={`${suggestion.title}-${idx}`}
                className="rounded-lg border border-border/50 bg-secondary/25 px-3 py-2 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    {suggestion.title}
                  </span>
                  {suggestion.priority && (
                    <Badge
                      variant={PRIORITY_VARIANT[suggestion.priority] || "outline"}
                      className="h-4 px-1.5 text-[9px] capitalize shrink-0"
                    >
                      {suggestion.priority}
                    </Badge>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {suggestion.rationale}
                </p>
                {Array.isArray(suggestion.groundedTasks) &&
                  suggestion.groundedTasks.length > 0 && (
                    <ul className="space-y-1 pt-0.5">
                      {suggestion.groundedTasks.map((task) => {
                        const dateLabel = task.dueDate
                          ? `due ${task.dueDate}`
                          : task.plannedDate
                            ? `planned ${task.plannedDate}`
                            : null;
                        return (
                          <li
                            key={task.id}
                            className="flex flex-col gap-0.5 rounded-md border border-border/60 bg-background/80 px-2 py-1.5 text-[10px]"
                          >
                            <span className="inline-flex items-start gap-1.5 min-w-0 font-medium text-foreground">
                              <CheckSquare className="h-3 w-3 text-primary shrink-0 mt-0.5" />
                              <span className="min-w-0 break-words leading-snug">{task.title}</span>
                            </span>
                            <span className="pl-[18px] text-muted-foreground tabular-nums leading-snug">
                              {task.status} · {task.priority}
                              {dateLabel ? ` · ${dateLabel}` : ""}
                              {task.isOverdue === true ? (
                                <span className="text-warning font-medium"> · overdue</span>
                              ) : null}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

export default AskAthenaResponseCard;
