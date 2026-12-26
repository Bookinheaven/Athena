import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));
const navigateMock = vi.hoisted(() => vi.fn());
const hookHarness = vi.hoisted(() => ({ current: null }));

function createTreeProfiler() {
  const nodes = new Map();
  let activeId = null;

  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || next.some((d, i) => !Object.is(d, prev[i]));

  const shallowEqual = (a, b) => {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.is(a[k], b[k]));
  };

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
        renders: 0,
        lastProps: null,
        hasRendered: false,
      });
    }
    return nodes.get(id);
  };

  return {
    getRenders(id) {
      return nodes.get(id)?.renders || 0;
    },
    render(id, Comp, props = {}) {
      const target = Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
      const isMemo = Comp?.$$typeof === Symbol.for("react.memo");
      const n = ensure(id);

      if (isMemo && n.hasRendered && shallowEqual(n.lastProps, props)) {
        return null;
      }

      n.lastProps = props;
      n.hasRendered = true;
      n.stateIdx = 0;
      n.refIdx = 0;
      n.memoIdx = 0;
      n.callbackIdx = 0;
      n.effectIdx = 0;
      n.renders += 1;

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
          if (typeof eff?.cleanup === "function") {
            eff.cleanup();
            eff.cleanup = null;
          }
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
      if (!(idx in n.refs)) {
        n.refs[idx] = { current: init };
      }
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

vi.mock("react-hot-toast", () => ({
  default: toastMock,
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => navigateMock,
}));

vi.mock("@services/userStateService", () => ({
  getUserScopedKey: (k, u) => (u ? `${k}_${u}` : k),
  registerTransientCacheCleaner: () => () => {},
}));

vi.mock("@services/streakService", () => ({
  default: { fetchStreakDetails: vi.fn().mockResolvedValue({ currentStreak: 2 }) },
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }) => (open ? React.createElement("div", null, children) : null),
  DialogContent: ({ children }) => React.createElement("div", null, children),
  DialogHeader: ({ children }) => React.createElement("div", null, children),
  DialogTitle: ({ children }) => React.createElement("h2", null, children),
  DialogDescription: ({ children }) => React.createElement("p", null, children),
  DialogFooter: ({ children }) => React.createElement("div", null, children),
}));

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }) => React.createElement("div", null, children),
  DropdownMenuTrigger: ({ children, ...rest }) => React.createElement("button", rest, children),
  DropdownMenuContent: ({ children }) => React.createElement("div", null, children),
  DropdownMenuItem: ({ children }) => React.createElement("div", null, children),
  DropdownMenuSeparator: () => null,
}));

vi.mock("@tiptap/react", () => ({
  useEditor: () => null,
  EditorContent: () => null,
}));
vi.mock("@tiptap/starter-kit", () => ({ default: {} }));
vi.mock("@tiptap/extension-placeholder", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-image", () => ({ default: {} }));

function makeRuntime() {
  return {
    phase: "running",
    sessionId: "sess-cw1",
    sessionTitle: "Modular Builder",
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
      sessionTitle: "Modular Builder",
      pauseEvents: [],
    },
  };
}

describe("Athena CW-1 — Component Registry, Multi-Instance Model & Layout Engine", () => {
  let storage;
  let winListeners;
  let docListeners;

  beforeEach(() => {
    storage = new Map();
    winListeners = new Map();
    docListeners = new Map();
    hookHarness.current = null;
    toastMock.success.mockReset();
    toastMock.error.mockReset();

    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    };

    globalThis.localStorage = {
      getItem: vi.fn((k) => (storage.has(k) ? storage.get(k) : null)),
      setItem: vi.fn((k, v) => storage.set(String(k), String(v))),
      removeItem: vi.fn((k) => storage.delete(String(k))),
    };

    globalThis.window = {
      innerWidth: 1280,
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
      addEventListener: vi.fn((ev, cb) => {
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev).add(cb);
      }),
      removeEventListener: vi.fn((ev, cb) => docListeners.get(ev)?.delete(cb)),
    };
  });

  afterEach(() => {
    hookHarness.current?.cleanup();
    hookHarness.current = null;
    vi.restoreAllMocks();
  });

  it("1 & 2. Migrates legacy v3 layout to versioned v1 instance schema deterministically, preserves hidden widgets, retains v3 backup, and avoids duplication on repeated runs", async () => {
    const {
      WORKSPACE_SCHEMA_VERSION,
      loadWorkspaceForUser,
      migrateLegacyV3Layout,
    } = await import("../components/workspace/custom/workspaceSchema.js");

    const v3Layout = [
      { id: "task", visible: true, x: 32, y: 32, width: 640, height: 176, zIndex: 3 },
      { id: "stats", visible: false, x: 752, y: 16, width: 432, height: 176, zIndex: 1 },
      { id: "timer", visible: true, x: 16, y: 224, width: 352, height: 416, zIndex: 2 },
    ];
    globalThis.localStorage.setItem("focus_custom_layout_v3_user-migrate", JSON.stringify(v3Layout));

    const first = loadWorkspaceForUser("user-migrate");
    expect(first.migrated).toBe(true);
    expect(first.workspace.schemaVersion).toBe(WORKSPACE_SCHEMA_VERSION);

    const taskInst = first.workspace.instances.find((i) => i.type === "task");
    const statsInst = first.workspace.instances.find((i) => i.type === "stats");
    expect(taskInst.id).not.toBe("task");
    expect(taskInst.visible).toBe(true);
    expect(taskInst.layout).toMatchObject({ x: 32, y: 32, width: 640, height: 176, zIndex: 3 });
    expect(statsInst.visible).toBe(false);
    expect(statsInst.layout).toMatchObject({ x: 752, y: 16, width: 432, height: 176 });

    // v4 is saved while v3 key is preserved
    expect(globalThis.localStorage.getItem("focus_custom_workspace_v4_user-migrate")).toBeTruthy();
    expect(globalThis.localStorage.getItem("focus_custom_layout_v3_user-migrate")).toBeTruthy();

    // Second load reads v4 directly without duplicating any components
    const second = loadWorkspaceForUser("user-migrate");
    expect(second.migrated).toBe(false);
    expect(second.workspace.instances).toHaveLength(first.workspace.instances.length);

    // Repeated direct calls to migrateLegacyV3Layout stay deterministic and duplicate-free
    const repeatedA = migrateLegacyV3Layout([
      ...v3Layout,
      { id: "task", visible: true, x: 100, y: 100, width: 400, height: 200, zIndex: 9 },
    ]);
    expect(repeatedA.instances.filter((i) => i.type === "task")).toHaveLength(1);
    expect(repeatedA.instances.find((i) => i.type === "task").id).toBe(taskInst.id);
  });

  it("3, 4 & 5. Supports adding multiple instances of the same type, hiding/deleting independently, and enforcing maxInstances limits", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );
    const { WidgetPalette } = await import(
      "../components/workspace/custom/WidgetPalette.jsx"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const props = {
      userId: "user-multi",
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

    const renderWS = () => {
      const tree = profiler.render("CustomWS", CustomWorkspace, props);
      profiler.flushEffects();
      return findElements(tree, (n) => n.type === WorkspaceToolbar)[0];
    };

    let toolbar = renderWS();
    expect(toolbar.props.instances.filter((i) => i.type === "checklist")).toHaveLength(1);

    // Add 3 more checklist instances (1 -> 4, maxInstances = 4)
    const c2 = toolbar.props.onAddInstance("checklist");
    toolbar = renderWS();
    const c3 = toolbar.props.onAddInstance("checklist");
    toolbar = renderWS();
    const c4 = toolbar.props.onAddInstance("checklist");
    toolbar = renderWS();
    const c5Denied = toolbar.props.onAddInstance("checklist");

    expect(c2).toBeTruthy();
    expect(c3).toBeTruthy();
    expect(c4).toBeTruthy();
    expect(c5Denied).toBeNull();

    const checklists = toolbar.props.instances.filter((i) => i.type === "checklist");
    expect(checklists).toHaveLength(COMPONENT_REGISTRY.checklist.maxInstances);
    const ids = new Set(checklists.map((c) => c.id));
    expect(ids.size).toBe(4);
    expect(ids.has("checklist")).toBe(false);

    // Hide c2 -> stays in instances with visible: false while c3 remains visible
    toolbar.props.onToggleVisibility(c2.id);
    toolbar = renderWS();
    expect(toolbar.props.instances.find((i) => i.id === c2.id).visible).toBe(false);
    expect(toolbar.props.instances.find((i) => i.id === c3.id).visible).toBe(true);

    // Delete c2 -> only c2 is removed, checklist count drops to 3, c3 & c4 stay intact
    toolbar.props.onDeleteInstance(c2.id);
    toolbar = renderWS();
    expect(toolbar.props.instances.find((i) => i.id === c2.id)).toBeUndefined();
    expect(toolbar.props.instances.filter((i) => i.type === "checklist")).toHaveLength(3);

    // Timer now allows up to 2 instances (refuses a 3rd); single-instance task refuses a 2nd copy
    const secondTimer = toolbar.props.onAddInstance("timer");
    expect(secondTimer).toBeTruthy();
    toolbar = renderWS();
    const thirdTimerDenied = toolbar.props.onAddInstance("timer");
    expect(thirdTimerDenied).toBeNull();
    const secondTaskDenied = toolbar.props.onAddInstance("task");
    expect(secondTaskDenied).toBeNull();
    toolbar = renderWS();
    hookHarness.current = null;
    const paletteHtml = renderToStaticMarkup(
      <WidgetPalette
        instances={toolbar.props.instances}
        onAddInstance={vi.fn()}
        onToggleVisibility={vi.fn()}
        onDeleteInstance={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(paletteHtml).toContain("3/4");
    expect(paletteHtml).toContain("Checklist #2");
    expect(paletteHtml).toContain("2/2");
    expect(paletteHtml).toContain("1/1");
    expect(paletteHtml).toContain(">Max<");
  });

  it("6. Maintains independent draft input state across multiple TodoList instances and restores draft on error", async () => {
    const { TodoList } = await import("../components/task/TodoList.jsx");
    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const onAddTodo = vi
      .fn()
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ success: false });

    const commonProps = {
      todos: [],
      onAddTodo,
      onUpdateStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
    };

    let list1 = profiler.render("TodoList-1", TodoList, { ...commonProps, instanceId: "c1" });
    let list2 = profiler.render("TodoList-2", TodoList, { ...commonProps, instanceId: "c2" });

    const getInput = (tree) => findElements(tree, (n) => n.type === "input")[0];
    const getAddBtn = (tree) => findElements(tree, (n) => n.type === "button" && n.props?.title === "Add task")[0];

    // Type separate drafts into List 1 and List 2
    getInput(list1).props.onChange({ target: { value: "Draft One" } });
    getInput(list2).props.onChange({ target: { value: "Draft Two" } });

    list1 = profiler.render("TodoList-1", TodoList, { ...commonProps, instanceId: "c1" });
    list2 = profiler.render("TodoList-2", TodoList, { ...commonProps, instanceId: "c2" });

    expect(getInput(list1).props.value).toBe("Draft One");
    expect(getInput(list2).props.value).toBe("Draft Two");

    // Submit List 1 -> calls onAddTodo("Draft One"), clears List 1, preserves List 2
    await getAddBtn(list1).props.onClick();
    list1 = profiler.render("TodoList-1", TodoList, { ...commonProps, instanceId: "c1" });
    list2 = profiler.render("TodoList-2", TodoList, { ...commonProps, instanceId: "c2" });
    expect(onAddTodo).toHaveBeenCalledWith("Draft One");
    expect(getInput(list1).props.value).toBe("");
    expect(getInput(list2).props.value).toBe("Draft Two");

    // Submit List 2 with failure -> restores "Draft Two"
    await getAddBtn(list2).props.onClick();
    list2 = profiler.render("TodoList-2", TodoList, { ...commonProps, instanceId: "c2" });
    expect(onAddTodo).toHaveBeenCalledWith("Draft Two");
    expect(getInput(list2).props.value).toBe("Draft Two");
  });

  it("7 & 8. Enforces min/max resize limits and prevents horizontal, vertical, and diagonal directional collisions", async () => {
    const { constrainResize, rectsOverlap } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );

    const target = {
      id: "w-1",
      visible: true,
      layout: { x: 16, y: 16, width: 320, height: 160, zIndex: 1 },
    };

    // Respects maxWidth / maxHeight ceilings even without obstacles
    const capped = constrainResize({
      targetWidget: target,
      intendedWidth: 1100,
      intendedHeight: 900,
      otherWidgets: [],
      containerWidth: 1200,
      minWidth: 288,
      maxWidth: 640,
      minHeight: 144,
      maxHeight: 384,
    });
    expect(capped).toEqual({ width: 640, height: 384 });

    // Obstacle positioned slightly inside diagonal corner (`x: 300, y: 150`) where pre-CW1 checks failed
    const cornerObstacle = {
      id: "w-corner",
      visible: true,
      layout: { x: 352, y: 192, width: 256, height: 160, zIndex: 1 },
    };
    const rightObstacle = {
      id: "w-right",
      visible: true,
      layout: { x: 368, y: 16, width: 240, height: 160, zIndex: 1 },
    };

    const diagResult = constrainResize({
      targetWidget: target,
      intendedWidth: 500,
      intendedHeight: 320,
      otherWidgets: [cornerObstacle, rightObstacle],
      containerWidth: 1200,
      minWidth: 288,
      maxWidth: 800,
      minHeight: 144,
      maxHeight: 600,
    });
    const finalRect = {
      x: target.layout.x,
      y: target.layout.y,
      width: diagResult.width,
      height: diagResult.height,
    };
    expect(rectsOverlap(finalRect, cornerObstacle)).toBe(false);
    expect(rectsOverlap(finalRect, rightObstacle)).toBe(false);
    expect(diagResult.width).toBeGreaterThanOrEqual(288);
    expect(diagResult.height).toBeGreaterThanOrEqual(144);
  });

  it("9. Sorts visible widgets in deterministic (y, x) reading order for responsive tablet/mobile layouts without mutating state", async () => {
    const { sortInstancesForResponsiveView } = await import(
      "../components/workspace/custom/layoutEngine.js"
    );

    const unsorted = [
      { id: "bottom-right", visible: true, layout: { x: 752, y: 400, width: 320, height: 200, zIndex: 1 } },
      { id: "top-right", visible: true, layout: { x: 752, y: 16, width: 320, height: 200, zIndex: 2 } },
      { id: "bottom-left", visible: true, layout: { x: 16, y: 400, width: 320, height: 200, zIndex: 1 } },
      { id: "top-left", visible: true, layout: { x: 16, y: 16, width: 320, height: 200, zIndex: 1 } },
    ];
    const sorted = sortInstancesForResponsiveView(unsorted);

    expect(sorted.map((i) => i.id)).toEqual([
      "top-left",
      "top-right",
      "bottom-left",
      "bottom-right",
    ]);
    // Source array must remain untouched
    expect(unsorted.map((i) => i.id)).toEqual([
      "bottom-right",
      "top-right",
      "bottom-left",
      "top-left",
    ]);
  });

  it("10. Prevents workspaceMode and CustomWorkspace state leakage when switching between authenticated accounts", async () => {
    const { FocusWorkspace } = await import("../components/workspace/FocusWorkspace.jsx");
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );

    globalThis.localStorage.setItem("focus_workspace_mode_v3_user-A", "custom");
    globalThis.localStorage.setItem("focus_workspace_mode_v3_user-B", "zen");

    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-A",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          { id: "a-only-task", type: "task", visible: true, layout: { x: 32, y: 32, width: 512, height: 176, zIndex: 1 }, config: {} },
        ],
      })
    );
    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-B",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          { id: "b-only-notes", type: "notes", visible: true, layout: { x: 64, y: 64, width: 432, height: 416, zIndex: 1 }, config: {} },
        ],
      })
    );

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const baseFocusProps = {
      userId: "user-A",
      runtime: makeRuntime(),
      settings: {},
      modifySettings: vi.fn(),
      resetSettings: vi.fn(),
      notesProps: { notes: [], tasks: [] },
      todos: [],
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
      onUpdateTodoTitle: vi.fn(),
      sessionReview: { distractions: "" },
      onReviewUpdate: vi.fn(),
      onDistractionToggle: vi.fn(),
      onFinalSaveAndStartNew: vi.fn(),
      navContext: null,
    };

    let fwTree = profiler.render("FocusWS", FocusWorkspace, baseFocusProps);
    profiler.flushEffects();
    expect(findElements(fwTree, (n) => n.type === CustomWorkspace)).toHaveLength(1);

    // Switch account user-A -> user-B while mounted -> FocusWorkspace switches to user-B's "zen" mode
    fwTree = profiler.render("FocusWS", FocusWorkspace, { ...baseFocusProps, userId: "user-B" });
    profiler.flushEffects();
    fwTree = profiler.render("FocusWS", FocusWorkspace, { ...baseFocusProps, userId: "user-B" });
    expect(findElements(fwTree, (n) => n.type === CustomWorkspace)).toHaveLength(0);
    expect(findElements(fwTree, (n) => typeof n.props?.toggleZenMode === "function")).toHaveLength(1);

    // Verify CustomWorkspace also swaps persisted user instances cleanly on userId switch
    const cwProps = {
      userId: "user-A",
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
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );
    let cwTree = profiler.render("CW-Switch", CustomWorkspace, cwProps);
    profiler.flushEffects();
    expect(findElements(cwTree, (n) => n.type === WorkspaceWidget).map((w) => w.props.widget.id)).toEqual(["a-only-task"]);

    cwTree = profiler.render("CW-Switch", CustomWorkspace, { ...cwProps, userId: "user-B" });
    profiler.flushEffects();
    cwTree = profiler.render("CW-Switch", CustomWorkspace, { ...cwProps, userId: "user-B" });
    expect(findElements(cwTree, (n) => n.type === WorkspaceWidget).map((w) => w.props.widget.id)).toEqual(["b-only-notes"]);
  });

  it("11. Keeps sibling WidgetInstanceRenderer and WorkspaceWidget memoized with 0 re-renders when adding/hiding or updating another instance", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );
    const { WidgetInstanceRenderer } = await import(
      "../components/workspace/custom/WidgetInstanceRenderer.jsx"
    );

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const props = {
      userId: "user-memo",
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

    const renderPass = () => {
      const tree = profiler.render("CW-Memo", CustomWorkspace, props);
      profiler.flushEffects();
      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      for (const w of widgets) {
        profiler.render(`WW:${w.props.widget.id}`, WorkspaceWidget, w.props);
        const child = w.props.children;
        if (child && child.type === WidgetInstanceRenderer) {
          profiler.render(`WIR:${child.props.instance.id}`, WidgetInstanceRenderer, child.props);
        }
      }
      return findElements(tree, (n) => n.type === WorkspaceToolbar)[0];
    };

    const toolbar = renderPass();
    const timerRendersBefore = profiler.getRenders("WIR:default-timer");
    const wwTimerBefore = profiler.getRenders("WW:default-timer");

    // Add a new checklist instance -> sibling timer WorkspaceWidget & WidgetInstanceRenderer re-render 0 times!
    toolbar.props.onAddInstance("checklist");
    renderPass();

    expect(profiler.getRenders("WIR:default-timer") - timerRendersBefore).toBe(0);
    expect(profiler.getRenders("WW:default-timer") - wwTimerBefore).toBe(0);
  });
});
