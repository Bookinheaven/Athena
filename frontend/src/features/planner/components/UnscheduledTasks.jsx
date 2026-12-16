import { useState, useMemo } from "react";
import {
  Search,
  Plus,
  GripVertical,
  Target,
  CheckCircle2,
  Calendar,
  Clock,
  ArrowRight,
  Repeat,
} from "lucide-react";
import { Input } from "@/components/ui/input.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import { getTaskProductDate, getTaskScheduleInfo } from "@/utils/dateUtils.js";
import {
  buildTaskMap,
  getParentTitle,
  isActionableTimelineBacklogTask,
} from "../utils/taskHierarchy.js";

export default function UnscheduledTasks({
  tasks = [],
  goals = [],
  scheduledBlocks = [],
  routineOccurrences = [],
  selectedDate,
  onScheduleTask,
  onScheduleRoutine,
  onOpenCreateTask,
}) {
  const [queueType, setQueueType] = useState("tasks"); // 'tasks' | 'routines'
  const [filterMode, setFilterMode] = useState("all"); // 'all' | 'planned' | 'unscheduled'
  const [routineFilterMode, setRoutineFilterMode] = useState("all"); // 'all' | 'unscheduled' | 'completed'
  const [searchQuery, setSearchQuery] = useState("");
  const [defaultDuration, setDefaultDuration] = useState(60);
  const [defaultRoutineDuration, setDefaultRoutineDuration] = useState(30);
  const [taskDurations, setTaskDurations] = useState({});
  const [routineDurations, setRoutineDurations] = useState({});

  const scheduledTaskIds = useMemo(() => {
    return new Set(
      scheduledBlocks
        .map((b) => (b.taskId?._id || b.taskId)?.toString())
        .filter(Boolean)
    );
  }, [scheduledBlocks]);

  const scheduledRoutineOccIds = useMemo(() => {
    return new Set(
      scheduledBlocks
        .map((b) => (b.routineOccurrenceId || b.routineOccurrence?._id || b.routineOccurrence?.id)?.toString())
        .filter(Boolean)
    );
  }, [scheduledBlocks]);

  const taskMap = useMemo(() => buildTaskMap(tasks), [tasks]);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      // Exclude closed tasks and container parents with active scheduled children
      if (!isActionableTimelineBacklogTask(t, tasks)) return false;

      // Filter Mode
      if (filterMode === "unscheduled" && scheduledTaskIds.has(t._id.toString())) {
        return false;
      }
      if (filterMode === "planned") {
        const taskDateStr = getTaskProductDate(t);
        if (!taskDateStr || taskDateStr !== selectedDate) return false;
      }

      // Search Query
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const matchesTitle = t.title.toLowerCase().includes(query);
        const matchesDescription = t.description?.toLowerCase().includes(query);
        if (!matchesTitle && !matchesDescription) return false;
      }

      return true;
    });
  }, [tasks, filterMode, scheduledTaskIds, selectedDate, searchQuery]);

  const filteredRoutines = useMemo(() => {
    return routineOccurrences.filter((r) => {
      const occId = (r._id || r.id).toString();
      const isScheduled = scheduledRoutineOccIds.has(occId);
      const isCompletedOrSkipped = r.status === "completed" || r.status === "skipped";

      if (routineFilterMode === "unscheduled" && (isScheduled || isCompletedOrSkipped)) {
        return false;
      }
      if (routineFilterMode === "completed" && !isCompletedOrSkipped) {
        return false;
      }

      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase();
        const title = (r.snapshotTitle || r.titleSnapshot || r.title || "").toLowerCase();
        if (!title.includes(query)) return false;
      }
      return true;
    });
  }, [routineOccurrences, routineFilterMode, scheduledRoutineOccIds, searchQuery]);

  const handleDragStart = (e, task) => {
    const duration = taskDurations[task._id] || defaultDuration;
    e.dataTransfer.setData(
      "application/json",
      JSON.stringify({
        type: "new_task",
        taskId: task._id,
        durationMinutes: duration,
      })
    );
    e.dataTransfer.effectAllowed = "copyMove";
  };

  const handleRoutineDragStart = (e, routine) => {
    const occId = (routine._id || routine.id).toString();
    const isScheduled = scheduledRoutineOccIds.has(occId);
    const isCompleted = routine.status === "completed";
    const isSkipped = routine.status === "skipped";
    if (isScheduled || isCompleted || isSkipped) {
      e.preventDefault();
      return;
    }
    const duration = routineDurations[occId] || defaultRoutineDuration || routine.estimatedMinutes || 30;
    e.dataTransfer.setData(
      "application/json",
      JSON.stringify({
        type: "new_routine",
        routineOccurrenceId: routine._id || routine.id,
        durationMinutes: duration,
      })
    );
    e.dataTransfer.effectAllowed = "copyMove";
  };

  const goalsMap = useMemo(() => {
    const map = new Map();
    goals.forEach((g) => map.set(g._id.toString(), g.title));
    return map;
  }, [goals]);

  return (
    <div className="flex flex-col h-[560px] sm:h-[600px] bg-card/60 border border-border/60 rounded-2xl p-4 space-y-3 backdrop-blur-xs shadow-xs overflow-hidden">
      {/* Header & Create Action */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div>
          <h3 className="text-sm font-semibold text-foreground">
            {queueType === "routines" ? "Routine Queue" : "Task Queue"}
          </h3>
          <p className="text-[11px] text-muted-foreground">
            {queueType === "routines"
              ? "Drag eligible routines onto timeline or click +"
              : "Drag onto timeline or click + to schedule"}
          </p>
        </div>

        {queueType === "tasks" && (
          <Button
            size="sm"
            variant="outline"
            onClick={onOpenCreateTask}
            className="h-7 px-2.5 rounded-lg text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5 mr-1" /> New
          </Button>
        )}
      </div>

      {/* Switcher: Tasks vs Routines */}
      <div className="flex items-center gap-1 p-0.5 bg-secondary/40 rounded-xl border border-border/30 text-xs shrink-0">
        <button
          type="button"
          onClick={() => setQueueType("tasks")}
          className={`flex-1 py-1.5 px-3 rounded-lg font-medium transition-all duration-200 ease-out active:scale-[0.98] flex items-center justify-center gap-1.5 ${
            queueType === "tasks"
              ? "bg-background text-foreground font-semibold shadow-2xs"
              : "text-muted-foreground hover:text-foreground hover:bg-secondary/40"
          }`}
        >
          <span>Tasks</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-secondary font-mono font-semibold">
            {filteredTasks.length}
          </span>
        </button>
        <button
          type="button"
          data-testid="tab-routines-queue"
          onClick={() => setQueueType("routines")}
          className={`flex-1 py-1.5 px-3 rounded-lg font-medium transition-all duration-200 ease-out active:scale-[0.98] flex items-center justify-center gap-1.5 ${
            queueType === "routines"
              ? "bg-background text-foreground font-semibold shadow-2xs"
              : "text-muted-foreground hover:text-foreground hover:bg-secondary/40"
          }`}
        >
          <Repeat className="w-3 h-3 text-violet-500" />
          <span>Routines</span>
          <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-secondary font-mono font-semibold">
            {routineOccurrences.length}
          </span>
        </button>
      </div>

      {/* Filter tabs & Search */}
      <div className="space-y-2 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-muted-foreground" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={queueType === "routines" ? "Search routines..." : PLACEHOLDERS.tasks.search}
            className="pl-8 h-8 text-xs rounded-xl bg-secondary/30"
          />
        </div>

        {queueType === "tasks" ? (
          <>
            <div className="flex items-center gap-1 p-0.5 bg-secondary/40 rounded-lg border border-border/30 text-[11px]">
              <button
                type="button"
                onClick={() => setFilterMode("all")}
                className={`flex-1 py-1 px-2 rounded-md font-medium transition-all duration-200 ease-out active:scale-[0.98] ${
                  filterMode === "all"
                    ? "bg-background text-foreground font-semibold shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                All Active
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("unscheduled")}
                className={`flex-1 py-1 px-2 rounded-md font-medium transition-all duration-200 ease-out active:scale-[0.98] ${
                  filterMode === "unscheduled"
                    ? "bg-background text-foreground font-semibold shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Unscheduled
              </button>
              <button
                type="button"
                onClick={() => setFilterMode("planned")}
                className={`flex-1 py-1 px-2 rounded-md font-medium transition-all duration-200 ease-out active:scale-[0.98] ${
                  filterMode === "planned"
                    ? "bg-background text-foreground font-semibold shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Planned
              </button>
            </div>

            {/* Default duration presets for Task Queue */}
            <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-0.5 px-0.5">
              <span className="flex items-center gap-1 font-medium">
                <Clock className="w-3 h-3 text-primary" />
                <span>Duration:</span>
              </span>
              <div className="flex items-center gap-1">
                {[15, 30, 45, 60, 90, 120].map((dur) => (
                  <button
                    key={dur}
                    type="button"
                    onClick={() => setDefaultDuration(dur)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-all duration-200 active:scale-95 ${
                      defaultDuration === dur
                        ? "bg-primary text-primary-foreground font-semibold"
                        : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                    }`}
                    title={`Set default scheduling duration to ${dur}m`}
                  >
                    {dur >= 60 ? `${dur / 60}h` : `${dur}m`}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1 p-0.5 bg-secondary/40 rounded-lg border border-border/30 text-[11px]">
              <button
                type="button"
                onClick={() => setRoutineFilterMode("all")}
                className={`flex-1 py-1 px-2 rounded-md font-medium transition-all duration-200 ease-out active:scale-[0.98] ${
                  routineFilterMode === "all"
                    ? "bg-background text-foreground font-semibold shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                All Routines
              </button>
              <button
                type="button"
                onClick={() => setRoutineFilterMode("unscheduled")}
                className={`flex-1 py-1 px-2 rounded-md font-medium transition-all duration-200 ease-out active:scale-[0.98] ${
                  routineFilterMode === "unscheduled"
                    ? "bg-background text-foreground font-semibold shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Unscheduled
              </button>
              <button
                type="button"
                onClick={() => setRoutineFilterMode("completed")}
                className={`flex-1 py-1 px-2 rounded-md font-medium transition-all duration-200 ease-out active:scale-[0.98] ${
                  routineFilterMode === "completed"
                    ? "bg-background text-foreground font-semibold shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Completed
              </button>
            </div>

            {/* Default duration presets for Routine Queue */}
            <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-0.5 px-0.5">
              <span className="flex items-center gap-1 font-medium">
                <Clock className="w-3 h-3 text-violet-500" />
                <span>Duration:</span>
              </span>
              <div className="flex items-center gap-1">
                {[15, 30, 45, 60, 90, 120].map((dur) => (
                  <button
                    key={dur}
                    type="button"
                    onClick={() => setDefaultRoutineDuration(dur)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition-all duration-200 active:scale-95 ${
                      defaultRoutineDuration === dur
                        ? "bg-violet-600 text-white font-semibold"
                        : "bg-secondary/60 text-muted-foreground hover:text-foreground"
                    }`}
                    title={`Set default routine duration to ${dur}m`}
                  >
                    {dur >= 60 ? `${dur / 60}h` : `${dur}m`}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>

      {/* List Area */}
      {queueType === "tasks" ? (
        <div className="flex-1 overflow-y-auto space-y-2 pr-1 animate-in fade-in-50 duration-200">
          {filteredTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-36 text-center p-4 border border-dashed border-border/50 rounded-xl space-y-2">
              <CheckCircle2 className="w-6 h-6 text-muted-foreground/50" />
              <p className="text-xs font-medium text-muted-foreground">
                {searchQuery ? "No matching tasks found." : "All your planned work is scheduled."}
              </p>
            </div>
          ) : (
            filteredTasks.map((task) => {
              const isScheduled = scheduledTaskIds.has(task._id.toString());
              const goalTitle = task.goal ? goalsMap.get(task.goal.toString()) : null;
              const parentTitle = getParentTitle(task, taskMap);

              // Canonical schedule info
              const taskProductDate = getTaskProductDate(task);
              const scheduleInfo = getTaskScheduleInfo(task);
              const isDifferentDate = taskProductDate && taskProductDate !== selectedDate;

              return (
                <div
                  key={task._id}
                  draggable={true}
                  onDragStart={(e) => handleDragStart(e, task)}
                  className={`group flex items-center justify-between p-2.5 rounded-xl border transition-all cursor-grab active:cursor-grabbing ${
                    isScheduled
                      ? "bg-secondary/30 border-border/40 opacity-70"
                      : "bg-background/90 hover:bg-background border-border/60 hover:border-primary/50 shadow-2xs"
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <GripVertical className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-foreground/80 mt-0.5 shrink-0 transition-colors" />
                    <div className="min-w-0 space-y-0.5">
                      {parentTitle && (
                        <p className="text-[10px] text-muted-foreground truncate">
                          {parentTitle} › <span className="sr-only">{task.title}</span>
                        </p>
                      )}
                      <p className="text-xs font-semibold text-foreground truncate">
                        {task.title}
                      </p>

                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground flex-wrap">
                        {goalTitle && (
                          <span className="flex items-center gap-0.5 bg-secondary px-1.5 py-0.2 rounded-sm truncate max-w-[120px]">
                            <Target className="w-2.5 h-2.5" />
                            <span className="truncate">{goalTitle}</span>
                          </span>
                        )}

                        {task.priority && (
                          <span
                            className={`capitalize font-semibold ${
                              task.priority === "high"
                                ? "text-red-500"
                                : task.priority === "medium"
                                ? "text-amber-500"
                                : "text-muted-foreground"
                            }`}
                          >
                            {task.priority}
                          </span>
                        )}

                        {task.estimatedMinutes != null && (
                          <span className="font-mono text-[10px] bg-secondary/70 px-1.5 py-0.2 rounded-sm">
                            ~{task.estimatedMinutes}m
                          </span>
                        )}

                        {isDifferentDate && (
                          <span
                            className="flex items-center gap-1 text-[10px] font-medium text-sky-600 dark:text-sky-400 bg-sky-500/10 px-1.5 py-0.5 rounded"
                            title={`Planned for ${scheduleInfo.label}`}
                          >
                            <Calendar className="w-2.5 h-2.5" />
                            <span>{scheduleInfo.compactLabel}</span>
                          </span>
                        )}

                        {isScheduled && (
                          <span className="text-emerald-500 font-medium">
                            Scheduled
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 ml-1">
                    <select
                      value={taskDurations[task._id] || defaultDuration}
                      onChange={(e) => {
                        e.stopPropagation();
                        setTaskDurations((prev) => ({
                          ...prev,
                          [task._id]: Number(e.target.value),
                        }));
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="h-6 px-1 text-[10px] font-semibold rounded border border-border/50 bg-secondary/50 text-muted-foreground hover:text-foreground cursor-pointer focus:outline-none"
                      title="Set scheduled block duration"
                    >
                      <option value={15}>15m</option>
                      <option value={30}>30m</option>
                      <option value={45}>45m</option>
                      <option value={60}>1h</option>
                      <option value={90}>1.5h</option>
                      <option value={120}>2h</option>
                    </select>

                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() =>
                        onScheduleTask(
                          task._id,
                          taskDurations[task._id] || defaultDuration
                        )
                      }
                      className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0"
                      title={`Schedule for ${taskDurations[task._id] || defaultDuration} mins`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto space-y-2 pr-1 animate-in fade-in-50 duration-200">
          {filteredRoutines.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-36 text-center p-4 border border-dashed border-border/50 rounded-xl space-y-2">
              <Repeat className="w-6 h-6 text-muted-foreground/50" />
              <p className="text-xs font-medium text-muted-foreground">
                {searchQuery ? "No matching routines found." : "No routines scheduled for this day."}
              </p>
            </div>
          ) : (
            filteredRoutines.map((routine) => {
              const occId = (routine._id || routine.id).toString();
              const isScheduled = scheduledRoutineOccIds.has(occId);
              const isCompleted = routine.status === "completed";
              const isSkipped = routine.status === "skipped";
              const isEligible = !isScheduled && !isCompleted && !isSkipped;
              const duration = routineDurations[occId] || routine.estimatedMinutes || 30;
              const routineTitle = routine.snapshotTitle || routine.titleSnapshot || routine.title || "Routine";
              const totalSteps = routine.totalSteps ?? (Array.isArray(routine.steps) ? routine.steps.length : 0);
              const completedSteps = routine.completedSteps ?? (Array.isArray(routine.steps) ? routine.steps.filter((s) => s.status === "completed").length : 0);

              return (
                <div
                  key={occId}
                  draggable={isEligible}
                  onDragStart={(e) => handleRoutineDragStart(e, routine)}
                  data-testid={`routine-queue-item-${occId}`}
                  className={`group flex items-center justify-between p-2.5 rounded-xl border transition-all ${
                    isEligible
                      ? "bg-background/90 hover:bg-background border-border/60 hover:border-violet-500/50 shadow-2xs cursor-grab active:cursor-grabbing"
                      : "bg-secondary/30 border-border/40 opacity-70"
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {isEligible ? (
                      <GripVertical className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-foreground/80 mt-0.5 shrink-0 transition-colors" />
                    ) : isCompleted ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 mt-0.5 shrink-0" />
                    ) : (
                      <Repeat className="w-3.5 h-3.5 text-muted-foreground/50 mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0 space-y-0.5">
                      <p className={`text-xs font-semibold truncate ${isCompleted ? "line-through text-muted-foreground" : "text-foreground"}`}>
                        {routineTitle}
                      </p>

                      <div className="flex items-center gap-2 text-[10px] text-muted-foreground flex-wrap">
                        <span className="inline-flex items-center gap-1 text-[9px] font-semibold uppercase tracking-wider px-1.5 py-0.2 rounded bg-violet-500/15 text-violet-700 dark:text-violet-300 border border-violet-500/25">
                          <Repeat className="w-2.5 h-2.5" />
                          <span>Routine</span>
                        </span>

                        {totalSteps > 0 && (
                          <span>
                            {completedSteps}/{totalSteps} steps
                          </span>
                        )}

                        {routine.targetTime && (
                          <span className="flex items-center gap-0.5 font-mono">
                            <Clock className="w-2.5 h-2.5" />
                            <span>{routine.targetTime}</span>
                          </span>
                        )}

                        {isScheduled && (
                          <span className="text-emerald-500 font-medium">
                            Scheduled
                          </span>
                        )}
                        {isCompleted && (
                          <span className="text-muted-foreground font-medium">
                            Completed
                          </span>
                        )}
                        {isSkipped && (
                          <span className="text-amber-500 font-medium">
                            Skipped
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {isEligible && (
                    <div className="flex items-center gap-1 shrink-0 ml-1">
                      <select
                        value={routineDurations[occId] || routine.estimatedMinutes || 30}
                        onChange={(e) => {
                          e.stopPropagation();
                          setRoutineDurations((prev) => ({
                            ...prev,
                            [occId]: Number(e.target.value),
                          }));
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="h-6 px-1 text-[10px] font-semibold rounded border border-border/50 bg-secondary/50 text-muted-foreground hover:text-foreground cursor-pointer focus:outline-none"
                        title="Set scheduled routine duration"
                      >
                        <option value={15}>15m</option>
                        <option value={30}>30m</option>
                        <option value={45}>45m</option>
                        <option value={60}>1h</option>
                        <option value={90}>1.5h</option>
                        <option value={120}>2h</option>
                      </select>

                      <Button
                        size="icon"
                        variant="ghost"
                        data-testid={`schedule-routine-btn-${occId}`}
                        onClick={() =>
                          onScheduleRoutine(
                            occId,
                            routineDurations[occId] || routine.estimatedMinutes || 30
                          )
                        }
                        className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0"
                        title={`Schedule routine for ${duration} mins`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
