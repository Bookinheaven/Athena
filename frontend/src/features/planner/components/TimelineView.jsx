import { useState, useCallback, useMemo } from "react";
import toast from "react-hot-toast";
import { usePlannerStore } from "../../../stores/plannerStore.js";
import { useTimelineData, START_HOUR, END_HOUR } from "../hooks/useTimelineData.js";
import {
  buildExcludedDecomposedParentIds,
  isActionableTimelineBacklogTask,
} from "../utils/taskHierarchy.js";
import TimelineHeader from "./TimelineHeader.jsx";
import TimelineGrid from "./TimelineGrid.jsx";
import UnscheduledTasks from "./UnscheduledTasks.jsx";
import { Skeleton } from "@/components/ui/skeleton.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.jsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.jsx";
import { RotateCcw, ListPlus, Calendar, AlertCircle, X, Clock, Plus } from "lucide-react";

const SLOT_DURATION_OPTIONS = [15, 30, 45, 60, 90, 120];

export function formatMinutesAsTimeInput(totalMinutes) {
  const clamped = Math.max(START_HOUR * 60, Math.min(END_HOUR * 60 - 15, totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function getDefaultSlotDuration(snappedMinutes, preferredMinutes = 60) {
  const clampedStart = Math.max(
    START_HOUR * 60,
    Math.min(END_HOUR * 60 - 15, Number(snappedMinutes) || START_HOUR * 60)
  );
  const remainingMinutes = END_HOUR * 60 - clampedStart;
  const target = Math.min(preferredMinutes, remainingMinutes);
  const fitting = [...SLOT_DURATION_OPTIONS].reverse().find((dur) => dur <= target);
  return fitting || 15;
}

export function findNextAvailableSlot({ selectedDate, durationMinutes = 60, blocks = [] }) {
  if (!selectedDate) return null;
  const safeDuration = Math.max(15, Math.min((END_HOUR - START_HOUR) * 60, Number(durationMinutes) || 60));
  const maxStartMinutes = END_HOUR * 60 - safeDuration;
  const [year, month, day] = selectedDate.split("-").map(Number);

  const candidates = [];
  for (let m = Math.max(START_HOUR * 60, 9 * 60); m <= maxStartMinutes; m += 15) {
    candidates.push(m);
  }
  for (let m = START_HOUR * 60; m < Math.min(9 * 60, maxStartMinutes + 1); m += 15) {
    candidates.push(m);
  }

  for (const startMinutes of candidates) {
    const startTime = new Date(year, month - 1, day, Math.floor(startMinutes / 60), startMinutes % 60, 0, 0);
    const endTime = new Date(startTime.getTime() + safeDuration * 60000);
    if (!hasTimelineOverlap(blocks, startTime, endTime)) {
      return { startTime, endTime, durationMinutes: safeDuration };
    }
  }
  return null;
}

export function buildSlotRange(selectedDate, timeInput, durationMinutes) {
  const [year, month, day] = selectedDate.split("-").map(Number);
  const [rawH, rawM] = String(timeInput || "09:00").split(":").map(Number);
  const h = Number.isFinite(rawH) ? Math.max(0, Math.min(23, rawH)) : 9;
  const m = Number.isFinite(rawM) ? Math.max(0, Math.min(59, rawM)) : 0;
  const safeDuration = Math.max(15, Math.min(480, Number(durationMinutes) || 60));
  const startTime = new Date(year, month - 1, day, h, m, 0, 0);
  const endTime = new Date(startTime.getTime() + safeDuration * 60000);
  return { startTime, endTime, durationMinutes: safeDuration };
}

export function hasTimelineOverlap(blocks = [], startTime, endTime, excludeBlockId = null) {
  const startMs = new Date(startTime).getTime();
  const endMs = new Date(endTime).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  return blocks.some((b) => {
    const bId = b?._id || b?.id;
    if (excludeBlockId && bId && String(bId) === String(excludeBlockId)) {
      return false;
    }
    const bStart = new Date(b.startTime).getTime();
    const bEnd = new Date(b.endTime).getTime();
    if (Number.isNaN(bStart) || Number.isNaN(bEnd)) return false;
    return startMs < bEnd && endMs > bStart;
  });
}

export function validateSlotSelection({
  selectedDate,
  timeInput,
  durationMinutes,
  blocks = [],
  excludeBlockId = null,
}) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(timeInput || "").trim());
  if (!match) {
    return {
      valid: false,
      reason: "time",
      message: "Enter a valid start time.",
    };
  }
  const h = Number(match[1]);
  const m = Number(match[2]);
  const startMinutes = h * 60 + m;
  const minStart = START_HOUR * 60;
  const maxEnd = END_HOUR * 60;

  if (h < 0 || h > 23 || m < 0 || m > 59 || startMinutes < minStart) {
    return {
      valid: false,
      reason: "boundary",
      message: `Start time must be at or after ${String(START_HOUR).padStart(2, "0")}:00.`,
    };
  }

  const safeDuration = Number(durationMinutes);
  if (!Number.isFinite(safeDuration) || safeDuration < 15 || safeDuration > 480) {
    return {
      valid: false,
      reason: "duration",
      message: "Duration must be between 15 and 480 minutes.",
    };
  }

  if (startMinutes + safeDuration > maxEnd) {
    return {
      valid: false,
      reason: "boundary",
      message: "Selected block extends past 12:00 AM timeline boundary.",
    };
  }

  const range = buildSlotRange(selectedDate, timeInput, safeDuration);
  if (hasTimelineOverlap(blocks, range.startTime, range.endTime, excludeBlockId)) {
    return {
      valid: false,
      reason: "overlap",
      message: "This time overlaps an existing scheduled block.",
    };
  }

  return { valid: true, reason: null, message: "", range };
}

export function shouldDisplayCapacityBanner(capacityAlert) {
  return Boolean(capacityAlert?.isOverloaded && !capacityAlert?.isSuppressed);
}

export default function TimelineView({
  tasks = [],
  goals = [],
  onOpenCreateTask,
  onCreateTask,
}) {
  const selectedDate = usePlannerStore((state) => state.selectedDate);
  const setSelectedDate = usePlannerStore((state) => state.setSelectedDate);
  const mobileView = usePlannerStore((state) => state.timelineMobileView);
  const setMobileView = usePlannerStore((state) => state.setTimelineMobileView);
  const queueType = usePlannerStore((state) => state.timelineQueueType);
  const setQueueType = usePlannerStore((state) => state.setTimelineQueueType);
  const queueFilterMode = usePlannerStore((state) => state.timelineQueueFilter);
  const setQueueFilterMode = usePlannerStore((state) => state.setTimelineQueueFilter);
  const routineFilterMode = usePlannerStore((state) => state.timelineRoutineFilter);
  const setRoutineFilterMode = usePlannerStore((state) => state.setTimelineRoutineFilter);
  const queueSearchQuery = usePlannerStore((state) => state.timelineQueueSearch);
  const setQueueSearchQuery = usePlannerStore((state) => state.setTimelineQueueSearch);

  const {
    blocks,
    routineOccurrences,
    capacityAlert,
    isLoading,
    isSaving,
    error,
    routinesError,
    refetch,
    dismissCapacityAlert,
    createBlock,
    updateBlock,
    deleteBlock,
    startFocus,
    dateNav,
  } = useTimelineData(selectedDate, setSelectedDate);

  // Quick schedule a task from the unscheduled queue into the next open slot without overlap or midnight overflow
  const handleQuickSchedule = useCallback(
    async (taskId, durationMinutes = 60) => {
      const effectiveMinutes = durationMinutes || 60;
      const slot = findNextAvailableSlot({
        selectedDate,
        durationMinutes: effectiveMinutes,
        blocks,
      });
      if (!slot) {
        toast.error("No non-overlapping open slot available for that duration today.");
        return;
      }

      await createBlock({
        taskId,
        startTime: slot.startTime,
        endTime: slot.endTime,
        date: selectedDate,
      });
    },
    [selectedDate, blocks, createBlock]
  );

  // Quick schedule a routine occurrence into the next open slot without overlap or midnight overflow
  const handleQuickScheduleRoutine = useCallback(
    async (routineOccurrenceId, durationMinutes = 30) => {
      const effectiveMinutes = durationMinutes || 30;
      const slot = findNextAvailableSlot({
        selectedDate,
        durationMinutes: effectiveMinutes,
        blocks,
      });
      if (!slot) {
        toast.error("No non-overlapping open slot available for that duration today.");
        return;
      }

      await createBlock({
        routineOccurrenceId,
        startTime: slot.startTime,
        endTime: slot.endTime,
        date: selectedDate,
      });
    },
    [selectedDate, blocks, createBlock]
  );

  const [slotDialogOpen, setSlotDialogOpen] = useState(false);
  const [slotKind, setSlotKind] = useState("task"); // 'task' | 'routine' | 'new_task'
  const [slotTimeInput, setSlotTimeInput] = useState("09:00");
  const [slotDuration, setSlotDuration] = useState(60);
  const [slotTargetId, setSlotTargetId] = useState("");
  const [slotNewTaskTitle, setSlotNewTaskTitle] = useState("");
  const [slotNewTaskPriority, setSlotNewTaskPriority] = useState("medium");
  const [slotError, setSlotError] = useState("");
  const [slotSubmitting, setSlotSubmitting] = useState(false);
  const [pendingCreatedTask, setPendingCreatedTask] = useState(null);
  const [editingBlock, setEditingBlock] = useState(null);

  const excludedParentIds = useMemo(
    () => buildExcludedDecomposedParentIds(tasks),
    [tasks]
  );

  const scheduledTaskIds = useMemo(() => {
    const set = new Set();
    for (const b of blocks) {
      const id = b.taskId?._id || b.taskId?.id || b.taskId;
      if (id) set.add(String(id));
    }
    return set;
  }, [blocks]);

  const scheduledRoutineIds = useMemo(() => {
    const set = new Set();
    for (const b of blocks) {
      const id = b.routineOccurrenceId || b.routineOccurrence?._id || b.routineOccurrence?.id;
      if (id) set.add(String(id));
    }
    return set;
  }, [blocks]);

  const actionableSlotTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (!isActionableTimelineBacklogTask(t, excludedParentIds)) return false;
      const tId = (t._id || t.id)?.toString();
      return Boolean(tId && !scheduledTaskIds.has(tId));
    });
  }, [tasks, excludedParentIds, scheduledTaskIds]);

  const actionableSlotRoutines = useMemo(() => {
    return routineOccurrences.filter((r) => {
      if (r.status === "completed" || r.status === "skipped") return false;
      const rId = (r._id || r.id)?.toString();
      return Boolean(rId && !scheduledRoutineIds.has(rId));
    });
  }, [routineOccurrences, scheduledRoutineIds]);

  // Open contextual Schedule Slot Dialog on empty timeline slot click (no automatic scheduling!)
  const handleEmptySlotClick = useCallback(
    (snappedMinutes) => {
      setEditingBlock(null);
      setPendingCreatedTask(null);
      setSlotTimeInput(formatMinutesAsTimeInput(snappedMinutes));
      setSlotDuration(getDefaultSlotDuration(snappedMinutes, 60));
      setSlotNewTaskTitle("");
      setSlotNewTaskPriority("medium");
      setSlotError("");
      if (actionableSlotTasks.length > 0) {
        setSlotKind("task");
        setSlotTargetId((actionableSlotTasks[0]._id || actionableSlotTasks[0].id)?.toString() || "");
      } else if (actionableSlotRoutines.length > 0) {
        setSlotKind("routine");
        setSlotTargetId((actionableSlotRoutines[0]._id || actionableSlotRoutines[0].id)?.toString() || "");
      } else if (onCreateTask) {
        setSlotKind("new_task");
        setSlotTargetId("");
      } else {
        setSlotKind("task");
        setSlotTargetId("");
      }
      setSlotDialogOpen(true);
    },
    [actionableSlotTasks, actionableSlotRoutines, onCreateTask]
  );

  // Open Reschedule modal for touch/keyboard adjustments on an existing block
  const handleOpenRescheduleBlock = useCallback((block) => {
    if (!block || block.status !== "scheduled") return;
    const start = new Date(block.startTime);
    const startMinutes = start.getHours() * 60 + start.getMinutes();
    setPendingCreatedTask(null);
    setEditingBlock(block);
    setSlotTimeInput(formatMinutesAsTimeInput(startMinutes));
    setSlotDuration(
      block.durationMinutes ||
        Math.max(15, Math.round((new Date(block.endTime) - start) / 60000))
    );
    setSlotError("");
    setSlotDialogOpen(true);
  }, []);

  const editingBlockId = editingBlock?._id || editingBlock?.id || null;

  const slotValidation = useMemo(
    () =>
      validateSlotSelection({
        selectedDate,
        timeInput: slotTimeInput,
        durationMinutes: slotDuration,
        blocks,
        excludeBlockId: editingBlockId,
      }),
    [selectedDate, slotTimeInput, slotDuration, blocks, editingBlockId]
  );

  const parsedSlotStartMinutes = useMemo(() => {
    const match = /^(\d{2}):(\d{2})$/.exec(String(slotTimeInput || "").trim());
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  }, [slotTimeInput]);

  const slotCandidateRange =
    slotValidation.range || buildSlotRange(selectedDate, slotTimeInput, slotDuration);
  const slotHasOverlap = slotValidation.reason === "overlap";

  const handleSlotDialogOpenChange = useCallback(
    (nextOpen) => {
      setSlotDialogOpen(nextOpen);
      if (!nextOpen) {
        setSlotNewTaskTitle("");
        setSlotError("");
        setPendingCreatedTask(null);
        setEditingBlock(null);
      }
    },
    []
  );

  const handleConfirmSlotSchedule = useCallback(
    async (e) => {
      e.preventDefault();
      if (slotSubmitting || !slotValidation.valid) return;

      if (editingBlock && editingBlockId) {
        setSlotSubmitting(true);
        setSlotError("");
        try {
          const res = await updateBlock(editingBlockId, {
            startTime: slotCandidateRange.startTime,
            endTime: slotCandidateRange.endTime,
            durationMinutes: slotCandidateRange.durationMinutes,
            date: selectedDate,
          });
          if (res?.ok !== false) {
            setSlotDialogOpen(false);
            setEditingBlock(null);
          } else {
            setSlotError(res?.error?.message || "Failed to reschedule block.");
          }
        } catch (err) {
          setSlotError(err?.message || "Failed to reschedule block.");
        } finally {
          setSlotSubmitting(false);
        }
        return;
      }

      if (slotKind === "new_task") {
        const cleanTitle = slotNewTaskTitle.trim();
        if (!pendingCreatedTask && !cleanTitle) {
          setSlotError("Enter a task title to schedule.");
          return;
        }
        if (!pendingCreatedTask && !onCreateTask) {
          setSlotError("Task creation is unavailable right now.");
          return;
        }
        setSlotSubmitting(true);
        setSlotError("");

        let targetTaskId = pendingCreatedTask?.id || null;
        let targetTaskTitle = pendingCreatedTask?.title || cleanTitle;

        try {
          if (!targetTaskId) {
            const saveRes = await onCreateTask({
              title: cleanTitle,
              priority: slotNewTaskPriority,
              plannedDate: selectedDate,
            });
            const resolvedId = saveRes?.task?._id || saveRes?.task?.id;
            if (!resolvedId) {
              setSlotError(saveRes?.error || "Could not create task.");
              return;
            }
            targetTaskId = String(resolvedId);
            targetTaskTitle = saveRes?.task?.title || cleanTitle;
            setPendingCreatedTask({ id: targetTaskId, title: targetTaskTitle });
          }

          const createdBlock = await createBlock(
            {
              taskId: targetTaskId,
              startTime: slotCandidateRange.startTime,
              endTime: slotCandidateRange.endTime,
              date: selectedDate,
            },
            { rethrow: true }
          );
          if (createdBlock) {
            setPendingCreatedTask(null);
            setSlotDialogOpen(false);
            setSlotNewTaskTitle("");
          } else {
            setSlotError(
              `Task "${targetTaskTitle}" was created, but scheduling the block failed. Adjust time or click Retry Scheduling — no duplicate task will be created.`
            );
          }
        } catch (err) {
          if (targetTaskId) {
            setSlotError(
              `Task "${targetTaskTitle}" was created, but scheduling failed: ${
                err?.message || "unable to create block"
              }. Adjust time or click Retry Scheduling — no duplicate task will be created.`
            );
          } else {
            setSlotError(err?.message || "Failed to create and schedule task.");
          }
        } finally {
          setSlotSubmitting(false);
        }
        return;
      }

      if (!slotTargetId) return;
      setSlotSubmitting(true);
      setSlotError("");
      try {
        const created = await createBlock(
          {
            ...(slotKind === "routine"
              ? { routineOccurrenceId: slotTargetId }
              : { taskId: slotTargetId }),
            startTime: slotCandidateRange.startTime,
            endTime: slotCandidateRange.endTime,
            date: selectedDate,
          },
          { rethrow: true }
        );
        if (created) {
          setSlotDialogOpen(false);
        } else {
          setSlotError("Failed to schedule time block.");
        }
      } catch (err) {
        setSlotError(err?.message || "Failed to schedule time block.");
      } finally {
        setSlotSubmitting(false);
      }
    },
    [
      slotSubmitting,
      slotValidation.valid,
      editingBlock,
      editingBlockId,
      updateBlock,
      slotKind,
      slotNewTaskTitle,
      pendingCreatedTask,
      slotNewTaskPriority,
      onCreateTask,
      selectedDate,
      slotCandidateRange,
      slotTargetId,
      createBlock,
    ]
  );

  return (
    <div className="space-y-6">
      {/* 1. Date Navigation & Stats Header */}
      <TimelineHeader
        selectedDate={selectedDate}
        dateNav={dateNav}
        blocks={blocks}
        capacityAlert={capacityAlert}
        isSaving={isSaving}
      />

      {/* Advisory Capacity Overload Banner */}
      {shouldDisplayCapacityBanner(capacityAlert) && (
        <div
          data-testid="planner-overload-banner"
          className="flex items-start justify-between gap-4 p-4 bg-warning/10 border border-warning/25 rounded-2xl text-card-foreground shadow-2xs transition-colors"
        >
          <div className="flex items-start gap-3.5">
            <div className="p-2 bg-warning/20 rounded-xl shrink-0 mt-0.5">
              <AlertCircle className="w-4 h-4 text-warning" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-semibold text-foreground">
                  {capacityAlert.summary}
                </h4>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 bg-warning/20 text-warning rounded-md">
                  Advisory
                </span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {capacityAlert.explanation}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-muted-foreground">
                <span>
                  Planned: <strong className="text-foreground font-semibold">{capacityAlert.formattedScheduled}</strong>
                </span>
                <span className="text-border">•</span>
                <span>
                  Recent 14-day median: <strong className="text-foreground font-semibold">{capacityAlert.formattedCapacity}</strong>
                </span>
                {capacityAlert.overloadRatio != null && (
                  <>
                    <span className="text-border">•</span>
                    <span>
                      Load: <strong className="text-foreground font-semibold">{Math.round(capacityAlert.overloadRatio * 100)}%</strong> of typical
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissCapacityAlert}
            className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-warning/20 rounded-lg transition-colors shrink-0"
            title="Dismiss advisory"
            aria-label="Dismiss advisory"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Partial Routines Fetch Notice */}
      {!isLoading && !error && routinesError && (
        <div
          role="status"
          data-testid="timeline-routines-warning"
          className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-warning/30 bg-warning/10 text-xs text-foreground"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-warning shrink-0" />
            <span>{routinesError}</span>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={refetch}
            className="rounded-lg gap-1 shrink-0"
          >
            <RotateCcw className="w-3 h-3" /> Retry
          </Button>
        </div>
      )}

      {/* Mobile & Tablet Toggle Controls (hidden only at desktop lg+ 2-column layout) */}
      <div
        data-testid="timeline-view-switcher"
        role="tablist"
        aria-label="Timeline and queue switcher"
        className="flex lg:hidden items-center justify-center p-1 bg-secondary/40 border border-border/40 rounded-xl"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === "timeline"}
          onClick={() => setMobileView("timeline")}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg motion-safe:transition-all duration-200 ease-out cursor-pointer ${
            mobileView === "timeline"
              ? "bg-card text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Timeline ({blocks.length})</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileView === "tasks"}
          onClick={() => setMobileView("tasks")}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-semibold rounded-lg motion-safe:transition-all duration-200 ease-out cursor-pointer ${
            mobileView === "tasks"
              ? "bg-card text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <ListPlus className="w-3.5 h-3.5" />
          <span>Task Queue</span>
        </button>
      </div>

      {/* 2. Main Timeline + Unscheduled Tasks Layout */}
      {isLoading ? (
        <div data-testid="timeline-loading-skeleton" className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 min-w-0">
            <Skeleton className="h-[620px] sm:h-[680px] w-full rounded-2xl" />
          </div>
          <div className="lg:col-span-4 min-w-0">
            <Skeleton className="h-[620px] sm:h-[680px] w-full rounded-2xl" />
          </div>
        </div>
      ) : error ? (
        <div
          role="alert"
          data-testid="timeline-error-state"
          className="rounded-2xl border border-destructive/30 bg-card p-8 sm:p-10 text-center space-y-4 shadow-xs"
        >
          <div className="w-11 h-11 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center mx-auto">
            <AlertCircle className="w-5 h-5" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-foreground">
              Couldn't load timeline schedule
            </h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {error}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={refetch}
            className="rounded-xl font-medium gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Retry
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Timeline Grid (8 cols on desktop) */}
          <div
            className={`lg:col-span-8 min-w-0 ${
              mobileView === "timeline" ? "block" : "hidden lg:block"
            }`}
          >
            <TimelineGrid
              blocks={blocks}
              selectedDate={selectedDate}
              onCreateBlock={createBlock}
              onUpdateBlock={updateBlock}
              onDeleteBlock={deleteBlock}
              onEditBlock={handleOpenRescheduleBlock}
              onStartFocus={startFocus}
              onEmptySlotClick={handleEmptySlotClick}
            />
          </div>

          {/* Unscheduled Task Queue (4 cols on desktop) */}
          <div
            className={`lg:col-span-4 min-w-0 ${
              mobileView === "tasks" ? "block" : "hidden lg:block"
            }`}
          >
            <UnscheduledTasks
              tasks={tasks}
              goals={goals}
              scheduledBlocks={blocks}
              routineOccurrences={routineOccurrences}
              selectedDate={selectedDate}
              onScheduleTask={handleQuickSchedule}
              onScheduleRoutine={handleQuickScheduleRoutine}
              onOpenCreateTask={onOpenCreateTask}
              queueType={queueType}
              onQueueTypeChange={setQueueType}
              filterMode={queueFilterMode}
              onFilterModeChange={setQueueFilterMode}
              routineFilterMode={routineFilterMode}
              onRoutineFilterModeChange={setRoutineFilterMode}
              searchQuery={queueSearchQuery}
              onSearchQueryChange={setQueueSearchQuery}
            />
          </div>
        </div>
      )}
      {/* Contextual Schedule Slot Dialog */}
      <Dialog open={slotDialogOpen} onOpenChange={handleSlotDialogOpenChange}>
        <DialogContent className="sm:max-w-md bg-card border-border rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="text-base font-semibold text-foreground">
              {editingBlock ? "Reschedule Time Block" : "Schedule Time Block"}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {editingBlock
                ? "Adjust the start time or duration for this scheduled block."
                : "Schedule an existing task, routine, or create a new task block at your selected time."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmSlotSchedule} className="space-y-4">
            {!editingBlock && (
            <div className="flex items-center gap-1 p-0.5 bg-secondary/60 rounded-xl border border-border/40">
              <Button
                type="button"
                size="sm"
                disabled={Boolean(pendingCreatedTask)}
                variant={slotKind === "task" ? "secondary" : "ghost"}
                onClick={() => {
                  setSlotKind("task");
                  setSlotError("");
                  const first = actionableSlotTasks[0];
                  setSlotTargetId(first ? String(first._id || first.id) : "");
                }}
                className="flex-1 h-7 rounded-lg text-xs"
              >
                Existing ({actionableSlotTasks.length})
              </Button>
              {onCreateTask && (
                <Button
                  type="button"
                  size="sm"
                  variant={slotKind === "new_task" ? "secondary" : "ghost"}
                  onClick={() => {
                    setSlotKind("new_task");
                    setSlotError("");
                  }}
                  className="flex-1 h-7 rounded-lg text-xs gap-1"
                >
                  <Plus className="w-3 h-3" /> New Task
                </Button>
              )}
              {actionableSlotRoutines.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  disabled={Boolean(pendingCreatedTask)}
                  variant={slotKind === "routine" ? "secondary" : "ghost"}
                  onClick={() => {
                    setSlotKind("routine");
                    setSlotError("");
                    const first = actionableSlotRoutines[0];
                    setSlotTargetId(first ? String(first._id || first.id) : "");
                  }}
                  className="flex-1 h-7 rounded-lg text-xs"
                >
                  Routine ({actionableSlotRoutines.length})
                </Button>
              )}
            </div>
            )}

            {editingBlock ? null : slotKind === "new_task" ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      New Task Title
                    </label>
                    {pendingCreatedTask && (
                      <span className="text-[11px] font-medium text-success">
                        Task saved — pick an open time
                      </span>
                    )}
                  </div>
                  <Input
                    type="text"
                    aria-label="New task title"
                    value={pendingCreatedTask ? pendingCreatedTask.title : slotNewTaskTitle}
                    disabled={Boolean(pendingCreatedTask)}
                    onChange={(e) => {
                      setSlotNewTaskTitle(e.target.value);
                      if (slotError) setSlotError("");
                    }}
                    placeholder="What will you focus on in this block?"
                    className="h-9 rounded-xl text-xs"
                  />
                </div>
                {!pendingCreatedTask && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Priority
                  </label>
                  <div className="flex items-center gap-1.5">
                    {["low", "medium", "high"].map((prio) => (
                      <Button
                        key={prio}
                        type="button"
                        size="xs"
                        variant={slotNewTaskPriority === prio ? "default" : "outline"}
                        onClick={() => setSlotNewTaskPriority(prio)}
                        className="flex-1 h-7 rounded-lg text-xs capitalize"
                      >
                        {prio}
                      </Button>
                    ))}
                  </div>
                </div>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  {slotKind === "routine" ? "Routine" : "Task"}
                </label>
                {(slotKind === "routine" ? actionableSlotRoutines : actionableSlotTasks).length > 0 ? (
                  <Select value={slotTargetId} onValueChange={setSlotTargetId}>
                    <SelectTrigger aria-label="Select item to schedule" className="w-full h-9 rounded-xl text-xs">
                      <SelectValue>
                        <span className="truncate">
                          {slotKind === "routine"
                            ? actionableSlotRoutines.find((r) => String(r._id || r.id) === slotTargetId)?.snapshotTitle ||
                              actionableSlotRoutines.find((r) => String(r._id || r.id) === slotTargetId)?.title ||
                              "Select a routine"
                            : actionableSlotTasks.find((t) => String(t._id || t.id) === slotTargetId)?.title ||
                              "Select a task"}
                        </span>
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent align="start" className="max-h-60 text-xs">
                      {(slotKind === "routine" ? actionableSlotRoutines : actionableSlotTasks).map((item) => {
                        const id = String(item._id || item.id);
                        const label =
                          slotKind === "routine"
                            ? item.snapshotTitle || item.titleSnapshot || item.title || "Routine"
                            : item.title;
                        return (
                          <SelectItem key={id} value={id} className="text-xs">
                            {label}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                ) : (
                  <div className="flex items-center justify-between gap-2 p-3 rounded-xl border border-dashed border-border bg-muted/20">
                    <span className="text-xs text-muted-foreground">
                      No unscheduled {slotKind === "routine" ? "routines" : "active tasks"} left.
                    </span>
                    {onCreateTask ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        onClick={() => setSlotKind("new_task")}
                        className="rounded-lg text-xs gap-1"
                      >
                        <Plus className="w-3 h-3" /> New Task
                      </Button>
                    ) : (
                      onOpenCreateTask && (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          onClick={() => {
                            setSlotDialogOpen(false);
                            onOpenCreateTask();
                          }}
                          className="rounded-lg text-xs gap-1"
                        >
                          <Plus className="w-3 h-3" /> New Task
                        </Button>
                      )
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Start Time & Duration */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Start Time
                </label>
                <Input
                  type="time"
                  step="900"
                  aria-label="Schedule start time"
                  value={slotTimeInput}
                  onChange={(e) => setSlotTimeInput(e.target.value)}
                  className="h-9 rounded-xl text-xs font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Duration
                </label>
                <Select
                  value={String(slotDuration)}
                  onValueChange={(val) => setSlotDuration(Number(val))}
                >
                  <SelectTrigger aria-label="Schedule duration" className="w-full h-9 rounded-xl text-xs">
                    <SelectValue>
                      {slotDuration >= 60 ? `${slotDuration / 60}h` : `${slotDuration}m`}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent align="end" className="text-xs">
                    {SLOT_DURATION_OPTIONS.map((dur) => (
                      <SelectItem
                        key={dur}
                        value={String(dur)}
                        disabled={
                          parsedSlotStartMinutes !== null &&
                          parsedSlotStartMinutes + dur > END_HOUR * 60
                        }
                        className="text-xs"
                      >
                        {dur >= 60 ? `${dur / 60}h` : `${dur}m`} ({dur} min)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {(!slotValidation.valid || slotError) && (
              <div
                role="alert"
                className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-xs ${
                  slotHasOverlap
                    ? "border-warning/30 bg-warning/10 text-warning"
                    : "border-destructive/30 bg-destructive/10 text-destructive"
                }`}
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{slotError || slotValidation.message}</span>
              </div>
            )}

            <DialogFooter className="gap-2 pt-2">
              {onOpenCreateTask && slotKind !== "new_task" && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setSlotDialogOpen(false);
                    onOpenCreateTask();
                  }}
                  className="mr-auto text-xs text-muted-foreground hover:text-foreground gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Full task form
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => handleSlotDialogOpenChange(false)}
                className="rounded-xl text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={
                  !slotValidation.valid ||
                  slotSubmitting ||
                  (!editingBlock &&
                    (slotKind === "new_task"
                      ? !(pendingCreatedTask?.title || slotNewTaskTitle.trim())
                      : !slotTargetId))
                }
                className="rounded-xl text-xs font-semibold"
              >
                {slotSubmitting
                  ? "Scheduling..."
                  : editingBlock
                    ? "Save Schedule"
                    : pendingCreatedTask
                      ? "Retry Scheduling"
                      : slotKind === "new_task"
                        ? "Create & Schedule"
                        : "Schedule Block"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
