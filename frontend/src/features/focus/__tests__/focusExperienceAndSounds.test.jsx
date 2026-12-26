import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PHASES, EVENTS, EFFECTS } from "../runtime/constants.js";
import { createSegments } from "../runtime/segmentUtils.js";
import { transition, INITIAL_STATE } from "../runtime/focusReducer.js";
import {
  SOUND_ASSETS,
  createTransitionFeedbackController,
  playAudioAsset,
  showTransitionNotification,
  getBrowserNotificationsEnabled,
  setBrowserNotificationsEnabled,
} from "../utils/transitionFeedback.js";
import {
  resolveFocusTaskTitle,
  resolveAuthoritativeSessionContext,
  getActivePauseReason,
} from "../utils/sessionContext.js";

function createHookRunner() {
  const nodes = new Map();
  const dirtyIds = new Set();
  let activeId = null;

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  }

  function ensure(id) {
    if (!nodes.has(id)) {
      nodes.set(id, {
        id,
        states: [],
        refs: [],
        memos: [],
        callbacks: [],
        effects: [],
        renders: 0,
        lastOut: null,
        stateIdx: 0,
        refIdx: 0,
        memoIdx: 0,
        callbackIdx: 0,
        effectIdx: 0,
      });
    }
    return nodes.get(id);
  }

  return {
    dirtyIds,
    renderComponent(id, Comp, props = {}) {
      const target = Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
      const node = ensure(id);
      dirtyIds.delete(id);
      node.stateIdx = 0;
      node.refIdx = 0;
      node.memoIdx = 0;
      node.callbackIdx = 0;
      node.effectIdx = 0;
      node.renders += 1;

      const prev = activeId;
      activeId = id;
      try {
        node.lastOut = target(props);
      } finally {
        activeId = prev;
      }
      return node.lastOut;
    },
    flushEffects() {
      for (const node of Array.from(nodes.values())) {
        const prev = activeId;
        activeId = node.id;
        try {
          for (const eff of node.effects) {
            if (eff && eff.pending) {
              eff.pending = false;
              if (typeof eff.cleanup === "function") eff.cleanup();
              eff.cleanup = eff.fn();
            }
          }
        } finally {
          activeId = prev;
        }
      }
    },
    renderAndFlush(id, CompOrFn, props = {}) {
      let out = this.renderComponent(id, CompOrFn, props);
      this.flushEffects();
      let guard = 0;
      while (dirtyIds.has(id) && guard++ < 15) {
        out = this.renderComponent(id, CompOrFn, props);
        this.flushEffects();
      }
      return out;
    },
    unmountAll() {
      for (const node of nodes.values()) {
        for (const eff of node.effects) {
          if (typeof eff?.cleanup === "function") eff.cleanup();
        }
      }
      nodes.clear();
      dirtyIds.clear();
    },
    useState(initial) {
      const id = activeId;
      const node = ensure(id);
      const idx = node.stateIdx++;
      if (!(idx in node.states)) {
        node.states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        const prev = node.states[idx];
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (!Object.is(prev, next)) {
          node.states[idx] = next;
          dirtyIds.add(id);
        }
      };
      return [node.states[idx], setState];
    },
    useReducer(reducer, init) {
      const id = activeId;
      const node = ensure(id);
      const idx = node.stateIdx++;
      if (!(idx in node.states)) {
        node.states[idx] = init;
      }
      const dispatch = (action) => {
        const prev = node.states[idx];
        const next = reducer(prev, action);
        if (!Object.is(prev, next)) {
          node.states[idx] = next;
          dirtyIds.add(id);
        }
      };
      return [node.states[idx], dispatch];
    },
    useRef(initial) {
      const node = ensure(activeId);
      const idx = node.refIdx++;
      if (!(idx in node.refs)) node.refs[idx] = { current: initial };
      return node.refs[idx];
    },
    useMemo(fn, deps) {
      const node = ensure(activeId);
      const idx = node.memoIdx++;
      const prev = node.memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        node.memos[idx] = { value: fn(), deps };
      }
      return node.memos[idx].value;
    },
    useCallback(fn, deps) {
      const node = ensure(activeId);
      const idx = node.callbackIdx++;
      const prev = node.callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        node.callbacks[idx] = { fn, deps };
      }
      return node.callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const node = ensure(activeId);
      const idx = node.effectIdx++;
      const prev = node.effects[idx];
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      node.effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
  };
}

const runnerHolder = vi.hoisted(() => ({ current: null }));
const mockSessionService = vi.hoisted(() => ({
  getActiveSession: vi.fn(),
  startSession: vi.fn(),
  updateProgress: vi.fn(),
  checkpointProgress: vi.fn(),
  sessionFeedback: vi.fn(),
}));
const mockUserService = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const r = () => runnerHolder.current;
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => r().useState(i),
      useReducer: (red, i) => r().useReducer(red, i),
      useRef: (i) => r().useRef(i),
      useMemo: (fn, d) => r().useMemo(fn, d),
      useCallback: (fn, d) => r().useCallback(fn, d),
      useEffect: (fn, d) => r().useEffect(fn, d),
    },
    useState: (i) => r().useState(i),
    useReducer: (red, i) => r().useReducer(red, i),
    useRef: (i) => r().useRef(i),
    useMemo: (fn, d) => r().useMemo(fn, d),
    useCallback: (fn, d) => r().useCallback(fn, d),
    useEffect: (fn, d) => r().useEffect(fn, d),
  };
});

vi.mock("../../../../services/sessionService.js", () => ({
  default: mockSessionService,
}));
vi.mock("@services/sessionService.js", () => ({
  default: mockSessionService,
}));
vi.mock("../../../../services/userService.js", () => ({
  default: mockUserService,
}));
vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@tiptap/react", () => ({
  useEditor: () => ({
    getHTML: () => "",
    commands: { setContent: vi.fn(), focus: vi.fn() },
    isActive: () => false,
    can: () => ({ undo: () => false, redo: () => false }),
  }),
  EditorContent: () => null,
}));
vi.mock("@tiptap/starter-kit", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-image", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-placeholder", () => ({ default: { configure: () => ({}) } }));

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

function collectNodes(node, predicate, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const child of node) collectNodes(child, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props?.children) collectNodes(node.props.children, predicate, acc);
  return acc;
}

describe("Batch 3.1 — Focus Experience and Interaction Improvements", () => {
  beforeEach(() => {
    runnerHolder.current = createHookRunner();
    installMockStorage();
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockSessionService.startSession.mockResolvedValue({ success: true });
    mockSessionService.updateProgress.mockResolvedValue({ success: true });
    mockSessionService.checkpointProgress.mockResolvedValue({ success: true });
    mockUserService.getSettings.mockResolvedValue({ settings: {} });
    mockUserService.updateSettings.mockResolvedValue({ settings: {} });
    if (typeof globalThis.window === "undefined") {
      globalThis.window = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }
    if (typeof globalThis.document === "undefined") {
      globalThis.document = {
        visibilityState: "visible",
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    }
  });

  afterEach(() => {
    runnerHolder.current?.unmountAll();
    vi.clearAllMocks();
    delete globalThis.Notification;
  });

  it("plays focus and break completion sounds, respects disabled settings, handles autoplay errors, and deduplicates duplicate transitions", async () => {
    const played = [];
    const notifications = [];

    class MockNotification {
      static permission = "granted";
      constructor(title, opts) {
        this.title = title;
        this.opts = opts;
        notifications.push({ title, opts });
      }
    }

    const controller = createTransitionFeedbackController({
      createAudio: (src) => ({
        volume: 1,
        play: () => {
          played.push(src);
          return Promise.resolve();
        },
      }),
      NotificationCtor: MockNotification,
    });

    // 1. Focus segment completes
    const resFocus = controller.handleTransition(
      {
        event: "segment_complete",
        segType: "focus",
        sessionId: "sess-1",
        segmentIndex: 0,
        completedAtIso: "2026-12-16T10:25:00.000Z",
        sessionTitle: "Deep Design",
      },
      { isSoundEnabled: true, soundOnTransition: true, browserNotifications: true }
    );
    expect(resFocus).toEqual({ deduplicated: false, playedSound: true, notified: true });
    expect(played).toEqual([SOUND_ASSETS.focusComplete]);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].title).toBe("Focus Block Complete");

    // 2. Duplicate rapid transition for exact same boundary -> suppressed
    const dupRes = controller.handleTransition(
      {
        event: "segment_complete",
        segType: "focus",
        sessionId: "sess-1",
        segmentIndex: 0,
        completedAtIso: "2026-12-16T10:25:00.000Z",
      },
      { isSoundEnabled: true, soundOnTransition: true, browserNotifications: true }
    );
    expect(dupRes).toEqual({ deduplicated: true, playedSound: false, notified: false });
    expect(played).toHaveLength(1);
    expect(notifications).toHaveLength(1);

    // 3. Break segment completes -> plays break sound
    controller.handleTransition(
      {
        event: "segment_complete",
        segType: "break",
        sessionId: "sess-1",
        segmentIndex: 1,
        completedAtIso: "2026-12-16T10:30:00.000Z",
      },
      { isSoundEnabled: true, soundOnTransition: true, browserNotifications: false }
    );
    expect(played).toEqual([SOUND_ASSETS.focusComplete, SOUND_ASSETS.breakComplete]);

    // 4. Sound disabled -> zero audio played
    const resMuted = controller.handleTransition(
      {
        event: "session_complete",
        segType: "focus",
        sessionId: "sess-1",
        segmentIndex: 2,
        completedAtIso: "2026-12-16T10:55:00.000Z",
      },
      { isSoundEnabled: false, soundOnTransition: true, browserNotifications: false }
    );
    expect(resMuted.playedSound).toBe(false);
    expect(played).toHaveLength(2);

    // 5. Autoplay rejection & sync throw never propagate errors
    await expect(
      Promise.resolve(
        playAudioAsset(SOUND_ASSETS.focusComplete, () => ({
          play: () => Promise.reject(new DOMException("NotAllowedError")),
        }))
      )
    ).resolves.toBe(true);
    expect(
      playAudioAsset(SOUND_ASSETS.focusComplete, () => {
        throw new Error("Audio blocked");
      })
    ).toBe(false);

    // 6. Denied permission never fires notifications or throws
    MockNotification.permission = "denied";
    expect(
      showTransitionNotification(
        { event: "session_complete", segType: "focus" },
        { enabled: true, NotificationCtor: MockNotification }
      )
    ).toBeNull();

    // 7. Reset clears dedupe state for subsequent runs
    controller.reset();
    const afterReset = controller.handleTransition(
      {
        event: "segment_complete",
        segType: "focus",
        sessionId: "sess-1",
        segmentIndex: 0,
        completedAtIso: "2026-12-16T10:25:00.000Z",
      },
      { isSoundEnabled: true, soundOnTransition: true, browserNotifications: false }
    );
    expect(afterReset.deduplicated).toBe(false);
    expect(afterReset.playedSound).toBe(true);
  });

  it("NotificationSettings handles default, granted, and denied browser permission states on user interaction only", async () => {
    const requestPermissionSpy = vi.fn().mockResolvedValue("granted");
    globalThis.Notification = class {
      static permission = "default";
      static requestPermission = requestPermissionSpy;
    };

    const { NotificationSettings } = await import("../../settings/components/NotificationSettings.jsx");
    const r = runnerHolder.current;

    let tree = r.renderComponent("NotifSettings", NotificationSettings);
    r.flushEffects();

    // Never prompts on mount without user click
    expect(requestPermissionSpy).not.toHaveBeenCalled();

    const findNotifSwitch = (root) =>
      collectNodes(root, (n) => n.props?.["aria-label"] === "Browser Transition Notifications")[0];

    // User clicks toggle -> calls requestPermission and stores local preference (never touches userService.updateSettings)
    await findNotifSwitch(tree).props.onClick();
    expect(requestPermissionSpy).toHaveBeenCalledTimes(1);
    expect(getBrowserNotificationsEnabled("user-1")).toBe(true);
    expect(mockUserService.updateSettings).not.toHaveBeenCalled();

    // Denied permission disables toggle gracefully without requesting again
    requestPermissionSpy.mockClear();
    globalThis.Notification.permission = "denied";
    setBrowserNotificationsEnabled("user-1", false);
    tree = r.renderComponent("NotifSettings-denied", NotificationSettings);
    r.flushEffects();
    const deniedBtn = findNotifSwitch(tree);
    expect(deniedBtn.props.disabled).toBe(true);
    await deniedBtn.props.onClick();
    expect(requestPermissionSpy).not.toHaveBeenCalled();
    expect(getBrowserNotificationsEnabled("user-1")).toBe(false);
  });

  it("respects settings.skipBreaks in segment creation, runtime start, and between consecutive sessions", async () => {
    // Direct createSegments parity
    const withBreaks = createSegments(3600, 300, 4, { skipBreaks: false });
    expect(withBreaks.some((s) => s.type === "break")).toBe(true);

    const skippedBreaks = createSegments(3600, 300, 4, { skipBreaks: true });
    expect(skippedBreaks).toHaveLength(1);
    expect(skippedBreaks[0].type).toBe("focus");
    expect(skippedBreaks[0].totalDuration).toBe(3600);

    const { useFocusRuntime } = await import("../hooks/useFocusRuntime.js");
    const r = runnerHolder.current;

    let currentSettings = {
      focusDuration: 3600,
      breakDuration: 300,
      breaksNumber: 4,
      skipBreaks: true,
      autoStartBreaks: true,
    };

    let rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    expect(rt.phase).toBe(PHASES.IDLE);

    // Session 1 with skipBreaks: true -> single uninterrupted focus segment
    rt.commands.start(undefined, 3600);
    rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    expect(rt.segments).toHaveLength(1);
    expect(rt.segments[0].type).toBe("focus");
    expect(rt.segments[0].totalDuration).toBe(3600);

    // Verify pause -> setPauseReason -> resume persists updated pause reason cleanly
    await Promise.resolve();
    await Promise.resolve();
    rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    rt.commands.pause();
    rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    rt.commands.setPauseReason("Emergency");
    rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    expect(rt.state.pauseEvents[0].reason).toBe("Emergency");
    await rt.commands.forceSave();
    expect(
      mockSessionService.updateProgress.mock.calls.some(
        ([arg]) => arg?.pauseEvents?.[0]?.reason === "Emergency"
      )
    ).toBe(true);

    // Reset and switch skipBreaks to false between sessions
    rt.commands.reset();
    currentSettings = { ...currentSettings, skipBreaks: false };
    rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    rt.commands.start(undefined, 3600);
    rt = r.renderAndFlush("runtime-skip", () =>
      useFocusRuntime({ context: {}, settings: currentSettings, userId: "user-1" })
    );
    expect(rt.segments.some((s) => s.type === "break")).toBe(true);
  });

  it("records pause reasons on pauseEvents independently of distraction tags and avoids fake Break default", async () => {
    const started = transition(
      { ...INITIAL_STATE, backendCreated: true, sessionId: "sess-p1" },
      {
        type: EVENTS.START,
        payload: {
          segments: [{ type: "focus", totalDuration: 1500, duration: 0, elapsedAtPause: 0 }],
          startedAtIso: "2026-12-16T09:00:00.000Z",
        },
      }
    ).state;

    // Pause defaults open record to 'Manual Pause', and getActivePauseReason returns null until user picks
    const pausedRes = transition(started, {
      type: EVENTS.PAUSE,
      payload: { pausedAtMs: 1000000, elapsedSeconds: 120 },
    });
    expect(pausedRes.state.phase).toBe(PHASES.PAUSED);
    expect(pausedRes.state.pauseEvents[0].reason).toBe("Manual Pause");
    expect(getActivePauseReason(pausedRes.state.pauseEvents, true)).toBeNull();

    // Selecting 'Meeting' updates open pause event & emits PATCH_PAUSE_REASON
    const reasonRes = transition(pausedRes.state, {
      type: EVENTS.SET_PAUSE_REASON,
      payload: { reason: "Meeting" },
    });
    expect(reasonRes.state.pauseEvents[0].reason).toBe("Meeting");
    expect(getActivePauseReason(reasonRes.state.pauseEvents, true)).toBe("Meeting");
    expect(reasonRes.effects.some((e) => e.type === EFFECTS.PATCH_PAUSE_REASON)).toBe(true);

    // Resuming closes the pause event while keeping the recorded reason
    const resumedRes = transition(reasonRes.state, {
      type: EVENTS.RESUME,
      payload: { resumedAtMs: 1060000 },
    });
    expect(resumedRes.state.pauseEvents[0].reason).toBe("Meeting");
    expect(resumedRes.state.pauseEvents[0].duration).toBe(60);

    // FocusControls renders NO selected chip by default before choosing a pause reason,
    // calls onSelectPauseReason (not distractions), and supports custom reason input
    const { FocusControls } = await import("../components/workspace/FocusControls.jsx");
    const r = runnerHolder.current;
    const onSelectPauseReason = vi.fn();

    let ctrlTree = r.renderComponent("Controls", FocusControls, {
      phase: PHASES.PAUSED,
      isRunning: false,
      isPaused: true,
      isCompleting: false,
      currentSegment: { type: "focus", totalDuration: 1500 },
      activePauseReason: null,
      onStart: vi.fn(),
      onPause: vi.fn(),
      onResume: vi.fn(),
      onStop: vi.fn(),
      onReset: vi.fn(),
      onSkipBreak: vi.fn(),
      onSelectPauseReason,
    });

    const buttons = collectNodes(ctrlTree, (n) => n.type === "button" && typeof n.props?.onClick === "function");
    const breakChip = buttons.find((b) => JSON.stringify(b.props.children).includes("Break"));
    const meetingChip = buttons.find((b) => JSON.stringify(b.props.children).includes("Meeting"));
    const customChip = buttons.find((b) => JSON.stringify(b.props.children).includes("Custom"));

    // Not defaulted to Break!
    expect(breakChip.props["aria-pressed"]).toBe(false);
    expect(JSON.stringify(ctrlTree)).not.toContain("Paused · Break");

    meetingChip.props.onClick();
    expect(onSelectPauseReason).toHaveBeenCalledWith("Meeting");

    // Re-render with authoritative activePauseReason="Meeting"
    ctrlTree = r.renderComponent("Controls", FocusControls, {
      phase: PHASES.PAUSED,
      isRunning: false,
      isPaused: true,
      isCompleting: false,
      currentSegment: { type: "focus", totalDuration: 1500 },
      activePauseReason: "Meeting",
      onStart: vi.fn(),
      onPause: vi.fn(),
      onResume: vi.fn(),
      onStop: vi.fn(),
      onReset: vi.fn(),
      onSkipBreak: vi.fn(),
      onSelectPauseReason,
    });
    expect(JSON.stringify(ctrlTree)).toContain("Paused · Meeting");

    // Custom reason input submits custom reason cleanly
    customChip.props.onClick();
    ctrlTree = r.renderComponent("Controls", FocusControls, {
      phase: PHASES.PAUSED,
      isRunning: false,
      isPaused: true,
      isCompleting: false,
      currentSegment: { type: "focus", totalDuration: 1500 },
      activePauseReason: "Meeting",
      onStart: vi.fn(),
      onPause: vi.fn(),
      onResume: vi.fn(),
      onStop: vi.fn(),
      onReset: vi.fn(),
      onSkipBreak: vi.fn(),
      onSelectPauseReason,
    });
    const customInput = collectNodes(
      ctrlTree,
      (n) => n.type === "input" && n.props?.["aria-label"] === "Custom pause reason"
    )[0];
    expect(customInput).toBeTruthy();
    customInput.props.onChange({ target: { value: "Doorbell delivery" } });
    ctrlTree = r.renderComponent("Controls", FocusControls, {
      phase: PHASES.PAUSED,
      isRunning: false,
      isPaused: true,
      isCompleting: false,
      currentSegment: { type: "focus", totalDuration: 1500 },
      activePauseReason: "Meeting",
      onStart: vi.fn(),
      onPause: vi.fn(),
      onResume: vi.fn(),
      onStop: vi.fn(),
      onReset: vi.fn(),
      onSkipBreak: vi.fn(),
      onSelectPauseReason,
    });
    const form = collectNodes(ctrlTree, (n) => n.type === "form")[0];
    form.props.onSubmit({ preventDefault: vi.fn() });
    expect(onSelectPauseReason).toHaveBeenCalledWith("Doorbell delivery");
  });

  it("preserves routine & schedule context across session resume, navigation loss, and Standard/Zen/Custom workspaces", async () => {
    // Backend recovery restores routine context & scheduleSnapshot
    const loaded = transition(INITIAL_STATE, {
      type: EVENTS.SESSION_LOADED,
      payload: {
        session: {
          sessionId: "sess-routine-1",
          status: "active",
          title: "Untitled Work",
          plannedDuration: 1500,
          routineOccurrenceId: "ro-1",
          routineStepOccurrenceId: "rso-1",
          routineTitle: "Morning Flow",
          routineStepTitle: "Stretch & Hydrate",
          sessionSegments: [{ type: "focus", totalDuration: 1500, duration: 300 }],
          pauseEvents: [{ id: "p_1", startTime: "2026-12-16T08:00:00.000Z", endTime: null, reason: "Phone Call" }],
        },
      },
    }).state;

    expect(loaded.routineStepOccurrenceId).toBe("rso-1");
    expect(loaded.routineTitle).toBe("Morning Flow");
    expect(loaded.routineStepTitle).toBe("Stretch & Hydrate");
    expect(loaded.source).toBe("today");

    // Stale unrelated navContext does NOT override authoritative runtime state
    const staleNav = { source: "planner", title: "Old Task" };
    expect(resolveFocusTaskTitle({ runtimeState: loaded, sessionTitle: loaded.sessionTitle, navContext: staleNav })).toBe(
      "Morning Flow: Stretch & Hydrate"
    );
    const resolvedCtx = resolveAuthoritativeSessionContext({
      runtimeState: loaded,
      navContext: staleNav,
    });
    expect(resolvedCtx.routineStepOccurrenceId).toBe("rso-1");
    expect(resolvedCtx.routineTitle).toBe("Morning Flow");

    // FocusTaskCard preserves Routine badge even with null navContext
    const { FocusTaskCard } = await import("../components/task/FocusTaskCard.jsx");
    const r = runnerHolder.current;
    const cardTree = r.renderComponent("TaskCard", FocusTaskCard, {
      taskTitle: "Morning Flow: Stretch & Hydrate",
      setTaskTitle: vi.fn(),
      navContext: null,
      runtimeState: loaded,
      currentSegment: loaded.segments[0],
      segmentIndex: 0,
      totalSegments: 1,
      plannedDuration: 1500,
    });
    expect(JSON.stringify(cardTree)).toContain("Routine • Morning Flow");

    // Standard, Zen, and Custom workspaces all isolate pause reason from onDistractionToggle
    const onDistractionToggle = vi.fn();
    const setPauseReason = vi.fn();
    const mockRuntime = {
      phase: PHASES.PAUSED,
      sessionId: loaded.sessionId,
      sessionTitle: loaded.sessionTitle,
      currentSegment: loaded.segments[0],
      segmentIndex: 0,
      segments: loaded.segments,
      isRunning: false,
      isPaused: true,
      isIdle: false,
      isCompleted: false,
      isCompleting: false,
      state: loaded,
      commands: {
        start: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        setPauseReason,
        skipBreak: vi.fn(),
        setTitle: vi.fn(),
      },
    };

    const { StandardWorkspace } = await import("../components/workspace/standard/StandardWorkspace.jsx");
    const { ZenWorkspace } = await import("../components/workspace/zen/ZenWorkspace.jsx");
    const { CustomWorkspace } = await import("../components/workspace/custom/CustomWorkspace.jsx");
    const { WidgetInstanceRenderer } = await import("../components/workspace/custom/WidgetInstanceRenderer.jsx");

    const stdTree = r.renderComponent("StdWS", StandardWorkspace, {
      runtime: mockRuntime,
      timerData: { elapsed: 300, timeLeft: 1200 },
      todos: [],
      navContext: null,
      handleStart: vi.fn(),
      handleStop: vi.fn(),
      handleReset: vi.fn(),
      selectedDuration: 1500,
      setSelectedDuration: vi.fn(),
      showQuotes: false,
      setShowQuotes: vi.fn(),
      onDistractionToggle,
      onUpdateTodoTitle: vi.fn(),
    });
    const zenTree = r.renderComponent("ZenWS", ZenWorkspace, {
      runtime: mockRuntime,
      timerData: { elapsed: 300, timeLeft: 1200 },
      todos: [],
      navContext: null,
      handleStart: vi.fn(),
      handleStop: vi.fn(),
      handleReset: vi.fn(),
      selectedDuration: 1500,
      setSelectedDuration: vi.fn(),
      toggleZenMode: vi.fn(),
      onDistractionToggle,
      onUpdateTodoTitle: vi.fn(),
    });
    const customTree = r.renderComponent("CustomWS", CustomWorkspace, {
      userId: "user-1",
      runtime: mockRuntime,
      timerData: { elapsed: 300, timeLeft: 1200 },
      settings: {},
      notesProps: null,
      todos: [],
      newTodo: "",
      setNewTodo: vi.fn(),
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
      onUpdateTodoTitle: vi.fn(),
      sessionReview: { distractions: "" },
      onDistractionToggle,
      navContext: null,
      handleStart: vi.fn(),
      handleStop: vi.fn(),
      handleReset: vi.fn(),
      selectedDuration: 1500,
      setSelectedDuration: vi.fn(),
    });

    const expandCustomRenderers = (node) => {
      const rendererNodes = collectNodes(node, (n) => n.type === WidgetInstanceRenderer);
      return rendererNodes.map((rn) => WidgetInstanceRenderer.type(rn.props));
    };

    for (const [label, tree] of [
      ["Standard", stdTree],
      ["Zen", zenTree],
      ["Custom", [customTree, ...expandCustomRenderers(customTree)]],
    ]) {
      const taskCard = collectNodes(tree, (n) => n.props?.taskTitle && n.props?.setTaskTitle)[0];
      expect(taskCard?.props?.taskTitle, `${label} taskTitle`).toBe("Morning Flow: Stretch & Hydrate");
      expect(taskCard?.props?.runtimeState, `${label} runtimeState`).toBe(loaded);

      const controls = collectNodes(tree, (n) => typeof n.props?.onSelectPauseReason === "function")[0];
      expect(controls.props.activePauseReason, `${label} activePauseReason`).toBe("Phone Call");
      controls.props.onSelectPauseReason("Lunch");
    }

    expect(setPauseReason).toHaveBeenCalledTimes(3);
    expect(onDistractionToggle).not.toHaveBeenCalled();
  });

  it("wires FocusProvider end-to-end audio playback (/focus_ended.wav & /break_ended.wav), preference gating, and autoplay failure safety", async () => {
    const playedUrls = [];
    let failPlay = false;
    globalThis.Audio = class MockAudio {
      constructor(src) {
        this.src = src;
        this.volume = 1;
      }
      play() {
        playedUrls.push(this.src);
        if (failPlay) {
          return Promise.reject(new DOMException("Autoplay prevented"));
        }
        return Promise.resolve();
      }
    };

    try {
      const { FocusProvider } = await import("../contexts/FocusContext.jsx");
      const r = runnerHolder.current;

      const extractCtx = (providerTree) => providerTree.props.children.props.value;

      let tree = r.renderAndFlush("FocusProvider", FocusProvider, {
        children: null,
        initialContext: {},
      });
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      tree = r.renderAndFlush("FocusProvider", FocusProvider, {
        children: null,
        initialContext: {},
      });

      let ctx = extractCtx(tree);
      expect(ctx.runtime.phase).toBe(PHASES.IDLE);

      // Start 2-segment session (focus 2s + break 2s + focus 2s)
      ctx.runtime.commands.start([
        { type: "focus", totalDuration: 2, startedAt: null, completedAt: null, elapsedAtPause: 0, duration: 0 },
        { type: "break", totalDuration: 2, startedAt: null, completedAt: null, elapsedAtPause: 0, duration: 0 },
        { type: "focus", totalDuration: 2, startedAt: null, completedAt: null, elapsedAtPause: 0, duration: 0 },
      ]);
      tree = r.renderAndFlush("FocusProvider", FocusProvider, { children: null, initialContext: {} });
      ctx = extractCtx(tree);

      // Complete focus segment -> plays /focus_ended.wav
      ctx.runtime.dispatch({
        type: EVENTS.SEGMENT_COMPLETE,
        payload: { completedAtIso: "2026-12-16T10:00:02.000Z" },
      });
      tree = r.renderAndFlush("FocusProvider", FocusProvider, { children: null, initialContext: {} });
      expect(playedUrls).toEqual(["/focus_ended.wav"]);

      // Complete break segment -> plays /break_ended.wav even when Audio.play() rejects autoplay
      failPlay = true;
      ctx = extractCtx(tree);
      ctx.runtime.dispatch({
        type: EVENTS.SEGMENT_COMPLETE,
        payload: { completedAtIso: "2026-12-16T10:00:04.000Z" },
      });
      tree = r.renderAndFlush("FocusProvider", FocusProvider, { children: null, initialContext: {} });
      await Promise.resolve();
      expect(playedUrls).toEqual(["/focus_ended.wav", "/break_ended.wav"]);

      // Disable sound effects -> final segment completion plays nothing
      failPlay = false;
      ctx = extractCtx(tree);
      ctx.setSetting("isSoundEnabled", false);
      tree = r.renderAndFlush("FocusProvider", FocusProvider, { children: null, initialContext: {} });
      ctx = extractCtx(tree);
      ctx.runtime.dispatch({
        type: EVENTS.SEGMENT_COMPLETE,
        payload: { completedAtIso: "2026-12-16T10:00:06.000Z" },
      });
      r.renderAndFlush("FocusProvider", FocusProvider, { children: null, initialContext: {} });
      expect(playedUrls).toEqual(["/focus_ended.wav", "/break_ended.wav"]);
    } finally {
      delete globalThis.Audio;
    }
  });
});
