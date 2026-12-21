import { useMemo, useState, useRef } from "react";
import {
  Target,
  Plus,
  ArrowLeft,
  CheckCircle2,
  Circle,
  Play,
  Edit2,
  Trash2,
  Search,
  X,
  Calendar,
  Clock,
  Repeat,
  AlertCircle,
  RotateCcw,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Skeleton } from "@/components/ui/skeleton.jsx";
import { getTaskScheduleInfo } from "@/utils/dateUtils.js";
import { getTaskId } from "../utils/taskHierarchy.js";
import {
  computeGoalMetrics,
  formatGoalDateShort,
  getGoalDeadlineInfo,
} from "../utils/goalUtils.js";

function formatRecurrenceBrief(routine) {
  const rec = routine?.recurrence?.type || routine?.recurrenceType || "daily";
  if (rec === "daily") return "Daily";
  if (rec === "weekdays") return "Weekdays";
  if (rec === "weekly") return "Weekly";
  if (rec === "custom") return "Custom schedule";
  return "Recurring";
}

function getDeadlineBadgeToneClass(tone) {
  if (tone === "destructive") {
    return "bg-destructive/10 text-destructive border-destructive/25";
  }
  if (tone === "warning") {
    return "bg-warning/10 text-warning border-warning/25";
  }
  return "bg-secondary text-muted-foreground border-border";
}

export default function GoalsView({
  goals = [],
  tasks = [],
  routines = [],
  selectedGoalId = null,
  onSelectGoal,
  onToggleTaskStatus,
  onStartFocus,
  onEditGoal,
  onDeleteGoal,
  onOpenCreateGoal,
  onOpenCreateTaskForGoal,
  onCreateTask = null,
  onSaveGoal = null,
  isLoading = false,
  isError = false,
  error = null,
  onRetry = null,
  filter: controlledFilter,
  onFilterChange,
  search: controlledSearch,
  onSearchChange,
}) {
  const [localFilter, setLocalFilter] = useState("all");
  const [localSearch, setLocalSearch] = useState("");
  const [quickTaskTitle, setQuickTaskTitle] = useState("");
  const [quickTaskError, setQuickTaskError] = useState("");
  const [isQuickAddingTask, setIsQuickAddingTask] = useState(false);
  const [isTogglingGoalStatus, setIsTogglingGoalStatus] = useState(false);
  const quickAddSubmittingRef = useRef(false);

  const filter = controlledFilter !== undefined ? controlledFilter : localFilter;
  const setFilter = onFilterChange || setLocalFilter;
  const search = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setSearch = onSearchChange || setLocalSearch;

  const goalsById = useMemo(() => {
    const map = new Map();
    for (const g of goals) {
      const id = g?._id || g?.id;
      if (id) map.set(String(id), g);
    }
    return map;
  }, [goals]);

  const tasksByGoal = useMemo(() => {
    const map = new Map();
    for (const task of tasks) {
      const rawGoal = task.goal;
      const gid =
        rawGoal && typeof rawGoal === "object"
          ? rawGoal._id || rawGoal.id
          : rawGoal;
      if (!gid) continue;
      const key = String(gid);
      let bucket = map.get(key);
      if (!bucket) {
        bucket = [];
        map.set(key, bucket);
      }
      bucket.push(task);
    }
    return map;
  }, [tasks]);

  const routinesByGoal = useMemo(() => {
    const map = new Map();
    for (const routine of routines) {
      const rawGoal = routine?.goal ?? routine?.goalId;
      const gid =
        rawGoal && typeof rawGoal === "object"
          ? rawGoal._id || rawGoal.id
          : rawGoal;
      if (!gid) continue;
      const key = String(gid);
      let bucket = map.get(key);
      if (!bucket) {
        bucket = [];
        map.set(key, bucket);
      }
      bucket.push(routine);
    }
    return map;
  }, [routines]);

  const goalStats = useMemo(() => {
    const statsMap = {};
    for (const g of goals) {
      const id = g?._id || g?.id;
      if (!id) continue;
      const key = String(id);
      statsMap[key] = computeGoalMetrics(
        g,
        tasksByGoal.get(key) || [],
        routinesByGoal.get(key) || []
      );
    }
    return statsMap;
  }, [goals, tasksByGoal, routinesByGoal]);

  const statusCounts = useMemo(() => {
    let active = 0;
    let completed = 0;
    for (const g of goals) {
      if (g.status === "completed") completed += 1;
      else if (g.status !== "archived") active += 1;
    }
    return { all: goals.length, active, completed };
  }, [goals]);

  const filteredGoals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return goals.filter((goal) => {
      if (filter === "active" && (goal.status === "completed" || goal.status === "archived")) {
        return false;
      }
      if (filter === "completed" && goal.status !== "completed") {
        return false;
      }
      if (q) {
        const inTitle = (goal.title || "").toLowerCase().includes(q);
        const inDesc = (goal.description || "").toLowerCase().includes(q);
        if (!inTitle && !inDesc) return false;
      }
      return true;
    });
  }, [goals, filter, search]);

  const selectedGoal = useMemo(() => {
    if (!selectedGoalId) return null;
    return goalsById.get(String(selectedGoalId)) || null;
  }, [goalsById, selectedGoalId]);

  const selectedGoalKey = selectedGoal ? String(selectedGoal._id || selectedGoal.id) : null;
  const goalTasks = useMemo(
    () => (selectedGoalKey ? tasksByGoal.get(selectedGoalKey) || [] : []),
    [tasksByGoal, selectedGoalKey]
  );

  // If a goal is selected -> show Goal Detail
  if (selectedGoal) {
    const stats =
      goalStats[selectedGoalKey] ||
      computeGoalMetrics(selectedGoal, goalTasks, routinesByGoal.get(selectedGoalKey) || []);
    const deadlineInfo = getGoalDeadlineInfo(selectedGoal);
    const formattedStart = formatGoalDateShort(selectedGoal.startDate);
    const formattedDue = formatGoalDateShort(selectedGoal.dueDate);
    const accentColor = selectedGoal.color || "var(--primary)";
    const isCompletedGoal = selectedGoal.status === "completed";

    const handleInlineTaskSubmit = async (e) => {
      e.preventDefault();
      if (quickAddSubmittingRef.current || isQuickAddingTask) return;
      const cleanTitle = quickTaskTitle.trim();
      if (!cleanTitle) {
        setQuickTaskError("Enter a task title to add it to this goal.");
        return;
      }
      if (!onCreateTask) {
        onOpenCreateTaskForGoal?.(selectedGoalKey);
        return;
      }

      quickAddSubmittingRef.current = true;
      setIsQuickAddingTask(true);
      setQuickTaskError("");
      try {
        const res = await onCreateTask(
          {
            title: cleanTitle,
            goal: selectedGoalKey,
            priority: "medium",
            plannedDate: null,
          },
          null
        );
        if (res === false || res?.ok === false) {
          setQuickTaskError(
            res?.error?.message || res?.error || "Failed to add task."
          );
          return;
        }
        setQuickTaskTitle("");
      } catch (err) {
        setQuickTaskError(err?.message || "Failed to add task.");
      } finally {
        quickAddSubmittingRef.current = false;
        setIsQuickAddingTask(false);
      }
    };

    const handleToggleGoalStatus = async () => {
      if (!onSaveGoal || isTogglingGoalStatus) return;
      const nextStatus = isCompletedGoal ? "active" : "completed";
      setIsTogglingGoalStatus(true);
      try {
        await onSaveGoal({ status: nextStatus }, selectedGoalKey);
      } catch {
        // Parent handler/modal surfaces errors
      } finally {
        setIsTogglingGoalStatus(false);
      }
    };

    return (
      <div className="space-y-6">
        {/* Navigation & Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onSelectGoal(null)}
            className="gap-1.5 text-xs text-muted-foreground hover:text-foreground rounded-lg -ml-2"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> All Goals
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            {onSaveGoal && (
              <Button
                variant="outline"
                size="sm"
                disabled={isTogglingGoalStatus}
                onClick={handleToggleGoalStatus}
                className="gap-1.5 rounded-xl text-xs font-medium"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-primary" />
                {isCompletedGoal ? "Reopen Goal" : "Mark Completed"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5 rounded-xl text-xs font-medium"
              onClick={() => onEditGoal(selectedGoal)}
            >
              <Edit2 className="w-3.5 h-3.5" /> Edit Goal
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5 rounded-xl text-xs text-muted-foreground hover:text-destructive"
              onClick={() => onDeleteGoal(selectedGoalKey)}
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </Button>
          </div>
        </div>

        {/* Goal Hero Card + Linked Sections */}
        <div
          data-testid="goal-detail-scroll"
          className="max-h-[calc(100vh-var(--titlebar-height,0px)-15.5rem)] min-h-[260px] overflow-y-auto custom-scrollbar pr-1.5 space-y-6"
        >
        <Card className="border-border bg-card shadow-xs rounded-2xl overflow-hidden">
          <div className="h-2 w-full" style={{ backgroundColor: accentColor }} />
          <CardContent className="p-6 sm:p-8 space-y-5">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <Target className="w-5 h-5 shrink-0" style={{ color: accentColor }} />
                <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                  {selectedGoal.title}
                </h2>
                <Badge
                  variant={isCompletedGoal ? "secondary" : "outline"}
                  className={
                    isCompletedGoal
                      ? "text-xs font-medium bg-success/10 text-success border-success/25"
                      : "text-xs font-medium text-muted-foreground"
                  }
                >
                  {isCompletedGoal ? "Completed" : "Active"}
                </Badge>
                {deadlineInfo && !isCompletedGoal && (
                  <Badge
                    variant="outline"
                    className={`text-xs font-medium ${getDeadlineBadgeToneClass(deadlineInfo.tone)}`}
                  >
                    {deadlineInfo.detailLabel || deadlineInfo.label}
                  </Badge>
                )}
              </div>

              {selectedGoal.description && (
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {selectedGoal.description}
                </p>
              )}

              {(formattedStart || formattedDue || stats.remainingEffortLabel || stats.linkedRoutinesCount > 0) && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1 text-xs text-muted-foreground">
                  {formattedStart && (
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      Start: <strong className="font-medium text-foreground">{formattedStart}</strong>
                    </span>
                  )}
                  {formattedDue && (
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5" />
                      Due: <strong className="font-medium text-foreground">{formattedDue}</strong>
                    </span>
                  )}
                  {stats.remainingEffortLabel && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Clock className="w-3.5 h-3.5" />
                      Remaining effort:{" "}
                      <strong className="font-medium text-foreground">
                        {stats.remainingEffortLabel}
                      </strong>
                    </span>
                  )}
                  {stats.linkedRoutinesCount > 0 && (
                    <span className="inline-flex items-center gap-1.5 tabular-nums">
                      <Repeat className="w-3.5 h-3.5" />
                      <strong className="font-medium text-foreground">
                        {stats.linkedRoutinesCount}
                      </strong>{" "}
                      {stats.linkedRoutinesCount === 1 ? "linked routine" : "linked routines"}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Progress bar & stats */}
            <div className="space-y-2 pt-3 border-t border-border/50">
              <div className="flex items-center justify-between text-xs font-medium">
                <span className="text-muted-foreground">Progress</span>
                <span className="text-foreground tabular-nums">
                  {!stats.hasTasks
                    ? "No tasks yet"
                    : stats.progress === null
                    ? `${stats.total} ${stats.total === 1 ? "task" : "tasks"} (cancelled)`
                    : `${stats.completed} of ${stats.actionableTotal} tasks completed (${stats.progress}%)`}
                </span>
              </div>
              {stats.hasTasks && stats.progress !== null && (
                <div className="h-2.5 w-full bg-secondary rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full motion-safe:transition-all duration-500"
                    style={{
                      width: `${stats.progress}%`,
                      backgroundColor: accentColor,
                    }}
                  />
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Linked Tasks Section */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Goal Tasks ({goalTasks.length})
            </h3>
            <Button
              size="sm"
              onClick={() => onOpenCreateTaskForGoal(selectedGoalKey)}
              className="gap-1.5 rounded-xl font-semibold shadow-xs"
            >
              <Plus className="w-4 h-4" /> Add Task to Goal
            </Button>
          </div>

          {onCreateTask && !isCompletedGoal && (
            <form onSubmit={handleInlineTaskSubmit} className="space-y-1.5">
              <div className="flex items-center gap-2">
                <Input
                  value={quickTaskTitle}
                  onChange={(e) => {
                    setQuickTaskError("");
                    setQuickTaskTitle(e.target.value);
                  }}
                  placeholder="Quick-add task to this goal..."
                  disabled={isQuickAddingTask}
                  aria-label="Quick-add task to goal"
                  className="h-9 text-xs rounded-xl bg-card"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={isQuickAddingTask}
                  className="h-9 px-3 text-xs font-medium rounded-xl shrink-0"
                >
                  {isQuickAddingTask ? "Adding..." : "Quick Add"}
                </Button>
              </div>
              {quickTaskError && (
                <p role="alert" className="text-xs text-destructive font-medium">
                  {quickTaskError}
                </p>
              )}
            </form>
          )}

          <div className="space-y-2.5">
            {goalTasks.length > 0 ? (
              goalTasks.map((task) => {
                const taskId = getTaskId(task);
                const isCompleted = task.status === "completed";
                const isCancelled = task.status === "cancelled";
                const scheduleInfo = getTaskScheduleInfo(task);

                return (
                  <div
                    key={taskId}
                    className={`group flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 p-3.5 sm:p-4 rounded-xl border transition-all duration-200 ${
                      isCompleted || isCancelled
                        ? "bg-secondary/30 border-transparent opacity-70"
                        : "bg-card border-border hover:border-border/80 shadow-2xs"
                    }`}
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onToggleTaskStatus(taskId, task.status)}
                        aria-label={
                          isCompleted
                            ? `Mark ${task.title} incomplete`
                            : `Mark ${task.title} complete`
                        }
                        className="shrink-0 text-muted-foreground hover:text-foreground transition-colors rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                      >
                        {isCompleted ? (
                          <CheckCircle2 className="w-5 h-5 text-primary" />
                        ) : (
                          <Circle className="w-5 h-5 hover:text-primary transition-colors" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p
                          className={`text-sm font-medium break-words ${
                            isCompleted || isCancelled
                              ? "line-through text-muted-foreground"
                              : "text-card-foreground"
                          }`}
                        >
                          {task.title}
                        </p>
                        {(task.priority === "high" ||
                          task.estimatedMinutes != null ||
                          scheduleInfo.productDate) && (
                          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                            {task.priority === "high" && (
                              <span className="text-destructive font-medium">High</span>
                            )}
                            {scheduleInfo.productDate && (
                              <span>{scheduleInfo.compactLabel}</span>
                            )}
                            {task.estimatedMinutes != null && (
                              <span className="font-mono text-[11px] tabular-nums">
                                ~{task.estimatedMinutes}m
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 pl-8 sm:pl-0">
                      {!isCompleted && !isCancelled && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2.5 text-xs font-semibold gap-1.5 text-primary hover:bg-primary/10 rounded-lg"
                          onClick={() => onStartFocus(task)}
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          Focus
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })
            ) : (
              <Card className="border-border bg-card shadow-xs rounded-2xl">
                <CardContent className="p-8 text-center space-y-3">
                  <p className="text-sm font-medium text-muted-foreground">
                    No tasks assigned to this goal yet.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-xl font-medium gap-1.5"
                    onClick={() => onOpenCreateTaskForGoal(selectedGoalKey)}
                  >
                    <Plus className="w-4 h-4" /> Add First Task
                  </Button>
                </CardContent>
              </Card>
            )}
          </div>
        </div>

        {/* Linked Routines Section (shown when routines exist for this goal) */}
        {stats.linkedRoutines.length > 0 && (
          <div className="space-y-3 pt-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Linked Routines ({stats.linkedRoutines.length})
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {stats.linkedRoutines.map((routine) => {
                const rid = routine._id || routine.id;
                const isPaused = routine.status === "paused";
                return (
                  <Card key={rid} className="border-border bg-card shadow-2xs rounded-xl">
                    <CardContent className="p-4 flex items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <Repeat className="w-3.5 h-3.5 text-primary shrink-0" />
                          <p className="text-sm font-medium text-foreground truncate">
                            {routine.title}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span>{formatRecurrenceBrief(routine)}</span>
                          {routine.estimatedMinutes != null && (
                            <span className="font-mono text-[11px] tabular-nums">
                              ~{routine.estimatedMinutes}m
                            </span>
                          )}
                        </div>
                      </div>
                      <Badge
                        variant="outline"
                        className={`text-[10px] font-medium shrink-0 ${
                          isPaused
                            ? "border-warning/30 bg-warning/10 text-warning"
                            : "border-success/30 bg-success/10 text-success"
                        }`}
                      >
                        {isPaused ? "Paused" : "Active"}
                      </Badge>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        )}
        </div>
      </div>
    );
  }

  // All Goals Grid
  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Goals</h2>
          <p className="text-sm text-muted-foreground">
            Long-term outcomes and projects guiding your daily tasks.
          </p>
        </div>

        {/* Status Filter & Search */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 p-1 bg-secondary/50 rounded-xl border border-border/40">
            {[
              { id: "all", label: "All", count: statusCounts.all },
              { id: "active", label: "Active", count: statusCounts.active },
              { id: "completed", label: "Completed", count: statusCounts.completed },
            ].map((tab) => {
              const isSelected = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  aria-pressed={isSelected}
                  className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-card text-foreground shadow-2xs font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-secondary font-mono tabular-nums text-muted-foreground">
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-56">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search goals..."
              aria-label="Search goals"
              className="pl-8.5 pr-8 h-9 text-xs rounded-xl bg-card"
            />
            {search && (
              <button
                type="button"
                aria-label="Clear goal search"
                onClick={() => setSearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 rounded"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {isLoading ? (
        <div
          data-testid="goals-loading-skeleton"
          className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5"
        >
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-44 w-full rounded-2xl" />
          <Skeleton className="h-44 w-full rounded-2xl" />
        </div>
      ) : isError && goals.length === 0 ? (
        <Card role="alert" className="border-destructive/30 bg-card shadow-xs rounded-2xl">
          <CardContent className="p-8 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center mx-auto">
              <AlertCircle className="w-5 h-5" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h3 className="text-base font-semibold text-foreground">
                Couldn't load goals
              </h3>
              <p className="text-xs text-muted-foreground">
                {typeof error === "string" && error
                  ? error
                  : "An error occurred while loading your goals. Please try again."}
              </p>
            </div>
            {onRetry && (
              <Button
                size="sm"
                variant="outline"
                onClick={onRetry}
                className="rounded-xl font-medium gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Retry
              </Button>
            )}
          </CardContent>
        </Card>
      ) : filteredGoals.length > 0 ? (
        <div
          data-testid="goals-list-scroll"
          className="max-h-[calc(100vh-var(--titlebar-height,0px)-18rem)] min-h-[220px] overflow-y-auto custom-scrollbar p-0.5 pr-1.5"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 pb-1">
          {filteredGoals.map((goal) => {
            const goalId = String(goal._id || goal.id);
            const stats =
              goalStats[goalId] ||
              computeGoalMetrics(goal, tasksByGoal.get(goalId) || [], routinesByGoal.get(goalId) || []);
            const deadlineInfo = getGoalDeadlineInfo(goal);
            const accentColor = goal.color || "var(--primary)";

            return (
              <Card
                key={goalId}
                className="group border-border bg-card hover:border-primary/40 transition-all shadow-xs rounded-2xl overflow-hidden flex flex-col"
              >
                <button
                  type="button"
                  onClick={() => onSelectGoal(goalId)}
                  aria-label={`Open goal ${goal.title}`}
                  className="w-full flex-1 flex flex-col justify-between text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset rounded-2xl"
                >
                  <div className="w-full">
                    <div
                      className="h-1.5 w-full"
                      style={{ backgroundColor: accentColor }}
                    />
                    <CardContent className="p-5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-base font-semibold text-card-foreground group-hover:text-primary transition-colors line-clamp-1 min-w-0">
                          {goal.title}
                        </h3>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {stats.isGoalCompleted && (
                            <Badge
                              variant="secondary"
                              className="text-[10px] font-medium px-1.5 py-0 rounded bg-success/10 text-success border-success/20"
                            >
                              Completed
                            </Badge>
                          )}
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: accentColor }}
                            aria-hidden="true"
                          />
                        </div>
                      </div>

                      {goal.description && (
                        <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                          {goal.description}
                        </p>
                      )}
                    </CardContent>
                  </div>

                  <div className="w-full px-5 pb-5 pt-2.5 space-y-2.5 border-t border-border/40">
                    {!stats.hasTasks ? (
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span>No tasks yet</span>
                        {deadlineInfo && (
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-medium px-1.5 py-0 rounded ${getDeadlineBadgeToneClass(deadlineInfo.tone)}`}
                          >
                            {deadlineInfo.label}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between text-xs text-muted-foreground font-medium tabular-nums">
                          <span>
                            {stats.completed}/{stats.actionableTotal || stats.total} tasks
                          </span>
                          <span>
                            {stats.progress !== null ? `${stats.progress}%` : "Cancelled"}
                          </span>
                        </div>
                        {stats.progress !== null && (
                          <div className="h-2 w-full bg-secondary rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full motion-safe:transition-all duration-500"
                              style={{
                                width: `${stats.progress}%`,
                                backgroundColor: accentColor,
                              }}
                            />
                          </div>
                        )}
                      </>
                    )}

                    {(deadlineInfo || stats.remainingEffortLabel || stats.linkedRoutinesCount > 0) && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
                        <div className="flex flex-wrap items-center gap-2.5">
                          {deadlineInfo?.formattedDate && (
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              {deadlineInfo.formattedDate}
                            </span>
                          )}
                          {stats.remainingEffortLabel && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Clock className="w-3 h-3" />
                              {stats.remainingEffortLabel}
                            </span>
                          )}
                          {stats.linkedRoutinesCount > 0 && (
                            <span className="inline-flex items-center gap-1 tabular-nums">
                              <Repeat className="w-3 h-3" />
                              {stats.linkedRoutinesCount}{" "}
                              {stats.linkedRoutinesCount === 1 ? "routine" : "routines"}
                            </span>
                          )}
                        </div>
                        {stats.hasTasks && deadlineInfo && !stats.isGoalCompleted && (
                          <Badge
                            variant="outline"
                            className={`text-[10px] font-medium px-1.5 py-0 rounded ${getDeadlineBadgeToneClass(deadlineInfo.tone)}`}
                          >
                            {deadlineInfo.label}
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>
                </button>
              </Card>
            );
          })}
          </div>
        </div>
      ) : goals.length > 0 ? (
        <Card className="border-border bg-card shadow-xs rounded-2xl">
          <CardContent className="p-8 text-center space-y-3">
            <p className="text-sm font-medium text-muted-foreground">
              No goals match your filters.
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setFilter("all");
                setSearch("");
              }}
              className="rounded-xl font-medium gap-1.5 text-xs"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Filters
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-border bg-card shadow-xs rounded-2xl">
          <CardContent className="p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
              <Target className="w-6 h-6" />
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-base font-semibold text-foreground">
                No goals yet
              </h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Define your high-level goals to organize tasks and measure sustained progress.
              </p>
            </div>
            <Button
              size="sm"
              onClick={onOpenCreateGoal}
              className="rounded-xl font-semibold gap-1.5"
            >
              <Plus className="w-4 h-4" /> Create Goal
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
