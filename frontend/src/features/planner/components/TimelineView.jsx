import { useState, useCallback, useMemo } from "react";
import { usePlannerStore } from "../../../stores/plannerStore.js";
import { useTimelineData, START_HOUR, END_HOUR } from "../hooks/useTimelineData.js";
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
import { ListPlus, Calendar, AlertCircle, X, Clock, Plus } from "lucide-react";

const SLOT_DURATION_OPTIONS = [15, 30, 45, 60, 90, 120];

export function formatMinutesAsTimeInput(totalMinutes) {
  const clamped = Math.max(START_HOUR * 60, Math.min(END_HOUR * 60 - 15, totalMinutes));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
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

export function hasTimelineOverlap(blocks = [], startTime, endTime) {
  const startMs = new Date(startTime).getTime();
  const endMs = new Date(endTime).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  return blocks.some((b) => {
    const bStart = new Date(b.startTime).getTime();
    const bEnd = new Date(b.endTime).getTime();
    if (Number.isNaN(bStart) || Number.isNaN(bEnd)) return false;
    return startMs < bEnd && endMs > bStart;
  });
}

export function shouldDisplayCapacityBanner(capacityAlert) {
  return Boolean(capacityAlert?.isOverloaded && !capacityAlert?.isSuppressed);
}

export default function TimelineView({
  tasks = [],
  goals = [],
  onOpenCreateTask,
}) {
  const selectedDate = usePlannerStore((state) => state.selectedDate);
  const setSelectedDate = usePlannerStore((state) => state.setSelectedDate);
  const [mobileView, setMobileView] = useState("timeline"); // 'timeline' | 'tasks'

  const {
    blocks,
    routineOccurrences,
    capacityAlert,
    isLoading,
    isSaving,
    dismissCapacityAlert,
    createBlock,
    updateBlock,
    deleteBlock,
    startFocus,
    dateNav,
  } = useTimelineData(selectedDate, setSelectedDate);

  // Quick schedule a task from the unscheduled queue into the next open slot or default 9 AM
  const handleQuickSchedule = useCallback(
    async (taskId, durationMinutes = 60) => {
      const [year, month, day] = selectedDate.split("-").map(Number);
      const effectiveMinutes = durationMinutes || 60;

      // Find an open hour slot
      const existingStarts = new Set(
        blocks.map((b) => new Date(b.startTime).getHours())
      );

      let targetHour = 9; // start search from 9 AM
      for (let h = 9; h <= 18; h++) {
        if (!existingStarts.has(h)) {
          targetHour = h;
          break;
        }
      }

      const startTime = new Date(year, month - 1, day, targetHour, 0, 0, 0);
      const endTime = new Date(startTime.getTime() + effectiveMinutes * 60 * 1000);

      await createBlock({
        taskId,
        startTime,
        endTime,
        date: selectedDate,
      });
    },
    [selectedDate, blocks, createBlock]
  );

  // Quick schedule a routine occurrence into the next open slot or default target time
  const handleQuickScheduleRoutine = useCallback(
    async (routineOccurrenceId, durationMinutes = 30) => {
      const [year, month, day] = selectedDate.split("-").map(Number);
      const effectiveMinutes = durationMinutes || 30;

      // Find an open hour slot
      const existingStarts = new Set(
        blocks.map((b) => new Date(b.startTime).getHours())
      );

      let targetHour = 9;
      for (let h = 9; h <= 18; h++) {
        if (!existingStarts.has(h)) {
          targetHour = h;
          break;
        }
      }

      const startTime = new Date(year, month - 1, day, targetHour, 0, 0, 0);
      const endTime = new Date(startTime.getTime() + effectiveMinutes * 60 * 1000);

      await createBlock({
        routineOccurrenceId,
        startTime,
        endTime,
        date: selectedDate,
      });
    },
    [selectedDate, blocks, createBlock]
  );

  const [slotDialogOpen, setSlotDialogOpen] = useState(false);
  const [slotKind, setSlotKind] = useState("task"); // 'task' | 'routine'
  const [slotTimeInput, setSlotTimeInput] = useState("09:00");
  const [slotDuration, setSlotDuration] = useState(60);
  const [slotTargetId, setSlotTargetId] = useState("");
  const [slotSubmitting, setSlotSubmitting] = useState(false);

  const actionableSlotTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (t.status === "completed" || t.status === "cancelled") return false;
      const tId = (t._id || t.id)?.toString();
      return !blocks.some((b) => (b.taskId?._id || b.taskId)?.toString() === tId);
    });
  }, [tasks, blocks]);

  const actionableSlotRoutines = useMemo(() => {
    return routineOccurrences.filter((r) => {
      if (r.status === "completed" || r.status === "skipped") return false;
      const rId = (r._id || r.id)?.toString();
      return !blocks.some(
        (b) => (b.routineOccurrenceId || b.routineOccurrence?._id || b.routineOccurrence?.id)?.toString() === rId
      );
    });
  }, [routineOccurrences, blocks]);

  // Open contextual Schedule Slot Dialog on empty timeline slot click (no automatic scheduling!)
  const handleEmptySlotClick = useCallback(
    (snappedMinutes) => {
      setSlotTimeInput(formatMinutesAsTimeInput(snappedMinutes));
      setSlotDuration(60);
      if (actionableSlotTasks.length > 0) {
        setSlotKind("task");
        setSlotTargetId((actionableSlotTasks[0]._id || actionableSlotTasks[0].id)?.toString() || "");
      } else if (actionableSlotRoutines.length > 0) {
        setSlotKind("routine");
        setSlotTargetId((actionableSlotRoutines[0]._id || actionableSlotRoutines[0].id)?.toString() || "");
      } else {
        setSlotKind("task");
        setSlotTargetId("");
      }
      setSlotDialogOpen(true);
    },
    [actionableSlotTasks, actionableSlotRoutines]
  );

  const slotCandidateRange = useMemo(
    () => buildSlotRange(selectedDate, slotTimeInput, slotDuration),
    [selectedDate, slotTimeInput, slotDuration]
  );

  const slotHasOverlap = useMemo(
    () => hasTimelineOverlap(blocks, slotCandidateRange.startTime, slotCandidateRange.endTime),
    [blocks, slotCandidateRange]
  );

  const handleConfirmSlotSchedule = useCallback(
    async (e) => {
      e.preventDefault();
      if (!slotTargetId || slotSubmitting) return;
      setSlotSubmitting(true);
      try {
        const created = await createBlock({
          ...(slotKind === "routine"
            ? { routineOccurrenceId: slotTargetId }
            : { taskId: slotTargetId }),
          startTime: slotCandidateRange.startTime,
          endTime: slotCandidateRange.endTime,
          date: selectedDate,
        });
        if (created) {
          setSlotDialogOpen(false);
        }
      } finally {
        setSlotSubmitting(false);
      }
    },
    [slotTargetId, slotSubmitting, slotKind, slotCandidateRange, selectedDate, createBlock]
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
          className="flex items-start justify-between gap-4 p-4 bg-amber-500/10 border border-amber-500/25 rounded-2xl text-card-foreground shadow-2xs backdrop-blur-xs transition-all"
        >
          <div className="flex items-start gap-3.5">
            <div className="p-2 bg-amber-500/20 rounded-xl shrink-0 mt-0.5">
              <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            </div>
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-semibold text-foreground">
                  {capacityAlert.summary}
                </h4>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 bg-amber-500/20 text-amber-700 dark:text-amber-300 rounded-md">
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
            className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-amber-500/20 rounded-lg transition-colors shrink-0"
            title="Dismiss advisory"
            aria-label="Dismiss advisory"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Mobile Toggle Controls */}
      <div className="flex sm:hidden items-center justify-center p-1 bg-secondary/40 border border-border/40 rounded-xl">
        <button
          type="button"
          onClick={() => setMobileView("timeline")}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-200 ease-out active:scale-[0.98] ${
            mobileView === "timeline"
              ? "bg-card text-foreground shadow-2xs"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Calendar className="w-3.5 h-3.5" />
          <span>Timeline</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileView("tasks")}
          className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs font-semibold rounded-lg transition-all duration-200 ease-out active:scale-[0.98] ${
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8">
            <Skeleton className="h-[620px] sm:h-[680px] w-full rounded-2xl" />
          </div>
          <div className="lg:col-span-4">
            <Skeleton className="h-[620px] sm:h-[680px] w-full rounded-2xl" />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Timeline Grid (8 cols on desktop) */}
          <div
            className={`lg:col-span-8 ${
              mobileView === "timeline" ? "block" : "hidden sm:block"
            }`}
          >
            <TimelineGrid
              blocks={blocks}
              selectedDate={selectedDate}
              onCreateBlock={createBlock}
              onUpdateBlock={updateBlock}
              onDeleteBlock={deleteBlock}
              onStartFocus={startFocus}
              onEmptySlotClick={handleEmptySlotClick}
            />
          </div>

          {/* Unscheduled Task Queue (4 cols on desktop) */}
          <div
            className={`lg:col-span-4 ${
              mobileView === "tasks" ? "block" : "hidden sm:block"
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
            />
          </div>
        </div>
      )}
      {/* Contextual Schedule Slot Dialog */}
      <Dialog open={slotDialogOpen} onOpenChange={setSlotDialogOpen}>
        <DialogContent className="sm:max-w-md bg-card border-border rounded-2xl">
          <DialogHeader className="text-left">
            <DialogTitle className="text-base font-semibold text-foreground">
              Schedule Time Block
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Choose an active task or routine and confirm the start time and duration.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleConfirmSlotSchedule} className="space-y-4">
            {actionableSlotRoutines.length > 0 && (
              <div className="flex items-center gap-1 p-0.5 bg-secondary/60 rounded-xl border border-border/40">
                <Button
                  type="button"
                  size="sm"
                  variant={slotKind === "task" ? "secondary" : "ghost"}
                  onClick={() => {
                    setSlotKind("task");
                    const first = actionableSlotTasks[0];
                    setSlotTargetId(first ? String(first._id || first.id) : "");
                  }}
                  className="flex-1 h-7 rounded-lg text-xs"
                >
                  Existing Task ({actionableSlotTasks.length})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={slotKind === "routine" ? "secondary" : "ghost"}
                  onClick={() => {
                    setSlotKind("routine");
                    const first = actionableSlotRoutines[0];
                    setSlotTargetId(first ? String(first._id || first.id) : "");
                  }}
                  className="flex-1 h-7 rounded-lg text-xs"
                >
                  Routine ({actionableSlotRoutines.length})
                </Button>
              </div>
            )}

            {/* Target Item Select */}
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
                  {onOpenCreateTask && (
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
                  )}
                </div>
              )}
            </div>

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
                      <SelectItem key={dur} value={String(dur)} className="text-xs">
                        {dur >= 60 ? `${dur / 60}h` : `${dur}m`} ({dur} min)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {slotHasOverlap && (
              <div
                role="status"
                className="flex items-center gap-2 px-3 py-2 rounded-xl border border-warning/30 bg-warning/10 text-xs text-warning"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>This time overlaps an existing scheduled block.</span>
              </div>
            )}

            <DialogFooter className="gap-2 pt-2">
              {onOpenCreateTask && actionableSlotTasks.length > 0 && (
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
                  <Plus className="w-3.5 h-3.5" /> Create new task
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setSlotDialogOpen(false)}
                className="rounded-xl text-xs"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={!slotTargetId || slotSubmitting}
                className="rounded-xl text-xs font-semibold"
              >
                {slotSubmitting ? "Scheduling..." : "Schedule Block"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
