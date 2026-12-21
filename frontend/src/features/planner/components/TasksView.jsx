import { useState, useMemo, useEffect, useCallback, useContext, useRef } from "react";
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
  ChevronRight,
  ChevronDown,
  GitBranch,
  Ban,
} from "lucide-react";
import toast from "react-hot-toast";
import { AuthContext } from "../../../../contexts/AuthContext.jsx";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet.jsx";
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
import {
  buildTaskMap,
  formatFocusSeconds,
  getEligibleParentCandidates,
  getEstimateCoverageDisplay,
  getParentTaskId,
  getParentTitle,
  getTaskId,
  groupTasksForHierarchyView,
} from "../utils/taskHierarchy.js";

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
  onCancelTask,
  onCreateSubtask,
  onOpenBreakdown,
  onReparentTask,
  onOpenCreateTask,
  onBatchUpdateTasks,
  filter: controlledFilter,
  onFilterChange,
  goalFilter: controlledGoalFilter,
  onGoalFilterChange,
  priorityFilter: controlledPriorityFilter,
  onPriorityFilterChange,
  sortBy: controlledSortBy,
  onSortByChange,
  search: controlledSearch,
  onSearchChange,
}) {
  const [localFilter, setLocalFilter] = useState("active");
  const [localGoalFilter, setLocalGoalFilter] = useState("all");
  const [localPriorityFilter, setLocalPriorityFilter] = useState("all");
  const [localSortBy, setLocalSortBy] = useState("default");
  const [localSearch, setLocalSearch] = useState("");
  const filter = controlledFilter !== undefined ? controlledFilter : localFilter;
  const setFilter = onFilterChange || setLocalFilter;
  const goalFilter =
    controlledGoalFilter !== undefined ? controlledGoalFilter : localGoalFilter;
  const setGoalFilter = onGoalFilterChange || setLocalGoalFilter;
  const priorityFilter =
    controlledPriorityFilter !== undefined
      ? controlledPriorityFilter
      : localPriorityFilter;
  const setPriorityFilter = onPriorityFilterChange || setLocalPriorityFilter;
  const sortBy = controlledSortBy !== undefined ? controlledSortBy : localSortBy;
  const setSortBy = onSortByChange || setLocalSortBy;
  const search = controlledSearch !== undefined ? controlledSearch : localSearch;
  const setSearch = onSearchChange || setLocalSearch;
  const [taskBlocks, setTaskBlocks] = useState([]);
  const [selectedBatchIds, setSelectedBatchIds] = useState(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [isBatchSubmitting, setIsBatchSubmitting] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return true;
    }
    return window.matchMedia("(min-width: 1024px)").matches;
  });

  const authCtx = useContext(AuthContext);
  const currentUserId = authCtx?.user?.id ?? null;

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mq = window.matchMedia("(min-width: 1024px)");
    const updateMatch = (event) => setIsDesktop(event.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener?.("change", updateMatch);
    return () => {
      mq.removeEventListener?.("change", updateMatch);
    };
  }, []);

  const [frictionSignal, setFrictionSignal] = useState(null);
  const [expandedParentIds, setExpandedParentIds] = useState(() => new Set());
  const [taskHierarchy, setTaskHierarchy] = useState(null);
  const [isLoadingHierarchy, setIsLoadingHierarchy] = useState(false);

  const [showAddSubtask, setShowAddSubtask] = useState(false);
  const [subtaskTitle, setSubtaskTitle] = useState("");
  const [subtaskEst, setSubtaskEst] = useState("");
  const [subtaskPriority, setSubtaskPriority] = useState("medium");
  const [subtaskPlannedDate, setSubtaskPlannedDate] = useState("");
  const [isCreatingSubtask, setIsCreatingSubtask] = useState(false);
  const [subtaskError, setSubtaskError] = useState(null);

  const taskMap = useMemo(() => buildTaskMap(tasks), [tasks]);
  const taskMapRef = useRef(taskMap);
  taskMapRef.current = taskMap;

  const selectedHierarchySignature = useMemo(() => {
    if (!selectedTaskId) return "";
    const targetId = String(selectedTaskId);
    const selected = taskMap.get(targetId);
    if (!selected) return `missing:${targetId}`;
    const childParts = tasks
      .filter((t) => getParentTaskId(t) === targetId)
      .map(
        (c) =>
          `${getTaskId(c)}:${c.status}:${c.estimatedMinutes ?? ""}:${c.updatedAt || ""}`
      )
      .sort()
      .join("|");
    return [
      targetId,
      selected.status,
      selected.parentTaskId || "",
      selected.estimatedMinutes ?? "",
      selected.updatedAt || "",
      selected.hasChildren ? 1 : 0,
      childParts,
    ].join("::");
  }, [selectedTaskId, taskMap, tasks]);

  const selectedFrictionSignature = useMemo(() => {
    if (!selectedTaskId) return "";
    const selected = taskMap.get(String(selectedTaskId));
    if (!selected) return "";
    if (selected.status === "completed" || selected.status === "cancelled") {
      return `closed:${selectedTaskId}`;
    }
    return [
      selectedTaskId,
      selected.status,
      selected.plannedProductDate ||
        selected.customPlannedDate ||
        selected.plannedDate ||
        "",
      selected.updatedAt || "",
    ].join("::");
  }, [selectedTaskId, taskMap]);

  useEffect(() => {
    setFrictionSignal(null);
    setExpandedParentIds(new Set());
    setTaskHierarchy(null);
    setShowAddSubtask(false);
    setSubtaskError(null);
  }, [currentUserId]);

  useEffect(() => {
    setShowAddSubtask(false);
    setSubtaskTitle("");
    setSubtaskEst("");
    setSubtaskPlannedDate("");
    setSubtaskError(null);
  }, [selectedTaskId]);

  useEffect(() => {
    let isMounted = true;
    if (!selectedTaskId) {
      setTaskHierarchy(null);
      setIsLoadingHierarchy(false);
      return;
    }

    const taskObj = taskMapRef.current.get(String(selectedTaskId));
    if (!taskObj) {
      setTaskHierarchy(null);
      return;
    }

    setIsLoadingHierarchy(true);
    taskService
      .getTaskHierarchy(selectedTaskId)
      .then((res) => {
        if (!isMounted) return;
        setTaskHierarchy(res && res.success !== false ? res : null);
      })
      .catch(() => {
        if (isMounted) setTaskHierarchy(null);
      })
      .finally(() => {
        if (isMounted) setIsLoadingHierarchy(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedTaskId, selectedHierarchySignature, currentUserId]);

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

    const taskObj = taskMapRef.current.get(String(selectedTaskId));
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
  }, [selectedTaskId, selectedFrictionSignature, currentUserId]);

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
        if (!isTaskPlannedForToday(t) || t.status === "cancelled") return false;
      }

      // Priority filter
      if (priorityFilter !== "all" && t.priority !== priorityFilter) {
        return false;
      }

      // Goal filter
      if (goalFilter !== "all") {
        const taskGoalId = typeof t.goal === "object" ? t.goal?._id : t.goal;
        if (goalFilter === "none" && taskGoalId) return false;
        if (goalFilter !== "none" && String(taskGoalId || "") !== String(goalFilter)) {
          return false;
        }
      }

      // Search
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesTitle = (t.title || "").toLowerCase().includes(q);
        const matchesDesc = t.description?.toLowerCase().includes(q);
        if (!matchesTitle && !matchesDesc) return false;
      }

      return true;
    });
  }, [tasks, filter, goalFilter, priorityFilter, search]);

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

  const goalsById = useMemo(() => {
    const map = new Map();
    for (const g of goals) {
      const id = g?._id || g?.id;
      if (id) map.set(String(id), g);
    }
    return map;
  }, [goals]);

  const hierarchyNodes = useMemo(
    () => groupTasksForHierarchyView(tasks, sortedTasks),
    [tasks, sortedTasks]
  );

  const toggleExpandParent = useCallback((parentId) => {
    setExpandedParentIds((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) {
        next.delete(parentId);
      } else {
        next.add(parentId);
      }
      return next;
    });
  }, []);

  const selectedTask = useMemo(() => {
    if (!selectedTaskId) return null;
    return taskMap.get(String(selectedTaskId)) || null;
  }, [taskMap, selectedTaskId]);

  const selectedTaskHierarchy = useMemo(() => {
    if (!selectedTask) return null;
    if (
      taskHierarchy &&
      getTaskId(taskHierarchy.task) === getTaskId(selectedTask)
    ) {
      return taskHierarchy;
    }
    const localChildren = tasks.filter(
      (candidate) => getParentTaskId(candidate) === getTaskId(selectedTask)
    );
    return {
      task: selectedTask,
      children: localChildren,
      hasChildren: Boolean(selectedTask.hasChildren) || localChildren.length > 0,
      subtaskSummary: selectedTask.subtaskSummary || null,
      knownChildEstimatedMinutes:
        selectedTask.knownChildEstimatedMinutes ?? null,
      effectiveEstimatedMinutes:
        selectedTask.effectiveEstimatedMinutes ?? selectedTask.estimatedMinutes ?? null,
      estimateCoverage: selectedTask.estimateCoverage || null,
      readyToCompleteParent: Boolean(selectedTask.readyToCompleteParent),
      focusSummary: null,
    };
  }, [selectedTask, taskHierarchy, tasks]);

  const selectedParentTitle = useMemo(() => {
    if (!selectedTask) return null;
    return (
      taskHierarchy?.parent?.title || getParentTitle(selectedTask, taskMap)
    );
  }, [selectedTask, taskHierarchy, taskMap]);

  const eligibleParentCandidates = useMemo(() => {
    if (!selectedTask) return [];
    return getEligibleParentCandidates(selectedTask, tasks);
  }, [selectedTask, tasks]);

  const handleQuickCreateSubtask = async (e) => {
    e.preventDefault();
    const pid = getTaskId(selectedTask);
    if (!pid || isCreatingSubtask) return;

    const cleanTitle = subtaskTitle.trim();
    if (!cleanTitle) {
      setSubtaskError("Subtask title is required.");
      return;
    }

    const payload = { title: cleanTitle };
    if (subtaskEst !== "") {
      const parsed = Number(subtaskEst);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
        setSubtaskError("Estimated minutes must be between 1 and 1440.");
        return;
      }
      payload.estimatedMinutes = parsed;
    }
    if (subtaskPriority) payload.priority = subtaskPriority;
    if (subtaskPlannedDate) payload.plannedDate = subtaskPlannedDate;

    setIsCreatingSubtask(true);
    setSubtaskError(null);
    try {
      if (onCreateSubtask) {
        await onCreateSubtask(pid, payload);
      } else {
        await taskService.createSubtask(pid, payload);
        toast.success("Subtask added");
      }
      setExpandedParentIds((prev) => new Set(prev).add(pid));
      setShowAddSubtask(false);
      setSubtaskTitle("");
      setSubtaskEst("");
      setSubtaskPlannedDate("");
    } catch (err) {
      setSubtaskError(err?.message || "Failed to add subtask.");
    } finally {
      setIsCreatingSubtask(false);
    }
  };

  const selectedTaskSchedule = useMemo(() => {
    return selectedTask ? getTaskScheduleInfo(selectedTask) : null;
  }, [selectedTask]);

  const isSelectedTaskClosed =
    selectedTask?.status === "completed" || selectedTask?.status === "cancelled";

  const activeSelectedIds = useMemo(() => {
    return Array.from(selectedBatchIds).filter((id) => {
      const t = taskMap.get(String(id));
      return t && t.status !== "completed" && t.status !== "cancelled";
    });
  }, [selectedBatchIds, taskMap]);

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
    return sortedTasks.every((t) => {
      const id = getTaskId(t);
      return id ? selectedBatchIds.has(id) : false;
    });
  }, [sortedTasks, selectedBatchIds]);

  const handleToggleSelectAll = () => {
    if (areAllFilteredSelected) {
      setSelectedBatchIds(new Set());
    } else {
      setSelectedBatchIds(
        new Set(sortedTasks.map((t) => getTaskId(t)).filter(Boolean))
      );
    }
  };

  const handleClearSelection = () => {
    setSelectedBatchIds(new Set());
    setIsSelectionMode(false);
  };

  const runBatchAction = async (targetIds, payload, successMsg) => {
    if (!targetIds || targetIds.length === 0 || isBatchSubmitting) return;
    setIsBatchSubmitting(true);
    try {
      const result = await onBatchUpdateTasks?.(targetIds, payload, successMsg);
      if (!result || result.ok !== false) {
        handleClearSelection();
        return;
      }
      const updatedSet = new Set(result.updatedIds || []);
      const remaining = targetIds.filter((id) => !updatedSet.has(id));
      if (remaining.length === 0) {
        handleClearSelection();
      } else {
        setSelectedBatchIds(new Set(remaining));
      }
    } finally {
      setIsBatchSubmitting(false);
    }
  };

  const handleBatchMoveToToday = () => {
    if (activeSelectedIds.length === 0) return;
    const todayProduct = getTodayProductDate();
    void runBatchAction(
      activeSelectedIds,
      { plannedDate: todayProduct },
      `${activeSelectedIds.length} ${activeSelectedIds.length === 1 ? "task" : "tasks"} scheduled for Today (${formatDisplayDate(todayProduct)})`
    );
  };

  const handleBatchMoveToTomorrow = () => {
    if (activeSelectedIds.length === 0) return;
    const tomorrowProduct = getTomorrowProductDate();
    void runBatchAction(
      activeSelectedIds,
      { plannedDate: tomorrowProduct },
      `${activeSelectedIds.length} ${activeSelectedIds.length === 1 ? "task" : "tasks"} scheduled for Tomorrow (${formatDisplayDate(tomorrowProduct)})`
    );
  };

  const handleBatchMoveToBacklog = () => {
    if (activeSelectedIds.length === 0) return;
    void runBatchAction(
      activeSelectedIds,
      { plannedDate: null },
      `${activeSelectedIds.length} ${activeSelectedIds.length === 1 ? "task" : "tasks"} moved to Backlog`
    );
  };

  const handleBatchComplete = () => {
    const ids = Array.from(selectedBatchIds);
    if (ids.length === 0) return;
    void runBatchAction(
      ids,
      { status: "completed" },
      `${ids.length} ${ids.length === 1 ? "task" : "tasks"} marked as completed`
    );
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
              className="w-56 p-1.5 bg-popover border border-border shadow-xl rounded-2xl"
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
              className="w-48 p-1.5 bg-popover border border-border shadow-xl rounded-2xl"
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
        </div>
      </div>

      {/* 2-Column Master Detail */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column: Task List */}
        <div
          data-testid="tasks-list-scroll"
          className="lg:col-span-7 xl:col-span-8 min-w-0 space-y-2.5 max-h-[65vh] lg:max-h-[calc(100vh-var(--titlebar-height,0px)-17.5rem)] overflow-y-auto custom-scrollbar p-0.5 pr-1.5"
        >
          {hierarchyNodes.length > 0 ? (
            hierarchyNodes.map((node) => {
              const renderTaskRow = (
                task,
                {
                  isChild = false,
                  hasChildrenMeta = false,
                  hasVisibleChildren = false,
                  isExpanded = false,
                  visibleChildrenCount = 0,
                  matchedViaChild = false,
                } = {}
              ) => {
                const taskId = getTaskId(task);
                const isCompleted = task.status === "completed";
                const isCancelled = task.status === "cancelled";
                const isSelected = taskId === selectedTaskId;
                const isBatchSelected = selectedBatchIds.has(taskId);
                const scheduleInfo = getTaskScheduleInfo(task);
                const taskGoalId =
                  typeof task.goal === "object" ? task.goal?._id : task.goal;
                const goalObj = taskGoalId
                  ? goalsById.get(String(taskGoalId)) || null
                  : null;
                const summary = task.subtaskSummary;
                const progressDenom = summary
                  ? summary.completedCount + summary.activeCount
                  : visibleChildrenCount;

                const handleSelectRow = () => {
                  if (isSelectionMode || selectedBatchIds.size > 0) {
                    toggleBatchSelection(taskId);
                  } else {
                    onSelectTask?.(taskId);
                  }
                };

                return (
                  <div
                    key={taskId}
                    className={`group flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 rounded-xl border transition-all duration-200 ${
                      isChild ? "p-3 sm:p-3.5" : "p-3.5 sm:p-4"
                    } ${
                      isBatchSelected
                        ? "ring-2 ring-primary border-primary bg-primary/10 shadow-xs"
                        : isSelected
                          ? "ring-2 ring-primary border-primary bg-primary/5 shadow-xs"
                          : isCompleted || isCancelled
                            ? "bg-secondary/30 border-transparent opacity-70 hover:opacity-100"
                            : "bg-card border-border hover:border-border/80 shadow-2xs"
                    }`}
                  >
                    {/* Left: Checkbox (Multi-select) + Expand chevron (if parent) + Complete + Selectable Title/Meta */}
                    <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleBatchSelection(taskId)}
                        className={`mt-0.5 sm:mt-0 shrink-0 transition-opacity rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 cursor-pointer ${
                          isSelectionMode || selectedBatchIds.size > 0 || isBatchSelected
                            ? "opacity-100 text-muted-foreground hover:text-foreground"
                            : "opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 text-muted-foreground hover:text-foreground"
                        }`}
                        aria-label={isBatchSelected ? `Deselect ${task.title}` : `Select ${task.title}`}
                        aria-pressed={isBatchSelected}
                      >
                        {isBatchSelected ? (
                          <CheckSquare className="w-4 h-4 text-primary" />
                        ) : (
                          <Square className="w-4 h-4 hover:text-primary transition-colors" />
                        )}
                      </button>

                      {!isChild && hasVisibleChildren && (
                        <button
                          type="button"
                          onClick={() => toggleExpandParent(taskId)}
                          className="mt-0.5 sm:mt-0 shrink-0 p-0.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-secondary/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
                          aria-expanded={isExpanded}
                          aria-label={
                            isExpanded
                              ? `Collapse subtasks for ${task.title}`
                              : `Expand subtasks for ${task.title}`
                          }
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onToggleStatus(taskId, task.status)}
                        className="mt-0.5 sm:mt-0 shrink-0 text-muted-foreground hover:text-foreground transition-colors rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 cursor-pointer"
                        aria-label={
                          isCompleted
                            ? `Mark ${task.title} as incomplete`
                            : `Mark ${task.title} as complete`
                        }
                      >
                        {isCompleted ? (
                          <CheckCircle2 className="w-5 h-5 text-primary" />
                        ) : (
                          <Circle className="w-5 h-5 hover:text-primary transition-colors" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={handleSelectRow}
                        aria-pressed={isSelectionMode || selectedBatchIds.size > 0 ? isBatchSelected : isSelected}
                        className="min-w-0 flex-1 text-left space-y-1 cursor-pointer rounded-lg px-1 py-0.5 -mx-1 -my-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span
                            className={`text-sm font-medium leading-snug break-words ${
                              isCompleted || isCancelled
                                ? "line-through text-muted-foreground"
                                : "text-card-foreground"
                            }`}
                          >
                            {task.title}
                          </span>
                          {!isChild && hasChildrenMeta && summary && (
                            <Badge
                              variant="outline"
                              className="text-[10px] font-medium px-1.5 py-0 rounded-md shrink-0 text-muted-foreground tabular-nums"
                              title={`${summary.completedCount} completed, ${summary.activeCount} active`}
                            >
                              {summary.completedCount}/{progressDenom} · {summary.activeCount} active
                            </Badge>
                          )}
                          {matchedViaChild && (
                            <Badge
                              variant="secondary"
                              className="text-[10px] font-medium px-1.5 py-0 rounded-md shrink-0 text-muted-foreground"
                            >
                              Parent
                            </Badge>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          {goalObj && (
                            <span className="font-medium text-foreground/80 truncate max-w-[240px] sm:max-w-xs">
                              {goalObj.title}
                            </span>
                          )}
                          {goalObj && task.priority === "high" && <span aria-hidden="true">·</span>}
                          {task.priority === "high" && (
                            <span className="text-destructive font-medium">High</span>
                          )}
                          {(task.effectiveEstimatedMinutes ?? task.estimatedMinutes) != null && (
                            <>
                              {(goalObj || task.priority === "high") && <span aria-hidden="true">·</span>}
                              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                                ~{task.effectiveEstimatedMinutes ?? task.estimatedMinutes}m
                              </span>
                            </>
                          )}
                        </div>
                      </button>
                    </div>

                    {/* Right: Schedule Badge / Action + Focus Button */}
                    <div className="flex flex-wrap items-center gap-1.5 sm:shrink-0 pl-8 sm:pl-0">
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
                          className="text-[11px] font-medium px-2 py-0.5 rounded-md text-info bg-info/10 border-info/20"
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
                          className="text-[11px] font-medium px-2 py-0.5 rounded-md text-warning bg-warning/10 border-warning/20"
                        >
                          {scheduleInfo.compactLabel}
                        </Badge>
                      )}

                      {!scheduleInfo.productDate &&
                        !isCompleted &&
                        !isCancelled && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground rounded-lg"
                            onClick={() => onAddToToday(taskId)}
                          >
                            + Today
                          </Button>
                        )}

                      {!isCompleted && !isCancelled && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-xs font-semibold gap-1 text-primary hover:bg-primary/10 rounded-lg opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100 transition-opacity"
                          onClick={() => onStartFocus(task)}
                          aria-label={`Focus on ${task.title}`}
                        >
                          <Play className="w-3 h-3 fill-current" />
                          Focus
                        </Button>
                      )}
                    </div>
                  </div>
                );
              };

              const parentId = getTaskId(node.task);
              const hasChildrenMeta =
                Boolean(node.task.hasChildren) || node.allChildren.length > 0;
              const hasVisibleChildren = node.visibleChildren.length > 0;
              const isExpanded =
                hasVisibleChildren &&
                (expandedParentIds.has(parentId) || node.matchedViaChild);

              return (
                <div key={parentId} className="space-y-1.5">
                  {renderTaskRow(node.task, {
                    isChild: false,
                    hasChildrenMeta,
                    hasVisibleChildren,
                    isExpanded,
                    visibleChildrenCount: node.allChildren.length,
                    matchedViaChild: node.matchedViaChild,
                  })}
                  {isExpanded && (
                    <div
                      data-testid={`subtasks-${parentId}`}
                      className="ml-5 sm:ml-6 pl-3 border-l-2 border-border/70 space-y-1.5"
                    >
                      {node.visibleChildren.map((child) =>
                        renderTaskRow(child, { isChild: true })
                      )}
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <Card className="border-border bg-card shadow-xs rounded-2xl">
              <CardContent className="p-8 text-center space-y-3">
                <p className="text-sm font-medium text-muted-foreground">
                  {tasks.length > 0 ||
                  search ||
                  filter !== "active" ||
                  goalFilter !== "all" ||
                  priorityFilter !== "all" ||
                  sortBy !== "default"
                    ? "No tasks match your filters."
                    : "No tasks created yet."}
                </p>
                {tasks.length > 0 ||
                search ||
                filter !== "active" ||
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
        {(() => {
          const renderInspectorHeader = () =>
            selectedTask ? (
              <div className="flex items-center justify-between gap-2">
                {selectedTask.goal ? (
                  <Badge variant="secondary" className="rounded-md font-medium truncate">
                    {(selectedTask.goal && goalsById.get(String(selectedTask.goal))?.title) ||
                      "Goal Task"}
                  </Badge>
                ) : (
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Task Details
                  </span>
                )}

                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 px-2 text-muted-foreground hover:text-foreground rounded-lg"
                    onClick={() => onEditTask(selectedTask)}
                    aria-label="Edit task"
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </Button>
                  {!isSelectedTaskClosed && onCancelTask && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 px-2 text-muted-foreground hover:text-warning rounded-lg"
                      onClick={() => onCancelTask(getTaskId(selectedTask))}
                      aria-label="Cancel task"
                      title="Cancel task"
                    >
                      <Ban className="w-3.5 h-3.5" />
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-8 px-2 text-muted-foreground hover:text-destructive rounded-lg"
                    onClick={() => onDeleteTask(getTaskId(selectedTask))}
                    aria-label="Delete task"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            ) : null;

          const renderInspectorBody = () =>
            selectedTask ? (
              <>
                {/* Task Title & Parent Breadcrumb */}
                <div className="space-y-2">
                  {getParentTaskId(selectedTask) && (
                    <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <button
                        type="button"
                        onClick={() => onSelectTask(getParentTaskId(selectedTask))}
                        className="hover:text-foreground hover:underline truncate max-w-[170px]"
                      >
                        {selectedParentTitle || "Parent Task"}
                      </button>
                      <span aria-hidden="true">›</span>
                      <span className="truncate text-foreground/80 font-medium">
                        {selectedTask.title}
                      </span>
                    </div>
                  )}

                  <h3 className="text-lg font-semibold text-card-foreground leading-snug break-words">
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
                    onBreakDown={() =>
                      onOpenBreakdown
                        ? onOpenBreakdown(selectedTask, frictionSignal)
                        : onEditTask && onEditTask(selectedTask)
                    }
                    onMoveToBacklog={() =>
                      onRemoveFromToday &&
                      onRemoveFromToday(getTaskId(selectedTask))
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

                  {(selectedTask.estimatedMinutes != null ||
                    selectedTaskHierarchy?.hasChildren) && (
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">
                        Direct Estimate
                      </span>
                      <span className="font-mono font-medium text-foreground">
                        {selectedTask.estimatedMinutes != null
                          ? `${selectedTask.estimatedMinutes}m`
                          : "Not set"}
                      </span>
                    </div>
                  )}

                  {selectedTaskHierarchy?.hasChildren && (
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          Effective Estimate
                        </span>
                        <span className="font-mono font-semibold text-foreground">
                          {selectedTaskHierarchy.effectiveEstimatedMinutes != null
                            ? `${selectedTaskHierarchy.effectiveEstimatedMinutes}m`
                            : "Unavailable"}
                        </span>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-muted-foreground">
                          Known Subtask Estimates
                        </span>
                        <span className="font-mono font-medium text-foreground">
                          {selectedTaskHierarchy.knownChildEstimatedMinutes != null
                            ? `${selectedTaskHierarchy.knownChildEstimatedMinutes}m`
                            : "None"}
                        </span>
                      </div>

                      {(() => {
                        const coverageInfo = getEstimateCoverageDisplay(
                          selectedTaskHierarchy
                        );
                        return (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              Estimate Coverage
                            </span>
                            <Badge
                              variant="outline"
                              className={`text-[10px] font-medium ${
                                coverageInfo.isComplete
                                  ? "border-success/30 bg-success/10 text-success"
                                  : "border-warning/30 bg-warning/10 text-warning"
                              }`}
                            >
                              {coverageInfo.label}
                            </Badge>
                          </div>
                        );
                      })()}
                    </>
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
                                onClick={() => onRemoveFromToday(getTaskId(selectedTask))}
                                className="text-xs text-muted-foreground hover:text-foreground underline"
                              >
                                Remove
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => onAddToToday(getTaskId(selectedTask))}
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
                              onClick={() => onAddToToday(getTaskId(selectedTask))}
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

                {/* Parent Subtasks, Progress & Focus Summary */}
                {(selectedTaskHierarchy?.hasChildren ||
                  (!getParentTaskId(selectedTask) && !isSelectedTaskClosed)) && (
                  <div className="space-y-3 pt-3 border-t border-border/50 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-foreground flex items-center gap-1.5">
                        <GitBranch className="w-3.5 h-3.5 text-primary" />
                        Subtasks
                      </span>
                      {!getParentTaskId(selectedTask) && !isSelectedTaskClosed && (
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setShowAddSubtask((v) => !v)}
                            className="h-7 px-2 text-[11px] rounded-lg"
                          >
                            + Subtask
                          </Button>
                          {onOpenBreakdown && (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                onOpenBreakdown(selectedTask, frictionSignal)
                              }
                              className="h-7 px-2 text-[11px] rounded-lg"
                            >
                              Break Down
                            </Button>
                          )}
                        </div>
                      )}
                    </div>

                    {selectedTaskHierarchy?.hasChildren &&
                      selectedTaskHierarchy?.subtaskSummary && (
                        <div className="p-2.5 rounded-xl bg-secondary/25 border border-border/50 space-y-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-muted-foreground">
                              {selectedTaskHierarchy.subtaskSummary.completedCount} completed
                              {" · "}
                              {selectedTaskHierarchy.subtaskSummary.activeCount} active
                              {selectedTaskHierarchy.subtaskSummary.cancelledCount > 0
                                ? ` · ${selectedTaskHierarchy.subtaskSummary.cancelledCount} cancelled`
                                : ""}
                            </span>
                            <span className="font-semibold text-foreground">
                              {selectedTaskHierarchy.subtaskSummary.completionPercent}%
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-secondary rounded-full overflow-hidden">
                            <div
                              className="h-full bg-primary rounded-full transition-all"
                              style={{
                                width: `${selectedTaskHierarchy.subtaskSummary.completionPercent}%`,
                              }}
                            />
                          </div>
                        </div>
                      )}

                    {selectedTaskHierarchy?.focusSummary && (
                      <div className="p-2.5 rounded-xl bg-secondary/20 border border-border/50 space-y-1.5 text-[11px]">
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Direct focus</span>
                          <span className="font-mono font-medium text-foreground">
                            {formatFocusSeconds(
                              selectedTaskHierarchy.focusSummary.directFocusSeconds
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-muted-foreground">Subtask focus</span>
                          <span className="font-mono font-medium text-foreground">
                            {formatFocusSeconds(
                              selectedTaskHierarchy.focusSummary.childrenFocusSeconds
                            )}
                          </span>
                        </div>
                        <div className="pt-1.5 border-t border-border/40 flex items-center justify-between">
                          <span className="text-muted-foreground">
                            Shared / unattributed focus
                          </span>
                          <span className="font-mono text-muted-foreground">
                            {formatFocusSeconds(
                              selectedTaskHierarchy.focusSummary.sharedFocusSeconds
                            )}
                          </span>
                        </div>
                        {Number(selectedTaskHierarchy.focusSummary.sharedFocusSeconds) >
                          0 && (
                          <p className="text-[10px] text-muted-foreground/80">
                            Shared across multi-task sessions and excluded from
                            task-specific attribution.
                          </p>
                        )}
                      </div>
                    )}

                    {isLoadingHierarchy && !selectedTaskHierarchy?.children?.length && (
                      <p className="text-[11px] text-muted-foreground">
                        Loading hierarchy details...
                      </p>
                    )}

                    {selectedTaskHierarchy?.children?.length > 0 && (
                      <div className="space-y-1.5">
                        {selectedTaskHierarchy.children.map((child) => {
                          const cid = getTaskId(child);
                          const childDone = child.status === "completed";
                          const childCancelled = child.status === "cancelled";
                          return (
                            <div
                              key={cid}
                              className="flex items-center justify-between gap-2 p-2 rounded-lg border border-border/50 bg-background/40"
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() => onToggleStatus(cid, child.status)}
                                  className="shrink-0 text-muted-foreground hover:text-primary"
                                  aria-label={
                                    childDone
                                      ? `Mark ${child.title} incomplete`
                                      : `Mark ${child.title} complete`
                                  }
                                >
                                  {childDone ? (
                                    <CheckCircle2 className="w-4 h-4 text-primary" />
                                  ) : (
                                    <Circle className="w-4 h-4" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onSelectTask(cid)}
                                  className={`text-left text-xs truncate hover:underline ${
                                    childDone || childCancelled
                                      ? "line-through text-muted-foreground"
                                      : "text-foreground font-medium"
                                  }`}
                                >
                                  {child.title}
                                </button>
                              </div>
                              {child.estimatedMinutes != null && (
                                <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                                  ~{child.estimatedMinutes}m
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {selectedTaskHierarchy?.readyToCompleteParent &&
                      !isSelectedTaskClosed && (
                        <div className="p-2.5 rounded-xl border border-success/30 bg-success/10 flex items-center justify-between gap-2">
                          <span className="text-[11px] text-success font-medium">
                            All subtasks completed
                          </span>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              onToggleStatus(
                                getTaskId(selectedTask),
                                selectedTask.status
                              )
                            }
                            className="h-7 px-2.5 text-[11px] rounded-lg border-success/40 text-success hover:bg-success/15"
                          >
                            Complete Parent
                          </Button>
                        </div>
                      )}

                    {showAddSubtask &&
                      !getParentTaskId(selectedTask) &&
                      !isSelectedTaskClosed && (
                        <form
                          onSubmit={handleQuickCreateSubtask}
                          className="p-2.5 rounded-xl border border-primary/30 bg-background/60 space-y-2"
                        >
                          <Input
                            value={subtaskTitle}
                            onChange={(e) => setSubtaskTitle(e.target.value)}
                            placeholder="Subtask title *"
                            maxLength={200}
                            disabled={isCreatingSubtask}
                            className="h-8 text-xs rounded-lg"
                            aria-label="New subtask title"
                          />
                          <div className="grid grid-cols-3 gap-1.5">
                            <Input
                              type="number"
                              min={1}
                              max={1440}
                              value={subtaskEst}
                              onChange={(e) => setSubtaskEst(e.target.value)}
                              placeholder="Est (m)"
                              disabled={isCreatingSubtask}
                              className="h-8 text-xs rounded-lg"
                              aria-label="New subtask estimated minutes"
                            />
                            <select
                              value={subtaskPriority}
                              onChange={(e) => setSubtaskPriority(e.target.value)}
                              disabled={isCreatingSubtask}
                              aria-label="New subtask priority"
                              className="h-8 rounded-lg border border-input bg-background px-2 text-xs text-foreground"
                            >
                              <option value="low">Low</option>
                              <option value="medium">Medium</option>
                              <option value="high">High</option>
                            </select>
                            <Input
                              type="date"
                              value={subtaskPlannedDate}
                              onChange={(e) => setSubtaskPlannedDate(e.target.value)}
                              disabled={isCreatingSubtask}
                              className="h-8 text-[11px] rounded-lg px-1.5"
                              aria-label="New subtask planned date"
                            />
                          </div>
                          {subtaskError && (
                            <p className="text-[11px] text-destructive">
                              {subtaskError}
                            </p>
                          )}
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={isCreatingSubtask}
                              onClick={() => setShowAddSubtask(false)}
                              className="h-7 px-2 text-[11px]"
                            >
                              Cancel
                            </Button>
                            <Button
                              type="submit"
                              size="sm"
                              disabled={isCreatingSubtask || !subtaskTitle.trim()}
                              className="h-7 px-2.5 text-[11px] rounded-lg"
                            >
                              {isCreatingSubtask ? "Adding..." : "Add Subtask"}
                            </Button>
                          </div>
                        </form>
                      )}
                  </div>
                )}

                {/* Hierarchy Reparent / Detach */}
                {onReparentTask &&
                  (getParentTaskId(selectedTask) ||
                    (!selectedTaskHierarchy?.hasChildren &&
                      !isSelectedTaskClosed &&
                      eligibleParentCandidates.length > 0)) && (
                    <div className="pt-3 border-t border-border/50 flex items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">Hierarchy</span>
                      {getParentTaskId(selectedTask) ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            onReparentTask(getTaskId(selectedTask), null)
                          }
                          className="h-7 px-2.5 text-[11px] rounded-lg"
                        >
                          Detach to Top-Level
                        </Button>
                      ) : (
                        <select
                          aria-label="Move under parent task"
                          value=""
                          onChange={(e) => {
                            if (e.target.value) {
                              onReparentTask(
                                getTaskId(selectedTask),
                                e.target.value
                              );
                            }
                          }}
                          className="h-7 max-w-[190px] rounded-lg border border-input bg-background px-2 text-[11px] text-foreground"
                        >
                          <option value="">Move under parent...</option>
                          {eligibleParentCandidates.map((candidate) => (
                            <option
                              key={getTaskId(candidate)}
                              value={getTaskId(candidate)}
                            >
                              {candidate.title}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
              </>
            ) : null;

          const renderInspectorFooter = () =>
            selectedTask ? (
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
            ) : null;

          return (
            <>
              {/* Desktop Viewport-Bounded Sticky Inspector */}
              <div className="hidden lg:block lg:col-span-5 xl:col-span-4 min-w-0 space-y-4">
                {selectedTask ? (
                  <Card
                    data-testid="desktop-task-inspector"
                    className="border-border bg-card shadow-xs rounded-2xl sticky top-6 max-h-[calc(100vh-var(--titlebar-height,0px)-3rem)] flex flex-col overflow-hidden"
                  >
                    <div className="px-5 sm:px-6 pt-5 pb-3 border-b border-border/40 shrink-0">
                      {renderInspectorHeader()}
                    </div>
                    <CardContent className="px-5 sm:px-6 py-4 space-y-5 overflow-y-auto flex-1 min-h-0">
                      {renderInspectorBody()}
                    </CardContent>
                    <div className="px-5 sm:px-6 pb-5 pt-3 border-t border-border/50 shrink-0 bg-card">
                      {renderInspectorFooter()}
                    </div>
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

              {/* Mobile & Tablet Task Detail Sheet */}
              {!isDesktop && Boolean(selectedTask) && !isSelectionMode && (
                <Sheet
                  open={true}
                  onOpenChange={(nextOpen) => {
                    if (!nextOpen) {
                      onSelectTask?.(null);
                    }
                  }}
                >
                  <SheetContent
                    side="right"
                    data-testid="mobile-task-inspector-sheet"
                    className="w-full sm:max-w-md p-0 flex flex-col max-h-[100dvh] bg-card border-border"
                  >
                    <SheetHeader className="px-5 pt-5 pb-3 pr-12 border-b border-border/50 text-left shrink-0">
                      <SheetTitle className="sr-only">
                        {selectedTask?.title || "Task Details"}
                      </SheetTitle>
                      <SheetDescription className="sr-only">
                        Task inspector details and focus actions
                      </SheetDescription>
                      {renderInspectorHeader()}
                    </SheetHeader>
                    <div className="px-5 py-4 space-y-5 overflow-y-auto flex-1 min-h-0">
                      {renderInspectorBody()}
                    </div>
                    <div className="px-5 pb-5 pt-3 border-t border-border/50 shrink-0 bg-card">
                      {renderInspectorFooter()}
                    </div>
                  </SheetContent>
                </Sheet>
              )}
            </>
          );
        })()}
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedBatchIds.size > 0 && (
        <div
          data-testid="tasks-bulk-action-bar"
          className="fixed bottom-4 sm:bottom-6 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 z-50 flex flex-wrap items-center justify-between sm:justify-center gap-2 px-3 py-2 sm:px-4 max-w-[calc(100vw-1.5rem)] sm:max-w-max bg-card border border-border rounded-2xl shadow-xl motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-3 duration-200"
        >
          <div className="flex items-center justify-between gap-2 w-full sm:w-auto sm:pr-2 sm:border-r sm:border-border/60">
            <div className="flex items-center gap-2">
              <Badge variant="secondary" className="font-semibold text-xs px-2 py-0.5 rounded-lg tabular-nums">
                {selectedBatchIds.size} selected
              </Badge>
              <button
                type="button"
                disabled={isBatchSubmitting}
                onClick={handleToggleSelectAll}
                className="text-xs text-muted-foreground hover:text-foreground font-medium underline px-1 disabled:opacity-50"
              >
                {areAllFilteredSelected ? "Deselect all" : "Select all"}
              </button>
            </div>
            <Button
              size="sm"
              variant="ghost"
              disabled={isBatchSubmitting}
              className="sm:hidden h-7 w-7 p-0 rounded-lg text-muted-foreground hover:text-foreground"
              onClick={handleClearSelection}
              aria-label="Clear selection"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1 flex-1 sm:flex-initial">
            <Button
              size="sm"
              variant="ghost"
              disabled={activeSelectedIds.length === 0 || isBatchSubmitting}
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-primary/10 hover:text-primary"
              onClick={handleBatchMoveToToday}
            >
              <Sun className="w-3.5 h-3.5 text-primary" />
              Today
            </Button>

            <Button
              size="sm"
              variant="ghost"
              disabled={activeSelectedIds.length === 0 || isBatchSubmitting}
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-info/10 hover:text-info"
              onClick={handleBatchMoveToTomorrow}
            >
              <CalendarDays className="w-3.5 h-3.5 text-info" />
              Tomorrow
            </Button>

            <Button
              size="sm"
              variant="ghost"
              disabled={activeSelectedIds.length === 0 || isBatchSubmitting}
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-secondary text-muted-foreground hover:text-foreground"
              onClick={handleBatchMoveToBacklog}
            >
              <Inbox className="w-3.5 h-3.5" />
              Backlog
            </Button>

            <Button
              size="sm"
              variant="ghost"
              disabled={isBatchSubmitting}
              className="h-8 px-2.5 text-xs font-semibold gap-1.5 rounded-xl hover:bg-success/10 hover:text-success"
              onClick={handleBatchComplete}
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-success" />
              Complete
            </Button>
          </div>

          <div className="hidden sm:block pl-1 border-l border-border/60">
            <Button
              size="sm"
              variant="ghost"
              disabled={isBatchSubmitting}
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
