import { describe, it, expect, beforeEach } from "vitest";
import {
  buildMonthlyCacheKey,
  clearMonthlyHistoryCache,
  getMonthlyHistoryCacheSnapshot,
} from "../hooks/useMonthlyHistory.js";
import {
  buildDayCacheKey,
  clearDayHistoryCache,
  getDayHistoryCacheSnapshot,
} from "../hooks/useDayHistory.js";
import { rlTrackingService } from "../../../../services/rlTrackingService.js";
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
    rlTrackingService.clearTransientState();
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

  it("isolates day history cache keys by userId and clears on clearUserTransientState", () => {
    const keyA = buildDayCacheKey("user-a", "2026-12-03", 1, "all", "");
    const keyB = buildDayCacheKey("user-b", "2026-12-03", 1, "all", "");

    expect(keyA).not.toBe(keyB);
    expect(buildDayCacheKey(null, "2026-12-03", 1, "all", "")).toBeNull();

    const dayCache = getDayHistoryCacheSnapshot();
    const monthlyCache = getMonthlyHistoryCacheSnapshot();
    dayCache.set(keyA, { sessions: [{ id: "s-a" }], timestamp: Date.now() });
    dayCache.set(keyB, { sessions: [{ id: "s-b" }], timestamp: Date.now() });
    monthlyCache.set("user-a:2026-12", { map: new Map(), timestamp: Date.now() });

    clearUserTransientState();

    expect(dayCache.size).toBe(0);
    expect(monthlyCache.size).toBe(0);
  });

  it("scopes rlTrackingService storage per userId and clears in-memory events on switch/logout", () => {
    rlTrackingService.setActiveUser("user-a");
    rlTrackingService.trackSessionStart({
      sessionId: "sess-a",
      sessionType: "quick",
      plannedDuration: 1500,
    });

    expect(rlTrackingService.events.length).toBe(1);
    expect(globalThis.localStorage.getItem("rl_tracking_events")).toBeNull();
    expect(rlTrackingService.getStoredEvents("user-a").length).toBe(1);

    // Switching to User B resets in-memory array and isolates localStorage
    rlTrackingService.setActiveUser("user-b");
    expect(rlTrackingService.events.length).toBe(0);

    rlTrackingService.trackSessionStart({
      sessionId: "sess-b",
      sessionType: "task",
      plannedDuration: 3000,
    });

    expect(rlTrackingService.getStoredEvents("user-a").length).toBe(1);
    expect(rlTrackingService.getStoredEvents("user-b").length).toBe(1);
    expect(rlTrackingService.getStoredEvents("user-a")[0].payload.sessionId).toBe("sess-a");
    expect(rlTrackingService.getStoredEvents("user-b")[0].payload.sessionId).toBe("sess-b");

    // Logging out via clearUserTransientState clears in-memory buffer
    clearUserTransientState();
    expect(rlTrackingService.events.length).toBe(0);
    expect(rlTrackingService.currentUserId).toBeNull();
  });
});
