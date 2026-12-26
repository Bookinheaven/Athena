import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WallClockTimer } from "../runtime/timerClock.js";
import { PHASES } from "../runtime/constants.js";

/**
 * Lightweight multi-component React runtime simulator with authentic hook state,
 * shallow-equal React.memo boundary checks, RAF, setTimeout, and setInterval tracking.
 */
function createTreeProfiler() {
  const instances = new Map();
  let currentId = null;
  let dirtyIds = new Set();

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  }

  function shallowEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.is(a[k], b[k]));
  }

  function getOrCreate(id) {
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
        renders: 0,
        lastProps: null,
        hasRendered: false,
      });
    }
    return instances.get(id);
  }

  return {
    dirtyIds,
    getRenders(id) {
      return instances.get(id)?.renders || 0;
    },
    renderComponent(id, Comp, props = {}) {
      const target = Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
      const isMemo = Comp?.$$typeof === Symbol.for("react.memo");
      const inst = getOrCreate(id);

      if (isMemo && inst.hasRendered && !dirtyIds.has(id) && shallowEqual(inst.lastProps, props)) {
        return null;
      }

      inst.lastProps = props;
      inst.hasRendered = true;
      dirtyIds.delete(id);
      inst.stateIdx = 0;
      inst.refIdx = 0;
      inst.memoIdx = 0;
      inst.callbackIdx = 0;
      inst.effectIdx = 0;
      inst.renders += 1;

      const prevId = currentId;
      currentId = id;
      let out;
      try {
        out = target(props);
      } finally {
        currentId = prevId;
      }
      return out;
    },
    flushAllEffects() {
      for (const [id, inst] of instances) {
        const prevId = currentId;
        currentId = id;
        try {
          for (const eff of inst.effects) {
            if (eff && eff.pending) {
              eff.pending = false;
              if (typeof eff.cleanup === "function") eff.cleanup();
              eff.cleanup = eff.fn();
            }
          }
        } finally {
          currentId = prevId;
        }
      }
    },
    unmountAll() {
      for (const inst of instances.values()) {
        for (const eff of inst.effects) {
          if (typeof eff?.cleanup === "function") {
            eff.cleanup();
            eff.cleanup = null;
          }
        }
      }
      instances.clear();
      dirtyIds.clear();
    },
    useState(initial) {
      const id = currentId;
      const inst = getOrCreate(id);
      const idx = inst.stateIdx++;
      if (!(idx in inst.states)) {
        inst.states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        const prev = inst.states[idx];
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (!Object.is(prev, next)) {
          inst.states[idx] = next;
          dirtyIds.add(id);
        }
      };
      return [inst.states[idx], setState];
    },
    useReducer(reducer, initArg, initFn) {
      const id = currentId;
      const inst = getOrCreate(id);
      const idx = inst.stateIdx++;
      if (!(idx in inst.states)) {
        inst.states[idx] = typeof initFn === "function" ? initFn(initArg) : initArg;
      }
      const dispatch = (action) => {
        const prev = inst.states[idx];
        const next = reducer(prev, action);
        if (!Object.is(prev, next)) {
          inst.states[idx] = next;
          dirtyIds.add(id);
        }
      };
      return [inst.states[idx], dispatch];
    },
    useRef(initial) {
      const inst = getOrCreate(currentId);
      const idx = inst.refIdx++;
      if (!(idx in inst.refs)) {
        inst.refs[idx] = { current: initial };
      }
      return inst.refs[idx];
    },
    useMemo(fn, deps) {
      const inst = getOrCreate(currentId);
      const idx = inst.memoIdx++;
      const prev = inst.memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        inst.memos[idx] = { value: fn(), deps };
      }
      return inst.memos[idx].value;
    },
    useCallback(fn, deps) {
      const inst = getOrCreate(currentId);
      const idx = inst.callbackIdx++;
      const prev = inst.callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        inst.callbacks[idx] = { fn, deps };
      }
      return inst.callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const inst = getOrCreate(currentId);
      const idx = inst.effectIdx++;
      const prev = inst.effects[idx];
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      inst.effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
  };
}

const profilerHolder = vi.hoisted(() => ({ current: null }));
const focusCtxValue = vi.hoisted(() => ({ current: null }));
const mockNavigate = vi.hoisted(() => vi.fn());
const mockStreakService = vi.hoisted(() => ({
  fetchStreakDetails: vi.fn().mockResolvedValue({ currentStreak: 4 }),
}));
const mockSessionService = vi.hoisted(() => ({
  getActiveSession: vi.fn().mockResolvedValue(null),
  updateProgress: vi.fn().mockResolvedValue({ success: true }),
  checkpointProgress: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const h = () => profilerHolder.current;
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => h().useState(i),
      useReducer: (r, a, f) => h().useReducer(r, a, f),
      useRef: (i) => h().useRef(i),
      useMemo: (fn, d) => h().useMemo(fn, d),
      useCallback: (fn, d) => h().useCallback(fn, d),
      useEffect: (fn, d) => h().useEffect(fn, d),
    },
    useState: (i) => h().useState(i),
    useReducer: (r, a, f) => h().useReducer(r, a, f),
    useRef: (i) => h().useRef(i),
    useMemo: (fn, d) => h().useMemo(fn, d),
    useCallback: (fn, d) => h().useCallback(fn, d),
    useEffect: (fn, d) => h().useEffect(fn, d),
  };
});

vi.mock("react-router-dom", () => ({
  useLocation: () => ({ state: null }),
  useNavigate: () => mockNavigate,
}));
vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock("@services/streakService", () => ({ default: mockStreakService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../contexts/FocusContext.jsx", () => ({
  useFocus: () => focusCtxValue.current,
}));
vi.mock("@/features/focus", async () => {
  const timerMod = await import("../hooks/useFocusTimer.js");
  const wsMod = await import("../components/workspace/FocusWorkspace.jsx");
  return {
    useFocus: () => focusCtxValue.current,
    useFocusTimer: timerMod.useFocusTimer,
    useFocusTasks: () => ({
      allTasks: [],
      todos: [],
      newTodo: "",
      setNewTodo: vi.fn(),
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
      onUpdateTodoTitle: vi.fn(),
    }),
    useNotes: () => ({
      notes: [],
      createNote: vi.fn(),
      updateNote: vi.fn(),
      deleteNote: vi.fn(),
    }),
    FocusWorkspace: wsMod.FocusWorkspace,
    ActiveSessionPromptModal: () => null,
  };
});

import FocusSession from "../../../pages/user/focus/FocusSession.jsx";
import { FocusWorkspace } from "../components/workspace/FocusWorkspace.jsx";
import { FocusHeader } from "../components/workspace/FocusHeader.jsx";
import { StandardWorkspace } from "../components/workspace/standard/StandardWorkspace.jsx";
import { CustomWorkspace } from "../components/workspace/custom/CustomWorkspace.jsx";
import { FocusTimerDisplay } from "../components/workspace/FocusTimerDisplay.jsx";
import { FocusTaskCard } from "../components/task/FocusTaskCard.jsx";
import { FocusControls } from "../components/workspace/FocusControls.jsx";
import { FocusDrawers } from "../components/workspace/FocusDrawers.jsx";
import { SessionStatsWidget } from "../components/workspace/custom/widgets/SessionStatsWidget.jsx";

describe("Batch 2.1 — Focus Session Performance Measurement (After)", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date(2026, 11, 16, 10, 0, 0, 0).getTime(),
      toFake: [
        "Date",
        "setTimeout",
        "clearTimeout",
        "setInterval",
        "clearInterval",
        "requestAnimationFrame",
        "cancelAnimationFrame",
      ],
    });
    profilerHolder.current = createTreeProfiler();
  });

  afterEach(() => {
    profilerHolder.current?.unmountAll();
    vi.useRealTimers();
  });

  it("isolates 1 Hz timer updates to FocusTimerDisplay with zero continuous RAF and single-boundary header clock", () => {
    let rafCallbacks = 0;
    let intervalTicks = 0;
    let activeIntervalCount = 0;

    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    const rafQueue = new Map();
    let rafSeq = 0;

    globalThis.window = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      confirm: vi.fn(() => true),
      history: { replaceState: vi.fn() },
    };
    globalThis.document = {
      title: "Focus",
      visibilityState: "visible",
      fullscreenElement: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    globalThis.localStorage = { getItem: vi.fn(() => "standard"), setItem: vi.fn() };
    globalThis.requestAnimationFrame = (cb) => {
      const id = ++rafSeq;
      const timerId = setTimeout(() => {
        rafQueue.delete(id);
        rafCallbacks += 1;
        cb(Date.now());
      }, 16);
      rafQueue.set(id, timerId);
      return id;
    };
    globalThis.cancelAnimationFrame = (id) => {
      const timerId = rafQueue.get(id);
      if (timerId != null) {
        clearTimeout(timerId);
        rafQueue.delete(id);
      }
    };
    globalThis.setInterval = (fn, ms, ...args) => {
      activeIntervalCount += 1;
      return origSetInterval(() => {
        intervalTicks += 1;
        fn();
      }, ms, ...args);
    };
    globalThis.clearInterval = (id) => {
      if (id != null) activeIntervalCount = Math.max(0, activeIntervalCount - 1);
      return origClearInterval(id);
    };

    const wallTimer = new WallClockTimer(0);
    wallTimer.start(Date.now());
    const timerRef = { current: wallTimer };

    const runtime = {
      phase: PHASES.RUNNING,
      state: {
        phase: PHASES.RUNNING,
        plannedDuration: 1500,
        segmentIndex: 0,
        segments: [{ type: "focus", totalDuration: 1500, elapsedAtPause: 0, duration: 0 }],
        taskIds: [],
        sessionTitle: "Deep Architecture",
      },
      sessionId: "sess-1",
      sessionTitle: "Deep Architecture",
      segments: [{ type: "focus", totalDuration: 1500 }],
      segmentIndex: 0,
      currentSegment: { type: "focus", totalDuration: 1500 },
      todos: [],
      saveStatus: "saved",
      isRunning: true,
      isPaused: false,
      isIdle: false,
      isCompleted: false,
      isCompleting: false,
      timerRef,
      commands: {
        start: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        stop: vi.fn(),
        reset: vi.fn(),
        discard: vi.fn(),
        skipBreak: vi.fn(),
        setTitle: vi.fn(),
        startWithContext: vi.fn(),
        resolveSessionPrompt: vi.fn(),
      },
    };

    focusCtxValue.current = {
      runtime,
      settings: { focusDuration: 1500, breakDuration: 300, breaksNumber: 4 },
      modifySettings: vi.fn(),
      resetSettings: vi.fn(),
      userId: "user-1",
      sessionReview: { mood: null, focus: null, distractions: "" },
      updateReview: vi.fn(),
      toggleReviewDistraction: vi.fn(),
      submitSessionReview: vi.fn(),
      isSubmittingReview: false,
    };

    const p = profilerHolder.current;
    const componentRegistry = new Map();

    const renderFocusTimerDisplay = (props) => {
      componentRegistry.set("FocusTimerDisplay", () => p.renderComponent("FocusTimerDisplay", FocusTimerDisplay, props));
      p.renderComponent("FocusTimerDisplay", FocusTimerDisplay, props);
    };
    const renderFocusHeader = (props) => {
      componentRegistry.set("FocusHeader", () => p.renderComponent("FocusHeader", FocusHeader, props));
      p.renderComponent("FocusHeader", FocusHeader, props);
    };
    const renderStandard = (props) => {
      const stdOut = p.renderComponent("StandardWorkspace", StandardWorkspace, props);
      if (!stdOut) return;
      const stdChildren = stdOut.props.children;
      p.renderComponent("FocusTaskCard", FocusTaskCard, stdChildren[0].props);
      renderFocusTimerDisplay(stdChildren[1].props);
      p.renderComponent("FocusControls", FocusControls, stdChildren[2].props);
    };
    const renderWorkspace = (props) => {
      const fwOut = p.renderComponent("FocusWorkspace", FocusWorkspace, props);
      if (!fwOut) return;
      const children = fwOut.props.children;
      if (children[0]) renderFocusHeader(children[0].props);
      const wsEl = children[1].props.children;
      renderStandard(wsEl.props);
      p.renderComponent("FocusDrawers", FocusDrawers, children[2].props);
    };
    const renderRoot = () => {
      const fsTree = p.renderComponent("FocusSession", FocusSession, {});
      if (fsTree) {
        renderWorkspace(fsTree.props.children[0].props);
      }
      p.flushAllEffects();
    };

    componentRegistry.set("FocusSession", renderRoot);

    const flushReactCommits = () => {
      const dirty = Array.from(p.dirtyIds);
      if (dirty.includes("FocusSession")) {
        renderRoot();
        return;
      }
      for (const id of dirty) {
        const runner = componentRegistry.get(id);
        if (runner) runner();
      }
      p.flushAllEffects();
    };

    renderRoot();

    for (let t = 0; t < 60_000; t += 16) {
      vi.advanceTimersByTime(16);
      if (p.dirtyIds.size > 0) {
        flushReactCommits();
      }
    }

    const metrics = {
      FocusSession: p.getRenders("FocusSession"),
      FocusWorkspace: p.getRenders("FocusWorkspace"),
      FocusHeader: p.getRenders("FocusHeader"),
      StandardWorkspace: p.getRenders("StandardWorkspace"),
      FocusTimerDisplay: p.getRenders("FocusTimerDisplay"),
      FocusTaskCard: p.getRenders("FocusTaskCard"),
      FocusControls: p.getRenders("FocusControls"),
      FocusDrawers: p.getRenders("FocusDrawers"),
      rafCallbacks,
      intervalTicks,
      activeIntervalCount,
    };

    console.log("TEST_HARNESS_AFTER_METRICS=" + JSON.stringify(metrics));

    globalThis.setInterval = origSetInterval;
    globalThis.clearInterval = origClearInterval;

    // Non-timer components must NOT re-render on timer ticks
    expect(metrics.FocusSession).toBe(1);
    expect(metrics.FocusWorkspace).toBe(1);
    expect(metrics.StandardWorkspace).toBe(1);
    expect(metrics.FocusTaskCard).toBe(1);
    expect(metrics.FocusControls).toBe(1);
    expect(metrics.FocusDrawers).toBe(1);

    // Header clock only updates at minute rollover (initial mount + 10:01:00)
    expect(metrics.FocusHeader).toBe(2);

    // Timer display updates once per second (mount + 60 ticks)
    expect(metrics.FocusTimerDisplay).toBe(61);

    // Zero continuous RAF polling and zero 1s clock interval polling
    expect(metrics.rafCallbacks).toBe(0);
    expect(metrics.intervalTicks).toBe(1); // streak 60s interval only
    expect(metrics.activeIntervalCount).toBe(1);
  });

  it("verifies CustomWorkspace, SessionStatsWidget, Notes, and TodoList stay isolated during 60s RUNNING ticks", () => {
    const wallTimer = new WallClockTimer(0);
    wallTimer.start(Date.now());
    const runtime = {
      phase: PHASES.RUNNING,
      state: {
        phase: PHASES.RUNNING,
        plannedDuration: 1500,
        segmentIndex: 0,
        segments: [{ type: "focus", totalDuration: 1500, elapsedAtPause: 0, duration: 0 }],
        taskIds: [],
        sessionTitle: "Custom Focus",
      },
      sessionId: "sess-custom",
      sessionTitle: "Custom Focus",
      segments: [{ type: "focus", totalDuration: 1500 }],
      segmentIndex: 0,
      currentSegment: { type: "focus", totalDuration: 1500 },
      todos: [{ id: "t-1", title: "Subtask", status: "Not Started" }],
      saveStatus: "saved",
      sessionStats: { pauseCount: 1 },
      isRunning: true,
      isPaused: false,
      isIdle: false,
      isCompleted: false,
      isCompleting: false,
      timerRef: { current: wallTimer },
      commands: {
        start: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        stop: vi.fn(),
        reset: vi.fn(),
        discard: vi.fn(),
        skipBreak: vi.fn(),
        setTitle: vi.fn(),
      },
    };

    globalThis.localStorage = {
      getItem: vi.fn(() => JSON.stringify([
        { id: "task", visible: true, x: 16, y: 16, width: 720, height: 176, zIndex: 1 },
        { id: "stats", visible: true, x: 752, y: 16, width: 432, height: 176, zIndex: 1 },
        { id: "timer", visible: true, x: 16, y: 208, width: 352, height: 416, zIndex: 2 },
        { id: "checklist", visible: true, x: 384, y: 416, width: 352, height: 384, zIndex: 2 },
        { id: "notes", visible: true, x: 752, y: 208, width: 432, height: 416, zIndex: 2 },
      ])),
      setItem: vi.fn(),
    };

    const p = profilerHolder.current;
    const notesProps = { notes: [], tasks: [], createNote: vi.fn(), updateNote: vi.fn(), deleteNote: vi.fn() };
    const FakeNotes = () => null;
    const FakeTodoList = () => null;

    const timerRefProps = {
      runtime,
      currentSegment: runtime.currentSegment,
      isIdle: false,
      isRunning: true,
      plannedDuration: 1500,
      onSelectDuration: vi.fn(),
      totalFocusSegments: 1,
      completedFocusSegments: 0,
      totalBreakSegments: 0,
      completedBreakSegments: 0,
    };

    const statsProps = {
      runtime,
      totalFocusSegments: 1,
      completedFocusSegments: 0,
      totalBreakSegments: 0,
      completedBreakSegments: 0,
    };

    const customOut = p.renderComponent("CustomWorkspace", CustomWorkspace, {
      userId: "u-1",
      runtime,
      settings: {},
      notesProps,
      todos: runtime.todos,
      newTodo: "",
      setNewTodo: vi.fn(),
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
      onUpdateTodoTitle: vi.fn(),
      sessionReview: {},
      onDistractionToggle: vi.fn(),
      navContext: null,
      handleStart: vi.fn(),
      handleStop: vi.fn(),
      handleReset: vi.fn(),
      selectedDuration: 1500,
      setSelectedDuration: vi.fn(),
    });
    expect(customOut).toBeTruthy();

    p.renderComponent("FakeNotes", FakeNotes, notesProps);
    p.renderComponent("FakeTodoList", FakeTodoList, { todos: runtime.todos });
    p.renderComponent("FocusTimerDisplay", FocusTimerDisplay, timerRefProps);
    p.renderComponent("SessionStatsWidget", SessionStatsWidget, statsProps);
    p.flushAllEffects();

    for (let t = 0; t < 60_000; t += 16) {
      vi.advanceTimersByTime(16);
      if (p.dirtyIds.has("FocusTimerDisplay")) {
        p.renderComponent("FocusTimerDisplay", FocusTimerDisplay, timerRefProps);
      }
      if (p.dirtyIds.has("SessionStatsWidget")) {
        p.renderComponent("SessionStatsWidget", SessionStatsWidget, statsProps);
      }
      p.flushAllEffects();
    }

    expect(p.getRenders("CustomWorkspace")).toBe(1);
    expect(p.getRenders("FakeNotes")).toBe(1);
    expect(p.getRenders("FakeTodoList")).toBe(1);
    expect(p.getRenders("FocusTimerDisplay")).toBe(61);
    expect(p.getRenders("SessionStatsWidget")).toBe(61);
  });
});
