import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PHASES, EVENTS, EFFECTS } from "../runtime/constants.js";
import { transition, INITIAL_STATE } from "../runtime/focusReducer.js";
import {
  createSegments,
  normaliseSegments,
  recoverElapsed,
} from "../runtime/segmentUtils.js";
import { FocusControls } from "../components/workspace/FocusControls.jsx";

const sessionServiceMock = vi.hoisted(() => ({
  getActiveSession: vi.fn(),
  startSession: vi.fn(),
  updateProgress: vi.fn(),
  checkpointProgress: vi.fn(),
  sessionFeedback: vi.fn(),
  recordTaskOutcome: vi.fn(),
}));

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
  };
});

vi.mock("../../../../services/sessionService.js", () => ({
  default: sessionServiceMock,
}));

describe("Athena Focus F1-A — Segment Integrity, Break Lifecycle & Timer Recovery", () => {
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
  });

  describe("1. Manual Start Break preserves completed segment data", () => {
    it("resumes/starts existing break segment from READY in focusReducer while preserving segment IDs and completed history", () => {
      const seg0Start = "2026-12-17T09:35:00.000Z";
      const seg0Complete = "2026-12-17T10:00:00.000Z";
      const breakStart = "2026-12-17T10:01:00.000Z";

      const readyBreakState = {
        ...INITIAL_STATE,
        phase: PHASES.READY,
        sessionId: "sess-manual-1",
        plannedDuration: 3300,
        backendCreated: true,
        segmentIndex: 1,
        segments: [
          {
            id: "seg-0",
            segmentIndex: 0,
            type: "focus",
            totalDuration: 1500,
            startedAt: seg0Start,
            completedAt: seg0Complete,
            elapsedAtPause: 1500,
            duration: 1500,
          },
          {
            id: "seg-1",
            segmentIndex: 1,
            type: "break",
            totalDuration: 300,
            startedAt: null,
            completedAt: null,
            elapsedAtPause: 0,
            duration: 0,
          },
          {
            id: "seg-2",
            segmentIndex: 2,
            type: "focus",
            totalDuration: 1500,
            startedAt: null,
            completedAt: null,
            elapsedAtPause: 0,
            duration: 0,
          },
        ],
      };

      // Even if a stale caller passes newly created segments, READY must keep existing segments
      const staleFreshSegs = createSegments(3300, 300, 1);
      const res = transition(readyBreakState, {
        type: EVENTS.START,
        payload: {
          segments: staleFreshSegs,
          startedAtIso: breakStart,
          plannedDuration: 999,
        },
      });

      expect(res.state.phase).toBe(PHASES.RUNNING);
      expect(res.state.segmentIndex).toBe(1);
      expect(res.state.plannedDuration).toBe(3300);
      expect(res.state.segments[0]).toEqual({
        id: "seg-0",
        segmentIndex: 0,
        type: "focus",
        totalDuration: 1500,
        startedAt: seg0Start,
        completedAt: seg0Complete,
        elapsedAtPause: 1500,
        duration: 1500,
      });
      expect(res.state.segments[1]).toEqual({
        id: "seg-1",
        segmentIndex: 1,
        type: "break",
        totalDuration: 300,
        startedAt: breakStart,
        completedAt: null,
        elapsedAtPause: 0,
        duration: 0,
      });
      expect(res.state.segments[2].id).toBe("seg-2");
      expect(res.effects.some((e) => e.type === EFFECTS.POST_SESSION)).toBe(false);
      expect(res.effects).toContainEqual({
        type: EFFECTS.START_TIMER,
        payload: { segmentIndex: 1 },
      });
    });

    it("completing focus segment 0 -> manual Start Break -> break completion advances cleanly in useFocusRuntime", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      const runner = createHookRunner();
      activeRunnerRef.current = runner;

      runner.mount("rt", () =>
        useFocusRuntime({
          context: {},
          settings: { autoStartBreaks: false, breakDuration: 300, breaksNumber: 4, skipBreaks: false },
        })
      );
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      // Start 55-minute session -> [1500 focus, 300 break, 1500 focus]
      const initialSegs = createSegments(3300, 300, 4, { skipBreaks: false });
      expect(initialSegs.map((s) => s.type)).toEqual(["focus", "break", "focus"]);

      runner.getLatest("rt").commands.start(initialSegs, 3300);
      runner.flush();
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      const seg0StartedAt = runner.getLatest("rt").segments[0].startedAt;
      expect(seg0StartedAt).toBeTruthy();

      // Finish focus segment 0 (1500s) -> stops at READY on break segment 1
      await vi.advanceTimersByTimeAsync(1500 * 1000);
      runner.flush();
      await Promise.resolve();
      runner.flush();

      let state = runner.getLatest("rt");
      expect(state.phase).toBe(PHASES.READY);
      expect(state.segmentIndex).toBe(1);
      expect(state.currentSegment.type).toBe("break");
      const seg0CompletedAt = state.segments[0].completedAt;
      expect(seg0CompletedAt).toBeTruthy();
      expect(state.segments[0].duration).toBe(1500);

      // Manually start break via commands.start() with no args (mimics FocusWorkspace.handleStart)
      state.commands.start();
      runner.flush();
      await Promise.resolve();
      runner.flush();

      state = runner.getLatest("rt");
      expect(state.phase).toBe(PHASES.RUNNING);
      expect(state.segmentIndex).toBe(1);
      expect(state.segments[0]).toMatchObject({
        type: "focus",
        startedAt: seg0StartedAt,
        completedAt: seg0CompletedAt,
        duration: 1500,
      });
      expect(state.segments[1].startedAt).toBeTruthy();
      expect(sessionServiceMock.startSession).toHaveBeenCalledTimes(1);

      // Advance break 300s -> auto-starts final focus segment 2 cleanly
      await vi.advanceTimersByTimeAsync(300 * 1000);
      runner.flush();
      await Promise.resolve();
      runner.flush();

      state = runner.getLatest("rt");
      expect(state.phase).toBe(PHASES.RUNNING);
      expect(state.segmentIndex).toBe(2);
      expect(state.currentSegment.type).toBe("focus");
      expect(state.segments[0].completedAt).toBe(seg0CompletedAt);
      expect(state.segments[1].completedAt).toBeTruthy();
      expect(state.segments[1].duration).toBe(300);
      expect(state.sessionStats.focusSegmentsCompleted).toBe(1);
      expect(state.sessionStats.breakSegmentsCompleted).toBe(1);
    });
  });

  describe("2. Skip Break lifecycle (READY, RUNNING, PAUSED, UI & anti-duplication)", () => {
    function buildSessionWithBreak(phase, overrides = {}) {
      return {
        ...INITIAL_STATE,
        phase,
        sessionId: "sess-skip-1",
        backendCreated: true,
        segmentIndex: 1,
        segments: [
          {
            id: "s0",
            type: "focus",
            totalDuration: 1500,
            startedAt: "2026-12-17T09:35:00.000Z",
            completedAt: "2026-12-17T10:00:00.000Z",
            elapsedAtPause: 1500,
            duration: 1500,
          },
          {
            id: "s1",
            type: "break",
            totalDuration: 300,
            startedAt: phase === PHASES.READY ? null : "2026-12-17T10:00:00.000Z",
            completedAt: null,
            elapsedAtPause: overrides.elapsedAtPause ?? 0,
            duration: overrides.elapsedAtPause ?? 0,
          },
          {
            id: "s2",
            type: "focus",
            totalDuration: 1500,
            startedAt: null,
            completedAt: null,
            elapsedAtPause: 0,
            duration: 0,
          },
        ],
        ...overrides,
      };
    }

    it("skips break from READY cleanly with 0s break duration", () => {
      const state = buildSessionWithBreak(PHASES.READY);
      const res = transition(state, {
        type: EVENTS.SKIP_BREAK,
        payload: { skippedAtIso: "2026-12-17T10:00:05.000Z", skippedAtMs: Date.parse("2026-12-17T10:00:05.000Z"), elapsedSeconds: 0 },
      });

      expect(res.state.phase).toBe(PHASES.READY);
      expect(res.state.segmentIndex).toBe(2);
      expect(res.state.segments[0].duration).toBe(1500);
      expect(res.state.segments[1].completedAt).toBe("2026-12-17T10:00:05.000Z");
      expect(res.state.segments[1].duration).toBe(0);
      expect(res.state.sessionStats.breakSegmentsCompleted).toBe(0);
      expect(res.effects.some((e) => e.type === EFFECTS.PATCH_SEGMENT_COMPLETE)).toBe(true);
    });

    it("skips break from RUNNING in useFocusRuntime, records elapsed break seconds, stops break timer, and auto-starts focus 2", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      const runner = createHookRunner();
      activeRunnerRef.current = runner;

      runner.mount("rt", () =>
        useFocusRuntime({
          context: {},
          settings: { autoStartBreaks: true, breakDuration: 300, breaksNumber: 4, skipBreaks: false },
        })
      );
      await Promise.resolve();
      runner.flush();

      const segs = createSegments(3300, 300, 4, { skipBreaks: false });
      runner.getLatest("rt").commands.start(segs, 3300);
      runner.flush();
      await Promise.resolve();
      runner.flush();

      // Finish focus 0 -> auto-starts break 1
      await vi.advanceTimersByTimeAsync(1500 * 1000);
      runner.flush();
      await Promise.resolve();
      runner.flush();

      expect(runner.getLatest("rt").phase).toBe(PHASES.RUNNING);
      expect(runner.getLatest("rt").segmentIndex).toBe(1);
      expect(runner.getLatest("rt").currentSegment.type).toBe("break");

      // Run 42s of break, then skip break
      await vi.advanceTimersByTimeAsync(42 * 1000);
      runner.getLatest("rt").commands.skipBreak();
      runner.flush();
      await Promise.resolve();
      runner.flush();

      const afterSkip = runner.getLatest("rt");
      expect(afterSkip.phase).toBe(PHASES.RUNNING);
      expect(afterSkip.segmentIndex).toBe(2);
      expect(afterSkip.currentSegment.type).toBe("focus");
      expect(afterSkip.segments[0].duration).toBe(1500);
      expect(afterSkip.segments[1].completedAt).toBeTruthy();
      expect(afterSkip.segments[1].duration).toBe(42);
      // Fresh timer for segment 2 starts from ~0
      expect(afterSkip.timerRef.current.getElapsedSeconds()).toBeLessThan(2);

      // Next focus segment runs full 1500s cleanly to completion (not tripped by old break timeout)
      await vi.advanceTimersByTimeAsync(1400 * 1000);
      expect(runner.getLatest("rt").phase).toBe(PHASES.RUNNING);
      expect(runner.getLatest("rt").segmentIndex).toBe(2);

      await vi.advanceTimersByTimeAsync(100 * 1000);
      runner.flush();
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
      }
      runner.flush();
      expect(runner.getLatest("rt").phase).toBe(PHASES.COMPLETED);
    });

    it("skips break from PAUSED: closes open pause event, stops timer, records elapsed break time, and clears pauseStartedAt", () => {
      const pauseStartIso = "2026-12-17T10:00:30.000Z";
      const pauseStartMs = Date.parse(pauseStartIso);
      const skipIso = "2026-12-17T10:01:15.000Z";
      const skipMs = Date.parse(skipIso);

      const pausedBreakState = buildSessionWithBreak(PHASES.PAUSED, {
        elapsedAtPause: 30,
        pauseStartedAt: pauseStartMs,
        pauseEvents: [
          {
            id: "p_1",
            startTime: pauseStartIso,
            endTime: null,
            duration: 0,
            reason: "Manual Pause",
          },
        ],
        sessionStats: {
          ...INITIAL_STATE.sessionStats,
          pauseCount: 1,
          totalPauseDuration: 10,
          focusSegmentsCompleted: 1,
        },
      });

      const res = transition(pausedBreakState, {
        type: EVENTS.SKIP_BREAK,
        payload: { skippedAtIso: skipIso, skippedAtMs: skipMs, elapsedSeconds: 30 },
      });

      expect(res.state.phase).toBe(PHASES.READY);
      expect(res.state.segmentIndex).toBe(2);
      expect(res.state.pauseStartedAt).toBeNull();
      expect(res.state.pauseEvents[0]).toEqual({
        id: "p_1",
        startTime: pauseStartIso,
        endTime: skipIso,
        duration: 45,
        reason: "Manual Pause",
      });
      expect(res.state.sessionStats.totalPauseDuration).toBe(55);
      expect(res.state.segments[1].duration).toBe(30);
      expect(res.state.segments[1].completedAt).toBe(skipIso);
      expect(res.effects.some((e) => e.type === EFFECTS.STOP_TIMER)).toBe(true);
    });

    it("rejects repeated skips, stale expectedSegmentIndex, non-break segments, and invalid phases; FocusControls hides/disables invalid skips", () => {
      const state = buildSessionWithBreak(PHASES.RUNNING);
      // Synthetic double break segment array to ensure same-tick double skip cannot jump two segments
      const multiBreakState = {
        ...state,
        segments: [
          state.segments[0],
          state.segments[1],
          { ...state.segments[1], id: "s2-break", startedAt: null },
        ],
      };

      const first = transition(multiBreakState, {
        type: EVENTS.SKIP_BREAK,
        payload: { expectedSegmentIndex: 1, skippedAtIso: "2026-12-17T10:00:20.000Z", elapsedSeconds: 20 },
      });
      expect(first.state.segmentIndex).toBe(2);

      // Same-tick second click still targeting segmentIndex 1 is rejected
      const staleSecondClick = transition(first.state, {
        type: EVENTS.SKIP_BREAK,
        payload: { expectedSegmentIndex: 1, skippedAtIso: "2026-12-17T10:00:20.100Z", elapsedSeconds: 0 },
      });
      expect(staleSecondClick.state).toBe(first.state);
      expect(staleSecondClick.effects).toEqual([]);

      // Standard focus segment rejects SKIP_BREAK
      const focusState = buildSessionWithBreak(PHASES.RUNNING, { segmentIndex: 0 });
      expect(transition(focusState, { type: EVENTS.SKIP_BREAK }).state).toBe(focusState);

      // Terminal/boot phases reject SKIP_BREAK
      for (const badPhase of [PHASES.IDLE, PHASES.LOADING, PHASES.COMPLETING, PHASES.COMPLETED]) {
        const badState = buildSessionWithBreak(badPhase);
        expect(transition(badState, { type: EVENTS.SKIP_BREAK }).state).toBe(badState);
      }

      // FocusControls hides Skip Break when invalid and renders it in READY/RUNNING/PAUSED breaks
      for (const validPhase of [PHASES.READY, PHASES.RUNNING, PHASES.PAUSED]) {
        const html = renderToStaticMarkup(
          <FocusControls
            phase={validPhase}
            isRunning={validPhase === PHASES.RUNNING}
            isPaused={validPhase === PHASES.PAUSED}
            isCompleting={false}
            currentSegment={{ type: "break", totalDuration: 300 }}
          />
        );
        expect(html).toContain('aria-label="Skip Break"');
      }

      const completedHtml = renderToStaticMarkup(
        <FocusControls
          phase={PHASES.COMPLETED}
          isRunning={false}
          isPaused={false}
          isCompleting={false}
          currentSegment={{ type: "break", totalDuration: 300, completedAt: "2026-12-17T10:05:00.000Z" }}
        />
      );
      expect(completedHtml).not.toContain('aria-label="Skip Break"');
    });
  });

  describe("3. Running & paused timer recovery across reloads", () => {
    it("recovers elapsed running time beyond the last 2-minute checkpoint using startedAt", () => {
      const startIso = "2026-12-17T09:50:00.000Z";
      const reloadNowMs = Date.parse("2026-12-17T09:53:45.000Z"); // 225s elapsed, checkpoint stuck at 120s

      const session = {
        sessionId: "sess-rec-run",
        status: "active",
        plannedDuration: 1500,
        pauseEvents: [],
        sessionSegments: [
          {
            type: "focus",
            totalDuration: 1500,
            duration: 120,
            startedAt: startIso,
            completedAt: null,
          },
        ],
      };

      const res = transition(INITIAL_STATE, {
        type: EVENTS.SESSION_LOADED,
        payload: { session, recoveredAtMs: reloadNowMs },
      });

      expect(res.state.phase).toBe(PHASES.PAUSED);
      expect(res.state.segments[0].elapsedAtPause).toBe(225);
      expect(res.state.segments[0].duration).toBe(225);
    });

    it("does NOT count paused wall-clock time when reloading during an active pause and closes open pause on Resume", () => {
      const startIso = "2026-12-17T09:40:00.000Z";
      const pausedAtIso = "2026-12-17T09:43:00.000Z"; // 180s active before pause
      const reloadNowMs = Date.parse("2026-12-17T09:55:00.000Z"); // paused for 12m (720s) before reload

      const session = {
        sessionId: "sess-rec-paused",
        status: "active",
        plannedDuration: 1500,
        pauseEvents: [
          {
            id: "p_1",
            startTime: pausedAtIso,
            endTime: null,
            duration: 0,
            reason: "Lunch",
          },
        ],
        sessionSegments: [
          {
            type: "focus",
            totalDuration: 1500,
            duration: 180,
            startedAt: startIso,
            completedAt: null,
          },
        ],
      };

      const loaded = transition(INITIAL_STATE, {
        type: EVENTS.SESSION_LOADED,
        payload: { session, recoveredAtMs: reloadNowMs },
      });

      expect(loaded.state.phase).toBe(PHASES.PAUSED);
      expect(loaded.state.segments[0].elapsedAtPause).toBe(180);
      expect(loaded.state.pauseStartedAt).toBe(Date.parse(pausedAtIso));

      // Resuming after reload closes the open pause with full 750s pause duration
      const resumedMs = Date.parse("2026-12-17T09:55:30.000Z");
      const resumed = transition(loaded.state, {
        type: EVENTS.RESUME,
        payload: { resumedAtMs: resumedMs },
      });
      expect(resumed.state.phase).toBe(PHASES.RUNNING);
      expect(resumed.state.pauseEvents[0].duration).toBe(750);
    });

    it("subtracts multiple pause/resume cycles without double-counting and preserves previously completed segments", () => {
      const seg1Start = "2026-12-17T09:30:00.000Z";
      // Timeline on segment 2:
      // 10:00:00 start -> 10:02:00 pause1 (120s active)
      // 10:02:00..10:05:00 pause1 (180s paused)
      // 10:05:00..10:07:30 run (150s active)
      // 10:07:30..10:09:00 pause2 (90s paused)
      // 10:09:00..10:10:40 run (100s active; reload at 10:10:40 with stale checkpoint 270s)
      // Expected total active on segment 2 = 120 + 150 + 100 = 370s (NOT 270 + 640!)
      const seg2Start = "2026-12-17T10:00:00.000Z";
      const reloadMs = Date.parse("2026-12-17T10:10:40.000Z");
      const pauseEvents = [
        {
          id: "p_1",
          startTime: "2026-12-17T10:02:00.000Z",
          endTime: "2026-12-17T10:05:00.000Z",
          duration: 180,
        },
        {
          id: "p_2",
          startTime: "2026-12-17T10:07:30.000Z",
          endTime: "2026-12-17T10:09:00.000Z",
          duration: 90,
        },
        // Overlapping duplicate record should be merged cleanly and never subtracted twice
        {
          id: "p_2_dup",
          startTime: "2026-12-17T10:08:00.000Z",
          endTime: "2026-12-17T10:09:00.000Z",
          duration: 60,
        },
      ];

      const normalised = normaliseSegments(
        [
          {
            type: "focus",
            totalDuration: 1500,
            duration: 1500,
            startedAt: seg1Start,
            completedAt: "2026-12-17T09:55:00.000Z",
          },
          {
            type: "break",
            totalDuration: 300,
            duration: 45,
            startedAt: "2026-12-17T09:55:00.000Z",
            completedAt: "2026-12-17T09:55:45.000Z",
          },
          {
            type: "focus",
            totalDuration: 1500,
            duration: 270,
            startedAt: seg2Start,
            completedAt: null,
          },
        ],
        pauseEvents,
        reloadMs
      );

      expect(normalised[0].elapsedAtPause).toBe(1500);
      expect(normalised[1].elapsedAtPause).toBe(45);
      expect(normalised[2].elapsedAtPause).toBe(370);
    });

    it("handles missing, invalid, or future-skewed timestamps safely without NaN and completes boundary when resumed near end", async () => {
      const nowMs = Date.parse("2026-12-17T10:00:00.000Z");

      expect(
        recoverElapsed(
          { type: "focus", totalDuration: 1500, duration: 95, startedAt: "invalid-iso", completedAt: null },
          nowMs,
          []
        )
      ).toBe(95);

      expect(
        recoverElapsed(
          { type: "focus", totalDuration: 1500, duration: 95, startedAt: "2026-12-17T12:00:00.000Z", completedAt: null },
          nowMs,
          []
        )
      ).toBe(95);

      // Corrupt closed pause interval without valid duration/end falls back cleanly to stored duration
      expect(
        recoverElapsed(
          { type: "focus", totalDuration: 1500, duration: 95, startedAt: "2026-12-17T09:55:00.000Z", completedAt: null },
          nowMs,
          [{ startTime: "bad", endTime: "2026-12-17T09:56:00.000Z" }]
        )
      ).toBe(95);

      // Overshot running reload caps at totalDuration and completes immediately upon Resume
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      sessionServiceMock.getActiveSession.mockResolvedValue({
        sessionId: "sess-overshot",
        status: "active",
        plannedDuration: 1500,
        pauseEvents: [],
        sessionSegments: [
          {
            type: "focus",
            totalDuration: 1500,
            duration: 600,
            startedAt: "2026-12-17T09:30:00.000Z", // 30m ago (> 25m totalDuration)
            completedAt: null,
          },
        ],
      });

      const runner = createHookRunner();
      activeRunnerRef.current = runner;
      runner.mount("rt-overshot", () =>
        useFocusRuntime({
          context: { resume: true },
          settings: { autoStartBreaks: false, breakDuration: 300, breaksNumber: 4, skipBreaks: false },
        })
      );
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      let st = runner.getLatest("rt-overshot");
      expect(st.phase).toBe(PHASES.PAUSED);
      expect(st.segments[0].elapsedAtPause).toBe(1500);

      // Resuming an overshot segment immediately completes at boundary
      st.commands.resume();
      runner.flush();
      await vi.runAllTimersAsync();
      runner.flush();

      st = runner.getLatest("rt-overshot");
      expect(st.phase).toBe(PHASES.COMPLETED);
      expect(sessionServiceMock.updateProgress).toHaveBeenCalledWith(
        expect.objectContaining({ status: "completed", duration: 1500 })
      );
    });

    it("does NOT count waiting time across repeated reloads while recovered in PAUSED, nor invent user pauses", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      // Session started at 09:57:00, reloaded #1 at 10:00:00 (180s elapsed, checkpoint was at 120s)
      const activeSessionPayload = {
        sessionId: "sess-multi-reload",
        status: "active",
        plannedDuration: 1500,
        pauseEvents: [],
        sessionSegments: [
          {
            type: "focus",
            totalDuration: 1500,
            duration: 120,
            startedAt: "2026-12-17T09:57:00.000Z",
            completedAt: null,
          },
        ],
      };
      sessionServiceMock.getActiveSession.mockResolvedValue(activeSessionPayload);

      // Reload #1 at 10:00:00 -> recovers 180s and transitions to PAUSED (0 user pause events)
      const r1 = createHookRunner();
      activeRunnerRef.current = r1;
      r1.mount("reload-1", () =>
        useFocusRuntime({
          userId: "u-repeat",
          context: { resume: true },
          settings: { autoStartBreaks: false, breakDuration: 300, breaksNumber: 4, skipBreaks: false },
        })
      );
      await Promise.resolve();
      await Promise.resolve();
      r1.flush();

      let st = r1.getLatest("reload-1");
      expect(st.phase).toBe(PHASES.PAUSED);
      expect(st.segments[0].elapsedAtPause).toBe(180);
      expect(st.state.pauseEvents).toEqual([]);
      expect(st.sessionStats.pauseCount).toBe(0);
      r1.unmountAll();

      // User waits 10 minutes while recovered session is PAUSED without resuming
      vi.advanceTimersByTime(10 * 60 * 1000); // now = 10:10:00

      // Reload #2 at 10:10:00 -> still 180s elapsed (0s of the 10-minute wait counted)
      const r2 = createHookRunner();
      activeRunnerRef.current = r2;
      r2.mount("reload-2", () =>
        useFocusRuntime({
          userId: "u-repeat",
          context: { resume: true },
          settings: { autoStartBreaks: false, breakDuration: 300, breaksNumber: 4, skipBreaks: false },
        })
      );
      await Promise.resolve();
      await Promise.resolve();
      r2.flush();

      st = r2.getLatest("reload-2");
      expect(st.phase).toBe(PHASES.PAUSED);
      expect(st.segments[0].elapsedAtPause).toBe(180);
      expect(st.state.pauseEvents).toEqual([]);
      expect(st.sessionStats.pauseCount).toBe(0);

      // User resumes at 10:10:00, runs 40s until 10:10:40, and Reload #3 occurs
      st.commands.resume();
      r2.flush();
      await vi.advanceTimersByTimeAsync(40 * 1000); // now = 10:10:40
      r2.unmountAll();

      const r3 = createHookRunner();
      activeRunnerRef.current = r3;
      r3.mount("reload-3", () =>
        useFocusRuntime({
          userId: "u-repeat",
          context: { resume: true },
          settings: { autoStartBreaks: false, breakDuration: 300, breaksNumber: 4, skipBreaks: false },
        })
      );
      await Promise.resolve();
      await Promise.resolve();
      r3.flush();

      st = r3.getLatest("reload-3");
      expect(st.phase).toBe(PHASES.PAUSED);
      expect(st.segments[0].elapsedAtPause).toBe(220); // 180s before wait + 40s after resume
      expect(st.state.pauseEvents).toEqual([]);
      expect(st.sessionStats.pauseCount).toBe(0);
    });

    it("preserves actual recorded duration on partial completed focus segments and early discard", () => {
      const partialCompletedFocus = {
        type: "focus",
        totalDuration: 1500,
        duration: 900,
        startedAt: "2026-12-17T09:40:00.000Z",
        completedAt: "2026-12-17T09:55:00.000Z",
      };
      expect(recoverElapsed(partialCompletedFocus, Date.parse("2026-12-17T10:00:00.000Z"))).toBe(900);

      const normalised = normaliseSegments([partialCompletedFocus], [], Date.parse("2026-12-17T10:00:00.000Z"));
      expect(normalised[0].elapsedAtPause).toBe(900);
      expect(normalised[0].duration).toBe(900);

      // Early termination in UI goes through DISCARD (abandoned), preserving partial elapsed without completedAt
      const runningState = {
        ...INITIAL_STATE,
        phase: PHASES.RUNNING,
        sessionId: "sess-early-discard",
        backendCreated: true,
        segmentIndex: 0,
        segments: [
          {
            type: "focus",
            totalDuration: 1500,
            startedAt: "2026-12-17T09:50:00.000Z",
            completedAt: null,
            elapsedAtPause: 0,
            duration: 0,
          },
        ],
      };
      const discarded = transition(runningState, {
        type: EVENTS.DISCARD,
        payload: { elapsedSeconds: 615 },
      });
      expect(discarded.state.phase).toBe(PHASES.COMPLETED);
      expect(discarded.state.completionType).toBe("abandoned");
      expect(discarded.state.segments[0].completedAt).toBeNull();
      expect(discarded.state.segments[0].duration).toBe(615);
    });
  });

  describe("4. Persistence ordering & anti-duplication across Start Break and Skip Break", () => {
    it("orders segment_complete before subsequent break checkpoint, avoids stale snapshots, and ignores double-clicks", async () => {
      const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
      const ops = [];
      let releaseSeg0Complete;
      const seg0Gate = new Promise((res) => {
        releaseSeg0Complete = res;
      });

      sessionServiceMock.startSession.mockImplementation(async (payload) => {
        ops.push({ kind: "startSession", payload });
        return { success: true };
      });
      sessionServiceMock.updateProgress.mockImplementation(async (payload) => {
        ops.push({ kind: "updateProgress", status: payload.status || null, segment: payload.segment || null });
        if (payload.segment?.segmentIndex === 0 && payload.segment?.completedAt) {
          await seg0Gate;
        }
        return { success: true };
      });
      sessionServiceMock.checkpointProgress.mockImplementation(async (payload) => {
        ops.push({
          kind: "checkpointProgress",
          sessionSegments: payload.sessionSegments.map((s) => ({ ...s })),
        });
        return { success: true };
      });

      const runner = createHookRunner();
      activeRunnerRef.current = runner;
      runner.mount("rt-order", () =>
        useFocusRuntime({
          context: {},
          settings: { autoStartBreaks: false, breakDuration: 300, breaksNumber: 4, skipBreaks: false },
        })
      );
      await Promise.resolve();
      runner.flush();

      const segs = createSegments(3300, 300, 4, { skipBreaks: false });
      runner.getLatest("rt-order").commands.start(segs, 3300);
      // Duplicate rapid start while RUNNING must emit zero extra persistence
      runner.getLatest("rt-order").commands.start(segs, 3300);
      runner.flush();
      await Promise.resolve();
      await Promise.resolve();
      runner.flush();

      expect(sessionServiceMock.startSession).toHaveBeenCalledTimes(1);

      // Complete segment 0 -> segment_complete is in-flight behind seg0Gate
      await vi.advanceTimersByTimeAsync(1500 * 1000);
      runner.flush();

      const readyState = runner.getLatest("rt-order");
      expect(readyState.phase).toBe(PHASES.READY);
      expect(readyState.segmentIndex).toBe(1);

      // Manually start break (plus duplicate click) while seg0Gate is still held
      readyState.commands.start();
      readyState.commands.start();
      runner.flush();

      // Release seg0Complete so PersistenceQueue drains queued break-start progress snapshot
      releaseSeg0Complete();
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
      }
      runner.flush();

      // segment_complete for segment 0 occurred strictly BEFORE the break-start checkpoint,
      // and the checkpoint preserves segment 0's completedAt/duration while carrying break startedAt
      const seg0CompleteIdx = ops.findIndex(
        (o) => o.kind === "updateProgress" && o.segment?.segmentIndex === 0 && o.segment?.completedAt
      );
      const breakCheckpointIdx = ops.findLastIndex(
        (o) => o.kind === "checkpointProgress" && Boolean(o.sessionSegments?.[1]?.startedAt)
      );
      expect(seg0CompleteIdx).toBeGreaterThan(-1);
      expect(breakCheckpointIdx).toBeGreaterThan(seg0CompleteIdx);
      expect(ops[breakCheckpointIdx].sessionSegments[0]).toMatchObject({
        type: "focus",
        duration: 1500,
      });
      expect(ops[breakCheckpointIdx].sessionSegments[0].completedAt).toBeTruthy();
      expect(ops[breakCheckpointIdx].sessionSegments[1].startedAt).toBeTruthy();

      // Advance 25s into break and double-click skipBreak -> exactly one segment_complete for break (duration: 25)
      await vi.advanceTimersByTimeAsync(25 * 1000);
      runner.getLatest("rt-order").commands.skipBreak();
      runner.getLatest("rt-order").commands.skipBreak();
      runner.flush();
      for (let i = 0; i < 8; i += 1) {
        await Promise.resolve();
      }
      runner.flush();

      const breakCompleteCalls = ops.filter(
        (o) => o.kind === "updateProgress" && o.segment?.segmentIndex === 1
      );
      expect(breakCompleteCalls).toHaveLength(1);
      expect(breakCompleteCalls[0].segment.duration).toBe(25);
      expect(breakCompleteCalls[0].segment.completedAt).toBeTruthy();
    });
  });
});
