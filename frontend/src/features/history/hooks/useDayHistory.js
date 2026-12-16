import { useState, useEffect, useCallback, useRef, useContext } from "react";
import taskOccurrenceService from "../../../../services/taskOccurrenceService.js";
import sessionService from "../../../../services/sessionService.js";
import { AuthContext } from "@contexts/AuthContext";
import { registerTransientCacheCleaner } from "@services/userStateService";
import { APP_EVENTS } from "@/config/events";

const dayHistoryCache = new Map();
const DAY_CACHE_TTL_MS = 60 * 1000; // 60 seconds TTL

const DEFAULT_PAGINATION = {
  page: 1,
  limit: 5,
  total: 0,
  totalPages: 1,
  hasNextPage: false,
  hasPrevPage: false,
};

export function buildDayCacheKey(userId, selectedDate, sessionPage, filterType, filterTaskId) {
  if (!userId) return null;
  return `${userId}:${selectedDate}:${sessionPage}:${filterType}:${filterTaskId}`;
}

export function clearDayHistoryCache(userId = null) {
  if (!userId) {
    dayHistoryCache.clear();
    return;
  }
  const prefix = `${userId}:`;
  for (const key of dayHistoryCache.keys()) {
    if (key.startsWith(prefix)) {
      dayHistoryCache.delete(key);
    }
  }
}

export function getDayHistoryCacheSnapshot() {
  return dayHistoryCache;
}

registerTransientCacheCleaner(() => clearDayHistoryCache());

/**
 * Hook to fetch selected product day's TaskOccurrences and paginated Sessions.
 * Discards stale out-of-order responses if selectedDate, page, or userId changes rapidly.
 * Caches entries strictly per authenticated userId to prevent cross-account leakage.
 */
export function useDayHistory(selectedDate, sessionPage = 1, sessionFilters = {}) {
  const auth = useContext(AuthContext);
  const userId = auth?.user?.id ? String(auth.user.id) : null;

  const filterType = sessionFilters?.completionType || "all";
  const filterTaskId = sessionFilters?.taskId || "";
  const cacheKey = buildDayCacheKey(userId, selectedDate, sessionPage, filterType, filterTaskId);
  const initialCache = cacheKey ? dayHistoryCache.get(cacheKey) : null;

  const [occurrences, setOccurrences] = useState(() => initialCache?.occurrences || []);
  const [sessions, setSessions] = useState(() => initialCache?.sessions || []);
  const [pagination, setPagination] = useState(() => initialCache?.pagination || DEFAULT_PAGINATION);

  const [isLoadingOccurrences, setIsLoadingOccurrences] = useState(() => Boolean(userId && !initialCache));
  const [isLoadingSessions, setIsLoadingSessions] = useState(() => Boolean(userId && !initialCache));
  const [errorOccurrences, setErrorOccurrences] = useState(null);
  const [errorSessions, setErrorSessions] = useState(null);

  const occReqRef = useRef(0);
  const sessReqRef = useRef(0);
  const debounceTimerRef = useRef(null);

  // 1. Fetch occurrences for selected day
  const fetchOccurrences = useCallback(async (force = false) => {
    if (!userId || !selectedDate) {
      setOccurrences([]);
      setIsLoadingOccurrences(false);
      setErrorOccurrences(null);
      return;
    }

    const key = buildDayCacheKey(userId, selectedDate, sessionPage, filterType, filterTaskId);
    const cached = key ? dayHistoryCache.get(key) : null;

    if (!force && cached?.occurrences && Date.now() - cached.timestamp < DAY_CACHE_TTL_MS) {
      setOccurrences(cached.occurrences);
      setIsLoadingOccurrences(false);
      setErrorOccurrences(null);
      return;
    }

    const reqId = ++occReqRef.current;
    if (!cached?.occurrences) {
      setOccurrences([]);
      setIsLoadingOccurrences(true);
    }
    setErrorOccurrences(null);

    try {
      const res = await taskOccurrenceService.getOccurrences({ date: selectedDate });
      if (reqId !== occReqRef.current) return;

      const loadedOccs = res?.occurrences || [];
      setOccurrences(loadedOccs);

      if (key) {
        const prevCache = dayHistoryCache.get(key) || {};
        dayHistoryCache.set(key, {
          ...prevCache,
          occurrences: loadedOccs,
          timestamp: Date.now(),
        });
      }
    } catch (err) {
      if (reqId !== occReqRef.current) return;
      console.error("Failed to load occurrences for date:", selectedDate, err);
      setErrorOccurrences(err?.message || "Failed to load task outcomes");
    } finally {
      if (reqId === occReqRef.current) {
        setIsLoadingOccurrences(false);
      }
    }
  }, [userId, selectedDate, sessionPage, filterType, filterTaskId]);

  // 2. Fetch sessions for selected day
  const fetchSessions = useCallback(async (force = false) => {
    if (!userId || !selectedDate) {
      setSessions([]);
      setPagination(DEFAULT_PAGINATION);
      setIsLoadingSessions(false);
      setErrorSessions(null);
      return;
    }

    const key = buildDayCacheKey(userId, selectedDate, sessionPage, filterType, filterTaskId);
    const cached = key ? dayHistoryCache.get(key) : null;

    if (!force && cached?.sessions && Date.now() - cached.timestamp < DAY_CACHE_TTL_MS) {
      setSessions(cached.sessions);
      if (cached.pagination) setPagination(cached.pagination);
      setIsLoadingSessions(false);
      setErrorSessions(null);
      return;
    }

    const reqId = ++sessReqRef.current;
    if (!cached?.sessions) {
      setSessions([]);
      setPagination(DEFAULT_PAGINATION);
      setIsLoadingSessions(true);
    }
    setErrorSessions(null);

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
      if (reqId !== sessReqRef.current) return;

      const loadedSessions = res?.sessions || [];
      const loadedPagination = res?.pagination || {
        page: sessionPage,
        limit: 5,
        total: loadedSessions.length,
        totalPages: 1,
        hasNextPage: false,
        hasPrevPage: false,
      };

      setSessions(loadedSessions);
      setPagination(loadedPagination);

      if (key) {
        const prevCache = dayHistoryCache.get(key) || {};
        dayHistoryCache.set(key, {
          ...prevCache,
          sessions: loadedSessions,
          pagination: loadedPagination,
          timestamp: Date.now(),
        });
      }
    } catch (err) {
      if (reqId !== sessReqRef.current) return;
      console.error("Failed to load sessions for date:", selectedDate, err);
      setErrorSessions(err?.message || "Failed to load focus sessions");
    } finally {
      if (reqId === sessReqRef.current) {
        setIsLoadingSessions(false);
      }
    }
  }, [userId, selectedDate, sessionPage, filterType, filterTaskId]);

  useEffect(() => {
    fetchOccurrences(false);
  }, [fetchOccurrences]);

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
  }, [userId, fetchOccurrences, fetchSessions]);

  return {
    occurrences,
    sessions,
    pagination,
    isLoadingOccurrences,
    isLoadingSessions,
    isLoading: isLoadingOccurrences || isLoadingSessions,
    error: errorOccurrences || errorSessions,
    refetchOccurrences: () => fetchOccurrences(true),
    refetchSessions: () => fetchSessions(true),
    refetchAll: () => {
      fetchOccurrences(true);
      fetchSessions(true);
    },
  };
}
