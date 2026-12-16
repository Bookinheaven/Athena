import { useState, useEffect, useMemo, useCallback } from "react";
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
import { APP_EVENTS } from "@/config/events";
import {
  getParentTaskId,
  getTaskId,
  isActionableTodayTask,
} from "../utils/taskHierarchy.js";

export const usePlannerData = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const currentUserId = (user?.id || user?._id)?.toString() || null;
  const { setSelectedTaskId, setSelectedGoalId, setSelectedNoteId } =
    usePlannerStore();

  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);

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

  // Reset transient hierarchy/modal state cleanly on account switch
  useEffect(() => {
    setBreakdownModalOpen(false);
    setBreakdownTask(null);
    setBreakdownFrictionContext(null);
    setHierarchyConfirmPrompt(null);
    setIsHierarchyConfirmSubmitting(false);
  }, [currentUserId]);

  // 1. Initial Consolidated Data Fetch
  const loadPlannerData = useCallback(async () => {
    setIsLoading(true);
    setIsError(false);
    try {
      const [plannerRes, sessionRes, routinesRes] = await Promise.all([
        plannerService.getPlanner().catch(() => null),
        sessionService.getActiveSession().catch(() => null),
        routineService.getRoutines().catch(() => []),
      ]);

      setRoutines(Array.isArray(routinesRes) ? routinesRes : []);

      if (plannerRes && (plannerRes.tasks || plannerRes.goals || plannerRes.notes)) {
        setTasks(Array.isArray(plannerRes.tasks) ? plannerRes.tasks : []);
        setGoals(Array.isArray(plannerRes.goals) ? plannerRes.goals : []);

        const notesArray = Array.isArray(plannerRes.notes?.data)
          ? plannerRes.notes.data
          : Array.isArray(plannerRes.notes)
          ? plannerRes.notes
          : [];
        setNotes(
          notesArray.map((n) => ({
            ...n,
            id: n._id || n.id,
            taskId: n.task,
          }))
        );
      } else {
        // Fallback to individual services if combined endpoint is unavailable
        const [tasksRes, goalsRes, notesRes] = await Promise.all([
          taskService.getTasks().catch(() => []),
          goalService.getGoals().catch(() => []),
          notesService.getNotes().catch(() => []),
        ]);
        setTasks(Array.isArray(tasksRes) ? tasksRes : []);
        setGoals(Array.isArray(goalsRes) ? goalsRes : []);
        const notesArr = Array.isArray(notesRes?.data)
          ? notesRes.data
          : Array.isArray(notesRes)
          ? notesRes
          : [];
        setNotes(
          notesArr.map((n) => ({
            ...n,
            id: n._id || n.id,
            taskId: n.task,
          }))
        );
      }

      if (sessionRes?.status === "active") {
        setActiveSession(sessionRes);
      }
    } catch (err) {
      console.error("Failed to load planner data:", err);
      setIsError(true);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadPlannerData();
  }, [loadPlannerData]);

  // Synchronize whenever task/outcome changes occur across Today, Planner, or Focus
  useEffect(() => {
    const handleTasksChanged = () => {
      loadPlannerData();
    };
    window.addEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
    return () => {
      window.removeEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
    };
  }, [loadPlannerData]);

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
        await loadPlannerData();
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));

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
    [tasks, loadPlannerData]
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
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
        toast.success("Task scheduled for Today");
      } catch (err) {
        console.error("Failed to add task to today:", err);
        toast.error(err?.message || "Failed to add task to Today");
        loadPlannerData();
      }
    },
    [tasks, loadPlannerData]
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
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
        toast.success("Task moved to backlog");
      } catch (err) {
        console.error("Failed to remove task from today:", err);
        toast.error(err?.message || "Failed to remove task from Today");
        loadPlannerData();
      }
    },
    [tasks, loadPlannerData]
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
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
        if (successMessage) {
          toast.success(successMessage);
        }
      } catch (err) {
        console.error("Batch update tasks error:", err);
        toast.error("Failed to update some tasks");
        loadPlannerData();
      }
    },
    [loadPlannerData]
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
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));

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
    [tasks.length, setSelectedTaskId]
  );

  const handleDeleteTask = useCallback(
    async (taskId) => {
      const prevTasks = tasks;
      setTasks((prev) => prev.filter((t) => getTaskId(t) !== taskId));
      setSelectedTaskId((prev) => (prev === taskId ? null : prev));
      try {
        await taskService.deleteTask(taskId);
        await loadPlannerData();
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
        toast.success("Task deleted");
      } catch (err) {
        console.error("Failed to delete task:", err);
        setTasks(prevTasks);
        toast.error(err?.message || "Failed to delete task");
      }
    },
    [tasks, loadPlannerData, setSelectedTaskId]
  );

  const handleCancelTask = useCallback(
    async (taskId) => {
      const targetTask = tasks.find((t) => getTaskId(t) === taskId);
      try {
        await taskService.cancelTask(taskId);
        await loadPlannerData();
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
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
    [tasks, loadPlannerData]
  );

  const handleCreateSubtask = useCallback(
    async (parentTaskId, payload) => {
      const created = await taskService.createSubtask(parentTaskId, payload);
      await loadPlannerData();
      window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
      toast.success("Subtask added");
      return created;
    },
    [loadPlannerData]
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
    await loadPlannerData();
    window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
    toast.success("Subtasks created");
  }, [loadPlannerData]);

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
      await loadPlannerData();
      window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
    } catch (err) {
      console.error("Failed to apply hierarchy action:", err);
      toast.error(err?.message || "Could not complete action");
    } finally {
      setIsHierarchyConfirmSubmitting(false);
    }
  }, [hierarchyConfirmPrompt, isHierarchyConfirmSubmitting, loadPlannerData]);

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
      setGoals((prev) => prev.filter((g) => g._id !== goalId));
      setSelectedGoalId((prev) => (prev === goalId ? null : prev));
      try {
        await goalService.deleteGoal(goalId);
      } catch (err) {
        console.error("Failed to delete goal:", err);
      }
    },
    [setSelectedGoalId]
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
      setNotes((prev) => prev.filter((n) => (n._id || n.id) !== noteId));
      setSelectedNoteId((prev) => (prev === noteId ? null : prev));
      try {
        await notesService.deleteNote(noteId);
      } catch (err) {
        console.error("Failed to delete note:", err);
      }
    },
    [setSelectedNoteId]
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

  return {
    isLoading,
    isError,
    refetch: loadPlannerData,
    activeSession,
    tasks,
    todayTasks,
    activeTasks,
    goals,
    notes,
    routines,
    routinesCount: routines.filter((r) => r.status === "active").length,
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
