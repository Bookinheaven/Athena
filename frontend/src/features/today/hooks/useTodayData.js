import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../../../contexts/AuthContext.jsx";
import { usePlannerStore } from "../../../stores/plannerStore.js";
import sessionService from "../../../../services/sessionService.js";
import StreakService from "../../../../services/streakService.js";
import taskService from "../../../../services/taskService.js";
import goalService from "../../../../services/goalService.js";
import routineService from "../../../../services/routineService.js";
import { getTodayProductDate } from "@/utils/dateUtils.js";
import toast from "react-hot-toast";
import {
  APP_EVENTS,
  createEventSourceId,
  dispatchAppEvent,
  isSelfDispatchedEvent,
} from "@/config/events";
import { registerTransientCacheCleaner } from "../../../../services/userStateService.js";
import { getPreferredFocusDurationSeconds } from "../../focus/hooks/useFocusSettings.js";
import {
  buildExcludedDecomposedParentIds,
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
  streakLoaded: false,
  insightsLoaded: false,
  userId: null,
};

// Coalesce concurrent in-flight adaptive/shadow ensure calls per user without relying on client storage for idempotency
const inFlightAdaptiveEnsureByUser = new Map();

registerTransientCacheCleaner(() => {
  todayDataCache = {
    data: null,
    routineOccurrences: null,
    streakLoaded: false,
    insightsLoaded: false,
    userId: null,
  };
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

const EMPTY_CORE_DATA = Object.freeze({
  tasks: [],
  goals: [],
  streak: null,
  insights: null,
});

function settleResource(promise) {
  return Promise.resolve(promise).then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error })
  );
}

function getErrorMessage(error, fallback) {
  return error?.message || fallback;
}

export const useTodayData = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const setPlannerSelectedTaskId = usePlannerStore((s) => s.setSelectedTaskId);

  const currentUserId = (user?.id || user?._id)?.toString() || null;
  const hasValidCache =
    todayDataCache.userId === currentUserId && todayDataCache.data !== null;
  const hasValidRoutinesCache =
    todayDataCache.userId === currentUserId &&
    Array.isArray(todayDataCache.routineOccurrences);

  const [instanceId] = useState(() => createEventSourceId("today"));
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const routinesRefetchSeqRef = useRef(0);
  const activeUserIdRef = useRef(currentUserId);
  const hasLoadedCoreRef = useRef(hasValidCache);
  const hasLoadedRoutinesRef = useRef(hasValidRoutinesCache);
  const hasLoadedStreakRef = useRef(
    hasValidCache && Boolean(todayDataCache.streakLoaded)
  );
  const hasLoadedInsightsRef = useRef(
    hasValidCache && Boolean(todayDataCache.insightsLoaded)
  );
  const pendingEventRefreshRef = useRef(false);

  const [isLoading, setIsLoading] = useState(!hasValidCache);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isError, setIsError] = useState(false);
  const [error, setError] = useState(null);
  const [refreshError, setRefreshError] = useState(null);
  const [partialErrors, setPartialErrors] = useState({});
  const [data, setData] = useState(
    hasValidCache ? todayDataCache.data : EMPTY_CORE_DATA
  );

  const [routineOccurrences, setRoutineOccurrences] = useState(
    hasValidRoutinesCache ? todayDataCache.routineOccurrences : []
  );
  const [isRoutinesLoading, setIsRoutinesLoading] = useState(!hasValidRoutinesCache);
  const [isRoutinesError, setIsRoutinesError] = useState(false);
  const [routinesRefreshError, setRoutinesRefreshError] = useState(null);
  const [hierarchyConfirmPrompt, setHierarchyConfirmPrompt] = useState(null);
  const [isHierarchyConfirmSubmitting, setIsHierarchyConfirmSubmitting] = useState(false);

  const dataRef = useRef(data);
  const routinesRef = useRef(routineOccurrences);
  const inFlightTaskMutationsRef = useRef(new Set());
  const isQuickAddingRef = useRef(false);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    routinesRef.current = routineOccurrences;
  }, [routineOccurrences]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      pendingEventRefreshRef.current = false;
    };
  }, []);

  // Reset per-instance state cleanly when switching accounts
  useEffect(() => {
    if (activeUserIdRef.current !== currentUserId) {
      activeUserIdRef.current = currentUserId;
      requestSeqRef.current += 1;
      routinesRefetchSeqRef.current += 1;
      const cacheMatches =
        todayDataCache.userId === currentUserId && todayDataCache.data !== null;
      const routinesCacheMatches =
        todayDataCache.userId === currentUserId &&
        Array.isArray(todayDataCache.routineOccurrences);
      hasLoadedCoreRef.current = cacheMatches;
      hasLoadedRoutinesRef.current = routinesCacheMatches;
      hasLoadedStreakRef.current =
        cacheMatches && Boolean(todayDataCache.streakLoaded);
      hasLoadedInsightsRef.current =
        cacheMatches && Boolean(todayDataCache.insightsLoaded);
      const nextInitialData = cacheMatches ? todayDataCache.data : EMPTY_CORE_DATA;
      const nextInitialRoutines = routinesCacheMatches
        ? todayDataCache.routineOccurrences
        : [];
      dataRef.current = nextInitialData;
      routinesRef.current = nextInitialRoutines;
      setData(nextInitialData);
      setRoutineOccurrences(nextInitialRoutines);
      setIsLoading(!cacheMatches);
      setIsRefreshing(false);
      setIsError(false);
      setError(null);
      setRefreshError(null);
      setPartialErrors({});
      setIsRoutinesLoading(!routinesCacheMatches);
      setIsRoutinesError(false);
      setRoutinesRefreshError(null);
    }
    setHierarchyConfirmPrompt(null);
    setIsHierarchyConfirmSubmitting(false);
  }, [currentUserId]);

  const syncCache = useCallback((userId, nextCoreData, nextOccurrences) => {
    if (!userId) return;
    todayDataCache = {
      data: nextCoreData,
      routineOccurrences: nextOccurrences,
      streakLoaded: hasLoadedStreakRef.current,
      insightsLoaded: hasLoadedInsightsRef.current,
      userId,
    };
  }, []);

  const loadData = useCallback(async ({ isInitial = false } = {}) => {
    const reqId = ++requestSeqRef.current;
    const targetUserId = currentUserId;
    const treatAsInitial = isInitial || !hasLoadedCoreRef.current;

    if (treatAsInitial) {
      setIsLoading(true);
      setIsError(false);
      setError(null);
      setRefreshError(null);
      if (!hasLoadedRoutinesRef.current) {
        setIsRoutinesLoading(true);
        setIsRoutinesError(false);
        setRoutinesRefreshError(null);
      }
    } else {
      setIsRefreshing(true);
    }

    try {
      const [tasksRes, goalsRes, streakRes, insightsRes, routinesRes] =
        await Promise.all([
          settleResource(taskService.getTasks()),
          settleResource(goalService.getGoals()),
          settleResource(StreakService.fetchStreak()),
          settleResource(sessionService.getTodaysInsights()),
          settleResource(routineService.getTodayOccurrences()),
        ]);

      if (
        !mountedRef.current ||
        reqId !== requestSeqRef.current ||
        targetUserId !== activeUserIdRef.current
      ) {
        return;
      }

      const nextPartialErrors = {};
      if (!goalsRes.ok) {
        nextPartialErrors.goals = getErrorMessage(
          goalsRes.error,
          "Couldn't load goals"
        );
      }
      if (!streakRes.ok) {
        nextPartialErrors.streak = getErrorMessage(
          streakRes.error,
          "Couldn't load streak and daily target"
        );
      }
      if (!insightsRes.ok) {
        nextPartialErrors.insights = getErrorMessage(
          insightsRes.error,
          "Couldn't load today's insight"
        );
      }
      if (!routinesRes.ok) {
        nextPartialErrors.routines = getErrorMessage(
          routinesRes.error,
          "Couldn't load today's routines"
        );
      }

      let resolvedStreak = streakRes.ok ? streakRes.value || null : undefined;
      if (streakRes.ok && shouldEnsureAdaptiveToday(resolvedStreak)) {
        const ensured = await ensureAdaptiveOnceInFlight(targetUserId);
        if (
          !mountedRef.current ||
          reqId !== requestSeqRef.current ||
          targetUserId !== activeUserIdRef.current
        ) {
          return;
        }
        if (ensured?.recommendation) {
          resolvedStreak = {
            ...resolvedStreak,
            adaptiveTarget: ensured.recommendation,
          };
        }
      }

      // Independent optional routines widget
      let nextRoutinesForCache = routinesRef.current;
      if (routinesRes.ok) {
        const activeOccurrences = Array.isArray(routinesRes.value)
          ? routinesRes.value.filter(
              (occ) => occ.routineStatus !== "archived" && occ.status !== "archived"
            )
          : [];
        routinesRef.current = activeOccurrences;
        nextRoutinesForCache = activeOccurrences;
        hasLoadedRoutinesRef.current = true;
        setRoutineOccurrences(activeOccurrences);
        setIsRoutinesError(false);
        setRoutinesRefreshError(null);
      } else {
        console.error("Failed to load today routine occurrences:", routinesRes.error);
        if (!hasLoadedRoutinesRef.current) {
          setIsRoutinesError(true);
          setRoutinesRefreshError(null);
        } else {
          // Preserve previously loaded routine occurrences on background failure
          setIsRoutinesError(false);
          setRoutinesRefreshError(nextPartialErrors.routines);
        }
      }

      // Essential dashboard resource: tasks
      const prevData = dataRef.current;
      if (!tasksRes.ok) {
        const essentialMsg = getErrorMessage(
          tasksRes.error,
          "Failed to load today's work"
        );
        console.error("Failed to load Today tasks:", tasksRes.error);

        if (!hasLoadedCoreRef.current) {
          setIsError(true);
          setError(essentialMsg);
          setRefreshError(null);
          setPartialErrors({ ...nextPartialErrors, tasks: essentialMsg });
          return;
        }

        // Preserve previously loaded tasks while updating any optional slices that succeeded
        const preservedData = {
          tasks: prevData.tasks,
          goals: goalsRes.ok
            ? Array.isArray(goalsRes.value)
              ? goalsRes.value
              : []
            : prevData.goals,
          streak: streakRes.ok ? resolvedStreak : prevData.streak,
          insights: insightsRes.ok
            ? insightsRes.value?.insights || null
            : prevData.insights,
        };
        dataRef.current = preservedData;
        setData(preservedData);
        setIsError(false);
        setError(null);
        setRefreshError(essentialMsg);
        setPartialErrors({ ...nextPartialErrors, tasks: essentialMsg });
        syncCache(targetUserId, preservedData, nextRoutinesForCache);
        return;
      }

      const nextData = {
        tasks: Array.isArray(tasksRes.value) ? tasksRes.value : [],
        goals: goalsRes.ok
          ? Array.isArray(goalsRes.value)
            ? goalsRes.value
            : []
          : prevData.goals,
        streak: streakRes.ok ? resolvedStreak : prevData.streak,
        insights: insightsRes.ok
          ? insightsRes.value?.insights || null
          : prevData.insights,
      };
      dataRef.current = nextData;
      hasLoadedCoreRef.current = true;
      if (streakRes.ok) hasLoadedStreakRef.current = true;
      if (insightsRes.ok) hasLoadedInsightsRef.current = true;
      setData(nextData);
      setIsError(false);
      setError(null);
      setRefreshError(null);
      setPartialErrors(nextPartialErrors);
      syncCache(targetUserId, nextData, nextRoutinesForCache);
    } catch (err) {
      if (
        !mountedRef.current ||
        reqId !== requestSeqRef.current ||
        targetUserId !== activeUserIdRef.current
      ) {
        return;
      }
      const errMsg = getErrorMessage(err, "Failed to load Today data");
      console.error("Failed to load Today data", err);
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
        setIsRoutinesLoading(false);
      }
    }
  }, [currentUserId, syncCache]);

  const refetch = useCallback(() => {
    return loadData({ isInitial: !hasLoadedCoreRef.current });
  }, [loadData]);

  useEffect(() => {
    // If cache is already primed, fetch fresh data silently in background without jarring skeleton flash
    loadData({ isInitial: !hasLoadedCoreRef.current });
  }, [loadData]);

  // Synchronize whenever task/outcome/routine changes originate from outside this hook
  useEffect(() => {
    const scheduleExternalRefresh = () => {
      if (pendingEventRefreshRef.current) return;
      pendingEventRefreshRef.current = true;
      queueMicrotask(() => {
        pendingEventRefreshRef.current = false;
        if (!mountedRef.current) return;
        loadData({ isInitial: false });
      });
    };

    const handleChanged = (event) => {
      if (isSelfDispatchedEvent(event, instanceId)) {
        return;
      }
      scheduleExternalRefresh();
    };
    window.addEventListener(APP_EVENTS.TASKS_CHANGED, handleChanged);
    window.addEventListener(APP_EVENTS.ROUTINES_CHANGED, handleChanged);
    return () => {
      pendingEventRefreshRef.current = false;
      window.removeEventListener(APP_EVENTS.TASKS_CHANGED, handleChanged);
      window.removeEventListener(APP_EVENTS.ROUTINES_CHANGED, handleChanged);
    };
  }, [loadData, instanceId]);

  // Derived today's tasks matching canonical product date & backend container exclusion rules
  const todayTasks = useMemo(() => {
    const excludedParentIds = buildExcludedDecomposedParentIds(data.tasks);
    return data.tasks
      .filter((t) => isActionableTodayTask(t, excludedParentIds))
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
      if (!taskId || inFlightTaskMutationsRef.current.has(taskId)) {
        return { ok: false, duplicate: true };
      }
      inFlightTaskMutationsRef.current.add(taskId);
      const targetTask = dataRef.current.tasks.find((t) => getTaskId(t) === taskId);
      const newStatus = currentStatus === "completed" ? "todo" : "completed";
      const optimisticData = {
        ...dataRef.current,
        tasks: dataRef.current.tasks.map((t) =>
          getTaskId(t) === taskId ? { ...t, status: newStatus } : t
        ),
      };
      dataRef.current = optimisticData;
      setData(optimisticData);

      try {
        const updated = await taskService.updateTask(taskId, { status: newStatus });
        const syncedData = {
          ...dataRef.current,
          tasks: dataRef.current.tasks.map((t) =>
            getTaskId(t) === taskId
              ? { ...t, ...(updated || {}), status: newStatus }
              : t
          ),
        };
        dataRef.current = syncedData;
        setData(syncedData);
        syncCache(activeUserIdRef.current, syncedData, routinesRef.current);
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });

        const parentId = getParentTaskId(updated || targetTask);
        if (newStatus === "completed" && parentId && updated?.readyToCompleteParent) {
          const parentTask = syncedData.tasks.find((t) => getTaskId(t) === parentId);
          if (parentTask && parentTask.status !== "completed") {
            setHierarchyConfirmPrompt({
              kind: "ready_to_complete_parent",
              parentId,
              parentTitle: parentTask.title,
            });
          }
        }
        return { ok: true };
      } catch (err) {
        // Revert on failure
        const revertedData = {
          ...dataRef.current,
          tasks: dataRef.current.tasks.map((t) =>
            getTaskId(t) === taskId ? { ...t, status: currentStatus } : t
          ),
        };
        dataRef.current = revertedData;
        setData(revertedData);
        syncCache(activeUserIdRef.current, revertedData, routinesRef.current);
        if (err?.status === 409 && err?.code === "UNFINISHED_SUBTASKS") {
          setHierarchyConfirmPrompt({
            kind: "unfinished_subtasks",
            taskId,
            taskTitle: targetTask?.title || "this task",
            unfinishedChildrenCount:
              err?.data?.unfinishedChildrenCount ?? 1,
          });
          return { ok: false, pendingConfirmation: true };
        }
        const errMsg = err?.message || "Failed to update task status";
        console.error("Failed to update task status:", err);
        toast.error(errMsg);
        return { ok: false, error: errMsg };
      } finally {
        inFlightTaskMutationsRef.current.delete(taskId);
      }
    },
    [syncCache, instanceId]
  );

  const handleUnplanTask = useCallback(
    async (taskId) => {
      if (!taskId || inFlightTaskMutationsRef.current.has(taskId)) {
        return { ok: false, duplicate: true };
      }
      inFlightTaskMutationsRef.current.add(taskId);
      const prevData = dataRef.current;
      const optimisticData = {
        ...prevData,
        tasks: prevData.tasks.map((t) =>
          getTaskId(t) === taskId
            ? { ...t, plannedDate: null, customPlannedDate: null }
            : t
        ),
      };
      dataRef.current = optimisticData;
      setData(optimisticData);

      try {
        const updated = await taskService.updateTask(taskId, {
          plannedDate: null,
          customPlannedDate: null,
        });
        const syncedData = {
          ...dataRef.current,
          tasks: dataRef.current.tasks.map((t) =>
            getTaskId(t) === taskId
              ? {
                  ...t,
                  ...(updated || {}),
                  plannedDate: null,
                  customPlannedDate: null,
                }
              : t
          ),
        };
        dataRef.current = syncedData;
        setData(syncedData);
        syncCache(activeUserIdRef.current, syncedData, routinesRef.current);
        dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
          source: instanceId,
        });
        toast.success("Removed from Today's plan");
        return { ok: true };
      } catch (err) {
        dataRef.current = prevData;
        setData(prevData);
        syncCache(activeUserIdRef.current, prevData, routinesRef.current);
        const errMsg = err?.message || "Failed to remove task from Today";
        console.error("Failed to unplan task:", err);
        toast.error(errMsg);
        return { ok: false, error: errMsg };
      } finally {
        inFlightTaskMutationsRef.current.delete(taskId);
      }
    },
    [syncCache, instanceId]
  );

  const handleOpenInPlanner = useCallback(
    (task) => {
      const taskId = getTaskId(task);
      setPlannerSelectedTaskId?.(taskId || null);
      navigate(
        taskId
          ? `/planner?tab=tasks&taskId=${encodeURIComponent(taskId)}`
          : "/planner?tab=tasks"
      );
    },
    [navigate, setPlannerSelectedTaskId]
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
      dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
        source: instanceId,
      });
    } catch (err) {
      console.error("Failed to confirm parent task completion:", err);
      toast.error(err?.message || "Could not complete parent task");
    } finally {
      setIsHierarchyConfirmSubmitting(false);
    }
  }, [hierarchyConfirmPrompt, isHierarchyConfirmSubmitting, loadData, instanceId]);

  const handleQuickAddTask = useCallback(
    async (title, options = {}) => {
      if (!title?.trim() || isQuickAddingRef.current) return false;
      isQuickAddingRef.current = true;
      const priority =
        options?.priority === "low" ||
        options?.priority === "medium" ||
        options?.priority === "high"
          ? options.priority
          : "medium";
      const parsedEst = Number(options?.estimatedMinutes);
      const payload = {
        title: title.trim(),
        plannedDate: getTodayProductDate(),
        priority,
        order: todayTasks.length,
      };
      if (Number.isFinite(parsedEst) && parsedEst > 0) {
        payload.estimatedMinutes = Math.round(parsedEst);
      }

      try {
        const created = await taskService.createTask(payload);

        if (created) {
          const cleanId = created._id || created.id;
          const prev = dataRef.current;
          if (!prev.tasks.some((t) => (t._id || t.id) === cleanId)) {
            const nextData = {
              ...prev,
              tasks: [...prev.tasks, created],
            };
            dataRef.current = nextData;
            setData(nextData);
            syncCache(activeUserIdRef.current, nextData, routinesRef.current);
          }
          dispatchAppEvent(APP_EVENTS.TASKS_CHANGED, {
            source: instanceId,
          });
          return true;
        }
      } catch (err) {
        console.error("Failed to create task:", err);
        toast.error(err?.message || "Failed to create task");
      } finally {
        isQuickAddingRef.current = false;
      }
      return false;
    },
    [todayTasks.length, syncCache, instanceId]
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
      const prevOccurrences = [...routinesRef.current];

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
    []
  );

  const handleSkipRoutineOccurrence = useCallback(
    async (occurrenceId) => {
      const prevOccurrences = [...routinesRef.current];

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
    []
  );

  const handleUnskipRoutineOccurrence = useCallback(
    async (occurrenceId) => {
      const prevOccurrences = [...routinesRef.current];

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
    []
  );

  const handleRefetchRoutines = useCallback(async () => {
    const seq = ++routinesRefetchSeqRef.current;
    const targetUserId = activeUserIdRef.current;
    if (!hasLoadedRoutinesRef.current) {
      setIsRoutinesLoading(true);
      setIsRoutinesError(false);
    }
    setRoutinesRefreshError(null);
    try {
      const nextData = await routineService.getTodayOccurrences();
      if (
        !mountedRef.current ||
        seq !== routinesRefetchSeqRef.current ||
        targetUserId !== activeUserIdRef.current
      ) {
        return;
      }
      const activeOccurrences = Array.isArray(nextData)
        ? nextData.filter(
            (occ) => occ.routineStatus !== "archived" && occ.status !== "archived"
          )
        : [];
      routinesRef.current = activeOccurrences;
      hasLoadedRoutinesRef.current = true;
      setRoutineOccurrences(activeOccurrences);
      setIsRoutinesError(false);
      setRoutinesRefreshError(null);
      setPartialErrors((prev) => {
        if (!prev.routines) return prev;
        const { routines: _omitted, ...rest } = prev;
        return rest;
      });
      syncCache(targetUserId, dataRef.current, activeOccurrences);
    } catch (err) {
      if (
        !mountedRef.current ||
        seq !== routinesRefetchSeqRef.current ||
        targetUserId !== activeUserIdRef.current
      ) {
        return;
      }
      console.error("Failed to refetch routines:", err);
      const errMsg = getErrorMessage(err, "Could not load today's routines");
      if (!hasLoadedRoutinesRef.current) {
        setIsRoutinesError(true);
      } else {
        setRoutinesRefreshError(errMsg);
      }
    } finally {
      if (
        mountedRef.current &&
        seq === routinesRefetchSeqRef.current &&
        targetUserId === activeUserIdRef.current
      ) {
        setIsRoutinesLoading(false);
      }
    }
  }, [syncCache]);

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
      refreshError: routinesRefreshError,
    },
    progress: {
      focusMinutes,
      targetMinutes,
      progressPercent,
      remainingMinutes,
      adaptiveTarget: data.streak?.adaptiveTarget || null,
      adaptiveTargetEnabled: data.streak?.adaptiveTargetEnabled ?? true,
      isUnavailable: Boolean(partialErrors.streak && !hasLoadedStreakRef.current),
      refreshError:
        partialErrors.streak && hasLoadedStreakRef.current
          ? partialErrors.streak
          : null,
    },
    streak: {
      streakDays,
      focusMinutes,
      targetMinutes,
      isUnavailable: Boolean(partialErrors.streak && !hasLoadedStreakRef.current),
      refreshError:
        partialErrors.streak && hasLoadedStreakRef.current
          ? partialErrors.streak
          : null,
    },
    insight: data.insights,
    insightStatus: {
      isUnavailable: Boolean(
        partialErrors.insights && !hasLoadedInsightsRef.current
      ),
      refreshError:
        partialErrors.insights && hasLoadedInsightsRef.current
          ? partialErrors.insights
          : null,
    },
    hierarchyConfirmPrompt,
    isHierarchyConfirmSubmitting,
    actions: {
      handleStartFocus,
      handleStartRoutineStepFocus,
      handleToggleTaskStatus,
      handleUnplanTask,
      handleOpenInPlanner,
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
