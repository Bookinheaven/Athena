import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { WallClockTimer } from "../runtime/timerClock.js";
import { PHASES } from "../runtime/constants.js";
import { createSegments, createSegment } from "../runtime/segmentUtils.js";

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
        dispatches: [],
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
          const prev = currentId;
          currentId = id;
          try {
            lastOut = inst.renderFn();
            inst.lastResult = lastOut;
          } finally {
            currentId = prev;
          }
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
            currentId = prev;
          }
        }
      }
      return lastOut;
    },
    getResult(id) {
      return instances.get(id)?.lastResult;
    },
    unmount(id) {
      const inst = instances.get(id);
      if (!inst) return;
      for (const eff of inst.effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
      instances.delete(id);
      dirty.delete(id);
    },
    unmountAll() {
      for (const id of Array.from(instances.keys())) {
        runner.unmount(id);
      }
    },
    useState(initial) {
      const id = currentId;
      const inst = getInst(id);
      const idx = inst.stateIdx++;
      if (!(idx in inst.states)) {
        inst.states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        const prev = inst.states[idx];
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (!Object.is(prev, next)) {
          inst.states[idx] = next;
          dirty.add(id);
        }
      };
      return [inst.states[idx], setState];
    },
    useReducer(reducer, initArg, initFn) {
      const id = currentId;
      const inst = getInst(id);
      const idx = inst.stateIdx++;
      if (!(idx in inst.states)) {
        inst.states[idx] = typeof initFn === "function" ? initFn(initArg) : initArg;
      }
      if (!inst.dispatches[idx]) {
        inst.dispatches[idx] = (action) => {
          const prev = inst.states[idx];
          const next = reducer(prev, action);
          if (!Object.is(prev, next)) {
            inst.states[idx] = next;
            dirty.add(id);
          }
        };
      }
      return [inst.states[idx], inst.dispatches[idx]];
    },
    useRef(initial) {
      const inst = getInst(currentId);
      const idx = inst.refIdx++;
      if (!(idx in inst.refs)) inst.refs[idx] = { current: initial };
      return inst.refs[idx];
    },
    useMemo(fn, deps) {
      const inst = getInst(currentId);
      const idx = inst.memoIdx++;
      const prev = inst.memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        inst.memos[idx] = { value: fn(), deps };
      }
      return inst.memos[idx].value;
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
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      inst.effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
  };

  return runner;
}

const hookHolder = vi.hoisted(() => ({ current: null }));
const mockNavigate = vi.hoisted(() => vi.fn());
const mockSessionService = vi.hoisted(() => ({
  getActiveSession: vi.fn(),
  startSession: vi.fn(),
  updateProgress: vi.fn(),
  checkpointProgress: vi.fn(),
  abandonSession: vi.fn(),
}));
const mockStreakService = vi.hoisted(() => ({
  fetchStreakDetails: vi.fn().mockResolvedValue({ currentStreak: 5 }),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const h = () => hookHolder.current;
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
    useEffect: (i, d) => h().useEffect(i, d),
  };
});

vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock("../../../../services/sessionService.js", () => ({
  default: mockSessionService,
}));

vi.mock("@services/streakService", () => ({
  default: mockStreakService,
}));

import { useFocusTimer } from "../hooks/useFocusTimer.js";
import { useFocusRuntime } from "../hooks/useFocusRuntime.js";
import { FocusHeader, getMsUntilNextMinute } from "../components/workspace/FocusHeader.jsx";
import { FocusTimerDisplay } from "../components/workspace/FocusTimerDisplay.jsx";

function createEventTargets() {
  const docListeners = new Map();
  const winListeners = new Map();

  globalThis.document = {
    visibilityState: "visible",
    addEventListener: vi.fn((ev, cb) => {
      if (!docListeners.has(ev)) docListeners.set(ev, new Set());
      docListeners.get(ev).add(cb);
    }),
    removeEventListener: vi.fn((ev, cb) => {
      docListeners.get(ev)?.delete(cb);
    }),
  };

  globalThis.window = {
    addEventListener: vi.fn((ev, cb) => {
      if (!winListeners.has(ev)) winListeners.set(ev, new Set());
      winListeners.get(ev).add(cb);
    }),
    removeEventListener: vi.fn((ev, cb) => {
      winListeners.get(ev)?.delete(cb);
    }),
    confirm: vi.fn(() => true),
  };

  return {
    docListeners,
    winListeners,
    triggerDoc(ev) {
      docListeners.get(ev)?.forEach((cb) => cb());
    },
    triggerWin(ev) {
      winListeners.get(ev)?.forEach((cb) => cb());
    },
  };
}

function collectElements(node, predicate, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const item of node) collectElements(item, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props?.children) collectElements(node.props.children, predicate, acc);
  return acc;
}

describe("Batch 2.1 — Focus Timer & Runtime Regressions", () => {
  let events;

  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date(2026, 11, 16, 23, 59, 45, 250).getTime(),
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
    hookHolder.current = createHookRunner();
    events = createEventTargets();
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockSessionService.startSession.mockResolvedValue({ ok: true });
    mockSessionService.checkpointProgress.mockResolvedValue({ ok: true });
    mockSessionService.updateProgress.mockResolvedValue({ ok: true });
    mockSessionService.abandonSession.mockResolvedValue({ ok: true });
  });

  afterEach(() => {
    hookHolder.current?.unmountAll();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("useFocusTimer stays aligned to exact second boundaries without RAF and syncs after pause/resume & visibility", () => {
    const rafSpy = vi.fn();
    globalThis.requestAnimationFrame = rafSpy;

    const wallTimer = new WallClockTimer(0);
    wallTimer.start(Date.now());
    const timerRef = { current: wallTimer };

    let runtimeState = {
      phase: PHASES.RUNNING,
      segmentIndex: 0,
      segments: [{ type: "focus", totalDuration: 60, elapsedAtPause: 0, duration: 0 }],
    };

    const runner = hookHolder.current;
    let timerOut = runner.mount("timer", () => useFocusTimer({ timerRef, runtimeState }));
    expect(timerOut.elapsed).toBe(0);
    expect(timerOut.timeLeft).toBe(60);
    expect(rafSpy).not.toHaveBeenCalled();

    // Advance 999ms -> still on second 0
    vi.advanceTimersByTime(999);
    runner.flush();
    expect(runner.getResult("timer").elapsed).toBe(0);

    // 1ms more crosses the exact 1000ms boundary -> elapsed becomes 1
    vi.advanceTimersByTime(1);
    runner.flush();
    expect(runner.getResult("timer").elapsed).toBe(1);
    expect(runner.getResult("timer").timeLeft).toBe(59);

    // Advance 12.4 seconds cleanly -> 13s
    vi.advanceTimersByTime(12_400);
    runner.flush();
    expect(runner.getResult("timer").elapsed).toBe(13);

    // Pause -> static elapsedAtPause shown, no pending ticks mutate it
    wallTimer.pause(Date.now());
    runtimeState = {
      phase: PHASES.PAUSED,
      segmentIndex: 0,
      segments: [{ type: "focus", totalDuration: 60, elapsedAtPause: 13, duration: 13 }],
    };
    runner.rerender("timer");
    expect(runner.getResult("timer").elapsed).toBe(13);

    vi.advanceTimersByTime(10_000);
    runner.flush();
    expect(runner.getResult("timer").elapsed).toBe(13);

    // Resume from 13,400ms accumulated -> remaining to 14s is 600ms
    wallTimer.start(Date.now());
    runtimeState = {
      phase: PHASES.RUNNING,
      segmentIndex: 0,
      segments: [{ type: "focus", totalDuration: 60, elapsedAtPause: 13, duration: 13 }],
    };
    runner.rerender("timer");
    vi.advanceTimersByTime(599);
    runner.flush();
    expect(runner.getResult("timer").elapsed).toBe(13);

    vi.advanceTimersByTime(1);
    runner.flush();
    expect(runner.getResult("timer").elapsed).toBe(14);

    // Simulate OS sleep / tab backgrounding where Date jumps forward +10s without timers firing
    vi.setSystemTime(Date.now() + 10_000);
    events.triggerDoc("visibilitychange");
    runner.flush();
    expect(runner.getResult("timer").elapsed).toBe(24);
    expect(runner.getResult("timer").timeLeft).toBe(36);

    // Unmount removes visibility/focus/pageshow listeners cleanly
    runner.unmount("timer");
    expect(events.docListeners.get("visibilitychange")?.size || 0).toBe(0);
    expect(events.winListeners.get("focus")?.size || 0).toBe(0);
    expect(events.winListeners.get("pageshow")?.size || 0).toBe(0);
    expect(rafSpy).not.toHaveBeenCalled();
  });

  it("FocusHeader updates only at minute boundaries and rolls over cleanly across midnight", () => {
    // Current system time in beforeEach is 23:59:45.250 -> 14,750ms until 00:00:00.000
    expect(getMsUntilNextMinute(new Date())).toBe(14750);

    const runner = hookHolder.current;
    const renderHeader = () =>
      runner.mount("header", () =>
        FocusHeader.type({
          isDeepFocus: false,
          toggleDeepFocus: vi.fn(),
          workspaceMode: "standard",
          setWorkspaceMode: vi.fn(),
          toggleQuotes: vi.fn(),
          showQuotes: false,
          activeDrawers: {},
          toggleDrawer: vi.fn(),
          isRunning: true,
          isPaused: false,
          isIdle: false,
          saveStatus: "saved",
        })
      );

    let el = renderHeader();
    const readDisplayedClock = (tree) => {
      const divs = collectElements(
        tree,
        (n) => n.type === "div" && typeof n.props?.children === "string"
      );
      return divs[0]?.props.children;
    };

    const initialClock = readDisplayedClock(el);
    expect(initialClock).toContain("59");

    // 14,749ms later -> still 23:59, zero minute-clock state updates
    vi.advanceTimersByTime(14_749);
    runner.flush();
    expect(readDisplayedClock(runner.getResult("header"))).toBe(initialClock);

    // 1ms later crosses midnight -> 00:00 (or 12:00 AM depending on locale)
    vi.advanceTimersByTime(1);
    el = runner.flush();
    expect(readDisplayedClock(el)).toContain("00");
    expect(readDisplayedClock(el)).not.toBe(initialClock);

    // Visibility restore after OS sleep jumps +5m -> updates immediately
    vi.setSystemTime(Date.now() + 5 * 60_000);
    events.triggerDoc("visibilitychange");
    el = runner.flush();
    expect(readDisplayedClock(el)).toContain("05");
  });

  it("useFocusRuntime completes segments via single boundary timeout (no 1s completion polling) and handles break transitions, rapid toggles, visibility wakeups, and unmount", async () => {
    const intervalCalls = [];
    const origSetInterval = globalThis.setInterval;
    const origClearInterval = globalThis.clearInterval;
    const activeIntervals = new Set();

    globalThis.setInterval = (fn, ms, ...args) => {
      intervalCalls.push(ms);
      const id = origSetInterval(fn, ms, ...args);
      activeIntervals.add(id);
      return id;
    };
    globalThis.clearInterval = (id) => {
      activeIntervals.delete(id);
      return origClearInterval(id);
    };

    try {
      const runner = hookHolder.current;
      const mountRuntime = () =>
        runner.mount("runtime", () =>
          useFocusRuntime({
            context: { title: "Verification Sprint", plannedDuration: 10 },
            settings: { breakDuration: 5, breaksNumber: 1 },
            onSoundEvent: vi.fn(),
            userId: "user-1",
          })
        );

      mountRuntime();
      // Let bootstrap getActiveSession promise resolve
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      expect(runner.getResult("runtime").phase).toBe(PHASES.IDLE);

      // Rapid transitions: start -> pause -> resume -> reset -> start
      const segs = createSegments(10, 5, 1);
      runner.getResult("runtime").commands.start(segs, 10);
      runner.flush();
      expect(runner.getResult("runtime").phase).toBe(PHASES.RUNNING);

      vi.advanceTimersByTime(3_000);
      runner.flush();
      runner.getResult("runtime").commands.pause();
      runner.flush();
      expect(runner.getResult("runtime").phase).toBe(PHASES.PAUSED);

      runner.getResult("runtime").commands.resume();
      runner.flush();
      expect(runner.getResult("runtime").phase).toBe(PHASES.RUNNING);

      runner.getResult("runtime").commands.reset();
      runner.flush();
      expect(runner.getResult("runtime").phase).toBe(PHASES.IDLE);

      // Start fresh focus+break session and verify no 1000ms completion polling interval exists
      intervalCalls.length = 0;
      const freshSegs = [createSegment("focus", 10), createSegment("break", 5)];
      runner.getResult("runtime").commands.start(freshSegs, 15);
      runner.flush();

      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      expect(intervalCalls.filter((ms) => ms === 1000)).toEqual([]);

      // Complete 10s focus segment via boundary timeout -> transitions into READY state for 5s break
      vi.advanceTimersByTime(9_999);
      runner.flush();
      expect(runner.getResult("runtime").segmentIndex).toBe(0);

      vi.advanceTimersByTime(1);
      runner.flush();
      const rtAtBreak = runner.getResult("runtime");
      expect(rtAtBreak.phase).toBe(PHASES.READY);
      expect(rtAtBreak.segmentIndex).toBe(1);
      expect(rtAtBreak.currentSegment.type).toBe("break");

      // Command identity stays stable across phase transitions
      const commandsBeforeBreakStart = rtAtBreak.commands;

      // Start the break segment with the session segments
      rtAtBreak.commands.start(rtAtBreak.segments);
      runner.flush();
      expect(runner.getResult("runtime").phase).toBe(PHASES.RUNNING);
      expect(runner.getResult("runtime").commands).toBe(commandsBeforeBreakStart);

      // Simulate throttled background tab overshoot past break duration, caught on focus/visibility
      vi.setSystemTime(Date.now() + 6_000);
      events.triggerWin("focus");
      runner.flush();
      // Flush async PersistenceQueue drain microtasks cleanly
      for (
        let i = 0;
        i < 40 && runner.getResult("runtime").phase !== PHASES.COMPLETED;
        i++
      ) {
        await Promise.resolve();
        runner.flush();
      }

      expect(runner.getResult("runtime").phase).toBe(PHASES.COMPLETED);
      expect(mockSessionService.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ status: "completed" })
      );

      // Unmount leaves zero active runtime intervals
      runner.unmount("runtime");
      expect(activeIntervals.size).toBe(0);
    } finally {
      globalThis.setInterval = origSetInterval;
      globalThis.clearInterval = origClearInterval;
    }
  });

  it("useFocusRuntime re-arms completion timeout when timer jitter wakes slightly before targetMs", async () => {
    const runner = hookHolder.current;
    runner.mount("runtime-jitter", () =>
      useFocusRuntime({
        context: { title: "Jitter Guard", plannedDuration: 10 },
        settings: { breakDuration: 5, breaksNumber: 0 },
        onSoundEvent: vi.fn(),
        userId: "user-1",
      })
    );
    await Promise.resolve();
    runner.flush();

    const segs = [createSegment("focus", 10)];
    runner.getResult("runtime-jitter").commands.start(segs, 10);
    runner.flush();

    const rt = runner.getResult("runtime-jitter");
    const timer = rt.timerRef.current;
    expect(timer).toBeTruthy();

    // Force getElapsedMs to report 9995ms when timeout wakes at t=10000ms (simulating
    // a 5ms early clock wakeup across both the timeout guard and reschedule calculation),
    // then advance 5ms for the re-armed boundary timeout to finish completion.
    const realGetElapsedMs = timer.getElapsedMs.bind(timer);
    let earlyReadsLeft = 2;
    vi.spyOn(timer, "getElapsedMs").mockImplementation(() => {
      if (realGetElapsedMs() >= 10_000 && earlyReadsLeft > 0) {
        earlyReadsLeft -= 1;
        return 9_995;
      }
      return realGetElapsedMs();
    });

    vi.advanceTimersByTime(10_000);
    runner.flush();
    // Should still be running because 9995 < 10000 triggers re-arm for 5ms
    expect(runner.getResult("runtime-jitter").phase).toBe(PHASES.RUNNING);

    vi.advanceTimersByTime(5);
    runner.flush();
    expect(runner.getResult("runtime-jitter").phase).toBe(PHASES.COMPLETING);
  });

  it("FocusTimerDisplay configures smooth linear SVG ring transition only while actively running", () => {
    const runner = hookHolder.current;

    const runningTree = runner.mount("display-run", () =>
      FocusTimerDisplay({
        elapsed: 5,
        timeLeft: 20,
        currentSegment: { type: "focus", totalDuration: 25 },
        isIdle: false,
        isRunning: true,
        plannedDuration: 25,
        onSelectDuration: vi.fn(),
        totalFocusSegments: 1,
        completedFocusSegments: 0,
        totalBreakSegments: 0,
        completedBreakSegments: 0,
      })
    );
    const circlesRun = collectElements(runningTree, (n) => n.type === "circle");
    const progressCircleRun = circlesRun[1];
    expect(progressCircleRun.props.className).not.toContain("transition-all");
    expect(progressCircleRun.props.style.transition).toBe(
      "stroke-dashoffset 1s linear, stroke 0.3s ease"
    );

    const pausedTree = runner.mount("display-paused", () =>
      FocusTimerDisplay({
        elapsed: 5,
        timeLeft: 20,
        currentSegment: { type: "focus", totalDuration: 25 },
        isIdle: false,
        isRunning: false,
        plannedDuration: 25,
        onSelectDuration: vi.fn(),
        totalFocusSegments: 1,
        completedFocusSegments: 0,
        totalBreakSegments: 0,
        completedBreakSegments: 0,
      })
    );
    const progressCirclePaused = collectElements(pausedTree, (n) => n.type === "circle")[1];
    expect(progressCirclePaused.props.style.transition).toBe("stroke 0.3s ease");
  });
});
