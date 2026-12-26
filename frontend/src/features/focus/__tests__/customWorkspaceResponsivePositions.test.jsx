import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const hookHarness = vi.hoisted(() => ({ current: null }));

function createProfiler() {
  const nodes = new Map();
  let activeId = null;
  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || next.some((d, i) => !Object.is(d, prev[i]));
  const ensure = (id) => {
    if (!nodes.has(id)) {
      nodes.set(id, {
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
      });
    }
    return nodes.get(id);
  };

  return {
    render(id, Comp, props = {}) {
      const target = Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
      const n = ensure(id);
      n.stateIdx = 0;
      n.refIdx = 0;
      n.memoIdx = 0;
      n.callbackIdx = 0;
      n.effectIdx = 0;
      const prev = activeId;
      activeId = id;
      try {
        return target(props);
      } finally {
        activeId = prev;
      }
    },
    flushEffects() {
      for (const [id, n] of nodes) {
        const prev = activeId;
        activeId = id;
        try {
          for (const eff of n.effects) {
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
    cleanup() {
      for (const n of nodes.values()) {
        for (const eff of n.effects) {
          if (typeof eff?.cleanup === "function") eff.cleanup();
        }
      }
      nodes.clear();
    },
    useState(init) {
      const n = ensure(activeId);
      const idx = n.stateIdx++;
      if (!(idx in n.states)) {
        n.states[idx] = typeof init === "function" ? init() : init;
      }
      const setState = (val) => {
        n.states[idx] = typeof val === "function" ? val(n.states[idx]) : val;
      };
      return [n.states[idx], setState];
    },
    useRef(init) {
      const n = ensure(activeId);
      const idx = n.refIdx++;
      if (!(idx in n.refs)) n.refs[idx] = { current: init };
      return n.refs[idx];
    },
    useMemo(fn, deps) {
      const n = ensure(activeId);
      const idx = n.memoIdx++;
      const prev = n.memos[idx];
      if (!prev || !deps || depsChanged(prev.deps, deps)) {
        n.memos[idx] = { value: fn(), deps };
      }
      return n.memos[idx].value;
    },
    useCallback(fn, deps) {
      const n = ensure(activeId);
      const idx = n.callbackIdx++;
      const prev = n.callbacks[idx];
      if (!prev || !deps || depsChanged(prev.deps, deps)) {
        n.callbacks[idx] = { fn, deps };
      }
      return n.callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const n = ensure(activeId);
      const idx = n.effectIdx++;
      const prev = n.effects[idx];
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      n.effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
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

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const h = () => hookHarness.current;
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => (h() ? h().useState(i) : actual.useState(i)),
      useRef: (i) => (h() ? h().useRef(i) : actual.useRef(i)),
      useMemo: (f, d) => (h() ? h().useMemo(f, d) : actual.useMemo(f, d)),
      useCallback: (f, d) => (h() ? h().useCallback(f, d) : actual.useCallback(f, d)),
      useEffect: (f, d) => (h() ? h().useEffect(f, d) : actual.useEffect(f, d)),
    },
    useState: (i) => (h() ? h().useState(i) : actual.useState(i)),
    useRef: (i) => (h() ? h().useRef(i) : actual.useRef(i)),
    useMemo: (f, d) => (h() ? h().useMemo(f, d) : actual.useMemo(f, d)),
    useCallback: (f, d) => (h() ? h().useCallback(f, d) : actual.useCallback(f, d)),
    useEffect: (f, d) => (h() ? h().useEffect(f, d) : actual.useEffect(f, d)),
  };
});

vi.mock("react-hot-toast", () => ({ default: toastMock }));
vi.mock("@services/userStateService", () => ({
  getUserScopedKey: (k, u) => (u ? `${k}_${u}` : k),
  registerTransientCacheCleaner: () => () => {},
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }) => (open ? React.createElement("div", null, children) : null),
  DialogContent: ({ children }) => React.createElement("div", null, children),
  DialogHeader: ({ children }) => React.createElement("div", null, children),
  DialogTitle: ({ children }) => React.createElement("h2", null, children),
  DialogDescription: ({ children }) => React.createElement("p", null, children),
  DialogFooter: ({ children }) => React.createElement("div", null, children),
}));
vi.mock("@tiptap/react", () => ({ useEditor: () => null, EditorContent: () => null }));
vi.mock("@tiptap/starter-kit", () => ({ default: {} }));
vi.mock("@tiptap/extension-placeholder", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-image", () => ({ default: {} }));

function makeRuntime() {
  return {
    phase: "running",
    sessionId: "sess-cw1-1",
    sessionTitle: "Responsive Focus",
    saveStatus: "saved",
    completionError: null,
    segments: [{ type: "focus", totalDuration: 1500 }],
    segmentIndex: 0,
    currentSegment: { type: "focus", totalDuration: 1500 },
    isRunning: true,
    isPaused: false,
    isIdle: false,
    isCompleted: false,
    isCompleting: false,
    timerRef: { current: null },
    commands: {
      start: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      discard: vi.fn(),
      reset: vi.fn(),
      skipBreak: vi.fn(),
      setTitle: vi.fn(),
      setPauseReason: vi.fn(),
    },
    state: {
      phase: "running",
      plannedDuration: 1500,
      segmentIndex: 0,
      segments: [{ type: "focus", totalDuration: 1500, elapsedAtPause: 0, duration: 0 }],
      taskIds: [],
      sessionTitle: "Responsive Focus",
      pauseEvents: [],
    },
  };
}

describe("CW-1.1 — Responsive Position Preservation", () => {
  let storage;
  let winListeners;
  let resizeObservers;

  beforeEach(() => {
    storage = new Map();
    winListeners = new Map();
    resizeObservers = [];
    hookHarness.current = null;
    toastMock.success.mockReset();
    toastMock.error.mockReset();

    globalThis.requestAnimationFrame = (cb) => {
      cb();
      return 1;
    };
    globalThis.cancelAnimationFrame = vi.fn();

    globalThis.ResizeObserver = class {
      constructor(cb) {
        this.cb = cb;
        resizeObservers.push(this);
      }
      observe() {}
      disconnect() {}
    };

    globalThis.localStorage = {
      getItem: vi.fn((k) => (storage.has(k) ? storage.get(k) : null)),
      setItem: vi.fn((k, v) => storage.set(String(k), String(v))),
      removeItem: vi.fn((k) => storage.delete(String(k))),
    };

    globalThis.window = {
      innerWidth: 1920,
      innerHeight: 1080,
      addEventListener: vi.fn((ev, cb) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev).add(cb);
      }),
      removeEventListener: vi.fn((ev, cb) => winListeners.get(ev)?.delete(cb)),
    };

    globalThis.document = {
      title: "Focus",
      visibilityState: "visible",
      fullscreenElement: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  });

  afterEach(() => {
    hookHarness.current?.cleanup();
    hookHarness.current = null;
    vi.restoreAllMocks();
  });

  it("1. Keeps a centered timer centered across fullscreen (1920px) and restored widths (1440px, 1280px, 1100px, 900px)", async () => {
    const { computeAnchorX, fitLayoutToContainer } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );

    const timerWidth = 352;
    const fullscreenX = (1920 - timerWidth) / 2; // 784
    const anchorX = computeAnchorX(fullscreenX, timerWidth, 1920);
    expect(anchorX).toBe(0.5);

    const canonical = [
      {
        id: "timer-center",
        type: "timer",
        visible: true,
        layout: {
          x: fullscreenX,
          y: 208,
          width: timerWidth,
          height: 416,
          zIndex: 1,
          anchorX,
          referenceWidth: 1920,
        },
        config: {},
      },
    ];

    for (const width of [1920, 1440, 1280, 1100, 900]) {
      const rendered = fitLayoutToContainer(canonical, width, COMPONENT_REGISTRY);
      const r = rendered[0].layout;
      const center = r.x + r.width / 2;
      expect(Math.abs(center - width / 2)).toBeLessThanOrEqual(1);
      expect(r.y).toBe(208);
      expect(r.width).toBe(timerWidth);
    }
  });

  it("2 & 3. Preserves left-aligned, right-aligned, and mixed-dimension components across widths", async () => {
    const { SNAP_GRID, computeAnchorX, fitLayoutToContainer } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );

    const canonical = [
      {
        id: "left-task",
        type: "task",
        visible: true,
        layout: {
          x: SNAP_GRID,
          y: 16,
          width: 480,
          height: 160,
          zIndex: 1,
          anchorX: computeAnchorX(SNAP_GRID, 480, 1920),
          referenceWidth: 1920,
        },
      },
      {
        id: "right-notes",
        type: "notes",
        visible: true,
        layout: {
          x: 1920 - SNAP_GRID - 432,
          y: 16,
          width: 432,
          height: 416,
          zIndex: 1,
          anchorX: computeAnchorX(1920 - SNAP_GRID - 432, 432, 1920),
          referenceWidth: 1920,
        },
      },
      {
        id: "center-controls",
        type: "controls",
        visible: true,
        layout: {
          x: (1920 - 352) / 2,
          y: 520,
          width: 352,
          height: 160,
          zIndex: 1,
          anchorX: computeAnchorX((1920 - 352) / 2, 352, 1920),
          referenceWidth: 1920,
        },
      },
      {
        id: "center-banner",
        type: "motivation",
        visible: true,
        layout: {
          x: (1920 - 768) / 2,
          y: 700,
          width: 768,
          height: 96,
          zIndex: 1,
          anchorX: computeAnchorX((1920 - 768) / 2, 768, 1920),
          referenceWidth: 1920,
        },
      },
    ];

    for (const width of [1600, 1280, 1100]) {
      const rendered = fitLayoutToContainer(canonical, width, COMPONENT_REGISTRY);
      const leftTask = rendered.find((i) => i.id === "left-task").layout;
      const rightNotes = rendered.find((i) => i.id === "right-notes").layout;
      const centerControls = rendered.find((i) => i.id === "center-controls").layout;
      const centerBanner = rendered.find((i) => i.id === "center-banner").layout;

      expect(leftTask.x).toBe(SNAP_GRID);
      expect(rightNotes.x + rightNotes.width).toBe(width - SNAP_GRID);
      expect(Math.abs(centerControls.x + centerControls.width / 2 - width / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(centerBanner.x + centerBanner.width / 2 - width / 2)).toBeLessThanOrEqual(1);
    }
  });

  it("4, 5, 6 & 7. Handles 1920->1100->1920, 1920->900->1920, and 10 repeated resize cycles with zero drift and zero canonical mutation", async () => {
    const { fitLayoutToContainer } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );

    const canonical = [
      {
        id: "t-1",
        type: "timer",
        visible: true,
        layout: {
          x: 784,
          y: 192,
          width: 352,
          height: 416,
          zIndex: 1,
          anchorX: 0.5,
          referenceWidth: 1920,
        },
      },
      {
        id: "c-1",
        type: "controls",
        visible: true,
        layout: {
          x: 784,
          y: 624,
          width: 352,
          height: 160,
          zIndex: 1,
          anchorX: 0.5,
          referenceWidth: 1920,
        },
      },
    ];
    const snapshot = JSON.stringify(canonical);

    // 1920 -> 1100 -> 1920
    const r1100 = fitLayoutToContainer(canonical, 1100, COMPONENT_REGISTRY);
    expect(r1100[0].layout.x).toBe(374);
    const backFrom1100 = fitLayoutToContainer(canonical, 1920, COMPONENT_REGISTRY);
    expect(backFrom1100[0].layout.x).toBe(784);
    expect(backFrom1100).toBe(canonical);

    // 1920 -> 900 -> 1920
    const r900 = fitLayoutToContainer(canonical, 900, COMPONENT_REGISTRY);
    expect(r900[0].layout.x).toBe(274);
    const backFrom900 = fitLayoutToContainer(canonical, 1920, COMPONENT_REGISTRY);
    expect(backFrom900[0].layout.x).toBe(784);

    // 10 repeated resize cycles produce identical coordinates and never mutate canonical
    for (let cycle = 0; cycle < 10; cycle++) {
      for (const w of [1100, 900, 1440, 1920]) {
        const out = fitLayoutToContainer(canonical, w, COMPONENT_REGISTRY);
        if (w === 1920) {
          expect(out[0].layout.x).toBe(784);
          expect(out[1].layout.x).toBe(784);
        }
      }
    }
    expect(JSON.stringify(canonical)).toBe(snapshot);
  });

  it("8. Dragging in fullscreen preserves centered placement in restored view, dragging in restored view preserves placement in fullscreen, and window resize never saves", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );

    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-drag",
      JSON.stringify({
        schemaVersion: 1,
        referenceWidth: 1920,
        instances: [
          {
            id: "drag-timer",
            type: "timer",
            visible: true,
            layout: { x: 16, y: 16, width: 352, height: 416, zIndex: 1 },
            config: {},
          },
        ],
      })
    );

    const profiler = createProfiler();
    hookHarness.current = profiler;

    const baseProps = {
      userId: "user-drag",
      runtime: makeRuntime(),
      settings: {},
      notesProps: { notes: [], tasks: [] },
      todos: [],
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
      sessionReview: {},
      onDistractionToggle: vi.fn(),
      navContext: null,
      handleStart: vi.fn(),
      handleStop: vi.fn(),
      handleReset: vi.fn(),
      selectedDuration: 1500,
      setSelectedDuration: vi.fn(),
    };

    const canvasEl = { clientWidth: 1920, getBoundingClientRect: () => ({ top: 140 }) };
    const renderCW = () => {
      const tree = profiler.render("CW-Drag", CustomWorkspace, baseProps);
      const canvasNode = findElements(tree, (n) => n.props?.ref)[0];
      if (canvasNode) canvasNode.props.ref.current = canvasEl;
      profiler.flushEffects();
      return {
        toolbar: findElements(tree, (n) => n.type === WorkspaceToolbar)[0],
        timer: findElements(tree, (n) => n.type === WorkspaceWidget).find(
          (w) => w.props.widget.id === "drag-timer"
        ),
      };
    };

    let view = renderCW();
    view.toolbar.props.setIsEditMode(true);
    view = renderCW();

    // Drag timer from left (16) to exact center of 1920px (784 -> dx = 768)
    view.timer.props.onDragStart("drag-timer", {
      clientX: 100,
      clientY: 100,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    winListeners.get("pointermove")?.forEach((cb) => cb({ clientX: 868, clientY: 100 }));
    winListeners.get("pointerup")?.forEach((cb) => cb({ clientX: 868, clientY: 100 }));
    view = renderCW();

    const savedAfterFullscreenDragRaw = JSON.parse(
      globalThis.localStorage.getItem("focus_custom_workspace_v4_user-drag")
    );
    const savedAfterFullscreenDrag = (savedAfterFullscreenDragRaw.workspace ?? savedAfterFullscreenDragRaw).instances[0].layout;
    expect(savedAfterFullscreenDrag.x).toBe(784);
    expect(savedAfterFullscreenDrag.anchorX).toBe(0.5);
    expect(savedAfterFullscreenDrag.referenceWidth).toBe(1920);

    // Resize to restored 1088px (grid-aligned width) -> timer stays centered AND localStorage.setItem is NOT called!
    const setItemCountBeforeResize = globalThis.localStorage.setItem.mock.calls.length;
    canvasEl.clientWidth = 1088;
    globalThis.window.innerWidth = 1088;
    resizeObservers[resizeObservers.length - 1].cb([{ contentRect: { width: 1088 } }]);
    winListeners.get("resize")?.forEach((cb) => cb());
    view = renderCW();

    expect(view.timer.props.widget.layout.x).toBe(368);
    expect(view.timer.props.widget.layout.x + view.timer.props.widget.layout.width / 2).toBe(544);
    expect(globalThis.localStorage.setItem.mock.calls.length).toBe(setItemCountBeforeResize);

    // Now drag timer flush right inside restored 1088px (x = 1088 - 16 - 352 = 720 -> dx = 352)
    view.timer.props.onDragStart("drag-timer", {
      clientX: 400,
      clientY: 100,
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    });
    winListeners.get("pointermove")?.forEach((cb) => cb({ clientX: 752, clientY: 100 }));
    winListeners.get("pointerup")?.forEach((cb) => cb({ clientX: 752, clientY: 100 }));
    view = renderCW();

    // Return to fullscreen 1920px -> timer remains aligned flush right!
    canvasEl.clientWidth = 1920;
    globalThis.window.innerWidth = 1920;
    resizeObservers[resizeObservers.length - 1].cb([{ contentRect: { width: 1920 } }]);
    winListeners.get("resize")?.forEach((cb) => cb());
    view = renderCW();
    expect(view.timer.props.widget.layout.x + view.timer.props.widget.layout.width).toBe(
      1920 - 16
    );
  });

  it("9. Resolves unavoidable collisions deterministically at constrained widths without mutating canonical layout", async () => {
    const { SNAP_GRID, rectsOverlap, fitLayoutToContainer } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );

    const canonical = [
      {
        id: "left-notes",
        type: "notes",
        visible: true,
        layout: { x: 16, y: 16, width: 432, height: 320, zIndex: 1, anchorX: 0, referenceWidth: 1920 },
      },
      {
        id: "mid-chk-1",
        type: "checklist",
        visible: true,
        layout: { x: 784, y: 16, width: 352, height: 320, zIndex: 1, anchorX: 0.5, referenceWidth: 1920 },
      },
      {
        id: "right-chk-2",
        type: "checklist",
        visible: true,
        layout: { x: 1552, y: 16, width: 352, height: 320, zIndex: 1, anchorX: 1, referenceWidth: 1920 },
      },
    ];
    const snapshot = JSON.stringify(canonical);

    const constrainedA = fitLayoutToContainer(canonical, 820, COMPONENT_REGISTRY);
    const constrainedB = fitLayoutToContainer(canonical, 820, COMPONENT_REGISTRY);

    // Deterministic output across runs
    expect(constrainedA).toEqual(constrainedB);

    // Bounded inside [SNAP_GRID, 820 - SNAP_GRID] with zero overlaps
    for (let i = 0; i < constrainedA.length; i++) {
      const a = constrainedA[i].layout;
      expect(a.x).toBeGreaterThanOrEqual(SNAP_GRID);
      expect(a.x + a.width).toBeLessThanOrEqual(820 - SNAP_GRID);
      for (let j = i + 1; j < constrainedA.length; j++) {
        expect(rectsOverlap(constrainedA[i], constrainedA[j])).toBe(false);
      }
    }

    // Canonical source untouched
    expect(JSON.stringify(canonical)).toBe(snapshot);
  });

  it("10. Supports legacy workspaces with explicit referenceWidth option and preserves anchor fields through schema sanitization", async () => {
    const { fitLayoutToContainer } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );
    const { sanitizeWorkspace } = await import(
      "../components/workspace/custom/workspaceSchema.js"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );

    const sanitized = sanitizeWorkspace({
      schemaVersion: 1,
      referenceWidth: 1920,
      instances: [
        {
          id: "legacy-centered-timer",
          type: "timer",
          visible: true,
          layout: { x: 784, y: 208, width: 352, height: 416, zIndex: 1, anchorX: 0.5, referenceWidth: 1920 },
          config: {},
        },
        {
          id: "legacy-no-anchor",
          type: "controls",
          visible: true,
          layout: { x: 784, y: 640, width: 352, height: 160, zIndex: 1 },
          config: {},
        },
      ],
    });

    expect(sanitized.instances[0].layout.anchorX).toBe(0.5);
    expect(sanitized.instances[0].layout.referenceWidth).toBe(1920);
    expect(sanitized.instances[1].layout.anchorX).toBeUndefined();

    const projected = fitLayoutToContainer(sanitized.instances, 1100, COMPONENT_REGISTRY, {
      referenceWidth: sanitized.referenceWidth,
    });
    expect(projected[0].layout.x).toBe(374);
    expect(projected[1].layout.x).toBe(374);
  });
});
