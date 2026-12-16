import { useState, useEffect, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../../../contexts/AuthContext.jsx";
import sessionService from "../../../../services/sessionService.js";
import StreakService from "../../../../services/streakService.js";
import taskService from "../../../../services/taskService.js";
import goalService from "../../../../services/goalService.js";
import routineService from "../../../../services/routineService.js";
import { getTodayProductDate } from "@/utils/dateUtils.js";
import toast from "react-hot-toast";
import { APP_EVENTS } from "@/config/events";
import { registerTransientCacheCleaner } from "../../../../services/userStateService.js";
import { getPreferredFocusDurationSeconds } from "../../focus/hooks/useFocusSettings.js";
import {
  getParentTaskId,
  getTaskId,
  isActionableTodayTask,
} from "../../planner/utils/taskHierarchy.js";

export const formatMinutes = (minutes = 0) => {
  if (isNaN(minutes) || minutes <= 0) return "0m";
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
};

// Module-level in-memory cache for smooth page navigation without skeleton flashing (SWR)
let todayDataCache = {
  data: null,
  routineOccurrences: null,
  userId: null,
};

// Coalesce concurrent in-flight adaptive/shadow ensure calls per user without relying on client storage for idempotency
const inFlightAdaptiveEnsureByUser = new Map();

registerTransientCacheCleaner(() => {
  todayDataCache = { data: null, routineOccurrences: null, userId: null };
  inFlightAdaptiveEnsureByUser.clear();
});

export function shouldEnsureAdaptiveToday(streakData) {
  if (!streakData || streakData.adaptiveTargetEnabled === false) return false;
  const adaptiveTarget = streakData.adaptiveTarget;
  if (!adaptiveTarget || adaptiveTarget.adaptiveTargetEnabled === false) return false;

  const shouldEnsureRecommendation =
    adaptiveTarget.status === "recommended" && !adaptiveTarget.recommendationId;
  const shouldEnsureShadow =
    adaptiveTarget.shadowEligibleToday === true &&
    adaptiveTarget.shadowEvaluatedToday === false;

  return Boolean(shouldEnsureRecommendation || shouldEnsureShadow);
}

async function ensureAdaptiveOnceInFlight(userId) {
  const key = userId || "__anon__";
  if (inFlightAdaptiveEnsureByUser.has(key)) {
    return inFlightAdaptiveEnsureByUser.get(key);
  }
  const promise = StreakService.ensureAdaptiveRecommendation()
    .catch(() => null)
    .finally(() => {
      inFlightAdaptiveEnsureByUser.delete(key);
    });
  inFlightAdaptiveEnsureByUser.set(key, promise);
  return promise;
}

export const useTodayData = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const currentUserId = (user?.id || user?._id)?.toString();
  const hasValidCache =
    todayDataCache.userId === currentUserId && todayDataCache.data !== null;

  const [isLoading, setIsLoading] = useState(!hasValidCache);
  const [isError, setIsError] = useState(false);
  const [data, setData] = useState(
    hasValidCache
      ? todayDataCache.data
      : {
          tasks: [],
          goals: [],
          streak: null,
          insights: null,
        }
  );

  const [routineOccurrences, setRoutineOccurrences] = useState(
    hasValidCache && todayDataCache.routineOccurrences
      ? todayDataCache.routineOccurrences
      : []
  );
  const [isRoutinesLoading, setIsRoutinesLoading] = useState(!hasValidCache);
  const [isRoutinesError, setIsRoutinesError] = useState(false);
  const [hierarchyConfirmPrompt, setHierarchyConfirmPrompt] = useState(null);
  const [isHierarchyConfirmSubmitting, setIsHierarchyConfirmSubmitting] = useState(false);

  useEffect(() => {
    setHierarchyConfirmPrompt(null);
    setIsHierarchyConfirmSubmitting(false);
  }, [currentUserId]);

  const loadData = useCallback(async ({ isInitial = false } = {}) => {
    if (isInitial) {
      setIsLoading(true);
      setIsError(false);
      setIsRoutinesLoading(true);
      setIsRoutinesError(false);
    }
    try {
      const [tasksData, goalsData, streakData, todaysInsights, routinesData] =
        await Promise.all([
          taskService.getTasks().catch(() => []),
          goalService.getGoals().catch(() => []),
          StreakService.fetchStreak().catch(() => null),
          sessionService.getTodaysInsights().catch(() => null),
          routineService.getTodayOccurrences().catch((err) => {
            console.error("Failed to load today routine occurrences:", err);
            return null;
          }),
        ]);

      let resolvedStreak = streakData || null;
      if (shouldEnsureAdaptiveToday(resolvedStreak)) {
        const ensured = await ensureAdaptiveOnceInFlight(currentUserId);
        if (ensured?.recommendation) {
          resolvedStreak = {
            ...resolvedStreak,
            adaptiveTarget: ensured.recommendation,
          };
        }
      }

      const nextData = {
        tasks: Array.isArray(tasksData) ? tasksData : [],
        goals: Array.isArray(goalsData) ? goalsData : [],
        streak: resolvedStreak,
        insights: todaysInsights?.insights || null,
      };
      setData(nextData);

      let activeOccurrences = [];
      if (routinesData === null) {
        if (isInitial) setIsRoutinesError(true);
      } else {
        // Exclude occurrences for archived routines from Today dashboard
        activeOccurrences = Array.isArray(routinesData)
          ? routinesData.filter((occ) => occ.routineStatus !== "archived" && occ.status !== "archived")
          : [];
        setRoutineOccurrences(activeOccurrences);
        setIsRoutinesError(false);
      }

      // Persist to memory cache for instantaneous navigation
      if (currentUserId) {
        todayDataCache = {
          data: nextData,
          routineOccurrences: activeOccurrences,
          userId: currentUserId,
        };
      }
    } catch (err) {
      console.error("Failed to load Today data", err);
      if (isInitial) setIsError(true);
    } finally {
      if (isInitial) {
        setIsLoading(false);
        setIsRoutinesLoading(false);
      }
    }
  }, [currentUserId]);

  const refetch = useCallback(() => {
    return loadData({ isInitial: true });
  }, [loadData]);

  useEffect(() => {
    // If cache is already primed, fetch fresh data silently in background without jarring skeleton flash
    loadData({ isInitial: !hasValidCache });
  }, [loadData, hasValidCache]);

  // Synchronize whenever task/outcome/routine changes occur across Today, Planner, or Focus
  useEffect(() => {
    const handleChanged = () => {
      loadData({ isInitial: false });
    };
    window.addEventListener(APP_EVENTS.TASKS_CHANGED, handleChanged);
    window.addEventListener(APP_EVENTS.ROUTINES_CHANGED, handleChanged);
    return () => {
      window.removeEventListener(APP_EVENTS.TASKS_CHANGED, handleChanged);
      window.removeEventListener(APP_EVENTS.ROUTINES_CHANGED, handleChanged);
    };
  }, [loadData]);

  // Derived today's tasks matching canonical product date & backend container exclusion rules
  const todayTasks = useMemo(() => {
    return data.tasks
      .filter((t) => isActionableTodayTask(t, data.tasks))
      .sort((a, b) => (a.order || 0) - (b.order || 0));
  }, [data.tasks]);

  const completedTasks = useMemo(() => {
    return todayTasks.filter((t) => t.status === "completed");
  }, [todayTasks]);

  const nextTask = useMemo(() => {
    return todayTasks.find(
      (t) => t.status !== "completed" && t.status !== "cancelled"
    );
  }, [todayTasks]);

  // Derived metrics
  const targetMinutes = data.streak?.dailyTargetMinutes || 25;
  const focusMinutes = data.streak?.focusMinutes || 0;
  const progressPercent = Math.min(
    100,
    Math.round((focusMinutes / targetMinutes) * 100)
  );
  const remainingMinutes = Math.max(0, targetMinutes - focusMinutes);
  const streakDays = data.streak?.currentStreak || 0;

  // Header copy
  const currentDate = useMemo(() => {
    return new Date().toLocaleDateString("en-US", {
      weekday: "long",
      month: "long",
      day: "numeric",
    });
  }, []);

  const getGreeting = () => {
    const hour = new Date().getHours();
    if (hour < 12) return "Good morning";
    if (hour < 17) return "Good afternoon";
    return "Good evening";
  };

  const displayName =
    user?.firstName ||
    user?.fullName?.split(" ")[0] ||
    user?.name?.split(" ")[0] ||
    user?.username ||
    "there";

  const greeting = `${getGreeting()}, ${displayName}`;

  // Actions
  // Navigate to Focus with context only.
  // Session creation is now owned by the Focus runtime (useFocusRuntime),
  // eliminating the double-start race.
  const handleStartFocus = useCallback(
    (task) => {
      if (!task) return;
      const defaultDurationSeconds = getPreferredFocusDurationSeconds(
        currentUserId,
        user
      );
      navigate("/focus-page", {
        state: {
          taskIds: [task._id],
          title: task.title,
          source: "today",
          plannedDuration: defaultDurationSeconds,
        },
      });
    },
    [navigate, currentUserId, user]
  );

  const handleStartRoutineStepFocus = useCallback(
    (occurrence, step) => {
      if (!occurrence || !step) return;

      if (occurrence.status === "skipped") {
        toast.error("Cannot launch focus for a skipped routine");
        return;
      }

      if (occurrence.status === "archived" || occurrence.routineStatus === "archived") {
        toast.error("Cannot launch focus for an archived routine");
        return;
      }

      if (step.status === "completed") {
        toast.error("This routine step is already completed");
        return;
      }

      const occId = occurrence.id || occurrence._id;
      const stepId = step.id || step._id;
      const routineTitle =
        occurrence.snapshotTitle || occurrence.titleSnapshot || occurrence.title || "Routine";
      const stepTitle =
        step.title || step.titleSnapshot || step.snapshotTitle || "Routine Step";
      const durationSeconds = Math.max(1, (step.estimatedMinutes || 25)) * 60;

      navigate("/focus-page", {
        state: {
          routineOccurrenceId: occId,
          routineStepOccurrenceId: stepId,
          routineTitle,
          routineStepTitle: stepTitle,
          title: `${routineTitle}: ${stepTitle}`,
          source: "today",
          plannedDuration: durationSeconds,
        },
      });
    },
    [navigate]
  );

  const handleToggleTaskStatus = useCallback(
    async (taskId, currentStatus) => {
      const targetTask = data.tasks.find((t) => getTaskId(t) === taskId);
      const newStatus = currentStatus === "completed" ? "todo" : "completed";
      setData((prev) => ({
        ...prev,
        tasks: prev.tasks.map((t) =>
          getTaskId(t) === taskId ? { ...t, status: newStatus } : t
        ),
      }));

      try {
        const updated = await taskService.updateTask(taskId, { status: newStatus });
        window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));

        const parentId = getParentTaskId(updated || targetTask);
        if (newStatus === "completed" && parentId && updated?.readyToCompleteParent) {
          const parentTask = data.tasks.find((t) => getTaskId(t) === parentId);
          if (parentTask && parentTask.status !== "completed") {
            setHierarchyConfirmPrompt({
              kind: "ready_to_complete_parent",
              parentId,
              parentTitle: parentTask.title,
            });
          }
        }
      } catch (err) {
        // Revert on failure
        setData((prev) => ({
          ...prev,
          tasks: prev.tasks.map((t) =>
            getTaskId(t) === taskId ? { ...t, status: currentStatus } : t
          ),
        }));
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
        console.error("Failed to update task status:", err);
        toast.error(err?.message || "Failed to update task status");
      }
    },
    [data.tasks]
  );

  const handleConfirmHierarchyPrompt = useCallback(async () => {
    if (!hierarchyConfirmPrompt || isHierarchyConfirmSubmitting) return;
    setIsHierarchyConfirmSubmitting(true);
    try {
      if (hierarchyConfirmPrompt.kind === "unfinished_subtasks") {
        await taskService.completeTask(hierarchyConfirmPrompt.taskId, {
          confirmCompleteChildren: true,
        });
        toast.success("Parent and unfinished subtasks completed");
      } else if (hierarchyConfirmPrompt.kind === "ready_to_complete_parent") {
        await taskService.completeTask(hierarchyConfirmPrompt.parentId);
        toast.success("Parent task completed");
      }
      setHierarchyConfirmPrompt(null);
      await loadData({ isInitial: false });
      window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
    } catch (err) {
      console.error("Failed to confirm parent task completion:", err);
      toast.error(err?.message || "Could not complete parent task");
    } finally {
      setIsHierarchyConfirmSubmitting(false);
    }
  }, [hierarchyConfirmPrompt, isHierarchyConfirmSubmitting, loadData]);

  const handleQuickAddTask = useCallback(
    async (title) => {
      if (!title?.trim()) return false;
      try {
        const created = await taskService.createTask({
          title: title.trim(),
          plannedDate: getTodayProductDate(),
          priority: "medium",
          order: todayTasks.length,
        });

        if (created) {
          setData((prev) => {
            const cleanId = created._id || created.id;
            if (prev.tasks.some((t) => (t._id || t.id) === cleanId)) return prev;
            return {
              ...prev,
              tasks: [...prev.tasks, created],
            };
          });
          window.dispatchEvent(new CustomEvent(APP_EVENTS.TASKS_CHANGED));
          return true;
        }
      } catch (err) {
        console.error("Failed to create task:", err);
      }
      return false;
    },
    [todayTasks.length]
  );

  const handleApplyTarget = useCallback(
    async (targetMinutes = null, recommendationId = null) => {
      try {
        if (recommendationId) {
          await StreakService.decideRecommendation(
            recommendationId,
            "accepted",
            targetMinutes
          );
        } else {
          await StreakService.applyAdaptiveTarget(targetMinutes);
        }
        await loadData();
        return { ok: true };
      } catch (err) {
        console.error("Failed to apply adaptive target:", err);
        return { ok: false, error: err?.message || "Failed to update daily target." };
      }
    },
    [loadData]
  );

  const handleDismissTarget = useCallback(
    async (recommendationId = null) => {
      if (!recommendationId) return { ok: true };
      try {
        await StreakService.decideRecommendation(recommendationId, "dismissed");
        await loadData();
        return { ok: true };
      } catch (err) {
        console.error("Failed to dismiss adaptive target:", err);
        return { ok: false, error: err?.message || "Failed to dismiss recommendation." };
      }
    },
    [loadData]
  );

  const handlePresentTarget = useCallback(async (recommendationId = null) => {
    if (!recommendationId) return;
    try {
      await StreakService.markRecommendationPresented(recommendationId);
    } catch {
      /* non-fatal presentation telemetry failure */
    }
  }, []);

  const handleCompleteRoutineStep = useCallback(
    async (occurrenceId, stepId, isCompleted = true) => {
      const prevOccurrences = [...routineOccurrences];

      // Optimistic update
      setRoutineOccurrences((prev) =>
        prev.map((occ) => {
          if ((occ.id || occ._id) !== occurrenceId) return occ;
          const updatedSteps = (occ.steps || []).map((s) => {
            if ((s.id || s._id) !== stepId) return s;
            return {
              ...s,
              status: isCompleted ? "completed" : "pending",
              completedAt: isCompleted ? new Date().toISOString() : null,
            };
          });

          const completedCount = updatedSteps.filter((s) => s.status === "completed").length;
          const totalCount = updatedSteps.length;
          let newStatus = "pending";
          if (completedCount === totalCount && totalCount > 0) {
            newStatus = "completed";
          } else if (completedCount > 0) {
            newStatus = "in_progress";
          }

          return {
            ...occ,
            steps: updatedSteps,
            completedSteps: completedCount,
            status: newStatus,
            completedAt: newStatus === "completed" ? new Date().toISOString() : null,
          };
        })
      );

      try {
        const canonical = await routineService.completeStep(occurrenceId, stepId, isCompleted);
        if (canonical) {
          setRoutineOccurrences((prev) =>
            prev.map((occ) => ((occ.id || occ._id) === occurrenceId ? canonical : occ))
          );
        }
        return true;
      } catch (err) {
        console.error("Failed to complete routine step:", err);
        toast.error(err.message || "Failed to update routine step");
        // Revert on failure
        setRoutineOccurrences(prevOccurrences);
        return false;
      }
    },
    [routineOccurrences]
  );

  const handleSkipRoutineOccurrence = useCallback(
    async (occurrenceId) => {
      const prevOccurrences = [...routineOccurrences];

      // Optimistic update
      setRoutineOccurrences((prev) =>
        prev.map((occ) =>
          (occ.id || occ._id) === occurrenceId ? { ...occ, status: "skipped" } : occ
        )
      );

      try {
        const canonical = await routineService.skipOccurrence(occurrenceId);
        if (canonical) {
          setRoutineOccurrences((prev) =>
            prev.map((occ) => ((occ.id || occ._id) === occurrenceId ? canonical : occ))
          );
        }
        toast.success("Routine skipped for today");
        return true;
      } catch (err) {
        console.error("Failed to skip routine occurrence:", err);
        toast.error(err.message || "Failed to skip routine");
        // Revert on failure
        setRoutineOccurrences(prevOccurrences);
        return false;
      }
    },
    [routineOccurrences]
  );

  const handleUnskipRoutineOccurrence = useCallback(
    async (occurrenceId) => {
      const prevOccurrences = [...routineOccurrences];

      // Optimistic update
      setRoutineOccurrences((prev) =>
        prev.map((occ) => {
          if ((occ.id || occ._id) !== occurrenceId) return occ;
          const completed = occ.completedSteps || 0;
          const total = occ.totalSteps || 0;
          const restoredStatus =
            completed === total && total > 0
              ? "completed"
              : completed > 0
              ? "in_progress"
              : "pending";
          return { ...occ, status: restoredStatus };
        })
      );

      try {
        const canonical = await routineService.unskipOccurrence(occurrenceId);
        if (canonical) {
          setRoutineOccurrences((prev) =>
            prev.map((occ) => ((occ.id || occ._id) === occurrenceId ? canonical : occ))
          );
        }
        toast.success("Routine restored");
        return true;
      } catch (err) {
        console.error("Failed to unskip routine occurrence:", err);
        toast.error(err.message || "Failed to restore routine");
        // Revert on failure
        setRoutineOccurrences(prevOccurrences);
        return false;
      }
    },
    [routineOccurrences]
  );

  const handleRefetchRoutines = useCallback(async () => {
    setIsRoutinesLoading(true);
    setIsRoutinesError(false);
    try {
      const data = await routineService.getTodayOccurrences();
      setRoutineOccurrences(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error("Failed to refetch routines:", err);
      setIsRoutinesError(true);
    } finally {
      setIsRoutinesLoading(false);
    }
  }, []);

  return {
    isLoading,
    isError,
    refetch,
    header: {
      greeting,
      currentDate,
      displayName,
    },
    tasks: {
      all: data.tasks,
      today: todayTasks,
      completed: completedTasks,
      nextTask,
      goals: data.goals,
    },
    routines: {
      occurrences: routineOccurrences,
      isLoading: isRoutinesLoading,
      isError: isRoutinesError,
    },
    progress: {
      focusMinutes,
      targetMinutes,
      progressPercent,
      remainingMinutes,
      adaptiveTarget: data.streak?.adaptiveTarget || null,
      adaptiveTargetEnabled: data.streak?.adaptiveTargetEnabled ?? true,
    },
    streak: {
      streakDays,
      focusMinutes,
      targetMinutes,
    },
    insight: data.insights,
    hierarchyConfirmPrompt,
    isHierarchyConfirmSubmitting,
    actions: {
      handleStartFocus,
      handleStartRoutineStepFocus,
      handleToggleTaskStatus,
      confirmHierarchyPrompt: handleConfirmHierarchyPrompt,
      dismissHierarchyPrompt: () => setHierarchyConfirmPrompt(null),
      handleQuickAddTask,
      handleApplyTarget,
      handleDismissTarget,
      handlePresentTarget,
      handleCompleteRoutineStep,
      handleSkipRoutineOccurrence,
      handleUnskipRoutineOccurrence,
      handleRefetchRoutines,
    },
  };
};
