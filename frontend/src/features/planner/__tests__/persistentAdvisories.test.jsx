import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mockTaskService = vi.hoisted(() => ({
  getTaskFriction: vi.fn(),
  dismissTaskFriction: vi.fn(),
  snoozeTaskFriction: vi.fn(),
}));

const mockScheduleService = vi.hoisted(() => ({
  getScheduleBlocks: vi.fn(),
  getCapacityAlert: vi.fn(),
  dismissCapacityAlert: vi.fn(),
  snoozeCapacityAlert: vi.fn(),
  createScheduleBlock: vi.fn(),
  updateScheduleBlock: vi.fn(),
  deleteScheduleBlock: vi.fn(),
}));

const mockRoutineService = vi.hoisted(() => ({
  getOccurrencesByDate: vi.fn(),
}));

const mockToast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  })
);

const hookHarness = vi.hoisted(() => {
  const states = [];
  const refs = [];
  const callbacks = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let callbackIdx = 0;
  let effectIdx = 0;
  let authUserId = "user-a";

  function depsChanged(prevDeps, nextDeps) {
    if (!prevDeps || !nextDeps || prevDeps.length !== nextDeps.length) return true;
    return nextDeps.some((d, i) => !Object.is(d, prevDeps[i]));
  }

  return {
    setAuthUserId(id) {
      authUserId = id;
    },
    getAuthUserId() {
      return authUserId;
    },
    reset() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
      states.length = 0;
      refs.length = 0;
      callbacks.length = 0;
      effects.length = 0;
      stateIdx = 0;
      refIdx = 0;
      callbackIdx = 0;
      effectIdx = 0;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      callbackIdx = 0;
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
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
    },
    useCallback(fn, deps) {
      const idx = callbackIdx++;
      const prev = callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useMemo(fn) {
      return fn();
    },
    useContext() {
      return authUserId ? { user: { id: authUserId } } : null;
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed = !prev || depsChanged(prev.deps, deps);
      effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
    flushEffects() {
      for (const eff of effects) {
        if (eff && eff.pending) {
          eff.pending = false;
          if (typeof eff.cleanup === "function") eff.cleanup();
          eff.cleanup = eff.fn();
        }
      }
    },
  };
});

vi.mock("../../../../services/taskService.js", () => ({ default: mockTaskService }));
vi.mock("../../../../services/scheduleService.js", () => ({
  default: mockScheduleService,
}));
vi.mock("../../../../services/routineService.js", () => ({
  default: mockRoutineService,
}));
vi.mock("react-hot-toast", () => ({ default: mockToast }));
vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

describe("Milestone 2.3 — Persistent Behavioral Advisories (Frontend)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("wires TaskFrictionBadge suppression cleanly from server isSuppressed state", async () => {
    const { default: TaskFrictionBadge } = await import(
      "../components/TaskFrictionBadge.jsx"
    );

    const activeTask = { _id: "task-1", title: "Write tests", status: "todo" };
    const unsuppressedSignal = {
      trigger: true,
      rescheduleCount: 3,
      focusMinutes: 0,
      isSuppressed: false,
      evidence: { explanation: "Rescheduled 3 times with zero focus time recorded." },
    };

    const htmlShown = renderToStaticMarkup(
      React.createElement(TaskFrictionBadge, {
        frictionSignal: unsuppressedSignal,
        task: activeTask,
        onDismiss: vi.fn(),
      })
    );
    expect(htmlShown).toContain("Repeatedly rescheduled");
    expect(htmlShown).toContain("Dismiss task friction notice");

    const htmlSuppressed = renderToStaticMarkup(
      React.createElement(TaskFrictionBadge, {
        frictionSignal: { ...unsuppressedSignal, isSuppressed: true },
        task: activeTask,
        onDismiss: vi.fn(),
      })
    );
    expect(htmlSuppressed).toBe("");
  });

  it("evaluates capacity overload banner visibility cleanly across unsuppressed and refreshed suppressed alerts", async () => {
    const { shouldDisplayCapacityBanner } = await import(
      "../components/TimelineView.jsx"
    );

    expect(
      shouldDisplayCapacityBanner({ isOverloaded: true, isSuppressed: false })
    ).toBe(true);
    expect(
      shouldDisplayCapacityBanner({ isOverloaded: true, isSuppressed: true })
    ).toBe(false);
    expect(
      shouldDisplayCapacityBanner({ isOverloaded: false, isSuppressed: false })
    ).toBe(false);
  });

  it("persists capacity dismissal in useTimelineData, preserves suppression after refresh, rolls back on API failure, and resets on account switch", async () => {
    vi.resetModules();

    vi.doMock("react", async () => {
      const actual = await vi.importActual("react");
      return {
        ...actual,
        useState: (i) => hookHarness.useState(i),
        useRef: (i) => hookHarness.useRef(i),
        useCallback: (fn, d) => hookHarness.useCallback(fn, d),
        useMemo: (fn) => hookHarness.useMemo(fn),
        useContext: (ctx) => hookHarness.useContext(ctx),
        useEffect: (fn, d) => hookHarness.useEffect(fn, d),
      };
    });
    vi.doMock("../../../../services/scheduleService.js", () => ({
      default: mockScheduleService,
    }));
    vi.doMock("../../../../services/routineService.js", () => ({
      default: mockRoutineService,
    }));
    vi.doMock("react-hot-toast", () => ({ default: mockToast }));
    vi.doMock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));

    const { useTimelineData } = await import("../hooks/useTimelineData.js");

    function useRenderTimeline(dateStr) {
      hookHarness.beginRender();
      useTimelineData(dateStr, vi.fn());
      hookHarness.flushEffects();
      hookHarness.beginRender();
      return useTimelineData(dateStr, vi.fn());
    }

    hookHarness.reset();
    hookHarness.setAuthUserId("user-a");

    mockScheduleService.getScheduleBlocks.mockResolvedValue([]);
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
    mockScheduleService.getCapacityAlert.mockResolvedValue({
      targetProductDate: "2026-12-16",
      isOverloaded: true,
      scheduledMinutes: 120,
      isSuppressed: false,
    });

    useRenderTimeline("2026-12-16");
    await new Promise((r) => setTimeout(r, 0));

    let state = useRenderTimeline("2026-12-16");
    expect(state.capacityAlert?.isOverloaded).toBe(true);
    expect(state.capacityAlert?.isSuppressed).toBe(false);

    // 1. Error rollback when backend dismiss rejects
    mockScheduleService.dismissCapacityAlert.mockRejectedValueOnce(
      new Error("CSRF failure")
    );
    await state.dismissCapacityAlert();
    state = useRenderTimeline("2026-12-16");
    expect(state.capacityAlert?.isSuppressed).toBe(false);
    expect(mockToast.error).toHaveBeenCalledWith("CSRF failure");

    // 2. Successful dismissal updates state & survives refresh
    mockScheduleService.dismissCapacityAlert.mockResolvedValueOnce({
      success: true,
      isSuppressed: true,
      suppressionReason: "dismissed_for_date",
      advisory: { id: "adv-1", status: "dismissed" },
    });
    await state.dismissCapacityAlert();
    state = useRenderTimeline("2026-12-16");
    expect(state.capacityAlert?.isSuppressed).toBe(true);
    expect(state.capacityAlert?.advisoryStatus).toBe("dismissed");

    mockScheduleService.getCapacityAlert.mockResolvedValueOnce({
      targetProductDate: "2026-12-16",
      isOverloaded: true,
      scheduledMinutes: 120,
      isSuppressed: true,
      suppressionReason: "dismissed_for_date",
    });
    await state.refreshCapacityAlert();
    state = useRenderTimeline("2026-12-16");
    expect(state.capacityAlert?.isSuppressed).toBe(true);

    // 3. Account switch clears stale advisory state immediately
    mockScheduleService.getCapacityAlert.mockResolvedValueOnce({
      targetProductDate: "2026-12-16",
      isOverloaded: true,
      scheduledMinutes: 90,
      isSuppressed: false,
    });
    hookHarness.setAuthUserId("user-b");
    state = useRenderTimeline("2026-12-16");
    expect(state.capacityAlert).toBeNull();
  });
});
