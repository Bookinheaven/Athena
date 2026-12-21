import React, { useMemo, useState, useRef, useEffect } from "react";
import {
  Clock,
  Play,
  Trash2,
  CheckCircle2,
  SkipForward,
  Target,
  GripVertical,
  Repeat,
} from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { START_HOUR, END_HOUR, TOTAL_MINUTES } from "../hooks/useTimelineData.js";
import { attachCompactDragPreview } from "../utils/dragPreview.js";

export const MIN_BLOCK_DURATION_MINUTES = 15;
export const MAX_BLOCK_DURATION_MINUTES = TOTAL_MINUTES;
export const SNAP_INTERVAL_MINUTES = 15;
const MIN_BLOCK_HEIGHT_PERCENT = (MIN_BLOCK_DURATION_MINUTES / TOTAL_MINUTES) * 100;

export function computeResizedBlockRange({
  startTime,
  endTime,
  direction,
  clientY,
  gridTop,
  gridHeight,
  minDurationMinutes = MIN_BLOCK_DURATION_MINUTES,
  maxDurationMinutes = MAX_BLOCK_DURATION_MINUTES,
  minBoundaryMinutes = START_HOUR * 60,
  maxBoundaryMinutes = END_HOUR * 60,
}) {
  const origStart = new Date(startTime);
  const origEnd = new Date(endTime);
  if (
    Number.isNaN(origStart.getTime()) ||
    Number.isNaN(origEnd.getTime()) ||
    !Number.isFinite(gridHeight) ||
    gridHeight <= 0
  ) {
    const fallbackDuration = Math.max(
      minDurationMinutes,
      Math.round((origEnd.getTime() - origStart.getTime()) / 60000) || 60
    );
    return {
      startTime: origStart,
      endTime: origEnd,
      durationMinutes: fallbackDuration,
    };
  }

  const dayBase = new Date(origStart);
  dayBase.setHours(0, 0, 0, 0);

  const dayStartMinutes = START_HOUR * 60;
  const dayEndMinutes = END_HOUR * 60;
  const origStartMins = Math.round((origStart.getTime() - dayBase.getTime()) / 60000);
  const origEndMins = Math.round((origEnd.getTime() - dayBase.getTime()) / 60000);

  const effectiveMinBoundary = Math.max(
    dayStartMinutes,
    Number.isFinite(minBoundaryMinutes)
      ? Math.min(origStartMins, minBoundaryMinutes)
      : dayStartMinutes
  );
  const effectiveMaxBoundary = Math.min(
    dayEndMinutes,
    Number.isFinite(maxBoundaryMinutes)
      ? Math.max(origEndMins, maxBoundaryMinutes)
      : dayEndMinutes
  );

  const offsetY = clientY - gridTop;
  const ratio = Math.max(0, Math.min(1, offsetY / gridHeight));
  const rawGridMinutes = Math.round(ratio * TOTAL_MINUTES);
  const snappedGridMinutes =
    Math.round(rawGridMinutes / SNAP_INTERVAL_MINUTES) * SNAP_INTERVAL_MINUTES;
  const targetMinutes = Math.max(
    effectiveMinBoundary,
    Math.min(effectiveMaxBoundary, dayStartMinutes + snappedGridMinutes)
  );

  let nextStartMins = origStartMins;
  let nextEndMins = origEndMins;

  if (direction === "bottom") {
    const minEnd = origStartMins + minDurationMinutes;
    const maxEnd = Math.min(effectiveMaxBoundary, origStartMins + maxDurationMinutes);
    nextEndMins = Math.max(minEnd, Math.min(maxEnd, targetMinutes));
  } else if (direction === "top") {
    const minStart = Math.max(effectiveMinBoundary, origEndMins - maxDurationMinutes);
    const maxStart = origEndMins - minDurationMinutes;
    nextStartMins = Math.max(minStart, Math.min(maxStart, targetMinutes));
  }

  const nextStart = new Date(dayBase.getTime() + nextStartMins * 60000);
  const nextEnd = new Date(dayBase.getTime() + nextEndMins * 60000);

  return {
    startTime: nextStart,
    endTime: nextEnd,
    durationMinutes: Math.max(minDurationMinutes, nextEndMins - nextStartMins),
  };
}

export default React.memo(function ScheduleBlockItem({
  block,
  column = 0,
  totalColumns = 1,
  minBoundaryMinutes = START_HOUR * 60,
  maxBoundaryMinutes = END_HOUR * 60,
  onStartFocus,
  onUpdateBlock,
  onDeleteBlock,
  onEditBlock,
}) {
  const [isResizing, setIsResizing] = useState(null); // 'top' | 'bottom' | null
  const [previewRange, setPreviewRange] = useState(null); // { startTime, endTime, durationMinutes } | null
  const activeResizeCleanupRef = useRef(null);
  const commitInFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      activeResizeCleanupRef.current?.();
      activeResizeCleanupRef.current = null;
    };
  }, []);

  const blockId = block._id || block.id;

  // Task or Routine details
  const isRoutine = Boolean(block.routineOccurrenceId || block.routineOccurrence);
  const routineOcc = block.routineOccurrence || {};
  const task = block.taskId || {};

  const title = isRoutine
    ? (routineOcc.snapshotTitle || routineOcc.titleSnapshot || routineOcc.title || "Routine")
    : ((typeof task === "object" ? task.title : null) || "Untitled Task");
  const goalTitle = isRoutine ? null : (task?.goal?.title || null);

  const isCompleted = block.status === "completed" || (isRoutine && routineOcc.status === "completed");
  const isSkipped = block.status === "skipped" || (isRoutine && routineOcc.status === "skipped");
  const isScheduled = block.status === "scheduled" && !isCompleted && !isSkipped;

  const totalSteps = routineOcc.totalSteps ?? (Array.isArray(routineOcc.steps) ? routineOcc.steps.length : null);
  const completedSteps = routineOcc.completedSteps ?? (Array.isArray(routineOcc.steps) ? routineOcc.steps.filter((s) => s.status === "completed").length : 0);
  const hasStepProgress = isRoutine && totalSteps != null && totalSteps > 0;

  const effectiveStartTime = previewRange?.startTime ?? block.startTime;
  const effectiveEndTime = previewRange?.endTime ?? block.endTime;
  const effectiveDurationMinutes = previewRange?.durationMinutes ?? block.durationMinutes;

  // Position calculation (driven by local preview during resize)
  const { topPercent, heightPercent, timeLabel, resolvedDuration } = useMemo(() => {
    const start = new Date(effectiveStartTime);
    const end = new Date(effectiveEndTime);

    const startMinutes = start.getHours() * 60 + start.getMinutes() - START_HOUR * 60;
    const duration =
      effectiveDurationMinutes ||
      Math.max(MIN_BLOCK_DURATION_MINUTES, Math.round((end - start) / (1000 * 60)));

    const top = Math.max(0, Math.min(100, (startMinutes / TOTAL_MINUTES) * 100));
    // Match exact 15m grid proportion so back-to-back 15m blocks sit flush without overlap
    const rawHeight = (duration / TOTAL_MINUTES) * 100;
    const height = Math.max(
      MIN_BLOCK_HEIGHT_PERCENT,
      Math.min(100 - top, rawHeight)
    );

    const formatTime = (d) =>
      d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });

    return {
      topPercent: top,
      heightPercent: height,
      timeLabel: `${formatTime(start)} – ${formatTime(end)}`,
      resolvedDuration: duration,
    };
  }, [effectiveStartTime, effectiveEndTime, effectiveDurationMinutes]);

  // Overlap positioning
  const leftPercent = (column / totalColumns) * 100;
  const widthPercent = (1 / totalColumns) * 100;

  // Density tiers: <45m compact 1-line, 45–74m medium 2-line, >=75m spacious 3-line
  const isCompact = (resolvedDuration || 60) < 45;
  const isSpacious = (resolvedDuration || 60) >= 75;

  // Drag start handler for moving existing block
  const handleDragStart = (e) => {
    if (!isScheduled || isResizing) return;
    e.dataTransfer.setData(
      "application/json",
      JSON.stringify({
        type: "move_block",
        blockId,
        durationMinutes: block.durationMinutes,
      })
    );
    e.dataTransfer.effectAllowed = "move";
    attachCompactDragPreview(e, {
      title,
      subtitle: `${resolvedDuration || block.durationMinutes || 60}m${timeLabel ? ` · ${timeLabel}` : ""}`,
      accent: isRoutine ? "routine" : "primary",
    });
  };

  // Resize handler using Pointer Events with local preview and single commit on completion
  const handleResizeStart = (e, direction) => {
    e.stopPropagation();
    e.preventDefault();
    if (!isScheduled || commitInFlightRef.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    const gridContainer = e.currentTarget.closest(".timeline-grid-container");
    if (!gridContainer) return;

    const gridRect = gridContainer.getBoundingClientRect();
    if (!gridRect || gridRect.height <= 0) return;

    activeResizeCleanupRef.current?.();

    const origStartMs = new Date(block.startTime).getTime();
    const origEndMs = new Date(block.endTime).getTime();
    const pointerId = e.pointerId;
    let settled = false;
    let latestPreview = null;

    setIsResizing(direction);

    const isMatchingPointer = (ev) =>
      pointerId == null || ev?.pointerId == null || ev.pointerId === pointerId;

    const cleanupListeners = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("keydown", handleKeyDown);
      activeResizeCleanupRef.current = null;
    };

    const cancelResize = () => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      if (isMountedRef.current) {
        setIsResizing(null);
        setPreviewRange(null);
      }
    };

    const handlePointerMove = (moveEvent) => {
      if (settled || !isMatchingPointer(moveEvent)) return;
      const next = computeResizedBlockRange({
        startTime: block.startTime,
        endTime: block.endTime,
        direction,
        clientY: moveEvent.clientY,
        gridTop: gridRect.top,
        gridHeight: gridRect.height,
        minBoundaryMinutes,
        maxBoundaryMinutes,
      });
      latestPreview = next;
      if (isMountedRef.current) {
        setPreviewRange(next);
      }
    };

    const handlePointerUp = async (upEvent) => {
      if (settled || !isMatchingPointer(upEvent)) return;
      settled = true;
      cleanupListeners();
      if (isMountedRef.current) {
        setIsResizing(null);
      }

      const changed =
        latestPreview &&
        (latestPreview.startTime.getTime() !== origStartMs ||
          latestPreview.endTime.getTime() !== origEndMs);

      if (!changed || commitInFlightRef.current || typeof onUpdateBlock !== "function") {
        if (isMountedRef.current) setPreviewRange(null);
        return;
      }

      commitInFlightRef.current = true;
      const payload = {
        ...(direction === "top"
          ? { startTime: latestPreview.startTime }
          : { endTime: latestPreview.endTime }),
        durationMinutes: latestPreview.durationMinutes,
      };

      try {
        await onUpdateBlock(blockId, payload);
      } catch {
        // Parent handler or local rollback restores persisted block props below
      } finally {
        commitInFlightRef.current = false;
        if (isMountedRef.current) {
          setPreviewRange(null);
        }
      }
    };

    const handlePointerCancel = (cancelEvent) => {
      if (!isMatchingPointer(cancelEvent)) return;
      cancelResize();
    };

    const handleKeyDown = (keyEvent) => {
      if (keyEvent.key === "Escape") {
        cancelResize();
      }
    };

    activeResizeCleanupRef.current = cancelResize;
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("keydown", handleKeyDown);
  };

  const showTopResizeHandle = isScheduled && (!isCompact || isResizing === "top");
  const showBottomResizeHandle = isScheduled;
  const blockStatus = isCompleted ? "completed" : isSkipped ? "skipped" : "scheduled";

  return (
    <div
      draggable={isScheduled && !isResizing}
      onDragStart={handleDragStart}
      onClick={(e) => e.stopPropagation()}
      aria-label={`${title}, ${timeLabel}, ${blockStatus}`}
      data-status={blockStatus}
      style={{
        top: `${topPercent}%`,
        height: `${heightPercent}%`,
        left: `calc(${leftPercent}% + 6px)`,
        width: `calc(${widthPercent}% - 12px)`,
      }}
      className={`absolute z-10 hover:z-25 rounded-xl ${
        isResizing ? "transition-none z-30 ring-2 ring-ring/50" : "transition-colors"
      } group flex flex-col overflow-hidden select-none border ${
        isCompact ? "justify-center py-0.5 px-2.5" : "justify-start py-1.5 px-3 gap-0.5"
      } ${
        isScheduled
          ? isRoutine
            ? "bg-card hover:bg-secondary border-border hover:border-info/60 border-l-[3px] border-l-info text-card-foreground shadow-2xs cursor-grab active:cursor-grabbing"
            : "bg-card hover:bg-secondary border-border hover:border-primary/60 border-l-[3px] border-l-primary text-card-foreground shadow-2xs cursor-grab active:cursor-grabbing"
          : isCompleted
          ? "bg-card border-border/80 border-l-[3px] border-l-success/70 text-muted-foreground"
          : "bg-card border-dashed border-border border-l-[3px] border-l-warning/70 text-muted-foreground opacity-90"
      }`}
      data-testid={isRoutine ? `routine-block-${blockId}` : `task-block-${blockId}`}
    >
      {/* Top resize handle */}
      {showTopResizeHandle && (
        <div
          data-testid="resize-top-handle"
          onPointerDown={(e) => handleResizeStart(e, "top")}
          className="absolute top-0 left-0 right-0 h-2 cursor-ns-resize touch-none hover:bg-primary/30 z-20"
          title="Resize start time"
          aria-label="Resize start time"
        />
      )}

      {isCompact ? (
        /* Compact single-row layout for blocks under 45m: prevents text trimming and height clipping */
        <div className="flex items-center justify-between gap-1.5 min-w-0 w-full">
          <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
            {isScheduled && (
              <GripVertical className="w-3 h-3 text-muted-foreground/60 opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition-opacity shrink-0" />
            )}
            {isCompleted && (
              <CheckCircle2 className="w-3 h-3 text-success shrink-0" />
            )}
            {isSkipped && (
              <SkipForward className="w-3 h-3 text-warning shrink-0" />
            )}
            <span
              className={`text-[11px] sm:text-xs font-semibold leading-none truncate ${
                isCompleted
                  ? "line-through text-muted-foreground"
                  : isSkipped
                  ? "line-through decoration-dashed text-muted-foreground"
                  : "text-foreground"
              }`}
              title={title}
            >
              {title}
            </span>
            {isSkipped && (
              <span
                data-testid="block-status-skipped"
                className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.2 rounded bg-warning/15 text-warning border border-warning/25 shrink-0"
              >
                Skipped
              </span>
            )}
            {isRoutine && (
              <span
                data-testid="routine-indicator"
                className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.2 rounded bg-info/15 text-info border border-info/25 shrink-0"
                title="Routine"
              >
                <Repeat className="w-2.5 h-2.5" />
                <span>Routine</span>
              </span>
            )}
            {isRoutine && hasStepProgress && (
              <span
                data-testid="routine-step-progress"
                className="text-[9px] text-muted-foreground truncate shrink-0 hidden sm:inline"
                title={`${completedSteps} of ${totalSteps} steps completed`}
              >
                {completedSteps} of {totalSteps} steps completed
              </span>
            )}
            <span className="text-[10px] font-mono text-muted-foreground shrink-0 tabular-nums">
              {resolvedDuration}m
            </span>
          </div>

          {/* Action buttons (touch-visible, hover-revealed on pointer devices) */}
          <div className="flex items-center gap-1 shrink-0 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
            {isScheduled && (
              <>
                <Button
                  size="icon"
                  variant="secondary"
                  onClick={(e) => {
                    e.stopPropagation();
                    onStartFocus(block);
                  }}
                  className="h-4.5 w-4.5 rounded bg-primary text-primary-foreground hover:bg-primary/90"
                  title="Start Focus Session"
                >
                  <Play className="w-2 h-2 fill-current" />
                </Button>
                {onEditBlock && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditBlock(block);
                    }}
                    className="p-0.5 rounded text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors"
                    title="Reschedule block"
                    aria-label="Reschedule block"
                  >
                    <Clock className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateBlock(block._id || block.id, { status: "completed" });
                  }}
                  className="p-0.5 rounded text-muted-foreground hover:text-success hover:bg-success/10 transition-colors"
                  title="Mark completed"
                >
                  <CheckCircle2 className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onUpdateBlock(block._id || block.id, { status: "skipped" });
                  }}
                  className="p-0.5 rounded text-muted-foreground hover:text-warning hover:bg-warning/10 transition-colors"
                  title="Mark skipped"
                >
                  <SkipForward className="w-3 h-3" />
                </button>
              </>
            )}
            <Button
              size="icon"
              variant="ghost"
              onClick={(e) => {
                e.stopPropagation();
                onDeleteBlock(block._id || block.id);
              }}
              className="h-4.5 w-4.5 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
              title="Remove from schedule"
            >
              <Trash2 className="w-2.5 h-2.5" />
            </Button>
          </div>
        </div>
      ) : (
        /* Multi-row layout for larger blocks (>= 45m) */
        <>
          {/* Header row: Time label and action buttons */}
          <div className="flex items-center justify-between gap-1.5 min-w-0 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
              {isScheduled && (
                <GripVertical className="w-3 h-3 text-muted-foreground/60 opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition-opacity shrink-0" />
              )}
              {isCompleted && (
                <CheckCircle2 className="w-3.5 h-3.5 text-success shrink-0" />
              )}
              {isSkipped && (
                <SkipForward className="w-3.5 h-3.5 text-warning shrink-0" />
              )}
              <span className="text-[11px] font-mono font-medium text-muted-foreground truncate">
                {timeLabel}
              </span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-md bg-secondary text-foreground font-semibold shrink-0 tabular-nums">
                {resolvedDuration}m
              </span>
              {isSkipped && (
                <span
                  data-testid="block-status-skipped"
                  className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.2 rounded bg-warning/15 text-warning border border-warning/25 shrink-0"
                >
                  Skipped
                </span>
              )}
              {isRoutine && (
                <span
                  data-testid="routine-indicator"
                  className="inline-flex items-center gap-0.5 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.2 rounded bg-info/15 text-info border border-info/25 shrink-0"
                  title="Routine"
                >
                  <Repeat className="w-2.5 h-2.5" />
                  <span>Routine</span>
                </span>
              )}
            </div>

            {/* Action icons (touch-visible, hover-revealed on pointer devices) */}
            <div className="flex items-center gap-1 shrink-0 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              {isScheduled && (
                <>
                  <Button
                    size="icon"
                    variant="secondary"
                    onClick={(e) => {
                      e.stopPropagation();
                      onStartFocus(block);
                    }}
                    className="h-5 w-5 rounded-md bg-primary text-primary-foreground hover:bg-primary/90 shadow-2xs"
                    title="Start Focus Session"
                  >
                    <Play className="w-2.5 h-2.5 fill-current" />
                  </Button>
                  {onEditBlock && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditBlock(block);
                      }}
                      className="p-1 rounded text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors"
                      title="Reschedule block"
                      aria-label="Reschedule block"
                    >
                      <Clock className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateBlock(block._id || block.id, { status: "completed" });
                    }}
                    className="p-1 rounded text-muted-foreground hover:text-success hover:bg-success/10 transition-colors"
                    title="Mark completed"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateBlock(block._id || block.id, { status: "skipped" });
                    }}
                    className="p-1 rounded text-muted-foreground hover:text-warning hover:bg-warning/10 transition-colors"
                    title="Mark skipped"
                  >
                    <SkipForward className="w-3.5 h-3.5" />
                  </button>
                </>
              )}

              <Button
                size="icon"
                variant="ghost"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteBlock(block._id || block.id);
                }}
                className="h-5 w-5 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                title="Remove from schedule"
              >
                <Trash2 className="w-3 h-3" />
              </Button>
            </div>
          </div>

          {/* Title, Context, and Progress */}
          <div className="min-w-0 flex-1 flex flex-col justify-center">
            <p
              className={`text-xs font-semibold leading-tight truncate ${
                isCompleted
                  ? "line-through text-muted-foreground"
                  : isSkipped
                  ? "line-through decoration-dashed text-muted-foreground"
                  : "text-foreground"
              }`}
              title={title}
            >
              {title}
            </p>

            {isSpacious && isRoutine && hasStepProgress && (
              <div
                data-testid="routine-step-progress"
                className="flex items-center gap-1.5 mt-0.5 text-[10px] text-muted-foreground truncate"
              >
                <span>{completedSteps} of {totalSteps} steps completed</span>
              </div>
            )}

            {isSpacious && goalTitle && (
              <div className="flex items-center gap-1 mt-0.5 text-[10px] text-muted-foreground truncate">
                <Target className="w-2.5 h-2.5 shrink-0" />
                <span className="truncate">{goalTitle}</span>
              </div>
            )}
          </div>
        </>
      )}

      {/* Bottom resize handle (available even on <45m compact blocks without inflating visual height) */}
      {showBottomResizeHandle && (
        <div
          data-testid="resize-bottom-handle"
          onPointerDown={(e) => handleResizeStart(e, "bottom")}
          className={`group/resize absolute bottom-0 left-0 right-0 cursor-ns-resize touch-none hover:bg-primary/30 z-20 flex items-end justify-center ${
            isCompact ? "h-1.5" : "h-2"
          }`}
          title="Resize end time"
          aria-label="Resize end time"
        >
          {isCompact && (
            <span className="w-5 h-0.5 rounded-full bg-border/80 group-hover/resize:bg-primary [@media(hover:none)]:bg-primary/50 pointer-events-none" />
          )}
        </div>
      )}
    </div>
  );
});
