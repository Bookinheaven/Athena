import React, { useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight, Loader2, RotateCcw } from "lucide-react";
import {
  formatDuration,
  formatTimeOnly,
  formatTimeRange,
} from "../utils/dateUtils.js";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "./EmptyState.jsx";


const STATUS_COLOR = {
  active: "text-success font-semibold",
  completed: "text-muted-foreground",
  partial: "text-warning",
  abandoned: "text-destructive",
  skipped: "text-muted-foreground/60",
};

const STATUS_LABEL = {
  active: "In Progress",
  completed: "Completed",
  partial: "Partial",
  abandoned: "Abandoned",
  skipped: "Skipped",
};

const OUTCOME_COLOR = {
  active: "text-success",
  completed: "text-success",
  partial: "text-warning",
  abandoned: "text-destructive",
  skipped: "text-muted-foreground",
};

function SessionExpandedDetail({ session, detailId }) {
  const snapshot = session.scheduleSnapshot;
  const actualDuration = formatDuration(session.duration || 0);
  const plannedDuration = session.plannedDuration
    ? `${Math.round(session.plannedDuration / 60)}m`
    : snapshot?.plannedDurationMinutes || snapshot?.durationMinutes
      ? `${snapshot.plannedDurationMinutes || snapshot.durationMinutes}m`
      : null;
  const outcome = session.completionType || session.status || "completed";
  const outcomeLabel = STATUS_LABEL[outcome] ?? outcome;
  const outcomeColor = OUTCOME_COLOR[outcome] ?? "text-muted-foreground";
  const focusSegs = session.sessionStats?.focusSegmentsCompleted ?? 0;
  const breakSegs = session.sessionStats?.breakSegmentsCompleted ?? 0;

  // Pause metrics & individual pause events
  const pauseEvents = Array.isArray(session.pauseEvents) ? session.pauseEvents : [];
  const rawStatPauseCount = session.sessionStats?.pauseCount;
  const rawInterruptions = session.sessionStats?.interruptions;
  const rawLegacyPauses = session.pauses;
  const pauseCount =
    rawStatPauseCount != null
      ? Number(rawStatPauseCount)
      : pauseEvents.length > 0
      ? pauseEvents.length
      : rawInterruptions != null
      ? Number(rawInterruptions)
      : rawLegacyPauses != null
      ? Number(rawLegacyPauses)
      : 0;
  const rawTotalPauseSec = session.sessionStats?.totalPauseDuration;
  const computedPauseEventSec =
    pauseEvents.length > 0
      ? pauseEvents.reduce((acc, p) => {
          const sec = Number(p?.duration);
          return Number.isFinite(sec) && sec > 0 ? acc + sec : acc;
        }, 0)
      : 0;
  const totalPauseSeconds =
    rawTotalPauseSec != null && Number.isFinite(Number(rawTotalPauseSec)) && Number(rawTotalPauseSec) > 0
      ? Number(rawTotalPauseSec)
      : computedPauseEventSec > 0
      ? computedPauseEventSec
      : null;

  // Multi-task & legacy todos merge without duplicate entries
  const sessionTasks = Array.isArray(session.tasks) ? session.tasks : [];
  const sessionTodos = Array.isArray(session.todos) ? session.todos : [];
  const seenTaskIds = new Set();
  const linkedTasks = [];
  for (const t of sessionTasks) {
    if (!t) continue;
    const tid = t.taskId || t._id || t.id;
    const normId = tid ? String(tid).trim() : null;
    if (normId) seenTaskIds.add(normId);
    const rawAlloc = t.allocatedFocusSeconds;
    const allocatedSeconds =
      rawAlloc != null && Number.isFinite(Number(rawAlloc)) && Number(rawAlloc) > 0
        ? Number(rawAlloc)
        : null;
    linkedTasks.push({
      key: normId || `task-${linkedTasks.length}`,
      title: t.snapshotTitle || t.title || "Untitled Task",
      priority: t.snapshotPriority || t.priority || null,
      allocatedFocusSeconds: allocatedSeconds,
    });
  }
  for (const td of sessionTodos) {
    if (!td) continue;
    const tid = td.taskId || td.id || td._id;
    const normId = tid ? String(tid).trim() : null;
    if (normId && seenTaskIds.has(normId)) continue;
    if (normId) seenTaskIds.add(normId);
    const rawAlloc = td.allocatedFocusSeconds;
    const allocatedSeconds =
      rawAlloc != null && Number.isFinite(Number(rawAlloc)) && Number(rawAlloc) > 0
        ? Number(rawAlloc)
        : null;
    linkedTasks.push({
      key: normId || `todo-${linkedTasks.length}`,
      title: td.title || td.snapshotTitle || "Untitled Task",
      priority: td.snapshotPriority || td.priority || null,
      allocatedFocusSeconds: allocatedSeconds,
    });
  }

  const scheduleWindow = snapshot?.startTime
    ? formatTimeRange(snapshot.startTime, snapshot.endTime)
    : null;

  // Reflection & distraction fields preserved distinctly when non-empty & non-identical
  const fb = session.sessionFeedback || session.feedback;
  const focusScore = fb?.focus ?? fb?.focusRating ?? null;
  const moodScore = fb?.mood ?? fb?.moodRating ?? null;
  const distractionText =
    typeof fb?.distractions === "string" ? fb.distractions.trim() : "";
  const rawDistractionNotes = fb?.distractionsNotes ?? fb?.distractionNotes;
  const distractionNotesText =
    typeof rawDistractionNotes === "string" ? rawDistractionNotes.trim() : "";
  const generalNotesText =
    typeof fb?.notes === "string" ? fb.notes.trim() : "";

  const reflectionNotes = [];
  if (distractionText) {
    reflectionNotes.push({ label: "Distractions", text: distractionText });
  }
  if (distractionNotesText && distractionNotesText !== distractionText) {
    reflectionNotes.push({ label: "Distraction notes", text: distractionNotesText });
  }
  if (
    generalNotesText &&
    generalNotesText !== distractionText &&
    generalNotesText !== distractionNotesText
  ) {
    reflectionNotes.push({ label: "Notes", text: generalNotesText });
  }

  const hasReflection = Boolean(
    (focusScore != null && Number(focusScore) > 0) ||
      (moodScore != null && Number(moodScore) > 0) ||
      reflectionNotes.length > 0
  );

  const sessionKey = session._id || session.id;
  return (
    <div
      id={detailId}
      data-testid={`session-detail-${sessionKey}`}
      className="mx-0 mb-1.5 rounded-b-lg border border-t-0 border-border/50 bg-muted/20 px-4 py-3 text-xs space-y-3"
    >
      {/* Session Performance Breakdown */}
      <div className="space-y-1.5">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
          Session Breakdown
        </p>
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <div className="flex items-center gap-1.5 bg-background/70 border border-border/50 rounded-md px-2.5 py-1">
            <span className="text-muted-foreground text-[11px]">Duration:</span>
            <span className="font-semibold text-foreground font-mono tabular-nums">
              {actualDuration}
            </span>
            {plannedDuration && (
              <span className="text-muted-foreground/70 text-[11px]">
                ({plannedDuration} planned)
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 bg-background/70 border border-border/50 rounded-md px-2.5 py-1">
            <span className="text-muted-foreground text-[11px]">Outcome:</span>
            <span className={`font-medium capitalize ${outcomeColor}`}>
              {outcomeLabel}
            </span>
          </div>

          {focusSegs > 0 && (
            <div className="flex items-center gap-1.5 bg-background/70 border border-border/50 rounded-md px-2.5 py-1">
              <span className="text-muted-foreground text-[11px]">Focus:</span>
              <span className="font-semibold text-foreground tabular-nums">
                {focusSegs} {focusSegs === 1 ? "segment" : "segments"}
              </span>
            </div>
          )}

          {breakSegs > 0 && (
            <div className="flex items-center gap-1.5 bg-background/70 border border-border/50 rounded-md px-2.5 py-1">
              <span className="text-muted-foreground text-[11px]">Breaks:</span>
              <span className="font-semibold text-foreground tabular-nums">
                {breakSegs} {breakSegs === 1 ? "segment" : "segments"}
              </span>
            </div>
          )}

          {(pauseCount > 0 || totalPauseSeconds !== null) && (
            <div className="flex items-center gap-1.5 bg-warning/10 border border-warning/25 text-warning rounded-md px-2.5 py-1">
              <span className="text-[11px]">Pauses:</span>
              <span className="font-semibold tabular-nums">
                {pauseCount}
                {totalPauseSeconds !== null ? ` (${formatDuration(totalPauseSeconds)})` : ""}
              </span>
            </div>
          )}

          {scheduleWindow && (
            <div className="flex items-center gap-1.5 bg-background/70 border border-border/50 rounded-md px-2.5 py-1">
              <span className="text-muted-foreground text-[11px]">Scheduled:</span>
              <span className="font-medium text-foreground">{scheduleWindow}</span>
            </div>
          )}

          {session.routineTitle && (
            <div className="flex items-center gap-1.5 bg-primary/5 border border-primary/20 text-primary rounded-md px-2.5 py-1">
              <span className="text-[11px]">Routine:</span>
              <span className="font-medium">
                {session.routineTitle}
                {session.routineStepTitle && ` · ${session.routineStepTitle}`}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Linked Tasks & Allocated Focus */}
      {linkedTasks.length > 0 && (
        <div
          data-testid={`session-tasks-${sessionKey}`}
          className="border-t border-border/40 pt-2.5 space-y-1.5"
        >
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
            Tasks
          </p>
          <ul className="space-y-1">
            {linkedTasks.map((t) => (
              <li
                key={t.key}
                className="flex items-center justify-between gap-3 bg-background/60 border border-border/40 rounded-md px-2.5 py-1.5"
              >
                <span className="text-foreground font-medium truncate">{t.title}</span>
                {t.allocatedFocusSeconds !== null && (
                  <span className="text-[11px] font-mono text-muted-foreground shrink-0 tabular-nums">
                    {formatDuration(t.allocatedFocusSeconds)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Pause Events Log */}
      {pauseEvents.length > 0 && (
        <div
          data-testid={`session-pauses-${sessionKey}`}
          className="border-t border-border/40 pt-2.5 space-y-1.5"
        >
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
            Pause Log
          </p>
          <ul className="space-y-1">
            {pauseEvents.map((evt, idx) => {
              const evtKey = evt.id || evt.clientPauseId || `pause-${idx}`;
              const reason = typeof evt.reason === "string" ? evt.reason.trim() : "";
              const evtDur =
                evt.duration != null && Number.isFinite(Number(evt.duration)) && Number(evt.duration) > 0
                  ? formatDuration(Number(evt.duration))
                  : null;
              const startLabel = evt.startTime ? formatTimeOnly(evt.startTime) : "";
              const endLabel = evt.endTime ? formatTimeOnly(evt.endTime) : "";
              const timeLabel =
                startLabel && endLabel ? `${startLabel} – ${endLabel}` : startLabel || "";

              return (
                <li
                  key={evtKey}
                  className="flex flex-wrap items-center justify-between gap-2 bg-background/60 border border-border/40 rounded-md px-2.5 py-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    {reason && <span className="text-foreground font-medium">{reason}</span>}
                    {timeLabel && (
                      <span className="text-[11px] text-muted-foreground tabular-nums">
                        {timeLabel}
                      </span>
                    )}
                    {!reason && !timeLabel && (
                      <span className="text-muted-foreground">Pause #{idx + 1}</span>
                    )}
                  </div>
                  {evtDur && (
                    <span className="text-[11px] font-mono text-muted-foreground shrink-0 tabular-nums">
                      {evtDur}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Reflection & Notes */}
      {hasReflection && (
        <div className="border-t border-border/40 pt-2.5 space-y-1.5">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
            Reflection
          </p>
          {((focusScore != null && Number(focusScore) > 0) ||
            (moodScore != null && Number(moodScore) > 0)) && (
            <div className="flex flex-wrap items-center gap-3">
              {focusScore != null && Number(focusScore) > 0 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">Focus quality:</span>
                  <span className="font-semibold text-foreground">{focusScore} / 5</span>
                </div>
              )}
              {moodScore != null && Number(moodScore) > 0 && (
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-muted-foreground">Mood:</span>
                  <span className="font-semibold text-foreground">{moodScore} / 5</span>
                </div>
              )}
            </div>
          )}
          {reflectionNotes.map((entry) => (
            <div key={entry.label} className="space-y-0.5 mt-1">
              <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">
                {entry.label}
              </span>
              <blockquote className="text-xs text-foreground/85 bg-background/70 border-l-2 border-primary/60 rounded-r-md p-2.5 italic leading-relaxed">
                {entry.text}
              </blockquote>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const SessionHistoryList = React.memo(function SessionHistoryList({
  sessions = [],
  pagination = {},
  isLoading = false,
  isRefreshing = false,
  error = null,
  refreshError = null,
  onRetry,
  onPageChange,
  hasActiveFilter = false,
  activeFilterLabel = "",
  onResetFilters,
  emptyStateType = "default",
}) {
  const [expandedId, setExpandedId] = useState(null);

  const handleRowClick = (sessionId) => {
    setExpandedId((prev) => (prev === sessionId ? null : sessionId));
  };

  if (isLoading) {
    return (
      <div className="space-y-px">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-10 bg-muted/20 rounded motion-safe:animate-pulse" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div
        role="alert"
        data-testid="sessions-error-state"
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-destructive/30 bg-destructive/5 text-xs"
      >
        <div className="flex items-start gap-2.5 min-w-0">
          <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-semibold text-foreground">Couldn't load focus sessions</p>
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

  if (!sessions.length) {
    if (hasActiveFilter) {
      const outcomeDesc = activeFilterLabel
        ? `${activeFilterLabel.toLowerCase()} `
        : "";
      return (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-dashed border-border/70 bg-muted/20">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              No {outcomeDesc}sessions match this filter
            </p>
            <p className="text-xs text-muted-foreground">
              Reset the outcome filter to view all focus sessions for this date.
            </p>
          </div>
          {onResetFilters && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onResetFilters}
              className="rounded-lg text-xs shrink-0"
            >
              Reset filter
            </Button>
          )}
        </div>
      );
    }

    if (emptyStateType === "plan_no_sessions") {
      return <EmptyState type="plan_no_sessions" />;
    }

    return (
      <p className="text-sm text-muted-foreground py-2">
        No focus sessions recorded for this day.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {refreshError && (
        <div
          role="status"
          data-testid="sessions-refresh-error"
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-warning/30 bg-warning/10 text-xs text-foreground"
        >
          <span>Couldn't refresh focus sessions — showing cached data ({refreshError}).</span>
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

      <div
        aria-busy={isRefreshing}
        className={`space-y-0 motion-safe:transition-opacity ${isRefreshing ? "opacity-65 pointer-events-none" : ""}`}
      >
        <div>
          {sessions.map((session) => {
            const sessionKey = session._id || session.id;
            const snapshot = session.scheduleSnapshot;
            const firstHydratedTaskTitle =
              session.tasks?.[0]?.snapshotTitle ||
              (Array.isArray(session.tasks)
                ? session.tasks.find((t) => t?.snapshotTitle)?.snapshotTitle
                : null);
            const rawTitle =
              session.title ||
              firstHydratedTaskTitle ||
              session.routineTitle ||
              snapshot?.taskTitle ||
              "Untitled Session";
            const title =
              rawTitle.replace(/^Focus Session:\s*/i, "").trim() || rawTitle;
            const isScheduledBlock = Boolean(
              snapshot?.scheduleBlockId || snapshot?.blockId || session.scheduleBlockId
            );
            const completionType =
              session.completionType || session.status || "completed";
            const duration = formatDuration(session.duration || 0);
            const startedAt = formatTimeOnly(
              session.startedAt || session.startTime || session.createdAt
            );
            const focusSegs =
              session.sessionStats?.focusSegmentsCompleted ?? 0;
            const pauses =
              session.sessionStats?.interruptions ?? session.pauses ?? 0;
            const statusLabel = STATUS_LABEL[completionType] ?? completionType;
            const statusColor =
              STATUS_COLOR[completionType] ?? "text-muted-foreground";

            const windowPart = snapshot?.startTime
              ? formatTimeRange(snapshot.startTime, snapshot.endTime)
              : null;
            // Prefer scheduled time range if available; otherwise show start time
            const timePart = windowPart || startedAt;

            const segsPart = `${focusSegs} focus ${
              focusSegs === 1 ? "segment" : "segments"
            }`;
            const pausesPart =
              pauses > 0
                ? `${pauses} ${pauses === 1 ? "pause" : "pauses"}`
                : null;

            const isExpanded = expandedId === sessionKey;
            const detailId = `session-detail-${sessionKey}`;

            return (
              <div key={sessionKey}>
                {/* Collapsed row */}
                <button
                  type="button"
                  data-testid={`session-item-${sessionKey}`}
                  aria-expanded={isExpanded}
                  aria-controls={detailId}
                  onClick={() => handleRowClick(sessionKey)}
                  className={[
                    "w-full text-left flex items-start justify-between gap-4 py-2 cursor-pointer group motion-safe:transition-colors",
                    "rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                    "border-b hover:-mx-2 hover:px-2 hover:rounded hover:bg-muted/20",
                    isExpanded
                      ? "border-border/60 rounded-t-lg bg-muted/10 -mx-2 px-2 border-b-0"
                      : "border-border/40 last:border-0",
                  ].join(" ")}
                >
                  {/* Left */}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground truncate group-hover:text-primary motion-safe:transition-colors">
                        {title}
                      </span>
                      {isScheduledBlock && (
                        <Badge
                          data-testid={`session-scheduled-badge-${sessionKey}`}
                          variant="secondary"
                          className="text-[10px] text-primary/80 font-medium h-4 px-1.5"
                        >
                          scheduled
                        </Badge>
                      )}
                      {session.routineOccurrenceId && (
                        <Badge variant="outline" className="text-[10px] text-warning font-medium h-4 px-1.5 border-warning/30">
                          routine
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground/75 mt-0.5">
                      {timePart && `${timePart} · `}
                      <span className={statusColor}>{statusLabel}</span>
                      {" · "}
                      {segsPart}
                      {pausesPart && ` · ${pausesPart}`}
                    </p>
                  </div>

                  {/* Right: duration */}
                  <span className="text-sm font-semibold font-mono text-foreground shrink-0 tabular-nums pt-px">
                    {duration}
                  </span>
                </button>

                {/* Inline expansion */}
                {isExpanded && <SessionExpandedDetail session={session} detailId={detailId} />}
              </div>
            );
          })}
        </div>

        {/* Pagination */}
        {pagination?.totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 text-xs text-muted-foreground border-t border-border/40 mt-1.5">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <span>
                {pagination.page} / {pagination.totalPages} · {pagination.total}{" "}
                sessions
              </span>
              {isRefreshing && (
                <Loader2
                  className="w-3 h-3 motion-safe:animate-spin text-primary shrink-0"
                  aria-hidden="true"
                />
              )}
            </span>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                aria-label="Previous sessions page"
                disabled={!pagination.hasPrevPage || isRefreshing}
                onClick={() => onPageChange?.(pagination.page - 1)}
                className="size-7"
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon-xs"
                aria-label="Next sessions page"
                disabled={!pagination.hasNextPage || isRefreshing}
                onClick={() => onPageChange?.(pagination.page + 1)}
                className="size-7"
              >
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
