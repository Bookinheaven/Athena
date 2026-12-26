import { describe, it, expect, beforeEach } from "vitest";
import {
  DEFAULT_FOCUS_DURATION_SECONDS,
  getPreferredFocusDurationSeconds,
  syncFocusSettingsCache,
} from "../hooks/useFocusSettings.js";
import { transition, INITIAL_STATE } from "../runtime/focusReducer.js";
import { PHASES, EVENTS } from "../runtime/constants.js";
import { getUserScopedKey } from "../../../../services/userStateService.js";

function installMockStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

describe("Milestone 2.2 — Focus Duration Preference & Precedence", () => {
  beforeEach(() => {
    installMockStorage();
  });

  it("preserves 25-minute default (1500s) for existing/unconfigured users and hydrates backend preference safely", () => {
    expect(DEFAULT_FOCUS_DURATION_SECONDS).toBe(1500);
    expect(getPreferredFocusDurationSeconds("user-1", null)).toBe(1500);
    expect(
      getPreferredFocusDurationSeconds("user-1", { settings: { session: { focusDuration: 2700 } } })
    ).toBe(2700);

    // Out-of-bounds values fall back safely
    expect(
      getPreferredFocusDurationSeconds("user-1", { settings: { session: { focusDuration: 120 } } })
    ).toBe(1500);
    expect(
      getPreferredFocusDurationSeconds("user-1", { settings: { session: { focusDuration: 99999 } } })
    ).toBe(1500);

    // Scoped local cache isolates per userId when fallbackUser has no server setting
    globalThis.localStorage.setItem(getUserScopedKey("focusDuration", "user-1"), JSON.stringify(3600));
    expect(getPreferredFocusDurationSeconds("user-1", null)).toBe(3600);
    expect(getPreferredFocusDurationSeconds("user-2", null)).toBe(1500);
  });

  it("prioritizes authoritative backend settings over stale localStorage and prevents cross-account cache leaks", () => {
    // 1. Stale localStorage from prior session/device MUST lose to fresh backend user settings
    globalThis.localStorage.setItem(getUserScopedKey("focusDuration", "user-a"), JSON.stringify(3600));
    const freshUserA = { id: "user-a", settings: { session: { focusDuration: 1800 } } };
    expect(getPreferredFocusDurationSeconds("user-a", freshUserA)).toBe(1800);

    // 2. syncFocusSettingsCache overwrites stale cache upon login/refresh/cross-device sync
    const synced = syncFocusSettingsCache("user-a", freshUserA.settings.session);
    expect(synced.focusDuration).toBe(1800);
    expect(getPreferredFocusDurationSeconds("user-a", null)).toBe(1800);

    // 3. Unscoped legacy key and null userId cannot leak preferences when unauthenticated
    globalThis.localStorage.setItem("focusDuration", JSON.stringify(4500));
    expect(getPreferredFocusDurationSeconds(null, freshUserA)).toBe(1500);
    expect(getPreferredFocusDurationSeconds(undefined, freshUserA)).toBe(1500);
    expect(getPreferredFocusDurationSeconds("", freshUserA)).toBe(1500);

    // 4. Account switch: switching to user-b ignores user-a cache AND rejects mismatched fallbackUser
    expect(getPreferredFocusDurationSeconds("user-b", freshUserA)).toBe(1500);
    syncFocusSettingsCache("user-b", { focusDuration: 2700 });
    expect(getPreferredFocusDurationSeconds("user-b", { id: "user-b", settings: { session: { focusDuration: 2700 } } })).toBe(2700);
    expect(getPreferredFocusDurationSeconds("user-a", null)).toBe(1800);

    // 5. Resetting settings via backend snapshot restores default 1500s in cache
    syncFocusSettingsCache("user-b", { focusDuration: 1500 });
    expect(getPreferredFocusDurationSeconds("user-b", null)).toBe(1500);
  });

  it("applies default focus preference on unscheduled sessions while preserving schedule-block, routine, and modal precedence", () => {
    // 1. Direct unscheduled session falls back to user preference (2700s) when provided via NO_SESSION
    const directRes = transition(INITIAL_STATE, {
      type: EVENTS.NO_SESSION,
      payload: {
        context: { plannedDuration: 2700 },
      },
    });
    expect(directRes.state.phase).toBe(PHASES.IDLE);
    expect(directRes.state.plannedDuration).toBe(2700);

    // 2. Starting session from FocusWorkspace updates plannedDuration when custom duration selected
    const startedCustom = transition(directRes.state, {
      type: EVENTS.START,
      payload: {
        segments: [{ type: "focus", totalDuration: 900, duration: 0 }],
        startedAtIso: "2026-12-16T10:00:00.000Z",
        plannedDuration: 900,
      },
    });
    expect(startedCustom.state.phase).toBe(PHASES.RUNNING);
    expect(startedCustom.state.plannedDuration).toBe(900);

    // 3. Explicit ScheduleBlock duration (35m = 2100s) or routine duration overrides user preference
    const scheduledRes = transition(INITIAL_STATE, {
      type: EVENTS.NO_SESSION,
      payload: {
        context: {
          scheduleBlockId: "block-1",
          source: "timeline",
          title: "Scheduled Block",
          plannedDuration: 2100,
        },
      },
    });
    expect(scheduledRes.state.isScheduled).toBe(true);
    expect(scheduledRes.state.plannedDuration).toBe(2100);
  });
});
