import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PHASES, EVENTS, EFFECTS } from "../runtime/constants.js";
import { transition, INITIAL_STATE } from "../runtime/focusReducer.js";
import { APP_EVENTS } from "@/config/events";
import { SessionReview } from "../components/review/SessionReview.jsx";

const sessionServiceMock = vi.hoisted(() => ({
  getActiveSession: vi.fn(),
  startSession: vi.fn(),
  updateProgress: vi.fn(),
  checkpointProgress: vi.fn(),
  sessionFeedback: vi.fn(),
  recordTaskOutcome: vi.fn(),
}));

const taskServiceMock = vi.hoisted(() => ({
  getTasks: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
}));

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHookRunner() {
  const instances = new Map();
  let currentId = null;

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  }

  function getInst(id) {
    if (!instances.has(id)) {
      instances.set(id, {
        states: [],
        refs: [],
        memos: [],
        callbacks: [],
        effects: [],
        stateIdx: 0,
        refIdx: 0,
        memoIdx: 0,
        callbackIdx: 0,
        effectIdx: 0,
        renderFn: null,
        lastResult: null,
      });
    }
    return instances.get(id);
  }

  const dirty = new Set();

  const runner = {
    mount(id, renderFn) {
      const inst = getInst(id);
      inst.renderFn = renderFn;
      dirty.add(id);
      return runner.flush();
    },
    rerender(id, renderFn) {
      const inst = getInst(id);
      if (renderFn) inst.renderFn = renderFn;
      dirty.add(id);
      return runner.flush();
    },
    flush() {
      let guard = 0;
      let lastOut = null;
      while (dirty.size > 0 && guard++ < 25) {
        const batch = Array.from(dirty);
        dirty.clear();
        for (const id of batch) {
          const inst = getInst(id);
          inst.stateIdx = 0;
          inst.refIdx = 0;
          inst.memoIdx = 0;
          inst.callbackIdx = 0;
          inst.effectIdx = 0;
          currentId = id;
          try {
            inst.lastResult = inst.renderFn();
            lastOut = inst.lastResult;
          } finally {
            currentId = null;
          }
          for (const eff of inst.effects) {
            if (eff && eff.pending) {
              eff.pending = false;
              if (typeof eff.cleanup === "function") eff.cleanup();
              eff.cleanup = eff.fn();
            }
          }
        }
      }
      return lastOut;
    },
    getLatest(id) {
      return instances.get(id)?.lastResult;
    },
    unmountAll() {
      for (const inst of instances.values()) {
        for (const eff of inst.effects) {
          if (typeof eff?.cleanup === "function") eff.cleanup();
        }
      }
      instances.clear();
      dirty.clear();
    },
    reactHooks: {
      useState(init) {
        const inst = getInst(currentId);
        const idx = inst.stateIdx++;
        if (idx >= inst.states.length) {
          inst.states[idx] = typeof init === "function" ? init() : init;
        }
        const id = currentId;
        const setState = (val) => {
          const next = typeof val === "function" ? val(inst.states[idx]) : val;
          if (!Object.is(next, inst.states[idx])) {
            inst.states[idx] = next;
            dirty.add(id);
          }
        };
        return [inst.states[idx], setState];
      },
      useReducer(reducer, init) {
        const inst = getInst(currentId);
        const idx = inst.stateIdx++;
        if (idx >= inst.states.length) {
          inst.states[idx] = init;
        }
        const id = currentId;
        const dispatch = (action) => {
          const next = reducer(inst.states[idx], action);
          if (!Object.is(next, inst.states[idx])) {
            inst.states[idx] = next;
            dirty.add(id);
          }
        };
        return [inst.states[idx], dispatch];
      },
      useRef(init) {
        const inst = getInst(currentId);
        const idx = inst.refIdx++;
        if (idx >= inst.refs.length) {
          inst.refs[idx] = { current: init };
        }
        return inst.refs[idx];
      },
      useMemo(fn, deps) {
        const inst = getInst(currentId);
        const idx = inst.memoIdx++;
        const prev = inst.memos[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          inst.memos[idx] = { val: fn(), deps };
        }
        return inst.memos[idx].val;
      },
      useCallback(fn, deps) {
        const inst = getInst(currentId);
        const idx = inst.callbackIdx++;
        const prev = inst.callbacks[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          inst.callbacks[idx] = { fn, deps };
        }
        return inst.callbacks[idx].fn;
      },
      useEffect(fn, deps) {
        const inst = getInst(currentId);
        const idx = inst.effectIdx++;
        const prev = inst.effects[idx];
        if (!prev || deps === undefined || depsChanged(prev.deps, deps)) {
          inst.effects[idx] = {
            fn,
            deps,
            pending: true,
            cleanup: prev?.cleanup,
          };
        }
      },
    },
  };
  return runner;
}

const activeRunnerRef = { current: null };

vi.mock("react", async () => {
  const actual = await vi.importActual("react");
  return {
    ...actual,
    default: actual,
    useState: (...a) =>
      activeRunnerRef.current
        ? activeRunnerRef.current.reactHooks.useState(...a)
        : actual.useState(...a),
    useReducer: (...a) =>
      activeRunnerRef.current
        ? activeRunnerRef.current.reactHooks.useReducer(...a)
        : actual.useReducer(...a),
    useRef: (...a) =>
      activeRunnerRef.current
        ? activeRunnerRef.current.reactHooks.useRef(...a)
        : actual.useRef(...a),
    useMemo: (...a) =>
      activeRunnerRef.current
        ? activeRunnerRef.current.reactHooks.useMemo(...a)
        : actual.useMemo(...a),
    useCallback: (...a) =>
      activeRunnerRef.current
        ? activeRunnerRef.current.reactHooks.useCallback(...a)
        : actual.useCallback(...a),
    useEffect: (...a) =>
      activeRunnerRef.current
        ? activeRunnerRef.current.reactHooks.useEffect(...a)
        : actual.useEffect(...a),
    useContext: (...a) =>
      activeRunnerRef.current
        ? { user: { id: "user-1" } }
        : actual.useContext(...a),
  };
});

vi.mock("../../../../services/sessionService.js", () => ({
  default: sessionServiceMock,
}));

vi.mock("@services/sessionService.js", () => ({
  default: sessionServiceMock,
}));

vi.mock("@services/taskService.js", () => ({
  default: taskServiceMock,
}));

vi.mock("react-hot-toast", () => ({
  default: toastMock,
}));

vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));

vi.mock("../hooks/useFocusSettings.js", () => ({
  useFocusSettings: () => ({
    settings: {
      focusDuration: 1500,
      breakDuration: 300,
      breaksNumber: 4,
      autoStartBreaks: true,
      skipBreaks: false,
      confirmReset: true,
      isSoundEnabled: false,
      soundOnTransition: false,
    },
    setSetting: vi.fn(),
    saveSettingsToBackend: vi.fn(async () => ({ success: true })),
    resetSettings: vi.fn(async () => ({ success: true })),
  }),
}));

describe("Athena Focus F1-B — Tasks Hydration/Creation, Review Retry & Cross-Route Context", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T10:00:00.000Z"));

    sessionServiceMock.getActiveSession.mockReset();
    sessionServiceMock.getActiveSession.mockResolvedValue(null);
    sessionServiceMock.startSession.mockReset();
    sessionServiceMock.startSession.mockResolvedValue({ success: true });
    sessionServiceMock.updateProgress.mockReset();
    sessionServiceMock.updateProgress.mockResolvedValue({ success: true });
    sessionServiceMock.checkpointProgress.mockReset();
    sessionServiceMock.checkpointProgress.mockResolvedValue({ success: true });
    sessionServiceMock.sessionFeedback.mockReset();
    sessionServiceMock.sessionFeedback.mockResolvedValue({ success: true });

    taskServiceMock.getTasks.mockReset();
    taskServiceMock.getTasks.mockResolvedValue({ data: [] });
    taskServiceMock.createTask.mockReset();
    taskServiceMock.updateTask.mockReset();
    taskServiceMock.updateTask.mockResolvedValue({ success: true });
    taskServiceMock.deleteTask.mockReset();
    taskServiceMock.deleteTask.mockResolvedValue({ success: true });

    toastMock.success.mockReset();
    toastMock.error.mockReset();

    const storageMap = new Map();
    globalThis.localStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => storageMap.set(k, String(v)),
      removeItem: (k) => storageMap.delete(k),
      clear: () => storageMap.clear(),
    };

    const listeners = new Map();
    globalThis.window = {
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
      },
      removeEventListener: (ev, fn) => listeners.get(ev)?.delete(fn),
      dispatchEvent: (ev) => {
        const type = typeof ev === "string" ? ev : ev.type;
        listeners.get(type)?.forEach((fn) => fn(ev));
      },
    };
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    };
    globalThis.document = {
      visibilityState: "visible",
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
      },
      removeEventListener: (ev, fn) => listeners.get(ev)?.delete(fn),
      dispatchEvent: (ev) => {
        const type = typeof ev === "string" ? ev : ev.type;
        listeners.get(type)?.forEach((fn) => fn(ev));
      },
    };
  });

  afterEach(() => {
    activeRunnerRef.current?.unmountAll();
    activeRunnerRef.current = null;
    vi.useRealTimers();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.localStorage;
    delete globalThis.CustomEvent;
  });

  describe("1. Task creation race (useFocusTasks)", () => {
    it("preserves concurrent additions across out-of-order resolves, prevents duplicates, and rolls back failed creates", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      const { useFocusTasks } = await import("../hooks/useFocusTasks.js");

      taskServiceMock.getTasks.mockResolvedValue({
        data: [{ id: "existing-1", title: "Existing Task", status: "todo" }],
      });

      const dAlpha = deferred();
      const dBeta = deferred();
      const dGamma = deferred();
      taskServiceMock.createTask.mockImplementation(({ title }) => {
        if (title === "Alpha") return dAlpha.promise;
        if (title === "Beta") return dBeta.promise;
        return dGamma.promise;
      });

      const runner = createHookRunner();
      activeRunnerRef.current = runner;
      runner.mount("tasks-race", () => {
        const runtime = useFocusRuntime({ context: {}, userId: "user-1" });
        const tasks = useFocusTasks({ runtime });
        return { runtime, tasks };
      });
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      // Start session so useFocusTasks hydrates existing-1
      runner.getLatest("tasks-race").runtime.commands.start([
        { type: "focus", totalDuration: 1500, startedAt: null, completedAt: null, elapsedAtPause: 0, duration: 0 },
      ]);
      runner.flush();
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      expect(runner.getLatest("tasks-race").tasks.todos.map((t) => t.id)).toEqual(["existing-1"]);

      // Fire 3 concurrent additions: Alpha (succeeds 2nd), Beta (succeeds 1st), Gamma (fails)
      const pAlpha = runner.getLatest("tasks-race").tasks.onAddTodo("Alpha");
      const pBeta = runner.getLatest("tasks-race").tasks.onAddTodo("Beta");
      const pGamma = runner.getLatest("tasks-race").tasks.onAddTodo("Gamma");
      runner.flush();

      // All 3 optimistic items present alongside existing-1
      expect(runner.getLatest("tasks-race").tasks.todos.map((t) => t.title)).toEqual([
        "Existing Task",
        "Alpha",
        "Beta",
        "Gamma",
      ]);

      // Resolve Beta FIRST (out of order)
      dBeta.resolve({ id: "db-beta", title: "Beta", status: "todo" });
      await pBeta;
      runner.flush();
      expect(runner.getLatest("tasks-race").tasks.todos.map((t) => ({ id: t.id, title: t.title }))).toEqual([
        { id: "existing-1", title: "Existing Task" },
        expect.objectContaining({ title: "Alpha" }),
        { id: "db-beta", title: "Beta" },
        expect.objectContaining({ title: "Gamma" }),
      ]);

      // Reject Gamma
      dGamma.reject(new Error("Create failed"));
      await pGamma;
      runner.flush();
      expect(runner.getLatest("tasks-race").tasks.taskError).toBe("Create failed");
      expect(runner.getLatest("tasks-race").tasks.todos.map((t) => t.title)).toEqual([
        "Existing Task",
        "Alpha",
        "Beta",
      ]);

      // Finally resolve Alpha
      dAlpha.resolve({ id: "db-alpha", title: "Alpha", status: "todo" });
      await pAlpha;
      runner.flush();
      expect(runner.getLatest("tasks-race").tasks.todos.map((t) => ({ id: t.id, title: t.title }))).toEqual([
        { id: "existing-1", title: "Existing Task" },
        { id: "db-alpha", title: "Alpha" },
        { id: "db-beta", title: "Beta" },
      ]);
      // Notes choices include both persisted tasks without duplicates
      expect(runner.getLatest("tasks-race").tasks.allTasks.map((t) => t.id)).toEqual([
        "db-alpha",
        "db-beta",
        "existing-1",
      ]);

      // Duplicate ID prevention in todos: if server returns existing-1, optimistic temp is removed without duplicating
      taskServiceMock.createTask.mockResolvedValueOnce({
        id: "existing-1",
        title: "Existing Task",
        status: "todo",
      });
      await runner.getLatest("tasks-race").tasks.onAddTodo("Existing Task");
      runner.flush();
      expect(
        runner.getLatest("tasks-race").tasks.todos.filter((t) => t.id === "existing-1")
      ).toHaveLength(1);

      // Update title failure rolls back both todos and allTasks
      taskServiceMock.updateTask.mockRejectedValueOnce(new Error("Title update failed"));
      await runner.getLatest("tasks-race").tasks.onUpdateTodoTitle("db-alpha", "Renamed Alpha");
      runner.flush();
      expect(runner.getLatest("tasks-race").tasks.todos.find((t) => t.id === "db-alpha")?.title).toBe("Alpha");
      expect(runner.getLatest("tasks-race").tasks.allTasks.find((t) => t.id === "db-alpha")?.title).toBe("Alpha");
      expect(runner.getLatest("tasks-race").tasks.taskError).toBe("Title update failed");

      // Delete failure rolls back at original index in todos and restores allTasks
      taskServiceMock.deleteTask.mockRejectedValueOnce(new Error("Delete failed"));
      await runner.getLatest("tasks-race").tasks.onDeleteTodo("db-alpha");
      runner.flush();
      expect(runner.getLatest("tasks-race").tasks.todos.map((t) => t.id)).toEqual([
        "existing-1",
        "db-alpha",
        "db-beta",
      ]);
      expect(runner.getLatest("tasks-race").tasks.allTasks.map((t) => t.id)).toEqual([
        "db-alpha",
        "db-beta",
        "existing-1",
      ]);
      expect(runner.getLatest("tasks-race").tasks.taskError).toBe("Delete failed");

      // Delete success removes only the deleted task from todos AND preserves remaining allTasks
      taskServiceMock.deleteTask.mockResolvedValueOnce({ success: true });
      await runner.getLatest("tasks-race").tasks.onDeleteTodo("db-alpha");
      runner.flush();
      expect(runner.getLatest("tasks-race").tasks.todos.map((t) => t.id)).toEqual([
        "existing-1",
        "db-beta",
      ]);
      expect(runner.getLatest("tasks-race").tasks.allTasks.map((t) => t.id)).toEqual([
        "db-beta",
        "existing-1",
      ]);
    });
  });

  describe("2 & 3. Recovered session hydration & authoritative task persistence", () => {
    it("ignores hardcoded recovered 'Completed' todos, hydrates real task statuses + allTasks, handles missing tasks, and drops dead PATCH_TODOS", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      const { useFocusTasks } = await import("../hooks/useFocusTasks.js");

      // Backend returns hardcoded status: "Completed" on session.todos (legacy hydration behavior)
      const activeRecoveredSession = {
        sessionId: "sess-rec-tasks",
        status: "active",
        title: "Build Feature",
        plannedDuration: 1500,
        taskIds: ["t-1", "t-2", "t-deleted"],
        tasks: [
          { taskId: "t-1", snapshotTitle: "Draft API", snapshotPriority: "high" },
          { taskId: "t-2", snapshotTitle: "Write Tests", snapshotPriority: "medium" },
          { taskId: "t-deleted", snapshotTitle: "Removed Task", snapshotPriority: "low" },
        ],
        todos: [
          { id: "t-1", taskId: "t-1", title: "Draft API", status: "Completed" },
          { id: "t-2", taskId: "t-2", title: "Write Tests", status: "Completed" },
          { id: "t-deleted", taskId: "t-deleted", title: "Removed Task", status: "Completed" },
        ],
        sessionSegments: [
          {
            type: "focus",
            totalDuration: 1500,
            duration: 300,
            startedAt: "2026-12-17T09:55:00.000Z",
            completedAt: null,
          },
        ],
      };

      // Authoritative task statuses live in /api/task
      taskServiceMock.getTasks.mockResolvedValue({
        data: [
          { id: "t-1", title: "Draft API", status: "todo", priority: "high" },
          { id: "t-2", title: "Write Tests", status: "in-progress", priority: "medium" },
          { id: "t-other", title: "Unlinked Note Target", status: "todo", priority: "low" },
        ],
      });

      // Reducer itself must not inject hardcoded "Completed" statuses
      const reduced = transition(INITIAL_STATE, {
        type: EVENTS.SESSION_LOADED,
        payload: { session: activeRecoveredSession, recoveredAtMs: Date.parse("2026-12-17T10:00:00.000Z") },
      });
      expect(reduced.state.todos).toEqual([]);
      expect(reduced.state.recoveredTaskSnapshots).toHaveLength(3);

      // Zero PATCH_TODOS dead effects
      const setTodosEffect = transition(reduced.state, {
        type: EVENTS.SET_TODOS,
        payload: { todos: [{ id: "t-1", title: "Draft API", status: "In Progress" }] },
      });
      expect(setTodosEffect.effects).toEqual([]);

      // Full hook hydration on recovery
      sessionServiceMock.getActiveSession.mockResolvedValue(activeRecoveredSession);
      const runner = createHookRunner();
      activeRunnerRef.current = runner;
      runner.mount("rec-tasks", () => {
        const runtime = useFocusRuntime({ context: { resume: true }, userId: "user-1" });
        const tasks = useFocusTasks({ runtime });
        return { runtime, tasks };
      });
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      const loaded = runner.getLatest("rec-tasks");
      expect(loaded.runtime.phase).toBe(PHASES.PAUSED);
      // Authoritative task statuses (NOT hardcoded "Completed") + neutral unavailable fallback
      expect(loaded.tasks.todos).toEqual([
        expect.objectContaining({ id: "t-1", title: "Draft API", status: "Not Started" }),
        expect.objectContaining({ id: "t-2", title: "Write Tests", status: "In Progress" }),
        expect.objectContaining({
          id: "t-deleted",
          title: "Removed Task",
          status: "Not Started",
          unavailable: true,
        }),
      ]);
      // Focus Notes task choices restored
      expect(loaded.tasks.allTasks.map((t) => t.id)).toEqual(["t-1", "t-2", "t-other"]);

      // Toggling status persists via taskService without sending dead { todos } session PATCHes
      await loaded.tasks.onUpdateTodoStatus("t-1", "Completed");
      runner.flush();
      expect(taskServiceMock.updateTask).toHaveBeenCalledWith("t-1", { status: "completed" });
      expect(sessionServiceMock.updateProgress).not.toHaveBeenCalledWith(
        expect.objectContaining({ todos: expect.anything() })
      );

      // Failed status update rolls back cleanly
      taskServiceMock.updateTask.mockRejectedValueOnce(new Error("Status update blocked"));
      await runner.getLatest("rec-tasks").tasks.onUpdateTodoStatus("t-2", "Completed");
      runner.flush();
      expect(runner.getLatest("rec-tasks").tasks.todos.find((t) => t.id === "t-2")?.status).toBe(
        "In Progress"
      );
      expect(runner.getLatest("rec-tasks").tasks.taskError).toBe("Status update blocked");
      runner.unmountAll();
    });

    it("drops stale hydration responses across session switches and restores persisted task state across reload", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      const { useFocusTasks } = await import("../hooks/useFocusTasks.js");

      // Reload persistence: Quick Focus task created + mutated before reload is restored via /api/task
      const persistedTasksDb = [
        { id: "q-1", title: "Write Migration", status: "todo", priority: "medium" },
      ];
      taskServiceMock.getTasks.mockImplementation(async () => ({
        data: persistedTasksDb.map((t) => ({ ...t })),
      }));
      taskServiceMock.createTask.mockImplementation(async ({ title }) => {
        const created = { id: "q-2", title, status: "todo", priority: "medium" };
        persistedTasksDb.push(created);
        return created;
      });
      taskServiceMock.updateTask.mockImplementation(async (id, patch) => {
        const found = persistedTasksDb.find((t) => t.id === id);
        if (found && patch.status) found.status = patch.status;
        if (found && patch.title) found.title = patch.title;
        return { success: true };
      });

      sessionServiceMock.getActiveSession.mockResolvedValue({
        sessionId: "quick-sess-1",
        status: "active",
        sessionType: "quick",
        taskIds: [],
        todos: [],
        sessionSegments: [
          { type: "focus", totalDuration: 1500, duration: 100, startedAt: "2026-12-17T09:58:00.000Z", completedAt: null },
        ],
      });

      const r1 = createHookRunner();
      activeRunnerRef.current = r1;
      r1.mount("quick-1", () => {
        const runtime = useFocusRuntime({ context: { resume: true }, userId: "user-1" });
        const tasks = useFocusTasks({ runtime });
        return { runtime, tasks };
      });
      await Promise.resolve();
      await Promise.resolve();
      r1.flush();
      await Promise.resolve();
      await Promise.resolve();
      r1.flush();

      await r1.getLatest("quick-1").tasks.onAddTodo("Verify Queries");
      await r1.getLatest("quick-1").tasks.onUpdateTodoStatus("q-1", "In Progress");
      r1.unmountAll();

      // Simulate reload: fresh mount restores q-1 (In Progress) + q-2 (Not Started) via /api/task
      const r2 = createHookRunner();
      activeRunnerRef.current = r2;
      r2.mount("quick-2", () => {
        const runtime = useFocusRuntime({ context: { resume: true }, userId: "user-1" });
        const tasks = useFocusTasks({ runtime });
        return { runtime, tasks };
      });
      await Promise.resolve();
      await Promise.resolve();
      r2.flush();
      await Promise.resolve();
      await Promise.resolve();
      r2.flush();

      expect(r2.getLatest("quick-2").tasks.todos).toEqual([
        expect.objectContaining({ id: "q-1", title: "Write Migration", status: "In Progress" }),
        expect.objectContaining({ id: "q-2", title: "Verify Queries", status: "Not Started" }),
      ]);
      r2.unmountAll();

      // Stale hydration guard: Session 1 slow getTasks resolves AFTER Session 2 fast getTasks
      const slowHydrate1 = deferred();
      const fastHydrate2 = deferred();
      taskServiceMock.getTasks
        .mockImplementationOnce(() => slowHydrate1.promise)
        .mockImplementationOnce(() => fastHydrate2.promise);
      sessionServiceMock.getActiveSession.mockResolvedValue(null);

      const rStale = createHookRunner();
      activeRunnerRef.current = rStale;
      rStale.mount("stale-hydrate", () => {
        const runtime = useFocusRuntime({ context: null, userId: "user-1" });
        const tasks = useFocusTasks({ runtime });
        return { runtime, tasks };
      });
      await Promise.resolve();
      rStale.flush();

      // Session 1 starts (taskIds: ["s1"]) -> triggers slowHydrate1
      rStale.getLatest("stale-hydrate").runtime.commands.syncNavigationContext({
        source: "today",
        title: "Session One",
        taskIds: ["s1"],
        plannedDuration: 1500,
      });
      rStale.flush();
      await Promise.resolve();
      rStale.flush();

      // Switch cleanly to Session 2 (reset -> start Session Two with taskIds: ["s2"]) -> triggers fastHydrate2
      rStale.getLatest("stale-hydrate").runtime.commands.reset();
      rStale.flush();
      rStale.getLatest("stale-hydrate").runtime.commands.syncNavigationContext({
        source: "today",
        title: "Session Two",
        taskIds: ["s2"],
        plannedDuration: 1500,
      });
      rStale.flush();
      await Promise.resolve();
      rStale.flush();

      fastHydrate2.resolve({
        data: [{ id: "s2", title: "Session Two Task", status: "in-progress" }],
      });
      await Promise.resolve();
      await Promise.resolve();
      rStale.flush();

      expect(rStale.getLatest("stale-hydrate").tasks.todos).toEqual([
        expect.objectContaining({ id: "s2", title: "Session Two Task", status: "In Progress" }),
      ]);

      // Late Session 1 hydration resolves -> ignored cleanly without overwriting Session 2
      slowHydrate1.resolve({
        data: [{ id: "s1", title: "Stale Session One Task", status: "todo" }],
      });
      await Promise.resolve();
      await Promise.resolve();
      rStale.flush();

      expect(rStale.getLatest("stale-hydrate").tasks.todos).toEqual([
        expect.objectContaining({ id: "s2", title: "Session Two Task", status: "In Progress" }),
      ]);
      expect(rStale.getLatest("stale-hydrate").tasks.allTasks.map((t) => t.id)).toEqual(["s2"]);
    });
  });

  describe("4. Session review persistence (FocusContext + SessionReview)", () => {
    it("preserves review inputs on failure, prevents duplicate submissions, succeeds on retry, and handles unmount safely", async () => {
      const { FocusProvider, useFocus } = await import("../contexts/FocusContext.jsx");
      const feedbackDeferred = deferred();
      sessionServiceMock.sessionFeedback
        .mockRejectedValueOnce(new Error("Feedback API unavailable"))
        .mockImplementationOnce(() => feedbackDeferred.promise);

      const eventsDispatched = [];
      const origDispatch = globalThis.window.dispatchEvent;
      globalThis.window.dispatchEvent = (ev) => {
        eventsDispatched.push(ev.type);
        origDispatch(ev);
      };

      const runner = createHookRunner();
      activeRunnerRef.current = runner;
      let latestCtx = null;

      function CaptureChild() {
        latestCtx = useFocus();
        return null;
      }

      function renderTree() {
        const providerEl = FocusProvider({ children: null, initialContext: {} });
        // Render hook tree directly through FocusProvider by testing its context value
        return providerEl;
      }
      // Execute FocusProvider body directly inside runner to inspect real context methods
      runner.mount("ctx", () => {
        const tree = FocusProvider({ children: null, initialContext: {} });
        // Value is passed as props.children.props.value -> FocusContext.Provider is inner child
        const actionsEl = tree;
        const focusEl = actionsEl.props.children;
        latestCtx = focusEl.props.value;
        return latestCtx;
      });
      await Promise.resolve();
      runner.flush();

      // Suppress unused import lint warning cleanly while verifying SessionReview UI error state
      expect(typeof CaptureChild).toBe("function");
      expect(typeof renderTree).toBe("function");

      // Load a completed/reviewable session into state
      latestCtx.runtime.commands.start([
        { type: "focus", totalDuration: 1500, startedAt: null, completedAt: null, elapsedAtPause: 0, duration: 0 },
      ]);
      runner.flush();
      await Promise.resolve();
      runner.flush();

      await vi.advanceTimersByTimeAsync(1500 * 1000);
      runner.flush();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      runner.flush();

      expect(runner.getLatest("ctx").runtime.phase).toBe(PHASES.COMPLETED);

      // Populate reflection fields
      runner.getLatest("ctx").updateReview("mood", 4);
      runner.getLatest("ctx").updateReview("focus", 5);
      runner.getLatest("ctx").updateReview("distractions", "Messages");
      runner.getLatest("ctx").updateReview("taskOutcome", "completed");
      runner.flush();

      // 1) Failed save preserves inputs, keeps session COMPLETED, sets reviewError, emits zero APP_EVENTS
      const failResult = await runner.getLatest("ctx").submitSessionReview();
      runner.flush();
      expect(failResult.success).toBe(false);
      expect(runner.getLatest("ctx").reviewError).toBe("Feedback API unavailable");
      expect(runner.getLatest("ctx").sessionReview).toEqual(
        expect.objectContaining({ mood: 4, focus: 5, distractions: "Messages", taskOutcome: "completed" })
      );
      expect(runner.getLatest("ctx").runtime.phase).toBe(PHASES.COMPLETED);
      expect(eventsDispatched).toEqual([]);

      // SessionReview UI displays alert & Retry Save
      const errorHtml = renderToStaticMarkup(
        <SessionReview
          reviewData={runner.getLatest("ctx").sessionReview}
          reviewError={runner.getLatest("ctx").reviewError}
          onUpdate={vi.fn()}
          onDistractionToggle={vi.fn()}
          onNewSession={vi.fn()}
        />
      );
      expect(errorHtml).toContain('role="alert"');
      expect(errorHtml).toContain("Feedback API unavailable");
      expect(errorHtml).toContain("Retry Save");

      // 2) Duplicate submission while in-flight executes API only once
      const retryPromise1 = runner.getLatest("ctx").submitSessionReview();
      const retryPromise2 = runner.getLatest("ctx").submitSessionReview();
      const dupRes = await retryPromise2;
      expect(dupRes).toEqual({ success: false, duplicate: true });
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
      expect(sessionServiceMock.sessionFeedback).toHaveBeenCalledTimes(2);

      feedbackDeferred.resolve({ success: true });
      const okRes = await retryPromise1;
      runner.flush();
      expect(okRes).toEqual({ success: true });
      expect(eventsDispatched).toEqual([APP_EVENTS.TASKS_CHANGED, APP_EVENTS.ROUTINES_CHANGED]);
      expect(runner.getLatest("ctx").runtime.phase).toBe(PHASES.IDLE);
      expect(runner.getLatest("ctx").reviewError).toBeNull();
      expect(runner.getLatest("ctx").sessionReview.mood).toBeNull();

      // 3) Unmount mid-flight resolves cleanly without throwing
      const unmountDeferred = deferred();
      sessionServiceMock.sessionFeedback.mockImplementationOnce(() => unmountDeferred.promise);
      runner.getLatest("ctx").runtime.commands.start([
        { type: "focus", totalDuration: 60, startedAt: null, completedAt: null, elapsedAtPause: 0, duration: 0 },
      ]);
      runner.flush();
      await Promise.resolve();
      runner.flush();
      await vi.advanceTimersByTimeAsync(60 * 1000);
      runner.flush();
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
      runner.flush();
      runner.getLatest("ctx").updateReview("mood", 5);
      runner.getLatest("ctx").updateReview("focus", 5);
      runner.flush();

      const inFlightSubmit = runner.getLatest("ctx").submitSessionReview();
      runner.unmountAll();
      unmountDeferred.resolve({ success: true });
      await expect(inFlightSubmit).resolves.toEqual({ success: true });
    });
  });

  describe("5. Cross-route session context & async safety", () => {
    it("resolves { resume: true } against boot prompt, enriches prompt with incoming task, prompts over in-memory paused sessions, and drops stale fetches", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");

      // Case A: App boots on /dashboard while DB has active session -> prompt appears -> nav to /focus with { resume: true }
      sessionServiceMock.getActiveSession.mockResolvedValue({
        sessionId: "sess-db-1",
        status: "active",
        title: "Existing DB Work",
        plannedDuration: 1500,
        sessionSegments: [
          { type: "focus", totalDuration: 1500, duration: 240, startedAt: "2026-12-17T09:56:00.000Z", completedAt: null },
        ],
      });

      const rA = createHookRunner();
      activeRunnerRef.current = rA;
      rA.mount("nav-a", () => useFocusRuntime({ context: null, userId: "user-1" }));
      await Promise.resolve();
      await Promise.resolve();
      rA.flush();

      expect(rA.getLatest("nav-a").pendingSessionPrompt?.session?.sessionId).toBe("sess-db-1");

      // User navigates from Planner Resume button -> syncNavigationContext({ resume: true }) immediately resumes without modal
      rA.getLatest("nav-a").commands.syncNavigationContext({ resume: true });
      rA.flush();
      expect(rA.getLatest("nav-a").pendingSessionPrompt).toBeNull();
      expect(rA.getLatest("nav-a").phase).toBe(PHASES.PAUSED);
      expect(rA.getLatest("nav-a").sessionId).toBe("sess-db-1");
      rA.unmountAll();

      // Case B: Prompt pending from boot -> user clicks Task B -> prompt updates with Task B & "new" boots Task B
      const rB = createHookRunner();
      activeRunnerRef.current = rB;
      rB.mount("nav-b", () => useFocusRuntime({ context: null, userId: "user-1" }));
      await Promise.resolve();
      await Promise.resolve();
      rB.flush();

      rB.getLatest("nav-b").commands.syncNavigationContext({
        source: "today",
        title: "Task B",
        taskIds: ["task-b"],
        plannedDuration: 2700,
      });
      rB.flush();
      expect(rB.getLatest("nav-b").pendingSessionPrompt?.incomingContext?.title).toBe("Task B");

      rB.getLatest("nav-b").commands.resolveSessionPrompt("new");
      rB.flush();
      await Promise.resolve();
      rB.flush();
      expect(rB.getLatest("nav-b").sessionTitle).toBe("Task B");
      expect(rB.getLatest("nav-b").plannedDuration).toBeUndefined();
      expect(rB.getLatest("nav-b").state.plannedDuration).toBe(2700);
      rB.unmountAll();

      // Case C: In-memory paused session ("Task A") -> clicking "Task B" prompts explicitly instead of silently ignoring
      sessionServiceMock.getActiveSession.mockResolvedValue(null);
      const rC = createHookRunner();
      activeRunnerRef.current = rC;
      rC.mount("nav-c", () => useFocusRuntime({ context: null, userId: "user-1" }));
      await Promise.resolve();
      rC.flush();

      rC.getLatest("nav-c").commands.syncNavigationContext({
        source: "today",
        title: "Task A",
        taskIds: ["task-a"],
        plannedDuration: 1500,
      });
      rC.flush();
      await Promise.resolve();
      rC.flush();

      expect(rC.getLatest("nav-c").phase).toBe(PHASES.RUNNING);
      rC.getLatest("nav-c").commands.pause();
      rC.flush();
      expect(rC.getLatest("nav-c").phase).toBe(PHASES.PAUSED);

      // Selecting same Task A again keeps it paused with no prompt
      rC.getLatest("nav-c").commands.syncNavigationContext({
        source: "today",
        title: "Task A",
        taskIds: ["task-a"],
      });
      rC.flush();
      expect(rC.getLatest("nav-c").pendingSessionPrompt).toBeNull();

      // Selecting Task B creates an explicit in-memory conflict prompt
      rC.getLatest("nav-c").commands.syncNavigationContext({
        source: "planner",
        title: "Task B",
        taskIds: ["task-b"],
        plannedDuration: 1800,
      });
      rC.flush();
      expect(rC.getLatest("nav-c").pendingSessionPrompt?.isInMemoryConflict).toBe(true);
      expect(rC.getLatest("nav-c").pendingSessionPrompt?.incomingContext?.title).toBe("Task B");

      // Choosing Continue keeps Task A paused untouched
      rC.getLatest("nav-c").commands.resolveSessionPrompt("resume");
      rC.flush();
      expect(rC.getLatest("nav-c").pendingSessionPrompt).toBeNull();
      expect(rC.getLatest("nav-c").sessionTitle).toBe("Task A");
      expect(rC.getLatest("nav-c").phase).toBe(PHASES.PAUSED);

      // Re-selecting Task B & choosing Start New abandons Task A cleanly and initializes Task B (once)
      const startCallsBefore = sessionServiceMock.startSession.mock.calls.length;
      rC.getLatest("nav-c").commands.syncNavigationContext({
        source: "planner",
        title: "Task B",
        taskIds: ["task-b"],
        plannedDuration: 1800,
      });
      rC.flush();
      expect(rC.getLatest("nav-c").pendingSessionPrompt?.isInMemoryConflict).toBe(true);

      rC.getLatest("nav-c").commands.resolveSessionPrompt("new");
      rC.flush();
      await Promise.resolve();
      await Promise.resolve();
      rC.flush();

      expect(sessionServiceMock.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ status: "abandoned" })
      );
      expect(sessionServiceMock.startSession).toHaveBeenCalledTimes(startCallsBefore + 1);
      expect(rC.getLatest("nav-c").sessionTitle).toBe("Task B");
      expect(rC.getLatest("nav-c").phase).toBe(PHASES.RUNNING);

      // Route revisits with null context or duplicate sync calls do not re-fetch or re-initialize
      const fetchCallsBefore = sessionServiceMock.getActiveSession.mock.calls.length;
      rC.getLatest("nav-c").commands.syncNavigationContext(null);
      rC.getLatest("nav-c").commands.syncNavigationContext({
        source: "planner",
        title: "Task B",
        taskIds: ["task-b"],
      });
      rC.flush();
      expect(sessionServiceMock.getActiveSession).toHaveBeenCalledTimes(fetchCallsBefore);
      expect(sessionServiceMock.startSession).toHaveBeenCalledTimes(startCallsBefore + 1);
      rC.unmountAll();

      // Case D: Stale FETCH_ACTIVE_SESSION resolving AFTER user starts a session in memory (or after unmount) is ignored
      const slowRunningFetch = deferred();
      sessionServiceMock.getActiveSession.mockImplementationOnce(() => slowRunningFetch.promise);
      const rStaleInFlight = createHookRunner();
      activeRunnerRef.current = rStaleInFlight;
      rStaleInFlight.mount("nav-stale-live", () => useFocusRuntime({ context: null, userId: "user-1" }));
      expect(rStaleInFlight.getLatest("nav-stale-live").phase).toBe(PHASES.LOADING);

      // Transition runtime out of LOADING into active RUNNING before slow fetch completes
      rStaleInFlight.getLatest("nav-stale-live").dispatch({ type: EVENTS.LOAD_FAILED });
      rStaleInFlight.flush();
      rStaleInFlight.getLatest("nav-stale-live").commands.start([
        { type: "focus", totalDuration: 1500, startedAt: null, completedAt: null, elapsedAtPause: 0, duration: 0 },
      ]);
      rStaleInFlight.flush();
      await Promise.resolve();
      rStaleInFlight.flush();
      expect(rStaleInFlight.getLatest("nav-stale-live").phase).toBe(PHASES.RUNNING);

      slowRunningFetch.resolve({
        sessionId: "stale-old-db-session",
        title: "Old DB Work",
        status: "active",
        sessionSegments: [{ type: "focus", totalDuration: 1500, duration: 300, completedAt: null }],
      });
      await Promise.resolve();
      await Promise.resolve();
      rStaleInFlight.flush();
      expect(rStaleInFlight.getLatest("nav-stale-live").pendingSessionPrompt).toBeNull();
      expect(rStaleInFlight.getLatest("nav-stale-live").phase).toBe(PHASES.RUNNING);
      expect(rStaleInFlight.getLatest("nav-stale-live").sessionId).not.toBe("stale-old-db-session");
      rStaleInFlight.unmountAll();

      // Unmount before slow fetch resolves also drops cleanly
      const slowFetch = deferred();
      sessionServiceMock.getActiveSession.mockImplementationOnce(() => slowFetch.promise);
      const rD = createHookRunner();
      activeRunnerRef.current = rD;
      rD.mount("nav-d", () => useFocusRuntime({ context: null, userId: "user-1" }));
      expect(rD.getLatest("nav-d").phase).toBe(PHASES.LOADING);
      rD.unmountAll();

      slowFetch.resolve({
        sessionId: "stale-after-unmount",
        status: "active",
        sessionSegments: [{ type: "focus", totalDuration: 1500, duration: 0, completedAt: null }],
      });
      await Promise.resolve();
      // No prompt or dispatch error on unmounted instance
    });
  });
});
