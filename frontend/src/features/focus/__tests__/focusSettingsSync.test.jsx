import { describe, it, expect, vi, beforeEach } from "vitest";
import { getUserScopedKey } from "../../../../services/userStateService.js";
import { APP_EVENTS } from "@/config/events";

// Minimal deterministic React hook runtime for testing useFocusSettings in Node Vitest
const hookHarness = vi.hoisted(() => {
  const states = [];
  const refs = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;

  return {
    reset() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
      states.length = 0;
      refs.length = 0;
      effects.length = 0;
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
    },
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        states[idx] = typeof updater === "function" ? updater(states[idx]) : updater;
      };
      return [states[idx], setState];
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useCallback(fn) {
      return fn;
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
    flushEffects() {
      for (const eff of effects) {
        if (eff && eff.pending) {
          eff.pending = false;
          if (typeof eff.cleanup === "function") {
            eff.cleanup();
          }
          eff.cleanup = eff.fn();
        }
      }
    },
  };
});

const mockUserService = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  resetSettings: vi.fn(),
}));

vi.mock("react", () => ({
  useState: (i) => hookHarness.useState(i),
  useRef: (i) => hookHarness.useRef(i),
  useCallback: (fn) => hookHarness.useCallback(fn),
  useEffect: (fn, d) => hookHarness.useEffect(fn, d),
}));

vi.mock("../../../../services/userService.js", () => ({
  default: mockUserService,
}));

const { useFocusSettings } = await import("../hooks/useFocusSettings.js");

function useRenderedSettingsHook(userId) {
  hookHarness.beginRender();
  useFocusSettings(userId);
  hookHarness.flushEffects();
  // Re-read updated hook state synchronously after effects
  hookHarness.beginRender();
  return useFocusSettings(userId);
}

describe("Milestone 2.2 Review — useFocusSettings Sync, Cache Overwrite & Rollback", () => {
  let dispatchedEvents;
  let listeners;

  beforeEach(() => {
    hookHarness.reset();
    vi.clearAllMocks();

    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    };

    dispatchedEvents = [];
    listeners = new Map();
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    };
    globalThis.window = {
      addEventListener: (type, cb) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(cb);
      },
      removeEventListener: (type, cb) => {
        listeners.get(type)?.delete(cb);
      },
      dispatchEvent: (ev) => {
        dispatchedEvents.push(ev);
        for (const cb of listeners.get(ev.type) || []) {
          cb(ev);
        }
      },
    };
  });

  it("overwrites stale localStorage on backend hydration and notifies AuthContext via event", async () => {
    localStorage.setItem(getUserScopedKey("focusDuration", "user-1"), JSON.stringify(3600));
    mockUserService.getSettings.mockResolvedValue({
      settings: { focusDuration: 1800, breakDuration: 300 },
    });

    useRenderedSettingsHook("user-1");
    await Promise.resolve();
    await Promise.resolve();

    const latest = useRenderedSettingsHook("user-1");
    expect(latest.settings.focusDuration).toBe(1800);
    expect(JSON.parse(localStorage.getItem(getUserScopedKey("focusDuration", "user-1")))).toBe(1800);
    expect(
      dispatchedEvents.some(
        (ev) =>
          ev.type === APP_EVENTS.FOCUS_SETTINGS_CHANGED &&
          ev.detail.userId === "user-1" &&
          ev.detail.settings.focusDuration === 1800
      )
    ).toBe(true);
  });

  it("rolls back optimistic cache & state when backend save fails", async () => {
    mockUserService.getSettings.mockResolvedValue({
      settings: { focusDuration: 1500 },
    });
    mockUserService.updateSettings.mockRejectedValue(new Error("Network error"));

    let hook = useRenderedSettingsHook("user-1");
    await Promise.resolve();
    await Promise.resolve();
    hook = useRenderedSettingsHook("user-1");

    hook.setSetting("focusDuration", 2700);
    expect(JSON.parse(localStorage.getItem(getUserScopedKey("focusDuration", "user-1")))).toBe(2700);

    await hook.saveSettingsToBackend({ focusDuration: 2700 });
    hook = useRenderedSettingsHook("user-1");
    expect(hook.settings.focusDuration).toBe(1500);
    expect(JSON.parse(localStorage.getItem(getUserScopedKey("focusDuration", "user-1")))).toBe(1500);
  });

  it("prevents stale in-flight fetch from overwriting after rapid account switch and supports reset", async () => {
    let resolveUserA;
    mockUserService.getSettings
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveUserA = resolve;
          })
      )
      .mockResolvedValueOnce({ settings: { focusDuration: 2400 } });

    useRenderedSettingsHook("user-a");
    useRenderedSettingsHook("user-b");

    // Stale user-a response resolves after switched to user-b
    resolveUserA({ settings: { focusDuration: 4200 } });
    await Promise.resolve();
    await Promise.resolve();

    let hookB = useRenderedSettingsHook("user-b");
    expect(hookB.settings.focusDuration).toBe(2400);
    expect(localStorage.getItem(getUserScopedKey("focusDuration", "user-a"))).toBeNull();

    mockUserService.resetSettings.mockResolvedValue({ settings: { focusDuration: 1500 } });
    await hookB.resetSettings();
    hookB = useRenderedSettingsHook("user-b");
    expect(hookB.settings.focusDuration).toBe(1500);
    expect(JSON.parse(localStorage.getItem(getUserScopedKey("focusDuration", "user-b")))).toBe(1500);
  });
});
