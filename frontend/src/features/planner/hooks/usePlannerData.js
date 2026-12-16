import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../../../contexts/AuthContext.jsx";
import plannerService from "../../../../services/plannerService.js";
import taskService from "../../../../services/taskService.js";
import goalService from "../../../../services/goalService.js";
import notesService from "../../../../services/notesService.js";
import sessionService from "../../../../services/sessionService.js";
import routineService from "../../../../services/routineService.js";
import { usePlannerStore } from "../../../stores/plannerStore.js";
import { getTodayProductDate, formatScheduleConfirmation } from "@/utils/dateUtils.js";
import toast from "react-hot-toast";
import {
  APP_EVENTS,
  createEventSourceId,
  dispatchAppEvent,
  isSelfDispatchedEvent,
} from "@/config/events";
import {
  getParentTaskId,
  getTaskId,
  isActionableTodayTask,
} from "../utils/taskHierarchy.js";

function settleResource(promise) {
  return Promise.resolve(promise).then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error })
  );
}

function getErrorMessage(error, fallback) {
  return error?.message || fallback;
}

function normalizePlannerNotes(rawNotes) {
  const arr = Array.isArray(rawNotes?.data)
    ? rawNotes.data
    : Array.isArray(rawNotes)
    ? rawNotes
    : [];
  return arr.map((n) => ({
    ...n,
    id: n._id || n.id,
    taskId: n.task,
  }));
}

function hasValidPlannerPayload(plannerRes) {
  return Boolean(
    plannerRes &&
      typeof plannerRes === "object" &&
      ("tasks" in plannerRes || "goals" in plannerRes || "notes" in plannerRes)
  );
}

export const usePlannerData = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const currentUserId = (user?.id || user?._id)?.toString() || null;
  const setSelectedTaskId = usePlannerStore((state) => state.setSelectedTaskId);
  const setSelectedGoalId = usePlannerStore((state) => state.setSelectedGoalId);
  const setSelectedNoteId = usePlannerStore((state) => state.setSelectedNoteId);

  const [instanceId] = useState(() => createEventSourceId("planner"));
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const activeUserIdRef = useRef(currentUserId);
  const hasLoadedCoreRef = useRef(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isError, setIsError] = useState(false);
  const [error, setError] = useState(null);
  const [refreshError, setRefreshError] = useState(null);
  const [partialErrors, setPartialErrors] = useState({});

  const [tasks, setTasks] = useState([]);
  const [goals, setGoals] = useState([]);
  const [notes, setNotes] = useState([]);
  const [routines, setRoutines] = useState([]);
  const [activeSession, setActiveSession] = useState(null);

  // Modals state
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState(null);
  const [taskDefaultGoalId, setTaskDefaultGoalId] = useState(null);
  const [taskDefaultPlannedToday, setTaskDefaultPlannedToday] = useState(false);

  const [breakdownModalOpen, setBreakdownModalOpen] = useState(false);
  const [breakdownTask, setBreakdownTask] = useState(null);
  const [breakdownFrictionContext, setBreakdownFrictionContext] = useState(null);

  const [hierarchyConfirmPrompt, setHierarchyConfirmPrompt] = useState(null);
  const [isHierarchyConfirmSubmitting, setIsHierarchyConfirmSubmitting] = useState(false);

  const [goalModalOpen, setGoalModalOpen] = useState(false);
  const [editingGoal, setEditingGoal] = useState(null);

  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [editingNote, setEditingNote] = useState(null);

  const [durationModalOpen, setDurationModalOpen] = useState(false);
  const [tasksToStart, setTasksToStart] = useState([]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset transient hierarchy/modal & user-scoped data cleanly on account switch
  useEffect(() => {
    if (activeUserIdRef.current !== currentUserId) {
      activeUserIdRef.current = currentUserId;
      requestSeqRef.current += 1;
      hasLoadedCoreRef.current = false;
      setTasks([]);
      setGoals([]);
      setNotes([]);
      setRoutines([]);
      setActiveSession(null);
      setIsLoading(true);
      setIsRefreshing(false);
      setIsError(false);
      setError(null);
      setRefreshError(null);
      setPartialErrors({});
    }
    setBreakdownModalOpen(false);
    setBreakdownTask(null);
    setBreakdownFrictionContext(null);
    setHierarchyConfirmPrompt(null);
    setIsHierarchyConfirmSubmitting(false);
  }, [currentUserId]);

  // 1. Initial Consolidated Data Fetch + Stale-Safe Partial Handling
  const loadPlannerData = useCallback(async ({ isInitial = false } = {}) => {
    const reqId = ++requestSeqRef.current;
    const targetUserId = currentUserId;
    const treatAsInitial = isInitial || !hasLoadedCoreRef.current;

    if (treatAsInitial) {
      setIsLoading(true);
      setIsError(false);
      setError(null);
      setRefreshError(null);
    } else {
      setIsRefreshing(true);
    }

    try {
      const [plannerRes, sessionRes, routinesRes] = await Promise.all([
        settleResource(plannerService.getPlanner()),
        settleResource(sessionService.getActiveSession()),
        settleResource(routineService.getRoutines()),
      ]);

      if (
        !mountedRef.current ||
        reqId !== requestSeqRef.current ||
        targetUserId !== activeUserIdRef.current
      ) {
        return;
      }

      const nextPartialErrors = {};

      // Optional resources: routines & activeSession
      if (routinesRes.ok) {
        setRoutines(Array.isArray(routinesRes.value) ? routinesRes.value : []);
      } else {
        nextPartialErrors.routines = getErrorMessage(
          routinesRes.error,
          "Failed to load routines"
        );
      }

      if (sessionRes.ok) {
        setActiveSession(
          sessionRes.value?.status === "active" ? sessionRes.value : null
        );
      } else {
        nextPartialErrors.activeSession = getErrorMessage(
          sessionRes.error,
          "Failed to check active focus session"
        );
      }

      if (plannerRes.ok && hasValidPlannerPayload(plannerRes.value)) {
        const nextTasks = Array.isArray(plannerRes.value.tasks)
          ? plannerRes.value.tasks
          : [];
        const nextGoals = Array.isArray(plannerRes.value.goals)
          ? plannerRes.value.goals
          : [];
        const nextNotes = normalizePlannerNotes(plannerRes.value.notes);

        hasLoadedCoreRef.current = true;
        setTasks(nextTasks);
        setGoals(nextGoals);
        setNotes(nextNotes);
        setIsError(false);
        setError(null);
        setRefreshError(null);
        setPartialErrors(nextPartialErrors);
      } else {
        // Fallback to individual services if combined endpoint failed or returned an unexpected payload
        const [tasksRes, goalsRes, notesRes] = await Promise.all([
          settleResource(taskService.getTasks()),
          settleResource(goalService.getGoals()),
          settleResource(notesService.getNotes()),
        ]);

        if (
          !mountedRef.current ||
          reqId !== requestSeqRef.current ||
          targetUserId !== activeUserIdRef.current
        ) {
          return;
        }

        if (!goalsRes.ok) {
          nextPartialErrors.goals = getErrorMessage(
            goalsRes.error,
            "Failed to load goals"
          );
        }
        if (!notesRes.ok) {
          nextPartialErrors.notes = getErrorMessage(
            notesRes.error,
            "Failed to load notes"
          );
        }

        if (!tasksRes.ok) {
          const errMsg = getErrorMessage(
            tasksRes.error,
            getErrorMessage(plannerRes.error, "Failed to load planner data.")
          );
          if (!hasLoadedCoreRef.current) {
            setIsError(true);
            setError(errMsg);
            setRefreshError(null);
            setPartialErrors({ ...nextPartialErrors, tasks: errMsg });
            return;
          }

          // Background refresh failed: preserve previously loaded tasks, update any optional slices that succeeded
          if (goalsRes.ok) {
            setGoals(Array.isArray(goalsRes.value) ? goalsRes.value : []);
          }
          if (notesRes.ok) {
            setNotes(normalizePlannerNotes(notesRes.value));
          }
          setIsError(false);
          setError(null);
          setRefreshError(errMsg);
          setPartialErrors({ ...nextPartialErrors, tasks: errMsg });
          return;
        }

        hasLoadedCoreRef.current = true;
        setTasks(Array.isArray(tasksRes.value) ? tasksRes.value : []);
        if (goalsRes.ok) {
          setGoals(Array.isArray(goalsRes.value) ? goalsRes.value : []);
        }
        if (notesRes.ok) {
          setNotes(normalizePlannerNotes(notesRes.value));
        }
        setIsError(false);
        setError(null);
        setRefreshError(null);
        setPartialErrors(nextPartialErrors);
      }
    } catch (err) {
      if (
        !mountedRef.current ||
        reqId !== requestSeqRef.current ||
        targetUserId !== activeUserIdRef.current
      ) {
        return;
      }
      const errMsg = getErrorMessage(err, "Failed to load planner data.");
      console.error("Failed to load planner data:", err);
      if (!hasLoadedCoreRef.current) {
        setIsError(true);
        setError(errMsg);
      } else {
        setRefreshError(errMsg);
      }
    } finally {
      if (
        mountedRef.current &&
        reqId === requestSeqRef.current &&
        targetUserId === activeUserIdRef.current
      ) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [currentUserId]);

  const refetch = useCallback(() => {
    return loadPlannerData({ isInitial: !hasLoadedCoreRef.current });
  }, [loadPlannerData]);

  useEffect(() => {
    loadPlannerData({ isInitial: !hasLoadedCoreRef.current });
  }, [loadPlannerData]);

  // Synchronize when task/outcome changes originate outside this hook
  useEffect(() => {
    const handleTasksChanged = (event) => {
      if (isSelfDispatchedEvent(event, instanceId)) {
        return;
      }
      loadPlannerData({ isInitial: false });
    };
    window.addEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
    return () => {
      window.removeEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
    };
  }, [loadPlannerData, instanceId]);

  // Derived Collections using canonical product date & backend commitment rules
  const todayTasks = useMemo(() => {
    return tasks.filter((t) => isActionableTodayTask(t, tasks));
  }, [tasks]);

  const activeTasks = useMemo(() => {
    return tasks.filter(
      (t) => t.status !== "completed" && t.status !== "cancelled"
    );
  }, [tasks]);

  // 2. Task Mutations
  const handleToggleTaskStatus = useCallback(
    async (taskId, currentStatus) => {
      const targetTask = tasks.find((t) => getTaskId(t) === taskId);
      const newStatus = currentStatus === "completed" ? "todo" : "completed";
      setTasks((prev) =>
        prev.map((t) => (getTaskId(t) === taskId ? { ...t, status: newStatus } : t))
      );

      try {
        const updated = await taskService.updateTask(taskId, { status: newStatus });
        setTasks((prev) =>
          prev.map((t) =>
            getTaskId(t) === taskId
              ? { ...t, ...(updated || {}), status: newStatus }
              : t
          )
        );
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });

        const parentId = getParentTaskId(updated || targetTask);
        if (newStatus === "completed" && parentId && updated?.readyToCompleteParent) {
          const parentTask = tasks.find((t) => getTaskId(t) === parentId);
          if (parentTask && parentTask.status !== "completed") {
            setHierarchyConfirmPrompt({
              kind: "ready_to_complete_parent",
              parentId,
              parentTitle: parentTask.title,
            });
          }
        }
      } catch (err) {
        setTasks((prev) =>
          prev.map((t) =>
            getTaskId(t) === taskId ? { ...t, status: currentStatus } : t
          )
        );
        if (err?.status === 409 && err?.code === "UNFINISHED_SUBTASKS") {
          setHierarchyConfirmPrompt({
            kind: "unfinished_subtasks",
            taskId,
            taskTitle: targetTask?.title || "this task",
            unfinishedChildrenCount:
              err?.data?.unfinishedChildrenCount ?? 1,
          });
          return;
        }
        console.error("Failed to toggle status:", err);
        toast.error(err?.message || "Failed to update task status");
      }
    },
    [tasks, instanceId]
  );

  const handleAddToToday = useCallback(
    async (taskId) => {
      const target = tasks.find((t) => t._id === taskId);
      if (target && (target.status === "completed" || target.status === "cancelled")) {
        toast.error("Reopen this task before scheduling it");
        return;
      }
      const today = getTodayProductDate();
      setTasks((prev) =>
        prev.map((t) =>
          t._id === taskId && t.status !== "completed" && t.status !== "cancelled"
            ? { ...t, plannedDate: today, customPlannedDate: today }
            : t
        )
      );
      try {
        await taskService.updateTask(taskId, { plannedDate: today, customPlannedDate: today });
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });
        toast.success("Task scheduled for Today");
      } catch (err) {
        console.error("Failed to add task to today:", err);
        toast.error(err?.message || "Failed to add task to Today");
        loadPlannerData({ isInitial: false });
      }
    },
    [tasks, loadPlannerData, instanceId]
  );

  const handleRemoveFromToday = useCallback(
    async (taskId) => {
      const target = tasks.find((t) => t._id === taskId);
      if (target && (target.status === "completed" || target.status === "cancelled")) {
        toast.error("Reopen this task before changing its schedule");
        return;
      }
      setTasks((prev) =>
        prev.map((t) =>
          t._id === taskId && t.status !== "completed" && t.status !== "cancelled"
            ? { ...t, plannedDate: null, customPlannedDate: null }
            : t
        )
      );
      try {
        await taskService.updateTask(taskId, { plannedDate: null, customPlannedDate: null });
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });
        toast.success("Task moved to backlog");
      } catch (err) {
        console.error("Failed to remove task from today:", err);
        toast.error(err?.message || "Failed to remove task from Today");
        loadPlannerData({ isInitial: false });
      }
    },
    [tasks, loadPlannerData, instanceId]
  );

  const handleBatchUpdateTasks = useCallback(
    async (taskIds, updatePayload, successMessage) => {
      if (!taskIds || taskIds.length === 0) return;
      const idsSet = new Set(taskIds);

      // Optimistic local update
      setTasks((prev) =>
        prev.map((t) => (idsSet.has(t._id) ? { ...t, ...updatePayload } : t))
      );

      try {
        await Promise.all(
          taskIds.map((id) => taskService.updateTask(id, updatePayload))
        );
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });
        if (successMessage) {
          toast.success(successMessage);
        }
      } catch (err) {
        console.error("Batch update tasks error:", err);
        toast.error("Failed to update some tasks");
        loadPlannerData({ isInitial: false });
      }
    },
    [loadPlannerData, instanceId]
  );

  const handleSaveTask = useCallback(
    async (payload, taskId) => {
      try {
        let savedTask = null;
        if (taskId) {
          const updated = await taskService.updateTask(taskId, payload);
          savedTask = updated;
          setTasks((prev) =>
            prev.map((t) =>
              t._id === taskId ? { ...t, ...payload, ...updated } : t
            )
          );
        } else {
          const created = await taskService.createTask({
            ...payload,
            order: tasks.length,
          });
          savedTask = created;
          if (created) {
            setTasks((prev) => [...prev, created]);
            setSelectedTaskId(created._id);
          }
        }
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });

        // Meaningful destination date confirmation
        const destDate = payload.plannedDate || payload.customPlannedDate;
        if (destDate) {
          toast.success(formatScheduleConfirmation(destDate));
        } else if (payload.plannedDate === null || payload.customPlannedDate === null) {
          toast.success("Task saved to backlog");
        } else {
          toast.success(taskId ? "Task updated" : "Task created");
        }

        return { ok: true, task: savedTask };
      } catch (err) {
        console.error("Failed to save task:", err);
        toast.error(err?.message || "Failed to save task");
        throw err;
      }
    },
    [tasks.length, setSelectedTaskId, instanceId]
  );

  const handleDeleteTask = useCallback(
    async (taskId) => {
      const prevTasks = tasks;
      setTasks((prev) => prev.filter((t) => getTaskId(t) !== taskId));
      setSelectedTaskId((prev) => (prev === taskId ? null : prev));
      try {
        await taskService.deleteTask(taskId);
        await loadPlannerData({ isInitial: false });
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });
        toast.success("Task deleted");
      } catch (err) {
        console.error("Failed to delete task:", err);
        setTasks(prevTasks);
        toast.error(err?.message || "Failed to delete task");
      }
    },
    [tasks, loadPlannerData, setSelectedTaskId, instanceId]
  );

  const handleCancelTask = useCallback(
    async (taskId) => {
      const targetTask = tasks.find((t) => getTaskId(t) === taskId);
      try {
        await taskService.cancelTask(taskId);
        await loadPlannerData({ isInitial: false });
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });
        toast.success("Task cancelled");
      } catch (err) {
        if (err?.status === 409 && err?.code === "ACTIVE_SUBTASKS") {
          setHierarchyConfirmPrompt({
            kind: "active_subtasks",
            taskId,
            taskTitle: targetTask?.title || "this task",
            activeChildrenCount: err?.data?.activeChildrenCount ?? 1,
          });
          return;
        }
        console.error("Failed to cancel task:", err);
        toast.error(err?.message || "Failed to cancel task");
      }
    },
    [tasks, loadPlannerData, instanceId]
  );

  const handleCreateSubtask = useCallback(
    async (parentTaskId, payload) => {
      const created = await taskService.createSubtask(parentTaskId, payload);
      await loadPlannerData({ isInitial: false });
      dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
        source: instanceId,
      });
      toast.success("Subtask added");
      return created;
    },
    [loadPlannerData, instanceId]
  );

  const handleRequestReparent = useCallback(
    (taskId, targetParentId = null) => {
      const targetTask = tasks.find((t) => getTaskId(t) === taskId);
      const targetParent = targetParentId
        ? tasks.find((t) => getTaskId(t) === targetParentId)
        : null;
      setHierarchyConfirmPrompt({
        kind: "reparent",
        taskId,
        targetParentId: targetParentId ?? null,
        taskTitle: targetTask?.title || "this task",
        targetParentTitle: targetParent?.title || null,
      });
    },
    [tasks]
  );

  const openBreakdownModal = useCallback((task, frictionContext = null) => {
    if (!task) return;
    setBreakdownTask(task);
    setBreakdownFrictionContext(frictionContext || null);
    setBreakdownModalOpen(true);
  }, []);

  const handleBreakdownSuccess = useCallback(async () => {
    await loadPlannerData({ isInitial: false });
    dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
      source: instanceId,
    });
    toast.success("Subtasks created");
  }, [loadPlannerData, instanceId]);

  const handleConfirmHierarchyPrompt = useCallback(async () => {
    if (!hierarchyConfirmPrompt || isHierarchyConfirmSubmitting) return;
    setIsHierarchyConfirmSubmitting(true);
    try {
      if (hierarchyConfirmPrompt.kind === "unfinished_subtasks") {
        await taskService.completeTask(hierarchyConfirmPrompt.taskId, {
          confirmCompleteChildren: true,
        });
        toast.success("Parent and unfinished subtasks completed");
      } else if (hierarchyConfirmPrompt.kind === "active_subtasks") {
        await taskService.cancelTask(hierarchyConfirmPrompt.taskId, {
          cascadeCancel: true,
        });
        toast.success("Parent and active subtasks cancelled");
      } else if (hierarchyConfirmPrompt.kind === "ready_to_complete_parent") {
        await taskService.completeTask(hierarchyConfirmPrompt.parentId);
        toast.success("Parent task completed");
      } else if (hierarchyConfirmPrompt.kind === "reparent") {
        await taskService.reparentTask(
          hierarchyConfirmPrompt.taskId,
          hierarchyConfirmPrompt.targetParentId
        );
        toast.success(
          hierarchyConfirmPrompt.targetParentId
            ? "Task moved under parent"
            : "Subtask detached to top level"
        );
      }
      setHierarchyConfirmPrompt(null);
      await loadPlannerData({ isInitial: false });
      dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
        source: instanceId,
      });
    } catch (err) {
      console.error("Failed to apply hierarchy action:", err);
      toast.error(err?.message || "Could not complete action");
    } finally {
      setIsHierarchyConfirmSubmitting(false);
    }
  }, [hierarchyConfirmPrompt, isHierarchyConfirmSubmitting, loadPlannerData, instanceId]);

  // 3. Goal Mutations
  const handleSaveGoal = useCallback(
    async (payload, goalId) => {
      if (goalId) {
        const updated = await goalService.updateGoal(goalId, payload);
        setGoals((prev) =>
          prev.map((g) =>
            g._id === goalId ? { ...g, ...payload, ...updated } : g
          )
        );
      } else {
        const created = await goalService.createGoal(payload);
        if (created) {
          setGoals((prev) => [created, ...prev]);
          setSelectedGoalId(created._id);
        }
      }
    },
    [setSelectedGoalId]
  );

  const handleDeleteGoal = useCallback(
    async (goalId) => {
      const prevGoals = goals;
      setGoals((prev) => prev.filter((g) => g._id !== goalId));
      setSelectedGoalId((prev) => (prev === goalId ? null : prev));
      try {
        await goalService.deleteGoal(goalId);
      } catch (err) {
        console.error("Failed to delete goal:", err);
        setGoals(prevGoals);
        toast.error(err?.message || "Failed to delete goal");
      }
    },
    [goals, setSelectedGoalId]
  );

  // 4. Note Mutations
  const handleSaveNote = useCallback(
    async (payload, noteId) => {
      if (noteId) {
        await notesService.updateNote(noteId, payload);
        setNotes((prev) =>
          prev.map((n) =>
            (n._id || n.id) === noteId ? { ...n, ...payload } : n
          )
        );
      } else {
        const created = await notesService.createNotes(payload);
        const raw = created?.data || created;
        if (raw) {
          const formatted = { ...raw, id: raw._id || raw.id };
          setNotes((prev) => [formatted, ...prev]);
          setSelectedNoteId(formatted.id);
        }
      }
    },
    [setSelectedNoteId]
  );

  const handleDeleteNote = useCallback(
    async (noteId) => {
      const prevNotes = notes;
      setNotes((prev) => prev.filter((n) => (n._id || n.id) !== noteId));
      setSelectedNoteId((prev) => (prev === noteId ? null : prev));
      try {
        await notesService.deleteNote(noteId);
      } catch (err) {
        console.error("Failed to delete note:", err);
        setNotes(prevNotes);
        toast.error(err?.message || "Failed to delete note");
      }
    },
    [notes, setSelectedNoteId]
  );

  // 5. Focus Navigation
  const handleStartFocus = useCallback((taskOrTasks) => {
    const arr = Array.isArray(taskOrTasks) ? taskOrTasks : [taskOrTasks];
    setTasksToStart(arr);
    setDurationModalOpen(true);
  }, []);

  const handleConfirmStartFocus = useCallback(
    (durationMinutes, taskList) => {
      const durationSeconds = durationMinutes * 60;
      const title =
        taskList.length > 1
          ? `Batch Focus (${taskList.length} tasks)`
          : taskList[0]?.title || "Focus Session";
      const taskIds = taskList.map((t) => t._id);

      // Session creation is owned by Focus runtime (useFocusRuntime).
      // Navigate with context only — no pre-creation race.
      setDurationModalOpen(false);
      navigate("/focus-page", {
        state: {
          taskIds,
          title,
          source:          "planner",
          plannedDuration: durationSeconds,
        },
      });
    },
    [navigate]
  );

  // 6. Modal Open Helpers
  const openCreateTask = useCallback(
    (defaultGoalId = null, defaultToday = false) => {
      setEditingTask(null);
      setTaskDefaultGoalId(defaultGoalId);
      setTaskDefaultPlannedToday(defaultToday);
      setTaskModalOpen(true);
    },
    []
  );

  const openEditTask = useCallback((task) => {
    setEditingTask(task);
    setTaskDefaultGoalId(null);
    setTaskDefaultPlannedToday(false);
    setTaskModalOpen(true);
  }, []);

  const openCreateGoal = useCallback(() => {
    setEditingGoal(null);
    setGoalModalOpen(true);
  }, []);

  const openEditGoal = useCallback((goal) => {
    setEditingGoal(goal);
    setGoalModalOpen(true);
  }, []);

  const openCreateNote = useCallback(() => {
    setEditingNote(null);
    setNoteModalOpen(true);
  }, []);

  const routinesCount = useMemo(
    () => routines.filter((r) => r.status === "active").length,
    [routines]
  );

  const hasPartialErrors = Object.keys(partialErrors).length > 0;

  return {
    isLoading,
    isRefreshing,
    isError,
    error,
    refreshError,
    partialErrors,
    hasPartialErrors,
    refetch,
    activeSession,
    tasks,
    todayTasks,
    activeTasks,
    goals,
    notes,
    routines,
    routinesCount,
    modals: {
      taskModalOpen,
      setTaskModalOpen,
      editingTask,
      taskDefaultGoalId,
      taskDefaultPlannedToday,
      goalModalOpen,
      setGoalModalOpen,
      editingGoal,
      noteModalOpen,
      setNoteModalOpen,
      editingNote,
      durationModalOpen,
      setDurationModalOpen,
      tasksToStart,
      breakdownModalOpen,
      setBreakdownModalOpen,
      breakdownTask,
      breakdownFrictionContext,
      hierarchyConfirmPrompt,
      setHierarchyConfirmPrompt,
      isHierarchyConfirmSubmitting,
    },
    actions: {
      toggleTaskStatus: handleToggleTaskStatus,
      addToToday: handleAddToToday,
      removeFromToday: handleRemoveFromToday,
      saveTask: handleSaveTask,
      deleteTask: handleDeleteTask,
      cancelTask: handleCancelTask,
      createSubtask: handleCreateSubtask,
      requestReparent: handleRequestReparent,
      openBreakdownModal,
      handleBreakdownSuccess,
      confirmHierarchyPrompt: handleConfirmHierarchyPrompt,
      dismissHierarchyPrompt: () => setHierarchyConfirmPrompt(null),
      saveGoal: handleSaveGoal,
      deleteGoal: handleDeleteGoal,
      saveNote: handleSaveNote,
      deleteNote: handleDeleteNote,
      startFocus: handleStartFocus,
      confirmStartFocus: handleConfirmStartFocus,
      openCreateTask,
      openEditTask,
      openCreateGoal,
      openEditGoal,
      openCreateNote,
      batchUpdateTasks: handleBatchUpdateTasks,
    },
  };
};
