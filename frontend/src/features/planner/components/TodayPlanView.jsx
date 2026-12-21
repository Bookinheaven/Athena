import { useState, useMemo } from "react";
import {
  Play,
  CheckCircle2,
  Circle,
  Plus,
  Calendar,
  Trash2,
  Edit2,
  MinusCircle,
  Search,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import { Input } from "@/components/ui/input.jsx";
import { isTaskPlannedForToday, getTaskScheduleInfo } from "@/utils/dateUtils.js";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import {
  buildExcludedDecomposedParentIds,
  buildTaskMap,
  getParentTitle,
  isActionableTodayTask,
  isExcludedDecomposedParent,
} from "../utils/taskHierarchy.js";

export default function TodayPlanView({
  tasks = [],
  goals = [],
  onToggleStatus,
  onStartFocus,
  onAddToToday,
  onRemoveFromToday,
  onEditTask,
  onDeleteTask,
  onOpenCreateTask,
  unplannedSearch: controlledSearch,
  onUnplannedSearchChange,
}) {
  const [localUnplannedSearch, setLocalUnplannedSearch] = useState("");
  const unplannedSearch =
    controlledSearch !== undefined ? controlledSearch : localUnplannedSearch;
  const setUnplannedSearch =
    onUnplannedSearchChange || setLocalUnplannedSearch;

  const taskMap = useMemo(() => buildTaskMap(tasks), [tasks]);
  const excludedParentIds = useMemo(
    () => buildExcludedDecomposedParentIds(tasks),
    [tasks]
  );
  const goalsById = useMemo(() => {
    const map = new Map();
    for (const g of goals) {
      const id = g?._id || g?.id;
      if (id) map.set(String(id), g);
    }
    return map;
  }, [goals]);

  const todayTasks = useMemo(() => {
    return tasks
      .filter((t) => isActionableTodayTask(t, excludedParentIds))
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [tasks, excludedParentIds]);

  const completedTodayTasks = useMemo(() => {
    return todayTasks.filter((t) => t.status === "completed");
  }, [todayTasks]);

  const unplannedTasks = useMemo(() => {
    const query = unplannedSearch.trim().toLowerCase();
    return tasks.filter((t) => {
      if (t.status === "completed" || t.status === "cancelled") return false;
      if (isTaskPlannedForToday(t)) return false;
      if (isExcludedDecomposedParent(t, excludedParentIds)) return false;
      if (query && !t.title.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [tasks, excludedParentIds, unplannedSearch]);

  return (
    <div className="space-y-6">
      {/* Overview header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-1">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Today's Plan</h2>
          <p className="text-sm text-muted-foreground">
            {todayTasks.length === 0
              ? "No tasks scheduled for today yet."
              : `${todayTasks.length} ${todayTasks.length === 1 ? "task" : "tasks"
              } planned · ${completedTodayTasks.length} completed`}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Today's Tasks List */}
        <div className="lg:col-span-7 xl:col-span-8 min-w-0 space-y-3">
          {todayTasks.length > 0 ? (
            todayTasks.map((task) => {
              const isCompleted = task.status === "completed";
              const goalObj = task.goal ? goalsById.get(String(task.goal)) || null : null;
              const parentTitle = getParentTitle(task, taskMap);

              return (
                <div
                  key={task._id}
                  className={`group flex items-center justify-between gap-3 p-4 rounded-xl border transition-all duration-200 ${isCompleted
                      ? "bg-secondary/30 border-transparent opacity-65"
                      : "bg-card border-border hover:border-border/80 shadow-2xs"
                    }`}
                >
                  {/* Left: Checkbox + Title + Meta */}
                  <div className="flex items-center gap-3.5 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => onToggleStatus(task._id, task.status)}
                      className="shrink-0 text-muted-foreground hover:text-foreground transition-colors rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card cursor-pointer"
                      aria-label={
                        isCompleted ? "Mark task as incomplete" : "Mark task as complete"
                      }
                    >
                      {isCompleted ? (
                        <CheckCircle2 className="w-5 h-5 text-primary" />
                      ) : (
                        <Circle className="w-5 h-5 hover:text-primary transition-colors" />
                      )}
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      {parentTitle && (
                        <p className="text-[11px] text-muted-foreground truncate">
                          {parentTitle} › <span className="sr-only">{task.title}</span>
                        </p>
                      )}
                      <p
                        className={`text-sm font-medium truncate ${isCompleted
                            ? "line-through text-muted-foreground"
                            : "text-card-foreground"
                          }`}
                      >
                        {task.title}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {goalObj && (
                          <span className="font-medium text-foreground/80">
                            {goalObj.title}
                          </span>
                        )}
                        {goalObj && task.priority === "high" && (
                          <span>·</span>
                        )}
                        {task.priority === "high" && (
                          <span className="text-destructive font-medium">
                            High Priority
                          </span>
                        )}
                        {task.estimatedMinutes != null && (
                          <>
                            {(goalObj || task.priority === "high") && <span>·</span>}
                            <span className="font-mono text-[11px] text-muted-foreground">
                              ~{task.estimatedMinutes}m
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Right: Actions */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {!isCompleted && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2.5 text-xs font-semibold gap-1.5 text-primary hover:text-primary hover:bg-primary/10 rounded-lg"
                        onClick={() => onStartFocus(task)}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Focus
                      </Button>
                    )}

                    {!isCompleted && task.status !== "cancelled" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground rounded-lg"
                        title="Remove from Today's Plan"
                        onClick={() => onRemoveFromToday(task._id)}
                      >
                        <MinusCircle className="w-4 h-4" />
                        <span className="sr-only">Remove from Today</span>
                      </Button>
                    )}

                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs text-muted-foreground hover:text-foreground rounded-lg"
                      onClick={() => onEditTask(task)}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                      <span className="sr-only">Edit</span>
                    </Button>

                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive rounded-lg"
                      onClick={() => onDeleteTask(task._id)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="sr-only">Delete</span>
                    </Button>
                  </div>
                </div>
              );
            })
          ) : (
            <Card className="border-border bg-card shadow-xs rounded-2xl">
              <CardContent className="p-8 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center mx-auto">
                  <Calendar className="w-6 h-6" />
                </div>
                <div className="space-y-1.5 max-w-md mx-auto">
                  <h3 className="text-base font-semibold text-foreground">
                    Nothing planned for today
                  </h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Decide what you want to achieve today. Pull tasks from your
                    inventory on the right or create a new task.
                  </p>
                </div>
                <Button
                  size="sm"
                  onClick={onOpenCreateTask}
                  className="rounded-xl font-semibold gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Create Task
                </Button>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Column: Add from Tasks Inventory */}
        <div className="lg:col-span-5 xl:col-span-4 min-w-0">
          <Card className="lg:sticky lg:top-6 border-border bg-card shadow-xs rounded-2xl flex flex-col max-h-[520px] lg:max-h-[calc(100vh-var(--titlebar-height,0px)-16.5rem)] overflow-hidden">
            <CardContent className="p-5 flex flex-col gap-4 flex-1 min-h-0">
              <div className="flex items-center justify-between shrink-0">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Task Inventory ({unplannedTasks.length})
                </h3>
              </div>

              {/* Search unplanned */}
              <div className="relative shrink-0">
                <Search className="w-4 h-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  placeholder={PLACEHOLDERS.tasks.filterAvailable}
                  value={unplannedSearch}
                  onChange={(e) => setUnplannedSearch(e.target.value)}
                  className="pl-9 h-9 text-xs rounded-xl"
                />
              </div>

              {/* Available tasks list */}
              <div
                data-testid="task-inventory-scroll"
                className="space-y-2 flex-1 min-h-0 overflow-y-auto custom-scrollbar pr-1"
              >
                {unplannedTasks.length > 0 ? (
                  unplannedTasks.map((task) => {
                    const goalObj = task.goal ? goalsById.get(String(task.goal)) || null : null;
                    const scheduleInfo = getTaskScheduleInfo(task);
                    const parentTitle = getParentTitle(task, taskMap);

                    return (
                      <div
                        key={task._id}
                        className="p-3 bg-secondary/30 hover:bg-secondary/60 rounded-xl border border-border/40 transition-colors flex items-center justify-between gap-3 group"
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          {parentTitle && (
                            <p className="text-[10px] text-muted-foreground truncate">
                              {parentTitle} › <span className="sr-only">{task.title}</span>
                            </p>
                          )}
                          <p className="text-xs font-medium text-foreground truncate">
                            {task.title}
                          </p>
                          <div className="flex items-center gap-2 flex-wrap">
                            {goalObj && (
                              <span className="text-[11px] text-muted-foreground truncate max-w-[120px]">
                                {goalObj.title}
                              </span>
                            )}
                            {scheduleInfo.productDate && (
                              <Badge
                                variant="secondary"
                                className={`text-[10px] font-medium px-1.5 py-0 h-4 rounded ${
                                  scheduleInfo.isTomorrow
                                    ? "bg-info/10 text-info border-info/20"
                                    : scheduleInfo.isOverdue
                                    ? "bg-warning/10 text-warning border-warning/20"
                                    : "bg-secondary text-muted-foreground border-border"
                                }`}
                              >
                                {scheduleInfo.compactLabel}
                              </Badge>
                            )}
                          </div>
                        </div>

                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2.5 text-xs font-medium rounded-lg shrink-0 gap-1 bg-card hover:bg-primary hover:text-primary-foreground transition-colors"
                          onClick={() => onAddToToday(task._id)}
                          title="Move to Today's Plan"
                        >
                          <Plus className="w-3 h-3" />
                          Add
                        </Button>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-center py-6 text-xs text-muted-foreground">
                    {unplannedSearch
                      ? "No matching tasks found."
                      : "No unassigned tasks available."}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
