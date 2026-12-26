import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getTodayProductDate } from "@/utils/dateUtils.js";

function createEventBus() {
  const listeners = new Map();
  return {
    reset() {
      listeners.clear();
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const set = listeners.get(event?.type);
      if (!set) return true;
      for (const fn of [...set]) {
        fn(event);
      }
      return true;
    },
  };
}

function createHookRunner() {
  const states = [];
  const refs = [];
  const memos = [];
  const callbacks = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let callbackIdx = 0;
  let effectIdx = 0;

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  }

  return {
    reset() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
      states.length = 0;
      refs.length = 0;
      memos.length = 0;
      callbacks.length = 0;
      effects.length = 0;
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      callbackIdx = 0;
      effectIdx = 0;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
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
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useMemo(fn, deps) {
      const idx = memoIdx++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        memos[idx] = { value: fn(), deps };
      }
      return memos[idx].value;
    },
    useCallback(fn, deps) {
      const idx = callbackIdx++;
      const prev = callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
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
    unmount() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
    },
  };
}

const activeRunner = vi.hoisted(() => ({ current: null }));
const eventBus = vi.hoisted(() => ({ current: null }));
const mockNavigate = vi.hoisted(() => vi.fn());
const mockAuthState = vi.hoisted(() => ({ user: { id: "user-1", firstName: "Alex" } }));
const mockToast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  })
);

const mockTaskService = vi.hoisted(() => ({
  getTasks: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  completeTask: vi.fn(),
}));
const mockGoalService = vi.hoisted(() => ({
  getGoals: vi.fn(),
}));
const mockNotesService = vi.hoisted(() => ({
  getNotes: vi.fn(),
}));
const mockPlannerService = vi.hoisted(() => ({
  getPlanner: vi.fn(),
}));
const mockStreakService = vi.hoisted(() => ({
  fetchStreak: vi.fn(),
  ensureAdaptiveRecommendation: vi.fn(),
}));
const mockSessionService = vi.hoisted(() => ({
  getTodaysInsights: vi.fn(),
  getActiveSession: vi.fn(),
}));
const mockRoutineService = vi.hoisted(() => ({
  getTodayOccurrences: vi.fn(),
  getRoutines: vi.fn(),
}));
const mockPlannerStore = vi.hoisted(() => ({
  setSelectedTaskId: vi.fn(),
  setSelectedGoalId: vi.fn(),
  setSelectedNoteId: vi.fn(),
}));

vi.mock("react", () => ({
  default: {
    useState: (i) => activeRunner.current.useState(i),
    useRef: (i) => activeRunner.current.useRef(i),
    useMemo: (f, d) => activeRunner.current.useMemo(f, d),
    useCallback: (f, d) => activeRunner.current.useCallback(f, d),
    useEffect: (f, d) => activeRunner.current.useEffect(f, d),
  },
  useState: (i) => activeRunner.current.useState(i),
  useRef: (i) => activeRunner.current.useRef(i),
  useMemo: (f, d) => activeRunner.current.useMemo(f, d),
  useCallback: (f, d) => activeRunner.current.useCallback(f, d),
  useEffect: (f, d) => activeRunner.current.useEffect(f, d),
}));
vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
}));
vi.mock("../../../../contexts/AuthContext.jsx", () => ({
  useAuth: () => mockAuthState,
}));
vi.mock("../../../stores/plannerStore.js", () => ({
  usePlannerStore: (selector) =>
    typeof selector === "function" ? selector(mockPlannerStore) : mockPlannerStore,
}));
vi.mock("react-hot-toast", () => ({ default: mockToast }));
vi.mock("../../../../services/taskService.js", () => ({ default: mockTaskService }));
vi.mock("../../../../services/goalService.js", () => ({ default: mockGoalService }));
vi.mock("../../../../services/notesService.js", () => ({ default: mockNotesService }));
vi.mock("../../../../services/plannerService.js", () => ({ default: mockPlannerService }));
vi.mock("../../../../services/streakService.js", () => ({ default: mockStreakService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../../../../services/routineService.js", () => ({ default: mockRoutineService }));

import { useTodayData } from "../hooks/useTodayData.js";
import { usePlannerData } from "../../planner/hooks/usePlannerData.js";
import { APP_EVENTS } from "@/config/events";
import { clearUserTransientState } from "../../../../services/userStateService.js";

async function flushAsyncTurns(turns = 5) {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

describe("Batch 1.2C — Today and Planner data reliability", () => {
  let todayRunner;
  let plannerRunner;

  beforeEach(() => {
    vi.resetAllMocks();
    mockPlannerStore.setSelectedTaskId = vi.fn();
    mockPlannerStore.setSelectedGoalId = vi.fn();
    mockPlannerStore.setSelectedNoteId = vi.fn();
    mockAuthState.user = { id: "user-1", firstName: "Alex" };

    const bus = createEventBus();
    eventBus.current = bus;
    globalThis.window = {
      addEventListener: bus.addEventListener,
      removeEventListener: bus.removeEventListener,
      dispatchEvent: bus.dispatchEvent,
    };
    globalThis.sessionStorage = {
      getItem: vi.fn(),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    clearUserTransientState();

    todayRunner = createHookRunner();
    plannerRunner = createHookRunner();
    activeRunner.current = todayRunner;
  });

  afterEach(() => {
    todayRunner?.unmount();
    plannerRunner?.unmount();
    eventBus.current?.reset();
  });

  const RenderToday = () => {
    activeRunner.current = todayRunner;
    todayRunner.beginRender();
    const res = useTodayData();
    todayRunner.flushEffects();
    return res;
  };

  const RenderPlanner = () => {
    activeRunner.current = plannerRunner;
    plannerRunner.beginRender();
    const res = usePlannerData();
    plannerRunner.flushEffects();
    return res;
  };

  it("1. distinguishes genuinely empty API responses from failures in both Today and Planner", async () => {
    mockTaskService.getTasks.mockResolvedValue([]);
    mockGoalService.getGoals.mockResolvedValue([]);
    mockStreakService.fetchStreak.mockResolvedValue({ currentStreak: 0, focusMinutes: 0, dailyTargetMinutes: 25 });
    mockSessionService.getTodaysInsights.mockResolvedValue({ insights: null });
    mockRoutineService.getTodayOccurrences.mockResolvedValue([]);

    RenderToday();
    await flushAsyncTurns();
    const today = RenderToday();

    expect(today.isLoading).toBe(false);
    expect(today.isError).toBe(false);
    expect(today.hasPartialErrors).toBe(false);
    expect(today.tasks.all).toEqual([]);
    expect(today.routines.isError).toBe(false);
    expect(today.routines.occurrences).toEqual([]);

    mockPlannerService.getPlanner.mockResolvedValue({ tasks: [], goals: [], notes: [] });
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockRoutineService.getRoutines.mockResolvedValue([]);

    RenderPlanner();
    await flushAsyncTurns();
    const planner = RenderPlanner();

    expect(planner.isLoading).toBe(false);
    expect(planner.isError).toBe(false);
    expect(planner.hasPartialErrors).toBe(false);
    expect(planner.tasks).toEqual([]);
    expect(planner.goals).toEqual([]);
    expect(planner.notes).toEqual([]);
    // Consolidated planner succeeded with empty arrays — must not trigger fallback calls
    expect(mockTaskService.getTasks).toHaveBeenCalledTimes(1);
  });

  it("2. enters blocking error state on initial essential failure without converting to empty data", async () => {
    mockTaskService.getTasks.mockRejectedValue(new Error("Tasks service 503"));
    mockGoalService.getGoals.mockResolvedValue([]);
    mockStreakService.fetchStreak.mockResolvedValue({ currentStreak: 2 });
    mockSessionService.getTodaysInsights.mockResolvedValue({ insights: null });
    mockRoutineService.getTodayOccurrences.mockResolvedValue([]);

    RenderToday();
    await flushAsyncTurns();
    const today = RenderToday();

    expect(today.isLoading).toBe(false);
    expect(today.isError).toBe(true);
    expect(today.error).toBe("Tasks service 503");

    mockPlannerService.getPlanner.mockRejectedValue(new Error("Planner endpoint down"));
    mockTaskService.getTasks.mockRejectedValue(new Error("Fallback tasks failed"));
    mockGoalService.getGoals.mockResolvedValue([{ _id: "g1", title: "Goal" }]);
    mockNotesService.getNotes.mockResolvedValue([]);
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockRoutineService.getRoutines.mockResolvedValue([]);

    RenderPlanner();
    await flushAsyncTurns();
    const planner = RenderPlanner();

    expect(planner.isLoading).toBe(false);
    expect(planner.isError).toBe(true);
    expect(planner.error).toBe("Fallback tasks failed");
  });

  it("3 & 4. handles single and multiple optional failures cleanly while keeping essential tasks visible", async () => {
    const todayDate = getTodayProductDate();
    mockTaskService.getTasks.mockResolvedValue([
      { _id: "t1", title: "Write specs", plannedDate: todayDate, status: "todo", order: 0 },
    ]);
    mockGoalService.getGoals.mockRejectedValue(new Error("Goals timeout"));
    mockStreakService.fetchStreak.mockRejectedValue(new Error("Streak unavailable"));
    mockSessionService.getTodaysInsights.mockRejectedValue(new Error("Insights unavailable"));
    mockRoutineService.getTodayOccurrences.mockRejectedValue(new Error("Routines offline"));

    RenderToday();
    await flushAsyncTurns();
    const today = RenderToday();

    expect(today.isError).toBe(false);
    expect(today.tasks.today).toHaveLength(1);
    expect(today.hasPartialErrors).toBe(true);
    expect(today.partialErrors).toEqual({
      goals: "Goals timeout",
      streak: "Streak unavailable",
      insights: "Insights unavailable",
      routines: "Routines offline",
    });
    expect(today.routines.isError).toBe(true);

    // Planner: consolidated fails, essential fallback tasks succeed, optional goals & notes & routines fail
    mockPlannerService.getPlanner.mockRejectedValue(new Error("Consolidated 500"));
    mockTaskService.getTasks.mockResolvedValue([{ _id: "p-t1", title: "Fallback task", status: "todo" }]);
    mockGoalService.getGoals.mockRejectedValue(new Error("Goals down"));
    mockNotesService.getNotes.mockRejectedValue(new Error("Notes down"));
    mockRoutineService.getRoutines.mockRejectedValue(new Error("Routines down"));
    mockSessionService.getActiveSession.mockResolvedValue(null);

    RenderPlanner();
    await flushAsyncTurns();
    const planner = RenderPlanner();

    expect(planner.isError).toBe(false);
    expect(planner.tasks).toHaveLength(1);
    expect(planner.hasPartialErrors).toBe(true);
    expect(planner.partialErrors).toMatchObject({
      goals: "Goals down",
      notes: "Notes down",
      routines: "Routines down",
    });
  });

  it("5 & 6. preserves loaded data during background refresh failure and clears errors on Retry", async () => {
    const todayDate = getTodayProductDate();
    mockTaskService.getTasks.mockResolvedValueOnce([
      { _id: "t1", title: "Persisted task", plannedDate: todayDate, status: "todo" },
    ]);
    mockGoalService.getGoals.mockResolvedValueOnce([{ _id: "g1", title: "Goal 1" }]);
    mockStreakService.fetchStreak.mockResolvedValueOnce({
      currentStreak: 4,
      focusMinutes: 30,
      dailyTargetMinutes: 25,
    });
    mockSessionService.getTodaysInsights.mockResolvedValueOnce({
      insights: { longest_focus: 1800, sessions: 1 },
    });
    mockRoutineService.getTodayOccurrences.mockResolvedValueOnce([
      { id: "r1", title: "Morning", status: "pending", routineStatus: "active" },
    ]);

    RenderToday();
    await flushAsyncTurns();
    let today = RenderToday();
    expect(today.tasks.today).toHaveLength(1);
    expect(today.routines.occurrences).toHaveLength(1);

    // Background refresh fails for ALL endpoints -> previously loaded data must remain intact!
    mockTaskService.getTasks.mockRejectedValueOnce(new Error("Network blip"));
    mockGoalService.getGoals.mockRejectedValueOnce(new Error("Network blip"));
    mockStreakService.fetchStreak.mockRejectedValueOnce(new Error("Network blip"));
    mockSessionService.getTodaysInsights.mockRejectedValueOnce(new Error("Network blip"));
    mockRoutineService.getTodayOccurrences.mockRejectedValueOnce(new Error("Network blip"));

    eventBus.current.dispatchEvent({ type: APP_EVENTS.TASKS_CHANGED });
    await flushAsyncTurns();
    today = RenderToday();

    expect(today.isLoading).toBe(false);
    expect(today.isError).toBe(false);
    expect(today.refreshError).toBe("Network blip");
    expect(today.routines.isError).toBe(false);
    expect(today.routines.refreshError).toBe("Network blip");
    expect(today.tasks.today).toHaveLength(1);
    expect(today.tasks.goals).toHaveLength(1);
    expect(today.streak.streakDays).toBe(4);
    expect(today.routines.occurrences).toHaveLength(1);

    // Retry recovers cleanly
    mockTaskService.getTasks.mockResolvedValueOnce([
      { _id: "t1", title: "Refreshed task", plannedDate: todayDate, status: "todo" },
    ]);
    mockGoalService.getGoals.mockResolvedValueOnce([{ _id: "g1", title: "Goal 1" }]);
    mockStreakService.fetchStreak.mockResolvedValueOnce({
      currentStreak: 5,
      focusMinutes: 35,
      dailyTargetMinutes: 25,
    });
    mockSessionService.getTodaysInsights.mockResolvedValueOnce({ insights: { sessions: 2 } });
    mockRoutineService.getTodayOccurrences.mockResolvedValueOnce([
      { id: "r1", title: "Morning", status: "completed", routineStatus: "active" },
    ]);

    await today.refetch();
    today = RenderToday();
    expect(today.isError).toBe(false);
    expect(today.refreshError).toBeNull();
    expect(today.routines.refreshError).toBeNull();
    expect(today.tasks.today[0].title).toBe("Refreshed task");
    expect(today.streak.streakDays).toBe(5);
  });

  it("5b. Planner preserves loaded tasks/goals/notes on failed background refresh and recovers on refetch", async () => {
    mockPlannerService.getPlanner.mockResolvedValueOnce({
      tasks: [{ _id: "pt1", title: "Original task", status: "todo" }],
      goals: [{ _id: "pg1", title: "Original goal" }],
      notes: [{ _id: "pn1", title: "Original note", content: "<p>Hi</p>" }],
    });
    mockSessionService.getActiveSession.mockResolvedValueOnce(null);
    mockRoutineService.getRoutines.mockResolvedValueOnce([{ _id: "pr1", status: "active" }]);

    RenderPlanner();
    await flushAsyncTurns();
    let planner = RenderPlanner();
    expect(planner.tasks).toHaveLength(1);
    expect(planner.goals).toHaveLength(1);
    expect(planner.notes).toHaveLength(1);

    // Background refresh fails on both consolidated and fallback endpoints
    mockPlannerService.getPlanner.mockRejectedValueOnce(new Error("Gateway timeout"));
    mockTaskService.getTasks.mockRejectedValueOnce(new Error("Tasks offline"));
    mockGoalService.getGoals.mockRejectedValueOnce(new Error("Goals offline"));
    mockNotesService.getNotes.mockRejectedValueOnce(new Error("Notes offline"));
    mockSessionService.getActiveSession.mockRejectedValueOnce(new Error("Session offline"));
    mockRoutineService.getRoutines.mockRejectedValueOnce(new Error("Routines offline"));

    eventBus.current.dispatchEvent({ type: APP_EVENTS.TASKS_CHANGED });
    await flushAsyncTurns();
    planner = RenderPlanner();

    expect(planner.isLoading).toBe(false);
    expect(planner.isError).toBe(false);
    expect(planner.refreshError).toBe("Tasks offline");
    expect(planner.tasks[0].title).toBe("Original task");
    expect(planner.goals[0].title).toBe("Original goal");
    expect(planner.notes[0].title).toBe("Original note");
    expect(planner.routinesCount).toBe(1);

    // Retry succeeds
    mockPlannerService.getPlanner.mockResolvedValueOnce({
      tasks: [{ _id: "pt1", title: "Recovered task", status: "todo" }],
      goals: [{ _id: "pg1", title: "Original goal" }],
      notes: [],
    });
    mockSessionService.getActiveSession.mockResolvedValueOnce(null);
    mockRoutineService.getRoutines.mockResolvedValueOnce([]);

    await planner.refetch();
    planner = RenderPlanner();
    expect(planner.isError).toBe(false);
    expect(planner.refreshError).toBeNull();
    expect(planner.tasks[0].title).toBe("Recovered task");
  });

  it("7 & 8. mutations trigger zero self-event duplicates, coalesced cross-events work across independent hooks", async () => {
    const todayDate = getTodayProductDate();
    mockTaskService.getTasks.mockResolvedValue([
      { _id: "t1", title: "Task 1", plannedDate: todayDate, status: "todo" },
    ]);
    mockGoalService.getGoals.mockResolvedValue([]);
    mockStreakService.fetchStreak.mockResolvedValue({ currentStreak: 1 });
    mockSessionService.getTodaysInsights.mockResolvedValue({ insights: null });
    mockRoutineService.getTodayOccurrences.mockResolvedValue([]);

    mockPlannerService.getPlanner.mockResolvedValue({
      tasks: [{ _id: "t1", title: "Task 1", plannedDate: todayDate, status: "todo" }],
      goals: [],
      notes: [],
    });
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockRoutineService.getRoutines.mockResolvedValue([]);

    const externalListener = vi.fn();
    eventBus.current.addEventListener(APP_EVENTS.TASKS_CHANGED, externalListener);

    RenderToday();
    RenderPlanner();
    await flushAsyncTurns();
    let today = RenderToday();
    let planner = RenderPlanner();

    expect(mockTaskService.getTasks).toHaveBeenCalledTimes(1);
    expect(mockPlannerService.getPlanner).toHaveBeenCalledTimes(1);

    // A. Planner single-task status toggle: 0 Planner reloads, notifies Today (1 reload) & external listener
    mockTaskService.updateTask.mockResolvedValueOnce({ _id: "t1", status: "completed" });
    await planner.actions.toggleTaskStatus("t1", "todo");
    await flushAsyncTurns();
    planner = RenderPlanner();
    today = RenderToday();

    expect(mockPlannerService.getPlanner).toHaveBeenCalledTimes(1); // NO self-reload or duplicate!
    expect(mockTaskService.getTasks).toHaveBeenCalledTimes(2); // Today refreshed once from Planner's event!
    expect(externalListener).toHaveBeenCalledTimes(1);

    // B. Planner hierarchy delete: 1 background Planner reload (never 2!) and no loading skeleton
    mockTaskService.deleteTask.mockResolvedValueOnce({ success: true });
    await planner.actions.deleteTask("t1");
    await flushAsyncTurns();
    planner = RenderPlanner();
    expect(planner.isLoading).toBe(false);
    expect(mockPlannerService.getPlanner).toHaveBeenCalledTimes(2); // Exactly +1, NOT +2
    expect(mockTaskService.getTasks).toHaveBeenCalledTimes(3); // Today refreshed from cross-component event

    // C. Today toggle status: 0 Today self-reloads, notifies Planner (+1) & external listener
    mockTaskService.updateTask.mockResolvedValueOnce({ _id: "t1", status: "todo" });
    await today.actions.handleToggleTaskStatus("t1", "completed");
    await flushAsyncTurns();
    expect(mockTaskService.getTasks).toHaveBeenCalledTimes(3); // Zero self-reload!
    expect(mockPlannerService.getPlanner).toHaveBeenCalledTimes(3); // Planner synced!

    // D. Synchronous TASKS_CHANGED + ROUTINES_CHANGED pair (like FocusContext) coalesces to 1 Today refresh
    eventBus.current.dispatchEvent({ type: APP_EVENTS.TASKS_CHANGED });
    eventBus.current.dispatchEvent({ type: APP_EVENTS.ROUTINES_CHANGED });
    await flushAsyncTurns();
    expect(mockTaskService.getTasks).toHaveBeenCalledTimes(4);
    expect(mockRoutineService.getTodayOccurrences).toHaveBeenCalledTimes(4);
  });

  it("9. ignores stale out-of-order responses and unmounted completions", async () => {
    const todayDate = getTodayProductDate();
    let resolveSlowTasks;
    let resolveFastTasks;

    mockTaskService.getTasks
      .mockImplementationOnce(() => new Promise((r) => { resolveSlowTasks = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveFastTasks = r; }));
    mockGoalService.getGoals.mockResolvedValue([]);
    mockStreakService.fetchStreak.mockResolvedValue({ currentStreak: 1 });
    mockSessionService.getTodaysInsights.mockResolvedValue({ insights: null });
    mockRoutineService.getTodayOccurrences.mockResolvedValue([]);

    let today = RenderToday();
    // Kick off a newer refetch before the slow initial request settles
    const refetchPromise = today.refetch();

    resolveFastTasks([{ _id: "fast", title: "Fresh Data", plannedDate: todayDate, status: "todo" }]);
    await refetchPromise;
    await flushAsyncTurns();
    today = RenderToday();
    expect(today.tasks.today[0].title).toBe("Fresh Data");

    // Slow earlier request resolves late — MUST NOT overwrite "Fresh Data"
    resolveSlowTasks([{ _id: "slow", title: "Stale Data", plannedDate: todayDate, status: "todo" }]);
    await flushAsyncTurns();
    today = RenderToday();
    expect(today.tasks.today).toHaveLength(1);
    expect(today.tasks.today[0].title).toBe("Fresh Data");

    // Also test Planner stale response + unmount guard
    let resolveSlowPlanner;
    let resolveFastPlanner;
    mockPlannerService.getPlanner
      .mockImplementationOnce(() => new Promise((r) => { resolveSlowPlanner = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveFastPlanner = r; }));
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockRoutineService.getRoutines.mockResolvedValue([]);

    let planner = RenderPlanner();
    const plannerRefetch = planner.refetch();
    resolveFastPlanner({ tasks: [{ _id: "p-fast", title: "Fast Planner" }], goals: [], notes: [] });
    await plannerRefetch;
    await flushAsyncTurns();
    planner = RenderPlanner();
    expect(planner.tasks[0].title).toBe("Fast Planner");

    resolveSlowPlanner({ tasks: [{ _id: "p-slow", title: "Slow Planner" }], goals: [], notes: [] });
    await flushAsyncTurns();
    planner = RenderPlanner();
    expect(planner.tasks[0].title).toBe("Fast Planner");

    // Triggering reload after unmount never mutates state
    let resolveUnmounted;
    mockPlannerService.getPlanner.mockImplementationOnce(
      () => new Promise((r) => { resolveUnmounted = r; })
    );
    const pendingAfterUnmount = planner.refetch();
    plannerRunner.unmount();
    resolveUnmounted({ tasks: [{ _id: "after-unmount", title: "Should Be Ignored" }], goals: [], notes: [] });
    await pendingAfterUnmount;
    await flushAsyncTurns();
    planner = RenderPlanner();
    expect(planner.tasks[0].title).toBe("Fast Planner");
  });

  it("10. preserves derived dashboard metrics, archived routine filtering, and activeSession lifecycle", async () => {
    const todayDate = getTodayProductDate();
    mockTaskService.getTasks.mockResolvedValue([
      { _id: "t1", title: "Done task", plannedDate: todayDate, status: "completed", order: 0 },
      { _id: "t2", title: "Next action", plannedDate: todayDate, status: "todo", order: 1 },
    ]);
    mockGoalService.getGoals.mockResolvedValue([{ _id: "g1", title: "Launch" }]);
    mockStreakService.fetchStreak.mockResolvedValue({
      currentStreak: 3,
      focusMinutes: 15,
      dailyTargetMinutes: 30,
    });
    mockSessionService.getTodaysInsights.mockResolvedValue({
      insights: { longest_focus: 900, sessions: 1 },
    });
    mockRoutineService.getTodayOccurrences.mockResolvedValue([
      { id: "occ-active", title: "Active", status: "pending", routineStatus: "active" },
      { id: "occ-arch", title: "Archived", status: "pending", routineStatus: "archived" },
    ]);

    RenderToday();
    await flushAsyncTurns();
    const today = RenderToday();

    expect(today.tasks.today).toHaveLength(2);
    expect(today.tasks.completed).toHaveLength(1);
    expect(today.tasks.nextTask._id).toBe("t2");
    expect(today.progress.progressPercent).toBe(50);
    expect(today.streak.streakDays).toBe(3);
    expect(today.routines.occurrences.map((o) => o.id)).toEqual(["occ-active"]);

    mockPlannerService.getPlanner.mockResolvedValue({ tasks: [], goals: [], notes: [] });
    mockSessionService.getActiveSession
      .mockResolvedValueOnce({ _id: "sess-1", status: "active", title: "Deep Work" })
      .mockResolvedValueOnce(null);
    mockRoutineService.getRoutines.mockResolvedValue([{ _id: "r1", status: "active" }]);

    RenderPlanner();
    await flushAsyncTurns();
    let planner = RenderPlanner();
    expect(planner.activeSession?._id).toBe("sess-1");
    expect(planner.routinesCount).toBe(1);

    await planner.refetch();
    planner = RenderPlanner();
    expect(planner.activeSession).toBeNull();
  });
});
