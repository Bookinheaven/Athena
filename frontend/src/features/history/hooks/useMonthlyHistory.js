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
  const [error, setError] = useState(null);

  const activeRequestRef = useRef(0);
  const debounceTimerRef = useRef(null);

  const fetchStats = useCallback(async (force = false) => {
    if (!userId) {
      setStatsMap(new Map());
      setIsLoading(false);
      setError(null);
      return;
    }

    const key = buildMonthlyCacheKey(userId, year, month);
    const cached = key ? monthlyCache.get(key) : null;

    // If cache is valid and not forced, reuse cached result without sending network request
    if (!force && cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      setStatsMap(cached.map);
      setIsLoading(false);
      setError(null);
      return;
    }

    const requestId = ++activeRequestRef.current;
    if (!cached) {
      setStatsMap(new Map());
      setIsLoading(true);
    }
    setError(null);

    try {
      const data = await streakService.fetchMonthly(year, month);
      if (requestId !== activeRequestRef.current) return;

      const map = new Map();
      if (Array.isArray(data)) {
        for (const stat of data) {
          const pDate = stat.productDate || (stat.date ? stat.date.slice(0, 10) : null);
          if (pDate) {
            map.set(pDate, stat);
          }
        }
      }
      if (key) {
        monthlyCache.set(key, { map, timestamp: Date.now() });
      }
      setStatsMap(map);
    } catch (err) {
      if (requestId !== activeRequestRef.current) return;
      console.error("Failed to load monthly history:", err);
      setError(err?.message || "Failed to load monthly streak stats");
    } finally {
      if (requestId === activeRequestRef.current) {
        setIsLoading(false);
      }
    }
  }, [userId, year, month]);

  useEffect(() => {
    fetchStats(false);
  }, [fetchStats]);

  useEffect(() => {
    const handleTasksChanged = () => {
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

    window.addEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
    return () => {
      window.removeEventListener(APP_EVENTS.TASKS_CHANGED, handleTasksChanged);
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [userId, year, month, fetchStats]);

  return {
    statsMap,
    isLoading,
    error,
    refetch: () => fetchStats(true),
  };
}
