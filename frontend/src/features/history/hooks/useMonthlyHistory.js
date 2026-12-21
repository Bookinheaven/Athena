import { useState, useEffect, useCallback, useRef, useContext } from "react";
import streakService from "../../../../services/streakService.js";
import { AuthContext } from "@contexts/AuthContext";
import { registerTransientCacheCleaner } from "@services/userStateService";
import { APP_EVENTS } from "@/config/events";

const monthlyCache = new Map();
const CACHE_TTL_MS = 60 * 1000; // 60 seconds TTL

export function buildMonthlyCacheKey(userId, year, month) {
  if (!userId) return null;
  return `${userId}:${year}-${month}`;
}

export function clearMonthlyHistoryCache(userId = null) {
  if (!userId) {
    monthlyCache.clear();
    return;
  }
  const prefix = `${userId}:`;
  for (const key of monthlyCache.keys()) {
    if (key.startsWith(prefix)) {
      monthlyCache.delete(key);
    }
  }
}

export function getMonthlyHistoryCacheSnapshot() {
  return monthlyCache;
}

registerTransientCacheCleaner(() => clearMonthlyHistoryCache());

/**
 * Hook to fetch monthly DailyStats from /streak/monthly?year=Y&month=M.
 * Returns a Map keyed by productDate ("YYYY-MM-DD") for O(1) cell lookup.
 * Caches entries strictly per authenticated userId to prevent cross-account leakage.
 */
export function useMonthlyHistory(year, month) {
  const auth = useContext(AuthContext);
  const userId = auth?.user?.id ? String(auth.user.id) : null;

  const cacheKey = buildMonthlyCacheKey(userId, year, month);
  const initialCache = cacheKey ? monthlyCache.get(cacheKey) : null;

  const [statsMap, setStatsMap] = useState(() => initialCache?.map || new Map());
  const [isLoading, setIsLoading] = useState(() => Boolean(userId && !initialCache));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [refreshError, setRefreshError] = useState(null);

  const mountedRef = useRef(true);
  const activeRequestRef = useRef(0);
  const activeKeyRef = useRef(cacheKey);
  const hasLoadedRef = useRef(Boolean(initialCache));
  const debounceTimerRef = useRef(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (activeKeyRef.current !== cacheKey) {
      activeKeyRef.current = cacheKey;
      activeRequestRef.current += 1;
      const cached = cacheKey ? monthlyCache.get(cacheKey) : null;
      hasLoadedRef.current = Boolean(cached);
      setStatsMap(cached?.map || new Map());
      setError(null);
      setRefreshError(null);
      setIsLoading(Boolean(userId && !cached));
      setIsRefreshing(false);
    }
  }, [cacheKey, userId]);

  const fetchStats = useCallback(async (force = false) => {
    if (!userId || !cacheKey) {
      setStatsMap(new Map());
      setIsLoading(false);
      setIsRefreshing(false);
      setError(null);
      setRefreshError(null);
      hasLoadedRef.current = false;
      return;
    }

    const cached = monthlyCache.get(cacheKey);

    // If cache is valid and not forced, reuse cached result without sending network request
    if (!force && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      hasLoadedRef.current = true;
      setStatsMap(cached.map);
      setIsLoading(false);
      setIsRefreshing(false);
      setError(null);
      setRefreshError(null);
      return;
    }

    const requestId = ++activeRequestRef.current;
    const isInitialForKey = !hasLoadedRef.current && !cached;
    if (isInitialForKey) {
      setStatsMap(new Map());
      setIsLoading(true);
      setError(null);
    } else {
      if (cached && !hasLoadedRef.current) {
        hasLoadedRef.current = true;
        setStatsMap(cached.map);
      }
      setIsRefreshing(true);
    }
    setRefreshError(null);

    try {
      const data = await streakService.fetchMonthly(year, month);
      if (!mountedRef.current || requestId !== activeRequestRef.current || cacheKey !== activeKeyRef.current) {
        return;
      }

      const map = new Map();
      if (Array.isArray(data)) {
        for (const stat of data) {
          const pDate = stat.productDate || (stat.date ? stat.date.slice(0, 10) : null);
          if (pDate) {
            map.set(pDate, stat);
          }
        }
      }
      monthlyCache.set(cacheKey, { map, timestamp: Date.now() });
      hasLoadedRef.current = true;
      setStatsMap(map);
      setError(null);
      setRefreshError(null);
    } catch (err) {
      if (!mountedRef.current || requestId !== activeRequestRef.current || cacheKey !== activeKeyRef.current) {
        return;
      }
      console.error("Failed to load monthly history:", err);
      const errMsg = err?.message || "Failed to load monthly streak stats";
      if (!hasLoadedRef.current) {
        setError(errMsg);
      } else {
        setRefreshError(errMsg);
      }
    } finally {
      if (mountedRef.current && requestId === activeRequestRef.current && cacheKey === activeKeyRef.current) {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    }
  }, [userId, year, month, cacheKey]);

  useEffect(() => {
    fetchStats(false);
  }, [fetchStats]);

  useEffect(() => {
    const handleHistoryInvalidation = () => {
      if (!userId) return;
      const key = buildMonthlyCacheKey(userId, year, month);
      if (key) monthlyCache.delete(key);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        fetchStats(true);
      }, 300);
    };

    window.addEventListener(APP_EVENTS.TASKS_CHANGED, handleHistoryInvalidation);
    window.addEventListener(APP_EVENTS.ROUTINES_CHANGED, handleHistoryInvalidation);
    return () => {
      window.removeEventListener(APP_EVENTS.TASKS_CHANGED, handleHistoryInvalidation);
      window.removeEventListener(APP_EVENTS.ROUTINES_CHANGED, handleHistoryInvalidation);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [userId, year, month, fetchStats]);

  return {
    statsMap,
    hasLoaded: hasLoadedRef.current,
    isLoading,
    isRefreshing,
    isError: Boolean(error),
    error,
    refreshError,
    refetch: () => fetchStats(true),
  };
}
