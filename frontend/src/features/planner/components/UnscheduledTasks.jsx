import { useState, useMemo } from "react";
import {
  Search,
  Plus,
  GripVertical,
  Target,
  CheckCircle2,
  Calendar,
  Clock,
  Repeat,
  X,
} from "lucide-react";
import { Card } from "@/components/ui/card.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import { getTaskProductDate, getTaskScheduleInfo } from "@/utils/dateUtils.js";
import {
  buildExcludedDecomposedParentIds,
  buildTaskMap,
  getParentTitle,
  isActionableTimelineBacklogTask,
} from "../utils/taskHierarchy.js";
import { attachCompactDragPreview } from "../utils/dragPreview.js";

const DURATION_OPTIONS = [15, 30, 45, 60, 90, 120];
const formatDurationLabel = (mins) => (mins >= 60 ? `${mins / 60}h` : `${mins}m`);

export default function UnscheduledTasks({
  tasks = [],
  goals = [],
  scheduledBlocks = [],
  routineOccurrences = [],
  selectedDate,
  onScheduleTask,
  onScheduleRoutine,
  onOpenCreateTask,
  queueType: controlledQueueType,
  onQueueTypeChange,
  filterMode: controlledFilterMode,
  onFilterModeChange,
  routineFilterMode: controlledRoutineFilterMode,
  onRoutineFilterModeChange,
  searchQuery: controlledSearchQuery,
  onSearchQueryChange,
}) {
  const [localQueueType, setLocalQueueType] = useState("tasks"); // 'tasks' | 'routines'
  const [localFilterMode, setLocalFilterMode] = useState("all"); // 'all' | 'planned' | 'unscheduled'
  const [localRoutineFilterMode, setLocalRoutineFilterMode] = useState("all"); // 'all' | 'unscheduled' | 'completed'
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const queueType =
    controlledQueueType !== undefined ? controlledQueueType : localQueueType;
  const setQueueType = onQueueTypeChange || setLocalQueueType;
  const filterMode =
    controlledFilterMode !== undefined ? controlledFilterMode : localFilterMode;
  const setFilterMode = onFilterModeChange || setLocalFilterMode;
  const routineFilterMode =
    controlledRoutineFilterMode !== undefined
      ? controlledRoutineFilterMode
      : localRoutineFilterMode;
  const setRoutineFilterMode =
    onRoutineFilterModeChange || setLocalRoutineFilterMode;
  const searchQuery =
    controlledSearchQuery !== undefined ? controlledSearchQuery : localSearchQuery;
  const setSearchQuery = onSearchQueryChange || setLocalSearchQuery;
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
  const excludedParentIds = useMemo(
    () => buildExcludedDecomposedParentIds(tasks),
    [tasks]
  );

  const filteredTasks = useMemo(() => {
    const hasSearch = Boolean(searchQuery.trim());
    const query = hasSearch ? searchQuery.toLowerCase() : "";
    return tasks.filter((t) => {
      // Exclude closed tasks and container parents with active scheduled children
      if (!isActionableTimelineBacklogTask(t, excludedParentIds)) return false;

      // Filter Mode
      if (filterMode === "unscheduled" && scheduledTaskIds.has(t._id.toString())) {
        return false;
      }
      if (filterMode === "planned") {
        const taskDateStr = getTaskProductDate(t);
        if (!taskDateStr || taskDateStr !== selectedDate) return false;
      }

      // Search Query
      if (hasSearch) {
        const matchesTitle = t.title.toLowerCase().includes(query);
        const matchesDescription = t.description?.toLowerCase().includes(query);
        if (!matchesTitle && !matchesDescription) return false;
      }

      return true;
    });
  }, [tasks, excludedParentIds, filterMode, scheduledTaskIds, selectedDate, searchQuery]);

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
    attachCompactDragPreview(e, {
      title: task.title || "Schedule task",
      subtitle: `${formatDurationLabel(duration)} task block`,
      accent: "primary",
    });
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
    const routineTitle =
      routine.snapshotTitle || routine.titleSnapshot || routine.title || "Routine";
    e.dataTransfer.setData(
      "application/json",
      JSON.stringify({
        type: "new_routine",
        routineOccurrenceId: routine._id || routine.id,
        durationMinutes: duration,
      })
    );
    e.dataTransfer.effectAllowed = "copyMove";
    attachCompactDragPreview(e, {
      title: routineTitle,
      subtitle: `${formatDurationLabel(duration)} routine block`,
      accent: "routine",
    });
  };

  const goalsMap = useMemo(() => {
    const map = new Map();
    goals.forEach((g) => map.set(g._id.toString(), g.title));
    return map;
  }, [goals]);

  return (
    <Card className="flex flex-col h-[620px] sm:h-[680px] bg-card border-border rounded-2xl shadow-xs overflow-hidden">
      {/* Header & Search/Filter Section */}
      <div className="p-4 border-b border-border/60 bg-muted/20 space-y-3 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {queueType === "routines" ? "Routine Queue" : "Task Queue"}
            </h3>
            <p className="text-[11px] text-muted-foreground">
              {queueType === "routines"
                ? "Drag routines onto timeline or click +"
                : "Drag onto timeline or click + to schedule"}
            </p>
          </div>

          {queueType === "tasks" && (
            <Button
              size="sm"
              variant="outline"
              onClick={onOpenCreateTask}
              className="h-7 px-2.5 rounded-lg text-xs font-semibold gap-1"
            >
              <Plus className="w-3.5 h-3.5" /> New
            </Button>
          )}
        </div>

        {/* Switcher: Tasks vs Routines */}
        <div className="flex items-center gap-1 p-0.5 bg-secondary/60 rounded-xl border border-border/40 text-xs">
          <Button
            type="button"
            size="sm"
            variant={queueType === "tasks" ? "secondary" : "ghost"}
            onClick={() => setQueueType("tasks")}
            className={`flex-1 h-7 rounded-lg text-xs font-medium gap-1.5 ${
              queueType === "tasks"
                ? "bg-background text-foreground font-semibold shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <span>Tasks</span>
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-mono">
              {filteredTasks.length}
            </Badge>
          </Button>
          <Button
            type="button"
            size="sm"
            variant={queueType === "routines" ? "secondary" : "ghost"}
            data-testid="tab-routines-queue"
            onClick={() => setQueueType("routines")}
            className={`flex-1 h-7 rounded-lg text-xs font-medium gap-1.5 ${
              queueType === "routines"
                ? "bg-background text-foreground font-semibold shadow-2xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Repeat className="w-3 h-3 text-info" />
            <span>Routines</span>
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-mono">
              {routineOccurrences.length}
            </Badge>
          </Button>
        </div>

        {/* Search Input with Clear Button */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
          <Input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={queueType === "routines" ? "Search routines" : "Search tasks"}
            placeholder={queueType === "routines" ? "Search routines..." : PLACEHOLDERS.tasks.search}
            className="pl-8 pr-8 h-8 text-xs rounded-lg bg-background/70"
          />
          {searchQuery && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Clear queue search"
              onClick={() => setSearchQuery("")}
              className="absolute right-1 top-1/2 -translate-y-1/2 h-6 w-6 text-muted-foreground hover:text-foreground"
            >
              <X className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>

        {/* Filter tabs & Duration presets */}
        {queueType === "tasks" ? (
          <div className="space-y-2">
            <div className="flex items-center gap-1 p-0.5 bg-secondary/50 rounded-lg border border-border/30">
              {[
                { id: "all", label: "All Active" },
                { id: "unscheduled", label: "Unscheduled" },
                { id: "planned", label: "Planned" },
              ].map((tab) => (
                <Button
                  key={tab.id}
                  type="button"
                  size="xs"
                  variant={filterMode === tab.id ? "secondary" : "ghost"}
                  onClick={() => setFilterMode(tab.id)}
                  className={`flex-1 h-6 rounded-md text-[11px] font-medium ${
                    filterMode === tab.id
                      ? "bg-background text-foreground font-semibold shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted-foreground px-0.5">
              <span className="flex items-center gap-1 font-medium shrink-0">
                <Clock className="w-3 h-3 text-primary" />
                <span>Default:</span>
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {DURATION_OPTIONS.map((dur) => (
                  <Button
                    key={dur}
                    type="button"
                    size="xs"
                    variant={defaultDuration === dur ? "default" : "ghost"}
                    onClick={() => setDefaultDuration(dur)}
                    className="h-5 px-1.5 rounded text-[10px] font-medium"
                    title={`Set default scheduling duration to ${dur}m`}
                  >
                    {formatDurationLabel(dur)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-1 p-0.5 bg-secondary/50 rounded-lg border border-border/30">
              {[
                { id: "all", label: "All Routines" },
                { id: "unscheduled", label: "Unscheduled" },
                { id: "completed", label: "Completed" },
              ].map((tab) => (
                <Button
                  key={tab.id}
                  type="button"
                  size="xs"
                  variant={routineFilterMode === tab.id ? "secondary" : "ghost"}
                  onClick={() => setRoutineFilterMode(tab.id)}
                  className={`flex-1 h-6 rounded-md text-[11px] font-medium ${
                    routineFilterMode === tab.id
                      ? "bg-background text-foreground font-semibold shadow-2xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tab.label}
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-muted-foreground px-0.5">
              <span className="flex items-center gap-1 font-medium shrink-0">
                <Clock className="w-3 h-3 text-info" />
                <span>Default:</span>
              </span>
              <div className="flex flex-wrap items-center gap-1">
                {DURATION_OPTIONS.map((dur) => (
                  <Button
                    key={dur}
                    type="button"
                    size="xs"
                    variant={defaultRoutineDuration === dur ? "default" : "ghost"}
                    onClick={() => setDefaultRoutineDuration(dur)}
                    className="h-5 px-1.5 rounded text-[10px] font-medium"
                    title={`Set default routine duration to ${dur}m`}
                  >
                    {formatDurationLabel(dur)}
                  </Button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Queue List */}
      {queueType === "tasks" ? (
        <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
          {filteredTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-36 text-center p-4 border border-dashed border-border/60 rounded-xl space-y-2">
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

              const taskProductDate = getTaskProductDate(task);
              const scheduleInfo = getTaskScheduleInfo(task);
              const isDifferentDate = taskProductDate && taskProductDate !== selectedDate;
              const currentDur = taskDurations[task._id] || defaultDuration;

              return (
                <div
                  key={task._id}
                  draggable={true}
                  onDragStart={(e) => handleDragStart(e, task)}
                  className={`group flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors cursor-grab active:cursor-grabbing ${
                    isScheduled
                      ? "bg-muted/35 border-border/50 opacity-80"
                      : "bg-background/50 hover:bg-muted/35 border-border/60 hover:border-primary/45 shadow-2xs"
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <GripVertical className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-foreground/80 mt-0.5 shrink-0 transition-colors" />
                    <div className="min-w-0 flex-1 space-y-1">
                      {parentTitle && (
                        <p className="text-[10px] text-muted-foreground truncate">
                          {parentTitle} › <span className="sr-only">{task.title}</span>
                        </p>
                      )}
                      <p className="text-xs font-semibold text-foreground truncate" title={task.title}>
                        {task.title}
                      </p>

                      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground flex-wrap">
                        {goalTitle && (
                          <Badge
                            variant="secondary"
                            className="h-4 px-1.5 text-[10px] font-medium justify-start max-w-[130px]"
                          >
                            <Target className="w-2.5 h-2.5 shrink-0" />
                            <span className="truncate min-w-0">{goalTitle}</span>
                          </Badge>
                        )}

                        {task.priority && (
                          <span
                            className={`capitalize font-semibold ${
                              task.priority === "high"
                                ? "text-destructive"
                                : task.priority === "medium"
                                ? "text-warning"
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
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 text-[10px] font-medium border-info/30 text-info bg-info/10 gap-1"
                            title={`Planned for ${scheduleInfo.label}`}
                          >
                            <Calendar className="w-2.5 h-2.5 shrink-0" />
                            <span>{scheduleInfo.compactLabel}</span>
                          </Badge>
                        )}

                        {isScheduled && (
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 text-[10px] font-medium border-success/30 text-success bg-success/10"
                          >
                            Scheduled
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-1 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Select
                      value={String(currentDur)}
                      onValueChange={(val) =>
                        setTaskDurations((prev) => ({
                          ...prev,
                          [task._id]: Number(val),
                        }))
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label={`Duration for ${task.title}`}
                        className="h-7 w-14 px-2 text-[11px] font-medium rounded-lg border-border/60 bg-background/60"
                      >
                        <SelectValue>{formatDurationLabel(currentDur)}</SelectValue>
                      </SelectTrigger>
                      <SelectContent align="end" className="w-20 min-w-(--anchor-width) text-xs">
                        {DURATION_OPTIONS.map((dur) => (
                          <SelectItem key={dur} value={String(dur)} className="text-xs">
                            {formatDurationLabel(dur)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Button
                      size="icon-xs"
                      variant="ghost"
                      onClick={() => onScheduleTask(task._id, currentDur)}
                      className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0"
                      aria-label={`Schedule ${task.title}`}
                      title={`Schedule for ${currentDur} mins`}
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
        <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
          {filteredRoutines.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-36 text-center p-4 border border-dashed border-border/60 rounded-xl space-y-2">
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
              const duration =
                routineDurations[occId] || routine.estimatedMinutes || defaultRoutineDuration || 30;
              const routineTitle =
                routine.snapshotTitle || routine.titleSnapshot || routine.title || "Routine";
              const totalSteps =
                routine.totalSteps ?? (Array.isArray(routine.steps) ? routine.steps.length : 0);
              const completedSteps =
                routine.completedSteps ??
                (Array.isArray(routine.steps)
                  ? routine.steps.filter((s) => s.status === "completed").length
                  : 0);

              return (
                <div
                  key={occId}
                  draggable={isEligible}
                  onDragStart={(e) => handleRoutineDragStart(e, routine)}
                  data-testid={`routine-queue-item-${occId}`}
                  className={`group flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                    isEligible
                      ? "bg-background/50 hover:bg-muted/35 border-border/60 hover:border-info/50 shadow-2xs cursor-grab active:cursor-grabbing"
                      : "bg-muted/35 border-border/50 opacity-80"
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {isEligible ? (
                      <GripVertical className="w-3.5 h-3.5 text-muted-foreground/50 group-hover:text-foreground/80 mt-0.5 shrink-0 transition-colors" />
                    ) : isCompleted ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-success mt-0.5 shrink-0" />
                    ) : (
                      <Repeat className="w-3.5 h-3.5 text-muted-foreground/50 mt-0.5 shrink-0" />
                    )}
                    <div className="min-w-0 flex-1 space-y-1">
                      <p
                        className={`text-xs font-semibold truncate ${
                          isCompleted ? "line-through text-muted-foreground" : "text-foreground"
                        }`}
                      >
                        {routineTitle}
                      </p>

                      <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground flex-wrap">
                        <Badge
                          variant="outline"
                          className="h-4 px-1.5 text-[9px] font-semibold uppercase tracking-wider border-info/30 text-info bg-info/10 gap-1"
                        >
                          <Repeat className="w-2.5 h-2.5" />
                          <span>Routine</span>
                        </Badge>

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
                          <Badge
                            variant="outline"
                            className="h-4 px-1.5 text-[10px] font-medium border-success/30 text-success bg-success/10"
                          >
                            Scheduled
                          </Badge>
                        )}
                        {isCompleted && (
                          <span className="text-muted-foreground font-medium">Completed</span>
                        )}
                        {isSkipped && (
                          <span className="text-warning font-medium">Skipped</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {isEligible && (
                    <div
                      className="flex items-center gap-1 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Select
                        value={String(duration)}
                        onValueChange={(val) =>
                          setRoutineDurations((prev) => ({
                            ...prev,
                            [occId]: Number(val),
                          }))
                        }
                      >
                        <SelectTrigger
                          size="sm"
                          aria-label={`Duration for ${routineTitle}`}
                          className="h-7 w-14 px-2 text-[11px] font-medium rounded-lg border-border/60 bg-background/60"
                        >
                          <SelectValue>{formatDurationLabel(duration)}</SelectValue>
                        </SelectTrigger>
                        <SelectContent align="end" className="w-20 min-w-(--anchor-width) text-xs">
                          {DURATION_OPTIONS.map((dur) => (
                            <SelectItem key={dur} value={String(dur)} className="text-xs">
                              {formatDurationLabel(dur)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      <Button
                        size="icon-xs"
                        variant="ghost"
                        data-testid={`schedule-routine-btn-${occId}`}
                        onClick={() => onScheduleRoutine(occId, duration)}
                        className="h-7 w-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary shrink-0"
                        aria-label={`Schedule ${routineTitle}`}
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
    </Card>
  );
}
