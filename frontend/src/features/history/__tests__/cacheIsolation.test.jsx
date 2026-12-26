import { describe, it, expect, beforeEach } from "vitest";
import {
  buildMonthlyCacheKey,
  clearMonthlyHistoryCache,
  getMonthlyHistoryCacheSnapshot,
} from "../hooks/useMonthlyHistory.js";
import {
  buildDayCacheKey,
  buildOccurrencesCacheKey,
  buildRoutinesCacheKey,
  clearDayHistoryCache,
  getDayHistoryCacheSnapshot,
  getOccurrencesCacheSnapshot,
  getRoutinesCacheSnapshot,
} from "../hooks/useDayHistory.js";
import { clearUserTransientState } from "../../../../services/userStateService.js";

function installMockStorage() {
  const store = new Map();
  const mockLocalStorage = {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
  };
  const mockSessionStorage = {
    get length() {
      return 0;
    },
    key() {
      return null;
    },
    removeItem() {},
  };

  globalThis.localStorage = mockLocalStorage;
  globalThis.sessionStorage = mockSessionStorage;
  return store;
}

describe("Cross-Account Cache & Transient State Isolation", () => {
  beforeEach(() => {
    installMockStorage();
    clearMonthlyHistoryCache();
    clearDayHistoryCache();
  });

  it("isolates monthly history cache keys by userId and clears cleanly per user", () => {
    const keyA = buildMonthlyCacheKey("user-a", 2026, 12);
    const keyB = buildMonthlyCacheKey("user-b", 2026, 12);

    expect(keyA).toBe("user-a:2026-12");
    expect(keyB).toBe("user-b:2026-12");
    expect(buildMonthlyCacheKey(null, 2026, 12)).toBeNull();

    const cache = getMonthlyHistoryCacheSnapshot();
    cache.set(keyA, { map: new Map([["2026-12-01", { focusMinutes: 60 }]]), timestamp: Date.now() });
    cache.set(keyB, { map: new Map([["2026-12-01", { focusMinutes: 15 }]]), timestamp: Date.now() });

    clearMonthlyHistoryCache("user-a");
    expect(cache.has(keyA)).toBe(false);
    expect(cache.has(keyB)).toBe(true);
  });

  it("isolates day session, occurrence, and routine cache keys by userId and clears on clearUserTransientState", () => {
    const keyA = buildDayCacheKey("user-a", "2026-12-03", 1, "all", "");
    const keyB = buildDayCacheKey("user-b", "2026-12-03", 1, "all", "");
    const occKeyA = buildOccurrencesCacheKey("user-a", "2026-12-03");
    const occKeyB = buildOccurrencesCacheKey("user-b", "2026-12-03");
    const routKeyA = buildRoutinesCacheKey("user-a", "2026-12-03");
    const routKeyB = buildRoutinesCacheKey("user-b", "2026-12-03");

    expect(keyA).not.toBe(keyB);
    expect(occKeyA).toBe("user-a:2026-12-03");
    expect(occKeyB).toBe("user-b:2026-12-03");
    expect(occKeyA).not.toBe(occKeyB);
    expect(routKeyA).toBe("user-a:2026-12-03");
    expect(routKeyB).toBe("user-b:2026-12-03");
    expect(routKeyA).not.toBe(routKeyB);
    expect(buildDayCacheKey(null, "2026-12-03", 1, "all", "")).toBeNull();
    expect(buildOccurrencesCacheKey(null, "2026-12-03")).toBeNull();
    expect(buildRoutinesCacheKey(null, "2026-12-03")).toBeNull();

    const dayCache = getDayHistoryCacheSnapshot();
    const occCache = getOccurrencesCacheSnapshot();
    const routineCache = getRoutinesCacheSnapshot();
    const monthlyCache = getMonthlyHistoryCacheSnapshot();
    dayCache.set(keyA, { sessions: [{ id: "s-a" }], timestamp: Date.now() });
    dayCache.set(keyB, { sessions: [{ id: "s-b" }], timestamp: Date.now() });
    occCache.set(occKeyA, { occurrences: [{ id: "o-a" }], timestamp: Date.now() });
    occCache.set(occKeyB, { occurrences: [{ id: "o-b" }], timestamp: Date.now() });
    routineCache.set(routKeyA, { routineOccurrences: [{ id: "r-a" }], timestamp: Date.now() });
    routineCache.set(routKeyB, { routineOccurrences: [{ id: "r-b" }], timestamp: Date.now() });
    monthlyCache.set("user-a:2026-12", { map: new Map(), timestamp: Date.now() });

    clearDayHistoryCache("user-a");
    expect(dayCache.has(keyA)).toBe(false);
    expect(occCache.has(occKeyA)).toBe(false);
    expect(routineCache.has(routKeyA)).toBe(false);
    expect(dayCache.has(keyB)).toBe(true);
    expect(occCache.has(occKeyB)).toBe(true);
    expect(routineCache.has(routKeyB)).toBe(true);

    clearUserTransientState();

    expect(dayCache.size).toBe(0);
    expect(occCache.size).toBe(0);
    expect(routineCache.size).toBe(0);
    expect(monthlyCache.size).toBe(0);
  });
});
