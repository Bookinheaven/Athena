import { useState, useMemo, useEffect, useCallback, useContext } from "react";
import {
  Play,
  CheckCircle2,
  Circle,
  Plus,
  Search,
  Trash2,
  Edit2,
  Target,
  Clock,
  Calendar,
  Square,
  CheckSquare,
  Sun,
  CalendarDays,
  Inbox,
  X,
  SlidersHorizontal,
  ArrowUpDown,
  Check as CheckIcon,
  RotateCcw,
} from "lucide-react";
import toast from "react-hot-toast";
import { AuthContext } from "../../../../contexts/AuthContext.jsx";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu.jsx";
import TaskFrictionBadge from "./TaskFrictionBadge.jsx";
import {
  isTaskPlannedForToday,
  getTaskScheduleInfo,
  getTodayProductDate,
  getTomorrowProductDate,
  formatDisplayDate,
} from "@/utils/dateUtils.js";
import scheduleService from "../../../../services/scheduleService.js";
import taskService from "../../../../services/taskService.js";
import { Input } from "@/components/ui/input.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";

export default function TasksView({
  tasks = [],
  goals = [],
  selectedTaskId = null,
  onSelectTask,
  onToggleStatus,
  onStartFocus,
  onAddToToday,
  onRemoveFromToday,
  onEditTask,
  onDeleteTask,
  onOpenCreateTask,
  onBatchUpdateTasks,
}) {
  const [filter, setFilter] = useState("all");
  const [goalFilter, setGoalFilter] = useState("all");
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [sortBy, setSortBy] = useState("default");
  const [search, setSearch] = useState("");
  const [taskBlocks, setTaskBlocks] = useState([]);
  const [selectedBatchIds, setSelectedBatchIds] = useState(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);

  const authCtx = useContext(AuthContext);
  const currentUserId = authCtx?.user?.id ?? null;

  const [frictionSignal, setFrictionSignal] = useState(null);

  useEffect(() => {
    setFrictionSignal(null);
  }, [currentUserId]);

  useEffect(() => {
    let isMounted = true;
    if (!selectedTaskId) {
      setTaskBlocks([]);
      return;
    }
    scheduleService
      .getScheduleBlocks({ taskId: selectedTaskId })
      .then((res) => {
        if (isMounted) {
          setTaskBlocks(Array.isArray(res) ? res : []);
        }
      })
      .catch(() => {
        if (isMounted) setTaskBlocks([]);
      });
    return () => {
      isMounted = false;
    };
  }, [selectedTaskId]);

  useEffect(() => {
    let isMounted = true;
    if (!selectedTaskId) {
      setFrictionSignal(null);
      return;
    }

    const taskObj = tasks.find((t) => (t._id || t.id) === selectedTaskId);
    if (!taskObj || taskObj.status === "completed" || taskObj.status === "cancelled") {
      setFrictionSignal(null);
      return;
    }

    taskService
      .getTaskFriction(selectedTaskId)
      .then((res) => {
        if (!isMounted) return;
        const data = res?.friction || res?.data || res;
        if (data && data.trigger) {
          setFrictionSignal(data);
        } else {
          setFrictionSignal(null);
        }
      })
      .catch(() => {
        if (isMounted) setFrictionSignal(null);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedTaskId, tasks, currentUserId]);

  const handleDismissFriction = useCallback(async () => {
    const taskId = selectedTaskId;
    if (!taskId) return;
    const prevSignal = frictionSignal;
    setFrictionSignal((prev) =>
      prev
        ? { ...prev, isSuppressed: true, suppressionReason: "dismissed_cooldown" }
        : prev
    );
    try {
      const res = await taskService.dismissTaskFriction(taskId);
      setFrictionSignal((prev) =>
        prev
          ? {
              ...prev,
              isSuppressed: true,
              dismissedUntil: res?.dismissedUntil ?? prev.dismissedUntil ?? null,
              suppressionReason: res?.suppressionReason || "dismissed_cooldown",
              advisoryId: res?.advisory?.id ?? prev.advisoryId ?? null,
              advisoryStatus: res?.advisory?.status ?? "dismissed",
            }
          : prev
      );
    } catch (err) {
      console.error("Failed to dismiss task friction advisory:", err);
      setFrictionSignal(prevSignal);
      toast.error(err?.message || "Failed to dismiss advisory");
    }
  }, [selectedTaskId, frictionSignal]);

  const todayStr = useMemo(() => new Date().toDateString(), []);

  const filteredTasks = useMemo(() => {
    return tasks.filter((t) => {
      // Status filter
      if (
        filter === "active" &&
        (t.status === "completed" || t.status === "cancelled")
      ) {
        return false;
      }
      if (filter === "completed" && t.status !== "completed") {
        return false;
      }
      if (filter === "today") {
        if (!isTaskPlannedForToday(t)) return false;
      }

      // Priority filter
      if (priorityFilter !== "all" && t.priority !== priorityFilter) {
        return false;
      }

      // Goal filter
      if (goalFilter !== "all") {
        if (goalFilter === "none" && t.goal) return false;
        if (goalFilter !== "none" && t.goal !== goalFilter) return false;
      }

      // Search
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesTitle = t.title.toLowerCase().includes(q);
        const matchesDesc = t.description?.toLowerCase().includes(q);
        if (!matchesTitle && !matchesDesc) return false;
      }

      return true;
    });
  }, [tasks, filter, goalFilter, priorityFilter, search, todayStr]);

  const sortedTasks = useMemo(() => {
    const list = [...filteredTasks];
    if (sortBy === "default") return list;

    const priorityWeight = { high: 3, medium: 2, low: 1 };
    list.sort((a, b) => {
      if (sortBy === "priority") {
        return (priorityWeight[b.priority] || 0) - (priorityWeight[a.priority] || 0);
      }
      if (sortBy === "dueDate") {
        if (!a.plannedDate && !b.plannedDate) return 0;
        if (!a.plannedDate) return 1;
        if (!b.plannedDate) return -1;
        return new Date(a.plannedDate) - new Date(b.plannedDate);
      }
      if (sortBy === "duration") {
        const estA = a.estimatedMinutes ?? Number.MAX_SAFE_INTEGER;
        const estB = b.estimatedMinutes ?? Number.MAX_SAFE_INTEGER;
        return estA - estB;
      }
      if (sortBy === "title") {
        return (a.title || "").localeCompare(b.title || "");
      }
      return (a.order || 0) - (b.order || 0);
    });

    return list;
  }, [filteredTasks, sortBy]);

  const selectedTask = useMemo(() => {
    if (!selectedTaskId) return null;
    return tasks.find((t) => t._id === selectedTaskId) || null;
  }, [tasks, selectedTaskId]);

  const selectedTaskSchedule = useMemo(() => {
    return selectedTask ? getTaskScheduleInfo(selectedTask) : null;
  }, [selectedTask]);

  const isSelectedTaskClosed =
    selectedTask?.status === "completed" || selectedTask?.status === "cancelled";

  const activeSelectedIds = useMemo(() => {
    const taskMap = new Map(tasks.map((t) => [t._id, t]));
    return Array.from(selectedBatchIds).filter((id) => {
      const t = taskMap.get(id);
      return t && t.status !== "completed" && t.status !== "cancelled";
    });
  }, [selectedBatchIds, tasks]);

  const activeBlockTime = useMemo(() => {
    if (!taskBlocks || taskBlocks.length === 0) return null;
    const block = taskBlocks[0];
    if (!block.startTime || !block.endTime) return null;
    try {
      const s = new Date(block.startTime).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
      const e = new Date(block.endTime).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      });
      return s && e ? `${s} – ${e}` : null;
    } catch {
      return null;
    }
  }, [taskBlocks]);

  // Bulk actions handlers
  const toggleBatchSelection = (taskId) => {
    setSelectedBatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const areAllFilteredSelected = useMemo(() => {
    if (sortedTasks.length === 0) return false;
    return sortedTasks.every((t) => selectedBatchIds.has(t._id));
  }, [sortedTasks, selectedBatchIds]);

  const handleToggleSelectAll = () => {
    if (areAllFilteredSelected) {
      setSelectedBatchIds(new Set());
    } else {
      setSelectedBatchIds(new Set(sortedTasks.map((t) => t._id)));
    }
  };

  const handleClearSelection = () => {
    setSelectedBatchIds(new Set());
    setIsSelectionMode(false);
  };

  const handleBatchMoveToToday = () => {
    if (activeSelectedIds.length === 0) return;
    const todayProduct = getTodayProductDate();
    onBatchUpdateTasks?.(
      activeSelectedIds,
      { plannedDate: todayProduct },
      `${activeSelectedIds.length} ${activeSelectedIds.length === 1 ? "task" : "tasks"} scheduled for Today (${formatDisplayDate(todayProduct)})`
    );
    handleClearSelection();
  };

  const handleBatchMoveToTomorrow = () => {
    if (activeSelectedIds.length === 0) return;
    const tomorrowProduct = getTomorrowProductDate();
    onBatchUpdateTasks?.(
      activeSelectedIds,
      { plannedDate: tomorrowProduct },
      `${activeSelectedIds.length} ${activeSelectedIds.length === 1 ? "task" : "tasks"} scheduled for Tomorrow (${formatDisplayDate(tomorrowProduct)})`
    );
    handleClearSelection();
  };

  const handleBatchMoveToBacklog = () => {
    if (activeSelectedIds.length === 0) return;
    onBatchUpdateTasks?.(
      activeSelectedIds,
      { plannedDate: null },
      `${activeSelectedIds.length} ${activeSelectedIds.length === 1 ? "task" : "tasks"} moved to Backlog`
    );
    handleClearSelection();
  };

  const handleBatchComplete = () => {
    const ids = Array.from(selectedBatchIds);
    if (ids.length === 0) return;
    onBatchUpdateTasks?.(
      ids,
      { status: "completed" },
      `${ids.length} ${ids.length === 1 ? "task" : "tasks"} marked as completed`
    );
    handleClearSelection();
  };

  return (
    <div className="space-y-6">
      {/* Top Filter and Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 p-1 bg-secondary/50 rounded-xl w-fit border border-border/40 overflow-x-auto max-w-full">
          {[
            { id: "all", label: "All Tasks" },
            { id: "active", label: "Active" },
            { id: "completed", label: "Completed" },
            { id: "today", label: "Planned Today" },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? "bg-card text-foreground shadow-2xs font-semibold"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Right side controls: Search, Filter Popover, Sort Menu, Select, New Task */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          <div className="relative w-full sm:w-44">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <Input
              placeholder={PLACEHOLDERS.tasks.search}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-8.5 h-9 text-xs rounded-xl"
            />
          </div>

          {/* Filter Popover Dropdown (Goal & Priority) */}
          <DropdownMenu>
            <DropdownMenuTrigger
              className={`flex items-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer select-none ${
                goalFilter !== "all" || priorityFilter !== "all"
                  ? "bg-primary/10 border-primary/30 text-primary font-semibold"
                  : "bg-card border-border text-foreground hover:bg-secondary/60"
              }`}
              title="Filter tasks by goal and priority"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Filter</span>
              {(goalFilter !== "all" || priorityFilter !== "all") && (
                <span className="w-1.5 h-1.5 rounded-full bg-primary" />
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-56 p-1.5 bg-popover/95 backdrop-blur-xl border border-border/80 shadow-xl rounded-2xl"
            >
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Priority
              </div>
              {[
                { id: "all", label: "All Priorities" },
                { id: "high", label: "High Priority" },
                { id: "medium", label: "Medium Priority" },
                { id: "low", label: "Low Priority" },
              ].map((p) => (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => setPriorityFilter(p.id)}
                  className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-xl cursor-pointer ${
                    priorityFilter === p.id
                      ? "bg-accent font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{p.label}</span>
                  {priorityFilter === p.id && (
                    <CheckIcon className="w-3.5 h-3.5 text-primary" />
                  )}
                </DropdownMenuItem>
              ))}

              <DropdownMenuSeparator className="my-1 border-border/40" />

              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Goal
              </div>
              <div className="max-h-44 overflow-y-auto custom-scrollbar space-y-0.5">
                <DropdownMenuItem
                  onClick={() => setGoalFilter("all")}
                  className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-xl cursor-pointer ${
                    goalFilter === "all"
                      ? "bg-accent font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>All Goals</span>
                  {goalFilter === "all" && (
                    <CheckIcon className="w-3.5 h-3.5 text-primary" />
                  )}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => setGoalFilter("none")}
                  className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-xl cursor-pointer ${
                    goalFilter === "none"
                      ? "bg-accent font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>No Goal</span>
                  {goalFilter === "none" && (
                    <CheckIcon className="w-3.5 h-3.5 text-primary" />
                  )}
                </DropdownMenuItem>
                {goals.map((g) => (
                  <DropdownMenuItem
                    key={g._id}
                    onClick={() => setGoalFilter(g._id)}
                    className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-xl cursor-pointer truncate ${
                      goalFilter === g._id
                        ? "bg-accent font-semibold text-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <span className="truncate">{g.title}</span>
                    {goalFilter === g._id && (
                      <CheckIcon className="w-3.5 h-3.5 text-primary shrink-0" />
                    )}
                  </DropdownMenuItem>
                ))}
              </div>

              {(goalFilter !== "all" || priorityFilter !== "all") && (
                <>
                  <DropdownMenuSeparator className="my-1 border-border/40" />
                  <DropdownMenuItem
                    onClick={() => {
                      setGoalFilter("all");
                      setPriorityFilter("all");
                    }}
                    className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground cursor-pointer rounded-xl"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Filters</span>
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Sort Dropdown Menu */}
          <DropdownMenu>
            <DropdownMenuTrigger
              className={`flex items-center gap-1.5 h-9 px-3 rounded-xl border text-xs font-medium transition-colors cursor-pointer select-none ${
                sortBy !== "default"
                  ? "bg-primary/10 border-primary/30 text-primary font-semibold"
                  : "bg-card border-border text-foreground hover:bg-secondary/60"
              }`}
              title="Sort tasks"
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
              <span>
                {sortBy === "default"
                  ? "Sort"
                  : sortBy === "priority"
                  ? "Priority"
                  : sortBy === "dueDate"
                  ? "Date"
                  : sortBy === "duration"
                  ? "Duration"
                  : "Title"}
              </span>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-48 p-1.5 bg-popover/95 backdrop-blur-xl border border-border/80 shadow-xl rounded-2xl"
            >
              <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Sort By
              </div>
              {[
                { id: "default", label: "Default Order" },
                { id: "priority", label: "Priority (High → Low)" },
                { id: "dueDate", label: "Planned Date" },
                { id: "duration", label: "Duration" },
                { id: "title", label: "Title (A → Z)" },
              ].map((item) => (
                <DropdownMenuItem
                  key={item.id}
                  onClick={() => setSortBy(item.id)}
                  className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-xl cursor-pointer ${
                    sortBy === item.id
                      ? "bg-accent font-semibold text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{item.label}</span>
                  {sortBy === item.id && (
                    <CheckIcon className="w-3.5 h-3.5 text-primary" />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            size="sm"
            variant={isSelectionMode || selectedBatchIds.size > 0 ? "secondary" : "outline"}
            onClick={() => {
              if (isSelectionMode || selectedBatchIds.size > 0) {
                handleClearSelection();
              } else {
                setIsSelectionMode(true);
              }
            }}
            className="gap-1.5 rounded-xl font-medium shadow-xs h-9 shrink-0 text-xs"
          >
            {isSelectionMode || selectedBatchIds.size > 0 ? (
              <>
                <X className="w-3.5 h-3.5" />
                Done
              </>
            ) : (
              <>
                <CheckSquare className="w-3.5 h-3.5" />
                Select
              </>
            )}
          </Button>

          <Button
            size="sm"
            onClick={onOpenCreateTask}
            className="gap-1.5 rounded-xl font-semibold shadow-xs h-9 shrink-0 text-xs"
          >
            <Plus className="w-4 h-4" />
            New Task
          </Button>
        </div>
      </div>

      {/* 2-Column Master Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Task List */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-2.5">
          {sortedTasks.length > 0 ? (
            sortedTasks.map((task) => {
              const isCompleted = task.status === "completed";
              const isSelected = task._id === selectedTaskId;
              const isBatchSelected = selectedBatchIds.has(task._id);
              const scheduleInfo = getTaskScheduleInfo(task);
              const goalObj = goals.find((g) => g._id === task.goal);

              return (
                <div
                  key={task._id}
                  onClick={() => {
                    if (isSelectionMode || selectedBatchIds.size > 0) {
                      toggleBatchSelection(task._id);
                    } else {
                      onSelectTask(task._id);
                    }
                  }}
                  className={`group flex items-center justify-between gap-3 p-3.5 sm:p-4 rounded-xl border cursor-pointer transition-all duration-200 ${
                    isBatchSelected
                      ? "ring-2 ring-primary border-primary bg-primary/10 shadow-xs"
                      : isSelected
                      ? "ring-2 ring-primary border-primary bg-primary/5 shadow-xs"
                      : isCompleted
                      ? "bg-secondary/30 border-transparent opacity-65 hover:opacity-100"
                      : "bg-card border-border hover:border-border/80 shadow-2xs"
                  }`}
                >
                  {/* Left: Checkbox (Multi-select) + Checkbox (Complete) + Title + Badges */}
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleBatchSelection(task._id);
                      }}
                      className={`shrink-0 transition-opacity focus-visible:outline-none ${
                        isSelectionMode || selectedBatchIds.size > 0
                          ? "opacity-100 text-muted-foreground hover:text-foreground"
                          : "opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-foreground"
                      }`}
                      aria-label={isBatchSelected ? "Deselect task" : "Select task"}
                    >
                      {isBatchSelected ? (
                        <CheckSquare className="w-4 h-4 text-primary" />
                      ) : (
                        <Square className="w-4 h-4 hover:text-primary transition-colors" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStatus(task._id, task.status);
                      }}
                      className="shrink-0 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none"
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
                      <p
                        className={`text-sm font-medium truncate ${
                          isCompleted
                            ? "line-through text-muted-foreground"
                            : "text-card-foreground"
                        }`}
                      >
                        {task.title}
                      </p>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {goalObj && (
                          <span className="font-medium text-foreground/80 truncate max-w-[140px]">
                            {goalObj.title}
                          </span>
                        )}
                        {goalObj && task.priority === "high" && (
                          <span>·</span>
                        )}
                        {task.priority === "high" && (
                          <span className="text-destructive font-medium">
                            High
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

                  {/* Right: Schedule Badge / Action + Focus Button */}
                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {scheduleInfo.isToday && (
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-medium px-2 py-0.5 rounded-md text-primary bg-primary/10 border-primary/20"
                      >
                        Today
                      </Badge>
                    )}

                    {scheduleInfo.isTomorrow && (
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-medium px-2 py-0.5 rounded-md text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/20"
                      >
                        Tomorrow
                      </Badge>
                    )}

                    {scheduleInfo.isFuture && !scheduleInfo.isTomorrow && (
                      <Badge
                        variant="outline"
                        className="text-[11px] font-medium px-2 py-0.5 rounded-md text-muted-foreground bg-secondary/40 border-border"
                      >
                        {scheduleInfo.compactLabel}
                      </Badge>
                    )}

                    {scheduleInfo.isOverdue && (
                      <Badge
                        variant="secondary"
                        className="text-[11px] font-medium px-2 py-0.5 rounded-md text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/20"
                      >
                        {scheduleInfo.compactLabel}
                      </Badge>
                    )}

                    {!scheduleInfo.productDate && !isCompleted && task.status !== "cancelled" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground rounded-lg"
                        onClick={() => onAddToToday(task._id)}
                      >
                        + Today
                      </Button>
                    )}

                    {!isCompleted && task.status !== "cancelled" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs font-semibold gap-1 text-primary hover:bg-primary/10 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity"
                        onClick={() => onStartFocus(task)}
                      >
                        <Play className="w-3 h-3 fill-current" />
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
                  {search ||
                  filter !== "all" ||
                  goalFilter !== "all" ||
                  priorityFilter !== "all" ||
                  sortBy !== "default"
                    ? "No tasks match your filters."
                    : "No tasks created yet."}
                </p>
                {search ||
                filter !== "all" ||
                goalFilter !== "all" ||
                priorityFilter !== "all" ||
                sortBy !== "default" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setFilter("all");
                      setGoalFilter("all");
                      setPriorityFilter("all");
                      setSortBy("default");
                      setSearch("");
                    }}
                    className="rounded-xl font-medium gap-1.5 text-xs"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Reset Filters
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    onClick={onOpenCreateTask}
                    className="rounded-xl font-semibold gap-1.5 text-xs"
                  >
                    <Plus className="w-4 h-4" /> Create Task
                  </Button>
                )}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Right Column: Selected Task Detail Inspector */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-4">
          {selectedTask ? (
            <Card className="border-border bg-card shadow-xs rounded-2xl sticky top-6">
              <CardContent className="p-5 sm:p-6 space-y-5">
                {/* Header with Goal badge and action icons */}
                <div className="flex items-center justify-between">
                  {selectedTask.goal ? (
                    <Badge
                      variant="secondary"
                      className="rounded-md font-medium"
                    >
                      {goals.find((g) => g._id === selectedTask.goal)?.title ||
                        "Goal Task"}
                    </Badge>
                  ) : (
                    <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Task Details
                    </span>
                  )}

                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-muted-foreground hover:text-foreground rounded-lg"
                      onClick={() => onEditTask(selectedTask)}
                      aria-label="Edit task"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-muted-foreground hover:text-destructive rounded-lg"
                      onClick={() => onDeleteTask(selectedTask._id)}
                      aria-label="Delete task"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                {/* Task Title & Status */}
                <div className="space-y-2">
                  <h3 className="text-lg font-semibold text-card-foreground leading-snug">
                    {selectedTask.title}
                  </h3>

                  {selectedTask.description && (
                    <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">
                      {selectedTask.description}
                    </p>
                  )}
                </div>

                {/* Adaptive Task Friction Advisory */}
                {!isSelectedTaskClosed && (
                  <TaskFrictionBadge
                    frictionSignal={frictionSignal}
                    task={selectedTask}
                    onDismiss={handleDismissFriction}
                    onBreakDown={() => onEditTask && onEditTask(selectedTask)}
                    onMoveToBacklog={() =>
                      onRemoveFromToday && onRemoveFromToday(selectedTask._id || selectedTask.id)
                    }
                  />
                )}

                {/* Key metadata */}
                <div className="space-y-2.5 pt-2 border-t border-border/50 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Status</span>
                    <Badge
                      variant={
                        selectedTask.status === "completed"
                          ? "default"
                          : "outline"
                      }
                      className="capitalize text-xs font-medium"
                    >
                      {selectedTask.status || "todo"}
                    </Badge>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Priority</span>
                    <span
                      className={`font-medium capitalize ${
                        selectedTask.priority === "high"
                          ? "text-destructive"
                          : "text-foreground"
                      }`}
                    >
                      {selectedTask.priority || "medium"}
                    </span>
                  </div>

                  {selectedTask.estimatedMinutes != null && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Estimated Effort</span>
                      <span className="font-mono font-medium text-foreground">
                        {selectedTask.estimatedMinutes}m
                      </span>
                    </div>
                  )}

                  {selectedTask.status === "completed" && selectedTask.completedAt && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Completed</span>
                      <span className="text-foreground font-medium">
                        {new Date(selectedTask.completedAt).toLocaleDateString([], {
                          month: "short",
                          day: "numeric",
                        })}
                      </span>
                    </div>
                  )}

                  <div className="space-y-1.5 pt-1">
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground font-medium">Scheduled</span>
                      {selectedTaskSchedule && selectedTaskSchedule.productDate ? (
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-foreground">
                            {selectedTaskSchedule.detailLabel}
                          </span>
                          {!isSelectedTaskClosed &&
                            (selectedTaskSchedule.isToday ? (
                              <button
                                type="button"
                                onClick={() => onRemoveFromToday(selectedTask._id)}
                                className="text-xs text-muted-foreground hover:text-foreground underline"
                              >
                                Remove
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onAddToToday(selectedTask._id)}
                                className="text-xs font-semibold text-primary hover:underline"
                              >
                                Move to Today
                              </button>
                            ))}
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <span className="text-muted-foreground">Unscheduled</span>
                          {!isSelectedTaskClosed && (
                            <button
                              type="button"
                              onClick={() => onAddToToday(selectedTask._id)}
                              className="text-xs font-semibold text-primary hover:underline"
                            >
                              + Add to Today
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {activeBlockTime && (
                      <div className="flex items-center justify-between text-[11px] text-muted-foreground pl-2.5 border-l-2 border-primary/50 mt-1">
                        <span className="flex items-center gap-1 font-medium">
                          <Clock className="w-3 h-3 text-primary" /> Time Block
                        </span>
                        <span className="font-semibold text-foreground">
                          {activeBlockTime}
                        </span>
                      </div>
                    )}
                  </div>

                  {selectedTask.dueDate && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">Due Date</span>
                      <span className="font-medium text-foreground">
                        {new Date(selectedTask.dueDate).toLocaleDateString()}
                      </span>
                    </div>
                  )}
                </div>

                {/* Primary Focus Action */}
                <div className="pt-3 border-t border-border/50">
                  <Button
                    className="w-full gap-2 font-semibold h-11 rounded-xl shadow-xs"
                    disabled={isSelectedTaskClosed}
                    onClick={() => onStartFocus(selectedTask)}
                  >
                    <Play className="w-4 h-4 fill-current" />
                    {selectedTask.status === "completed"
                      ? "Task Completed"
                      : selectedTask.status === "cancelled"
                      ? "Task Cancelled"
                      : "Start Focus Session"}
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-border/60 bg-card/40 border-dashed rounded-2xl">
              <CardContent className="p-8 text-center text-xs text-muted-foreground space-y-1">
                <Target className="w-6 h-6 mx-auto mb-2 text-muted-foreground/60" />
                <p className="font-medium text-foreground">No task selected</p>
                <p>Click on any task to view details or start focus.</p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedBatchIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2 bg-card/95 backdrop-blur-md border border-border rounded-2xl shadow-xl animate-in fade-in slide-in-from-bottom-3 duration-200">
          <div className="flex items-center gap-2 pr-2 border-r border-border/60">
            <Badge variant="secondary" className="font-semibold text-xs px-2 py-0.5 rounded-lg">
              {selectedBatchIds.size} selected
            </Badge>
            <button
              type="button"
              onClick={handleToggleSelectAll}
              className="text-xs text-muted-foreground hover:text-foreground font-medium underline px-1"
            >
              {areAllFilteredSelected ? "Deselect all" : "Select all"}
            </button>
          </div>

          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={activeSelectedIds.length === 0}
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-primary/10 hover:text-primary"
              onClick={handleBatchMoveToToday}
            >
              <Sun className="w-3.5 h-3.5 text-primary" />
              Today
            </Button>

            <Button
              size="sm"
              variant="ghost"
              disabled={activeSelectedIds.length === 0}
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-sky-500/10 hover:text-sky-600 dark:hover:text-sky-400"
              onClick={handleBatchMoveToTomorrow}
            >
              <CalendarDays className="w-3.5 h-3.5 text-sky-500" />
              Tomorrow
            </Button>

            <Button
              size="sm"
              variant="ghost"
              disabled={activeSelectedIds.length === 0}
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-secondary text-muted-foreground hover:text-foreground"
              onClick={handleBatchMoveToBacklog}
            >
              <Inbox className="w-3.5 h-3.5" />
              Backlog
            </Button>

            <Button
              size="sm"
              variant="ghost"
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-400"
              onClick={handleBatchComplete}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              Complete
            </Button>
          </div>

          <div className="pl-1 border-l border-border/60">
            <Button
              size="sm"
              variant="ghost"
              className="h-7 w-7 p-0 rounded-lg text-muted-foreground hover:text-foreground"
              onClick={handleClearSelection}
              aria-label="Clear selection"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
