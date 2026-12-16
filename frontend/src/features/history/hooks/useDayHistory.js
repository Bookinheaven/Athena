import { useState, useEffect, useCallback, useRef, useContext } from "react";
import taskOccurrenceService from "../../../../services/taskOccurrenceService.js";
import sessionService from "../../../../services/sessionService.js";
import routineService from "../../../../services/routineService.js";
import { AuthContext } from "@contexts/AuthContext";
import { registerTransientCacheCleaner } from "@services/userStateService";
import { APP_EVENTS } from "@/config/events";

const dayOccurrencesCache = new Map();
const daySessionsCache = new Map();
const dayRoutinesCache = new Map();
const DAY_CACHE_TTL_MS = 60 * 1000; // 60 seconds TTL

const DEFAULT_PAGINATION = {
  page: 1,
  limit: 5,
  total: 0,
  totalPages: 1,
  hasNextPage: false,
  hasPrevPage: false,
};

export function buildOccurrencesCacheKey(userId, selectedDate) {
  if (!userId || !selectedDate) return null;
  return `${userId}:${selectedDate}`;
}

export function buildRoutinesCacheKey(userId, selectedDate) {
  if (!userId || !selectedDate) return null;
  return `${userId}:${selectedDate}`;
}

export function buildDayCacheKey(userId, selectedDate, sessionPage, filterType, filterTaskId) {
  if (!userId) return null;
  return `${userId}:${selectedDate}:${sessionPage}:${filterType}:${filterTaskId}`;
}

export function clearDayHistoryCache(userId = null) {
  if (!userId) {
    dayOccurrencesCache.clear();
    daySessionsCache.clear();
    dayRoutinesCache.clear();
    return;
  }
  const prefix = `${userId}:`;
  for (const cache of [dayOccurrencesCache, daySessionsCache, dayRoutinesCache]) {
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) {
        cache.delete(key);
      }
    }
  }
}

export function getOccurrencesCacheSnapshot() {
  return dayOccurrencesCache;
}

export function getDayHistoryCacheSnapshot() {
  return daySessionsCache;
}

export function getRoutinesCacheSnapshot() {
  return dayRoutinesCache;
}

registerTransientCacheCleaner(() => clearDayHistoryCache());

/**
 * Hook to fetch selected product day's TaskOccurrences, RoutineOccurrences, and paginated Sessions.
 * Caches task occurrences (`userId:selectedDate`) and routine occurrences (`userId:selectedDate`)
 * independently from session pagination/filters (`userId:selectedDate:page:filterType:filterTaskId`)
 * so paging/filtering sessions never refetches tasks or routines.
 */
export function useDayHistory(selectedDate, sessionPage = 1, sessionFilters = {}) {
  const auth = useContext(AuthContext);
  const userId = auth?.user?.id ? String(auth.user.id) : null;

  const filterType = sessionFilters?.completionType || "all";
  const filterTaskId = sessionFilters?.taskId || "";

  const occCacheKey = buildOccurrencesCacheKey(userId, selectedDate);
  const routineCacheKey = buildRoutinesCacheKey(userId, selectedDate);
  const sessCacheKey = buildDayCacheKey(userId, selectedDate, sessionPage, filterType, filterTaskId);

  const initialOccCache = occCacheKey ? dayOccurrencesCache.get(occCacheKey) : null;
  const initialRoutineCache = routineCacheKey ? dayRoutinesCache.get(routineCacheKey) : null;
  const initialSessCache = sessCacheKey ? daySessionsCache.get(sessCacheKey) : null;

  const [occurrences, setOccurrences] = useState(() => initialOccCache?.occurrences || []);
  const [routineOccurrences, setRoutineOccurrences] = useState(
    () => initialRoutineCache?.routineOccurrences || []
  );
  const [sessions, setSessions] = useState(() => initialSessCache?.sessions || []);
  const [pagination, setPagination] = useState(() => initialSessCache?.pagination || DEFAULT_PAGINATION);

  const [isLoadingOccurrences, setIsLoadingOccurrences] = useState(() => Boolean(occCacheKey && !initialOccCache));
  const [isLoadingRoutines, setIsLoadingRoutines] = useState(() => Boolean(routineCacheKey && !initialRoutineCache));
  const [isLoadingSessions, setIsLoadingSessions] = useState(() => Boolean(userId && selectedDate && !initialSessCache));
  const [isRefreshingOccurrences, setIsRefreshingOccurrences] = useState(false);
  const [isRefreshingRoutines, setIsRefreshingRoutines] = useState(false);
  const [isRefreshingSessions, setIsRefreshingSessions] = useState(false);
  const [errorOccurrences, setErrorOccurrences] = useState(null);
  const [errorRoutines, setErrorRoutines] = useState(null);
  const [errorSessions, setErrorSessions] = useState(null);
  const [occurrencesRefreshError, setOccurrencesRefreshError] = useState(null);
  const [routinesRefreshError, setRoutinesRefreshError] = useState(null);
  const [sessionsRefreshError, setSessionsRefreshError] = useState(null);

  const mountedRef = useRef(true);
  const occReqRef = useRef(0);
  const routineReqRef = useRef(0);
  const sessReqRef = useRef(0);
  const activeOccKeyRef = useRef(occCacheKey);
  const activeRoutineKeyRef = useRef(routineCacheKey);
  const activeSessKeyRef = useRef(sessCacheKey);
  const prevSessDateKeyRef = useRef(occCacheKey);
  const hasLoadedOccRef = useRef(Boolean(initialOccCache));
  const hasLoadedRoutineRef = useRef(Boolean(initialRoutineCache));
  const hasLoadedSessRef = useRef(Boolean(initialSessCache));
  const hasVisibleDateSessionsRef = useRef(Boolean(initialSessCache));
  const debounceTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Synchronize context tracking when occurrence key (userId or selectedDate) changes
  useEffect(() => {
    if (activeOccKeyRef.current !== occCacheKey) {
      activeOccKeyRef.current = occCacheKey;
      occReqRef.current += 1;
      const cached = occCacheKey ? dayOccurrencesCache.get(occCacheKey) : null;
      hasLoadedOccRef.current = Boolean(cached);
      setOccurrences(cached?.occurrences || []);
      setErrorOccurrences(null);
      setOccurrencesRefreshError(null);
      setIsLoadingOccurrences(Boolean(occCacheKey && !cached));
      setIsRefreshingOccurrences(false);
    }
  }, [occCacheKey]);

  // Synchronize context tracking when routine key (userId or selectedDate) changes
  useEffect(() => {
    if (activeRoutineKeyRef.current !== routineCacheKey) {
      activeRoutineKeyRef.current = routineCacheKey;
      routineReqRef.current += 1;
      const cached = routineCacheKey ? dayRoutinesCache.get(routineCacheKey) : null;
      hasLoadedRoutineRef.current = Boolean(cached);
      setRoutineOccurrences(cached?.routineOccurrences || []);
      setErrorRoutines(null);
      setRoutinesRefreshError(null);
      setIsLoadingRoutines(Boolean(routineCacheKey && !cached));
      setIsRefreshingRoutines(false);
    }
  }, [routineCacheKey]);

  // Synchronize context tracking when session key changes
  useEffect(() => {
    if (activeSessKeyRef.current !== sessCacheKey) {
      const sameDateContext = Boolean(occCacheKey && prevSessDateKeyRef.current === occCacheKey);
      prevSessDateKeyRef.current = occCacheKey;
      activeSessKeyRef.current = sessCacheKey;
      sessReqRef.current += 1;
      const cached = sessCacheKey ? daySessionsCache.get(sessCacheKey) : null;
      hasLoadedSessRef.current = Boolean(cached);
      setErrorSessions(null);
      setSessionsRefreshError(null);

      if (cached) {
        hasVisibleDateSessionsRef.current = true;
        setSessions(cached.sessions || []);
        setPagination(cached.pagination || DEFAULT_PAGINATION);
        setIsLoadingSessions(false);
        setIsRefreshingSessions(false);
      } else if (sameDateContext && hasVisibleDateSessionsRef.current) {
        // Same date, changing session page or filter: keep existing rows in place instead of flashing skeleton
        setIsLoadingSessions(false);
        setIsRefreshingSessions(true);
      } else {
        hasVisibleDateSessionsRef.current = false;
        setSessions([]);
        setPagination(DEFAULT_PAGINATION);
        setIsLoadingSessions(Boolean(userId && selectedDate));
        setIsRefreshingSessions(false);
      }
    }
  }, [sessCacheKey, occCacheKey, userId, selectedDate]);

  // 1. Fetch occurrences for selected day (independent of session pagination/filters)
  const fetchOccurrences = useCallback(async (force = false) => {
    if (!userId || !selectedDate || !occCacheKey) {
      setOccurrences([]);
      setIsLoadingOccurrences(false);
      setIsRefreshingOccurrences(false);
      setErrorOccurrences(null);
      setOccurrencesRefreshError(null);
      hasLoadedOccRef.current = false;
      return;
    }

    const cached = dayOccurrencesCache.get(occCacheKey);
    if (!force && cached?.occurrences && Date.now() - cached.timestamp < DAY_CACHE_TTL_MS) {
      hasLoadedOccRef.current = true;
      setOccurrences(cached.occurrences);
      setIsLoadingOccurrences(false);
      setIsRefreshingOccurrences(false);
      setErrorOccurrences(null);
      setOccurrencesRefreshError(null);
      return;
    }

    const reqId = ++occReqRef.current;
    const isInitialForKey = !hasLoadedOccRef.current && !cached?.occurrences;
    if (isInitialForKey) {
      setOccurrences([]);
      setIsLoadingOccurrences(true);
      setErrorOccurrences(null);
    } else {
      if (cached?.occurrences && !hasLoadedOccRef.current) {
        hasLoadedOccRef.current = true;
        setOccurrences(cached.occurrences);
      }
      setIsRefreshingOccurrences(true);
    }
    setOccurrencesRefreshError(null);

    try {
      const res = await taskOccurrenceService.getOccurrences({ date: selectedDate });
      if (!mountedRef.current || reqId !== occReqRef.current || occCacheKey !== activeOccKeyRef.current) {
        return;
      }

      const loadedOccs = Array.isArray(res?.occurrences) ? res.occurrences : [];
      hasLoadedOccRef.current = true;
      setOccurrences(loadedOccs);
      setErrorOccurrences(null);
      setOccurrencesRefreshError(null);

      dayOccurrencesCache.set(occCacheKey, {
        occurrences: loadedOccs,
        timestamp: Date.now(),
      });
    } catch (err) {
      if (!mountedRef.current || reqId !== occReqRef.current || occCacheKey !== activeOccKeyRef.current) {
        return;
      }
      console.error("Failed to load occurrences for date:", selectedDate, err);
      const errMsg = err?.message || "Failed to load task outcomes";
      if (!hasLoadedOccRef.current) {
        setErrorOccurrences(errMsg);
      } else {
        setOccurrencesRefreshError(errMsg);
      }
    } finally {
      if (mountedRef.current && reqId === occReqRef.current && occCacheKey === activeOccKeyRef.current) {
        setIsLoadingOccurrences(false);
        setIsRefreshingOccurrences(false);
      }
    }
  }, [userId, selectedDate, occCacheKey]);

  // 2. Fetch routine occurrences for selected day (independent of session pagination/filters)
  const fetchRoutines = useCallback(async (force = false) => {
    if (!userId || !selectedDate || !routineCacheKey) {
      setRoutineOccurrences([]);
      setIsLoadingRoutines(false);
      setIsRefreshingRoutines(false);
      setErrorRoutines(null);
      setRoutinesRefreshError(null);
      hasLoadedRoutineRef.current = false;
      return;
    }

    const cached = dayRoutinesCache.get(routineCacheKey);
    if (!force && cached?.routineOccurrences && Date.now() - cached.timestamp < DAY_CACHE_TTL_MS) {
      hasLoadedRoutineRef.current = true;
      setRoutineOccurrences(cached.routineOccurrences);
      setIsLoadingRoutines(false);
      setIsRefreshingRoutines(false);
      setErrorRoutines(null);
      setRoutinesRefreshError(null);
      return;
    }

    const reqId = ++routineReqRef.current;
    const isInitialForKey = !hasLoadedRoutineRef.current && !cached?.routineOccurrences;
    if (isInitialForKey) {
      setRoutineOccurrences([]);
      setIsLoadingRoutines(true);
      setErrorRoutines(null);
    } else {
      if (cached?.routineOccurrences && !hasLoadedRoutineRef.current) {
        hasLoadedRoutineRef.current = true;
        setRoutineOccurrences(cached.routineOccurrences);
      }
      setIsRefreshingRoutines(true);
    }
    setRoutinesRefreshError(null);

    try {
      const res = await routineService.getOccurrencesByDate(selectedDate);
      if (!mountedRef.current || reqId !== routineReqRef.current || routineCacheKey !== activeRoutineKeyRef.current) {
        return;
      }

      const loadedRoutines = Array.isArray(res)
        ? res
        : Array.isArray(res?.occurrences)
        ? res.occurrences
        : [];
      hasLoadedRoutineRef.current = true;
      setRoutineOccurrences(loadedRoutines);
      setErrorRoutines(null);
      setRoutinesRefreshError(null);

      dayRoutinesCache.set(routineCacheKey, {
        routineOccurrences: loadedRoutines,
        timestamp: Date.now(),
      });
    } catch (err) {
      if (!mountedRef.current || reqId !== routineReqRef.current || routineCacheKey !== activeRoutineKeyRef.current) {
        return;
      }
      console.error("Failed to load routine occurrences for date:", selectedDate, err);
      const errMsg = err?.message || "Failed to load routine outcomes";
      if (!hasLoadedRoutineRef.current) {
        setErrorRoutines(errMsg);
      } else {
        setRoutinesRefreshError(errMsg);
      }
    } finally {
      if (mountedRef.current && reqId === routineReqRef.current && routineCacheKey === activeRoutineKeyRef.current) {
        setIsLoadingRoutines(false);
        setIsRefreshingRoutines(false);
      }
    }
  }, [userId, selectedDate, routineCacheKey]);

  // 3. Fetch sessions for selected day, page, and filters
  const fetchSessions = useCallback(async (force = false) => {
    if (!userId || !selectedDate || !sessCacheKey) {
      setSessions([]);
      setPagination(DEFAULT_PAGINATION);
      setIsLoadingSessions(false);
      setIsRefreshingSessions(false);
      setErrorSessions(null);
      setSessionsRefreshError(null);
      hasLoadedSessRef.current = false;
      return;
    }

    const cached = daySessionsCache.get(sessCacheKey);
    if (!force && cached?.sessions && Date.now() - cached.timestamp < DAY_CACHE_TTL_MS) {
      hasLoadedSessRef.current = true;
      hasVisibleDateSessionsRef.current = true;
      setSessions(cached.sessions);
      if (cached.pagination) setPagination(cached.pagination);
      setIsLoadingSessions(false);
      setIsRefreshingSessions(false);
      setErrorSessions(null);
      setSessionsRefreshError(null);
      return;
    }

    const reqId = ++sessReqRef.current;
    const isInitialForKey = !hasLoadedSessRef.current && !cached?.sessions;
    if (isInitialForKey && !hasVisibleDateSessionsRef.current) {
      setSessions([]);
      setPagination(DEFAULT_PAGINATION);
      setIsLoadingSessions(true);
      setErrorSessions(null);
    } else {
      if (cached?.sessions && !hasLoadedSessRef.current) {
        hasLoadedSessRef.current = true;
        hasVisibleDateSessionsRef.current = true;
        setSessions(cached.sessions);
        if (cached.pagination) setPagination(cached.pagination);
      }
      setIsRefreshingSessions(true);
    }
    setSessionsRefreshError(null);

    try {
      const queryParams = {
        startDate: selectedDate,
        endDate: selectedDate,
        page: sessionPage,
        limit: 5,
      };

      if (filterType && filterType !== "all") {
        queryParams.completionType = filterType;
      }
      if (filterTaskId) {
        queryParams.taskId = filterTaskId;
      }

      const res = await sessionService.getHistory(queryParams);
      if (!mountedRef.current || reqId !== sessReqRef.current || sessCacheKey !== activeSessKeyRef.current) {
        return;
      }

      const loadedSessions = Array.isArray(res?.sessions) ? res.sessions : [];
      const loadedPagination = res?.pagination || {
        page: sessionPage,
        limit: 5,
        total: loadedSessions.length,
        totalPages: 1,
        hasNextPage: false,
        hasPrevPage: false,
      };

      hasLoadedSessRef.current = true;
      hasVisibleDateSessionsRef.current = true;
      setSessions(loadedSessions);
      setPagination(loadedPagination);
      setErrorSessions(null);
      setSessionsRefreshError(null);

      daySessionsCache.set(sessCacheKey, {
        sessions: loadedSessions,
        pagination: loadedPagination,
        timestamp: Date.now(),
      });
    } catch (err) {
      if (!mountedRef.current || reqId !== sessReqRef.current || sessCacheKey !== activeSessKeyRef.current) {
        return;
      }
      console.error("Failed to load sessions for date:", selectedDate, err);
      const errMsg = err?.message || "Failed to load focus sessions";
      if (!hasLoadedSessRef.current) {
        setErrorSessions(errMsg);
      } else {
        setSessionsRefreshError(errMsg);
      }
    } finally {
      if (mountedRef.current && reqId === sessReqRef.current && sessCacheKey === activeSessKeyRef.current) {
        setIsLoadingSessions(false);
        setIsRefreshingSessions(false);
      }
    }
  }, [userId, selectedDate, sessionPage, filterType, filterTaskId, sessCacheKey]);

  useEffect(() => {
    fetchOccurrences(false);
  }, [fetchOccurrences]);

  useEffect(() => {
    fetchRoutines(false);
  }, [fetchRoutines]);

  useEffect(() => {
    fetchSessions(false);
  }, [fetchSessions]);

  useEffect(() => {
    const handleTasksChanged = () => {
      if (!userId) return;
      clearDayHistoryCache(userId);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        fetchOccurrences(true);
        fetchRoutines(true);
        fetchSessions(true);
      }, 300);
    };

    window.addEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
    window.addEventListener(APP_EVENTS.ROUTINES_CHANGED, handleTasksChanged);
    return () => {
      window.removeEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
      window.removeEventListener(APP_EVENTS.ROUTINES_CHANGED, handleTasksChanged);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [userId, fetchOccurrences, fetchRoutines, fetchSessions]);

  return {
    occurrences,
    routineOccurrences,
    sessions,
    pagination,
    isLoadingOccurrences,
    isLoadingRoutines,
    isLoadingSessions,
    isRefreshingOccurrences,
    isRefreshingRoutines,
    isRefreshingSessions,
    isLoading: isLoadingOccurrences || isLoadingRoutines || isLoadingSessions,
    isRefreshing: isRefreshingOccurrences || isRefreshingRoutines || isRefreshingSessions,
    errorOccurrences,
    errorRoutines,
    errorSessions,
    occurrencesRefreshError,
    routinesRefreshError,
    sessionsRefreshError,
    isOccurrencesError: Boolean(errorOccurrences),
    isRoutinesError: Boolean(errorRoutines),
    isSessionsError: Boolean(errorSessions),
    error: errorOccurrences || errorRoutines || errorSessions,
    refetchOccurrences: () => fetchOccurrences(true),
    refetchRoutines: () => fetchRoutines(true),
    refetchSessions: () => fetchSessions(true),
    refetchAll: () => {
      fetchOccurrences(true);
      fetchRoutines(true);
      fetchSessions(true);
    },
  };
}
