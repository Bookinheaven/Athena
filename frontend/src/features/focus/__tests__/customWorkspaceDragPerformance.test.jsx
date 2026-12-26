import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

/**
 * Lightweight React tree profiler modeling React.memo shallow prop comparison,
 * useState, useRef, useMemo, useCallback, useEffect, and RAF/timer tracking.
 */
function createWorkspaceProfiler() {
  const nodes = new Map();
  const dirtyIds = new Set();
  let activeId = null;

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
        lastProps: null,
        hasRendered: false,
        comp: null,
        stateIdx: 0,
        refIdx: 0,
        memoIdx: 0,
        callbackIdx: 0,
        effectIdx: 0,
      });
    }
    return nodes.get(id);
  }

  const profiler = {
    dirtyIds,
    renderComponent(id, Comp, props = {}) {
      const isMemo = Comp?.$$typeof === Symbol.for("react.memo");
      const target = isMemo ? Comp.type : Comp;
      const node = ensure(id);
      node.comp = Comp;

      if (isMemo && node.hasRendered && !dirtyIds.has(id) && shallowEqual(node.lastProps, props)) {
        return node.lastOut;
      }

      node.lastProps = props;
      node.hasRendered = true;
      dirtyIds.delete(id);
      node.stateIdx = 0;
      node.refIdx = 0;
      node.memoIdx = 0;
      node.callbackIdx = 0;
      node.effectIdx = 0;
      node.renders += 1;

      const prevId = activeId;
      activeId = id;
      let out;
      try {
        out = target(props);
        node.lastOut = out;
      } finally {
        activeId = prevId;
      }
      return out;
    },
    flushEffects() {
      for (const node of Array.from(nodes.values())) {
        const prevId = activeId;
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
          activeId = prevId;
        }
      }
    },
    getRenders(id) {
      return nodes.get(id)?.renders || 0;
    },
    unmountAll() {
      for (const node of nodes.values()) {
        for (const eff of node.effects) {
          if (typeof eff?.cleanup === "function") {
            eff.cleanup();
            eff.cleanup = null;
          }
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

  return profiler;
}

const profilerHolder = vi.hoisted(() => ({ current: null }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const h = () => profilerHolder.current;
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => h().useState(i),
      useRef: (i) => h().useRef(i),
      useMemo: (fn, d) => h().useMemo(fn, d),
      useCallback: (fn, d) => h().useCallback(fn, d),
      useEffect: (fn, d) => h().useEffect(fn, d),
    },
    useState: (i) => h().useState(i),
    useRef: (i) => h().useRef(i),
    useMemo: (fn, d) => h().useMemo(fn, d),
    useCallback: (fn, d) => h().useCallback(fn, d),
    useEffect: (fn, d) => h().useEffect(fn, d),
  };
});

vi.mock("@services/userStateService", () => ({
  getUserScopedKey: (k, u) => `${k}_${u || "anon"}`,
  registerTransientCacheCleaner: () => () => {},
}));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("../components/workspace/custom/WorkspaceToolbar.jsx", () => ({
  WorkspaceToolbar: () => null,
}));
vi.mock("../components/workspace/custom/WidgetPalette.jsx", () => ({
  WidgetPalette: () => null,
}));
vi.mock("../components/task/FocusTaskCard.jsx", () => ({ FocusTaskCard: () => null }));
vi.mock("../components/workspace/FocusTimerDisplay.jsx", () => ({ FocusTimerDisplay: () => null }));
vi.mock("../components/workspace/FocusControls.jsx", () => ({ FocusControls: () => null }));
vi.mock("../components/task/TodoList.jsx", () => ({ TodoList: () => null }));
vi.mock("../components/progress/CurrentProgress.jsx", () => ({ CurrentProgress: () => null }));
vi.mock("../components/notes/Notes.jsx", () => ({ Notes: () => null }));
vi.mock("../components/workspace/custom/widgets/DistractionsWidget.jsx", () => ({
  DistractionsWidget: () => null,
}));
vi.mock("../components/workspace/custom/widgets/SessionStatsWidget.jsx", () => ({
  SessionStatsWidget: () => null,
}));
vi.mock("../components/shared/MotivationalBanner.jsx", () => ({
  MotivationalBanner: () => null,
}));

function installWorkspaceEnv() {
  const storage = new Map();
  let setItemCount = 0;
  let stringifyCalls = 0;
  const winListeners = new Map();
  const rafQueue = new Map();
  let rafSeq = 0;
  let rafScheduled = 0;

  globalThis.localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: vi.fn((k, v) => {
      setItemCount += 1;
      storage.set(String(k), String(v));
    }),
  };

  globalThis.window = {
    innerWidth: 1280,
    confirm: vi.fn(() => true),
    addEventListener: vi.fn((ev, cb) => {
      if (!winListeners.has(ev)) winListeners.set(ev, new Set());
      winListeners.get(ev).add(cb);
    }),
    removeEventListener: vi.fn((ev, cb) => {
      winListeners.get(ev)?.delete(cb);
    }),
  };

  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };

  globalThis.requestAnimationFrame = vi.fn((cb) => {
    rafScheduled += 1;
    const id = ++rafSeq;
    const t = setTimeout(() => {
      rafQueue.delete(id);
      cb(Date.now());
    }, 16);
    rafQueue.set(id, t);
    return id;
  });

  globalThis.cancelAnimationFrame = vi.fn((id) => {
    const t = rafQueue.get(id);
    if (t != null) {
      clearTimeout(t);
      rafQueue.delete(id);
    }
  });

  const origStringify = JSON.stringify;
  const stringifySpy = vi.spyOn(JSON, "stringify").mockImplementation((...args) => {
    stringifyCalls += 1;
    return origStringify(...args);
  });

  return {
    storage,
    stringifySpy,
    getStats: () => ({
      setItemCount,
      stringifyCalls,
      rafScheduled,
      pendingRafs: rafQueue.size,
      activeMoveListeners: winListeners.get("pointermove")?.size || 0,
    }),
    dispatchWin(ev, payload = {}) {
      winListeners.get(ev)?.forEach((cb) => cb(payload));
    },
  };
}

function findElements(node, predicate, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const item of node) findElements(item, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props?.children) findElements(node.props.children, predicate, acc);
  return acc;
}

describe("Batch 2.4 — CustomWorkspace Drag/Resize Baseline Probe", () => {
  let env;

  beforeEach(() => {
    vi.useFakeTimers();
    profilerHolder.current = createWorkspaceProfiler();
    env = installWorkspaceEnv();
  });

  afterEach(() => {
    env?.stringifySpy?.mockRestore();
    profilerHolder.current?.unmountAll();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("measures drag render counts, collision calls, RAF scheduling, and storage writes over 60 pointermove events", async () => {
    const layoutMod = await import("../components/workspace/custom/layoutEngine.js");
    const collisionSpy = vi.spyOn(layoutMod, "findNearestFreePosition");
    const { CustomWorkspace } = await import("../components/workspace/custom/CustomWorkspace.jsx");
    const { WorkspaceWidget } = await import("../components/workspace/custom/WorkspaceWidget.jsx");

    const runtime = {
      phase: "idle",
      sessionTitle: "Deep Work",
      currentSegment: { type: "focus", totalDuration: 1500 },
      segmentIndex: 0,
      segments: [{ type: "focus", totalDuration: 1500 }],
      isRunning: false,
      isPaused: false,
      isIdle: true,
      isCompleted: false,
      isCompleting: false,
      timerRef: { current: null },
      commands: { start: vi.fn(), pause: vi.fn(), resume: vi.fn(), skipBreak: vi.fn(), setTitle: vi.fn() },
      state: { plannedDuration: 1500, taskIds: [], isScheduled: false, scheduleBlockId: null },
    };

    const props = {
      userId: "user-1",
      runtime,
      settings: {},
      notesProps: { notes: [], tasks: [], createNote: vi.fn(), updateNote: vi.fn(), deleteNote: vi.fn() },
      todos: [],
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
    };

    const p = profilerHolder.current;

    const renderCustom = () => {
      const tree = p.renderComponent("CustomWorkspace", CustomWorkspace, props);
      const toolbars = findElements(tree, (n) => n.props?.setIsEditMode);
      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      for (const wEl of widgets) {
        p.renderComponent(`Widget:${wEl.props.widget.id}`, WorkspaceWidget, wEl.props);
      }
      p.flushEffects();
      return { tree, toolbars, widgets };
    };

    let view = renderCustom();
    // Enable edit mode
    view.toolbars[0].props.setIsEditMode(true);
    view = renderCustom();

    const dragTarget = view.widgets.find((w) => w.props.widget.type === "timer");
    const timerWidgetId = dragTarget.props.widget.id;
    const startDrag = dragTarget.props.onDragStart;

    const baseWorkspaceRenders = p.getRenders("CustomWorkspace");
    const baseTimerRenders = p.getRenders(`Widget:${timerWidgetId}`);
    const notesWidgetId = view.widgets.find((w) => w.props.widget.type === "notes").props.widget.id;
    const baseSiblingRenders = p.getRenders(`Widget:${notesWidgetId}`);
    const baseStats = env.getStats();
    collisionSpy.mockClear();

    // Begin drag at (200, 300)
    startDrag(timerWidgetId, {
      clientX: 200,
      clientY: 300,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    if (p.dirtyIds.size > 0) view = renderCustom();

    // Send 60 raw pointermove events across 20 animation frames (3 moves per 16ms frame)
    for (let i = 1; i <= 60; i++) {
      env.dispatchWin("pointermove", { clientX: 200 + i * 3, clientY: 300 + i * 2 });
      if (i % 3 === 0) {
        vi.advanceTimersByTime(16);
      }
      if (p.dirtyIds.size > 0) {
        view = renderCustom();
      }
    }

    const midStats = env.getStats();

    // End drag cleanly
    env.dispatchWin("pointerup", {});
    vi.advanceTimersByTime(500);
    if (p.dirtyIds.size > 0) {
      view = renderCustom();
    }

    const endStats = env.getStats();

    const workspaceRendersDuringDrag = p.getRenders("CustomWorkspace") - baseWorkspaceRenders;
    const draggedWidgetRenders = p.getRenders(`Widget:${timerWidgetId}`) - baseTimerRenders;
    const siblingWidgetRenders = p.getRenders(`Widget:${notesWidgetId}`) - baseSiblingRenders;
    const collisionCallsDuring60Moves = collisionSpy.mock.calls.length;
    const rafScheduledDuringDrag = midStats.rafScheduled - baseStats.rafScheduled;
    const storageWritesDuringMove = midStats.setItemCount - baseStats.setItemCount;
    const storageWritesTotal = endStats.setItemCount - baseStats.setItemCount;

    console.log(
      "BATCH_2_4_AFTER=" +
        JSON.stringify({
          workspaceRendersDuringDrag,
          draggedWidgetRenders,
          siblingWidgetRenders,
          collisionCallsDuring60Moves,
          rafScheduledDuringDrag,
          storageWritesDuringMove,
          storageWritesTotal,
        })
    );

    // 1. Multiple pointer events coalesced into 20 animation frames (+start +drop = 22)
    expect(rafScheduledDuringDrag).toBe(20);
    expect(workspaceRendersDuringDrag).toBeLessThanOrEqual(22);
    expect(draggedWidgetRenders).toBeLessThanOrEqual(22);
    // 2. Sibling widgets (e.g. notes) never re-render during drag
    expect(siblingWidgetRenders).toBe(0);
    // 3. Collision checks run at most once per unique snapped grid cell (<< 60)
    expect(collisionCallsDuring60Moves).toBeLessThanOrEqual(20);
    // 4 & 5. Zero localStorage writes during move; exactly 1 final persistence write on drop
    expect(storageWritesDuringMove).toBe(0);
    expect(storageWritesTotal).toBe(1);
    expect(endStats.activeMoveListeners).toBe(0);
  });

  it("skips updates when snapped coordinates do not change and ignores pointer movement during sub-pixel jitter", async () => {
    const layoutMod = await import("../components/workspace/custom/layoutEngine.js");
    const collisionSpy = vi.spyOn(layoutMod, "findNearestFreePosition");
    const { CustomWorkspace } = await import("../components/workspace/custom/CustomWorkspace.jsx");
    const { WorkspaceWidget } = await import("../components/workspace/custom/WorkspaceWidget.jsx");

    const props = {
      userId: "user-jitter",
      runtime: {
        phase: "idle",
        sessionTitle: "Work",
        currentSegment: { type: "focus", totalDuration: 1500 },
        segmentIndex: 0,
        segments: [{ type: "focus", totalDuration: 1500 }],
        isRunning: false,
        isPaused: false,
        isIdle: true,
        isCompleted: false,
        isCompleting: false,
        timerRef: { current: null },
        commands: {},
        state: { plannedDuration: 1500, taskIds: [] },
      },
      settings: {},
      notesProps: null,
      todos: [],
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
    };

    const p = profilerHolder.current;
    const renderCustom = () => {
      const tree = p.renderComponent("CustomWorkspace", CustomWorkspace, props);
      const toolbars = findElements(tree, (n) => n.props?.setIsEditMode);
      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      p.flushEffects();
      return { tree, toolbars, widgets };
    };

    let view = renderCustom();
    view.toolbars[0].props.setIsEditMode(true);
    view = renderCustom();

    const timerWidgetId = view.widgets.find((w) => w.props.widget.type === "timer").props.widget.id;
    const startDrag = view.widgets.find((w) => w.props.widget.id === timerWidgetId).props.onDragStart;
    const baseRenders = p.getRenders("CustomWorkspace");
    collisionSpy.mockClear();

    // Start at (200, 300), move within +/-2px (same snapped 16px cell) across multiple frames
    startDrag(timerWidgetId, { clientX: 200, clientY: 300, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    view = renderCustom();

    env.dispatchWin("pointermove", { clientX: 202, clientY: 301 });
    vi.advanceTimersByTime(16);
    if (p.dirtyIds.size > 0) view = renderCustom();

    // Exact duplicate coordinates produce 0 extra renders
    const rendersAt202 = p.getRenders("CustomWorkspace");
    env.dispatchWin("pointermove", { clientX: 202, clientY: 301 });
    vi.advanceTimersByTime(16);
    expect(p.dirtyIds.size).toBe(0);
    expect(p.getRenders("CustomWorkspace")).toBe(rendersAt202);

    // Zero collision searches occurred inside the same snapped cell!
    expect(collisionSpy).toHaveBeenCalledTimes(0);

    // Move just past boundary clamped at x < SNAP_GRID (negative dx) & verify WorkspaceWidget uses transform
    env.dispatchWin("pointermove", { clientX: -500, clientY: 300 });
    vi.advanceTimersByTime(16);
    view = renderCustom();
    const draggedEl = view.widgets.find((w) => w.props.widget.type === "timer");
    const renderedDragDom = p.renderComponent(`Widget:${timerWidgetId}`, WorkspaceWidget, draggedEl.props);
    expect(renderedDragDom.props.style.transform).toContain("translate3d(");
    expect(renderedDragDom.props.className).toContain("transition-none");

    // Pointer cancel restores original committed layout with ZERO storage writes
    const statsBeforeCancel = env.getStats().setItemCount;
    env.dispatchWin("pointercancel", {});
    if (p.dirtyIds.size > 0) view = renderCustom();
    expect(env.getStats().setItemCount).toBe(statsBeforeCancel);
    expect(p.getRenders("CustomWorkspace") - baseRenders).toBeGreaterThan(0);
    expect(env.getStats().pendingRafs).toBe(0);
    expect(env.getStats().activeMoveListeners).toBe(0);
  });

  it("handles resize RAF coalescing, Escape cancellation, unmount cleanup, consecutive drags, and storage restoration", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { createDefaultWorkspace } = await import(
      "../components/workspace/custom/workspaceSchema.js"
    );
    const { WorkspaceWidget } = await import("../components/workspace/custom/WorkspaceWidget.jsx");

    // Seed saved v3 layout and verify v3 -> v4 migration & restoration on initial mount
    const baseV1 = createDefaultWorkspace();
    const savedV3 = baseV1.instances.map((w) =>
      w.type === "checklist"
        ? { id: w.type, visible: w.visible, x: 400, y: 448, width: 384, height: 400, zIndex: w.layout.zIndex }
        : { id: w.type, visible: w.visible, ...w.layout }
    );
    globalThis.localStorage.setItem("focus_custom_layout_v3_user-save", JSON.stringify(savedV3));

    const props = {
      userId: "user-save",
      runtime: {
        phase: "idle",
        sessionTitle: "Work",
        currentSegment: { type: "focus", totalDuration: 1500 },
        segmentIndex: 0,
        segments: [{ type: "focus", totalDuration: 1500 }],
        isRunning: false,
        isPaused: false,
        isIdle: true,
        isCompleted: false,
        isCompleting: false,
        timerRef: { current: null },
        commands: {},
        state: { plannedDuration: 1500, taskIds: [] },
      },
      settings: {},
      notesProps: null,
      todos: [],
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
    };

    const p = profilerHolder.current;
    const renderCustom = () => {
      const tree = p.renderComponent("CustomWorkspace", CustomWorkspace, props);
      const toolbars = findElements(tree, (n) => n.props?.setIsEditMode);
      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      p.flushEffects();
      return { tree, toolbars, widgets };
    };

    let view = renderCustom();
    const restoredChecklist = view.widgets.find((w) => w.props.widget.type === "checklist");
    const checklistWidgetId = restoredChecklist.props.widget.id;
    expect(restoredChecklist.props.widget.layout).toMatchObject({ x: 400, y: 448, width: 384, height: 400 });

    view.toolbars[0].props.setIsEditMode(true);
    view = renderCustom();

    // Consecutive drag 1 -> move down +48px (stays x=400 clear of neighbors, y=496) + commit
    const startDragChecklist = view.widgets.find((w) => w.props.widget.id === checklistWidgetId).props.onDragStart;
    startDragChecklist(checklistWidgetId, { clientX: 420, clientY: 460, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    view = renderCustom();
    env.dispatchWin("pointermove", { clientX: 420, clientY: 508 });
    vi.advanceTimersByTime(16);
    if (p.dirtyIds.size > 0) view = renderCustom();
    env.dispatchWin("pointerup", {});
    view = renderCustom();

    const persistedRaw = JSON.parse(globalThis.localStorage.getItem("focus_custom_workspace_v4_user-save"));
    const persistedAfterDrag = persistedRaw.workspace ?? persistedRaw;
    const afterDragChecklist = persistedAfterDrag.instances.find((w) => w.type === "checklist");
    // Seeded width 384 at x=400 extends to 796px (overlapping notes at x=752),
    // so collision resolution places it cleanly below notes at y=640.
    expect(afterDragChecklist.layout).toMatchObject({ x: 400, y: 640 });
    // Legacy v3 backup key remains retained
    expect(globalThis.localStorage.getItem("focus_custom_layout_v3_user-save")).toBeTruthy();

    // Resize start -> move -> Escape cancels without persisting
    const writesBeforeResize = env.getStats().setItemCount;
    const startResize = view.widgets.find((w) => w.props.widget.id === checklistWidgetId).props.onResizeStart;
    startResize(checklistWidgetId, { clientX: 500, clientY: 500, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    view = renderCustom();
    env.dispatchWin("pointermove", { clientX: 548, clientY: 532 });
    vi.advanceTimersByTime(16);
    if (p.dirtyIds.size > 0) view = renderCustom();
    expect(env.getStats().setItemCount).toBe(writesBeforeResize);

    env.dispatchWin("keydown", { key: "Escape" });
    view = renderCustom();
    expect(env.getStats().setItemCount).toBe(writesBeforeResize);
    expect(env.getStats().activeMoveListeners).toBe(0);

    // Resize start -> commit writes once
    const startResizeAgain = view.widgets.find((w) => w.props.widget.id === checklistWidgetId).props.onResizeStart;
    startResizeAgain(checklistWidgetId, { clientX: 500, clientY: 500, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    view = renderCustom();
    env.dispatchWin("pointermove", { clientX: 532, clientY: 532 });
    vi.advanceTimersByTime(16);
    if (p.dirtyIds.size > 0) view = renderCustom();
    env.dispatchWin("pointerup", {});
    view = renderCustom();
    expect(env.getStats().setItemCount).toBe(writesBeforeResize + 1);

    // Drag in progress + unmount cleans up RAF & listeners
    const timerWidgetId = view.widgets.find((w) => w.props.widget.type === "timer").props.widget.id;
    const dragUnmount = view.widgets.find((w) => w.props.widget.id === timerWidgetId).props.onDragStart;
    dragUnmount(timerWidgetId, { clientX: 100, clientY: 100, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    env.dispatchWin("pointermove", { clientX: 120, clientY: 120 });
    expect(env.getStats().pendingRafs).toBe(1);

    p.unmountAll();
    expect(env.getStats().pendingRafs).toBe(0);
    expect(env.getStats().activeMoveListeners).toBe(0);
  });

  it("findNearestFreePosition preserves deterministic nearest-free semantics and exits early when crowded or out of width", async () => {
    const { findNearestFreePosition, SNAP_GRID } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );

    // Busy obstacle at (16, 16)
    const obstacles = [{ id: "a", visible: true, x: 16, y: 16, width: 320, height: 160 }];
    const pos = findNearestFreePosition({
      targetX: 16,
      targetY: 16,
      width: 320,
      height: 160,
      otherWidgets: obstacles,
      containerWidth: 1200,
    });
    // Closest non-overlapping slot is directly below: 16 + 160 + 12 = 188 -> grid 192 (step 11 < step 21 right)
    expect(pos).toEqual({ x: 16, y: 192 });

    // When vertical gap below is narrow or square prefers left/right: test tall obstacle (160x320)
    const tallObstacles = [{ id: "t", visible: true, x: 16, y: 16, width: 160, height: 320 }];
    const posRight = findNearestFreePosition({
      targetX: 16,
      targetY: 16,
      width: 160,
      height: 320,
      otherWidgets: tallObstacles,
      containerWidth: 1200,
    });
    expect(posRight).toEqual({ x: 192, y: 16 });

    // Widget wider than container exits directly to stacked fallback without ringing search
    const fallback = findNearestFreePosition({
      targetX: 16,
      targetY: 16,
      width: 900,
      height: 200,
      otherWidgets: obstacles,
      containerWidth: 600,
    });
    expect(fallback.x).toBe(SNAP_GRID);
    expect(fallback.y).toBeGreaterThan(176);
  });
});
