import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";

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
      const n = ensure(id);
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

vi.mock("react-hot-toast", () => ({ default: toastMock }));
vi.mock("react-router-dom", () => ({ useNavigate: () => navigateMock }));
vi.mock("@services/userStateService", () => ({
  getUserScopedKey: (k, u) => (u ? `${k}_${u}` : k),
  registerTransientCacheCleaner: () => () => {},
}));
vi.mock("@services/streakService", () => ({
  default: { fetchStreakDetails: vi.fn().mockResolvedValue({ currentStreak: 3 }) },
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }) => (open ? React.createElement("div", null, children) : null),
  DialogContent: ({ children, container }) =>
    React.createElement("div", { "data-container": Boolean(container) }, children),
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
vi.mock("@tiptap/react", () => ({ useEditor: () => null, EditorContent: () => null }));
vi.mock("@tiptap/starter-kit", () => ({ default: {} }));
vi.mock("@tiptap/extension-placeholder", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-image", () => ({ default: {} }));

function makeRuntime() {
  return {
    phase: "running",
    sessionId: "sess-fs-parity",
    sessionTitle: "Deep Architecture",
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
      sessionTitle: "Deep Architecture",
      pauseEvents: [],
    },
  };
}

function makeFocusProps(userId = "user-fs") {
  return {
    userId,
    runtime: makeRuntime(),
    settings: {},
    modifySettings: vi.fn(),
    resetSettings: vi.fn(),
    notesProps: { notes: [], tasks: [] },
    todos: [],
    newTodo: "",
    setNewTodo: vi.fn(),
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
}

describe("Custom Workspace — Normal & Fullscreen Parity", () => {
  let storage;
  let winListeners;
  let docListeners;
  let resizeObservers;

  beforeEach(() => {
    vi.useFakeTimers();
    storage = new Map();
    winListeners = new Map();
    docListeners = new Map();
    resizeObservers = [];
    hookHarness.current = null;
    toastMock.success.mockReset();
    toastMock.error.mockReset();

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
      innerWidth: 1280,
      innerHeight: 900,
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
      exitFullscreen: vi.fn().mockResolvedValue(undefined),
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
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("1, 2, 3 & 4. Preserves identical Custom mode, instance IDs, configs, and bidirectional edits across repeated fullscreen transitions without remounting or duplicate storage keys", async () => {
    const { FocusWorkspace } = await import("../components/workspace/FocusWorkspace.jsx");
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { FocusHeader } = await import("../components/workspace/FocusHeader.jsx");
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );
    const { WidgetConfigDialog } = await import(
      "../components/workspace/custom/WidgetConfigDialog.jsx"
    );

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const focusProps = makeFocusProps("user-parity");

    const renderFocusAndCustom = (id = "CW-Live") => {
      const fwTree = profiler.render("FW-Live", FocusWorkspace, focusProps);
      profiler.flushEffects();
      const header = findElements(fwTree, (n) => n.type === FocusHeader)[0];
      const cwEl = findElements(fwTree, (n) => n.type === CustomWorkspace)[0];
      let cwTree = null;
      let toolbar = null;
      let dialog = null;
      if (cwEl) {
        cwTree = profiler.render(id, CustomWorkspace, cwEl.props);
        profiler.flushEffects();
        toolbar = findElements(cwTree, (n) => n.type === WorkspaceToolbar)[0];
        dialog = findElements(cwTree, (n) => n.type === WidgetConfigDialog)[0];
      }
      return { fwTree, header, cwEl, cwTree, toolbar, dialog };
    };

    // Start in Standard, select Custom in normal view
    let view = renderFocusAndCustom();
    view.header.props.setWorkspaceMode("custom");
    view = renderFocusAndCustom();
    expect(view.header.props.workspaceMode).toBe("custom");
    expect(view.header.props.isDeepFocus).toBe(false);
    expect(view.cwEl.props.portalContainer).toBeUndefined();
    expect(view.fwTree.props.className).toContain("min-h-screen");

    // 3. Modify layout & config in normal view (add 2nd checklist + configure title)
    const normalAdded = view.toolbar.props.onAddInstance("checklist");
    expect(normalAdded).toBeTruthy();
    view = renderFocusAndCustom();
    view.toolbar.props.onConfigureInstance(normalAdded.id);
    view = renderFocusAndCustom();
    view.dialog.props.onSave(normalAdded.id, { customTitle: "Normal List" });
    view = renderFocusAndCustom();

    const snapshotBeforeFS = view.toolbar.props.instances.map((i) => ({
      id: i.id,
      type: i.type,
      visible: i.visible,
      layout: i.layout,
      config: i.config,
    }));
    const loadsBeforeFS = globalThis.localStorage.getItem.mock.calls.filter((c) =>
      String(c[0]).startsWith("focus_custom_workspace_v4_")
    ).length;

    // 1. Enter fullscreen -> workspaceMode remains "custom", exact same instances & configs,
    // portalContainer routed into fullscreen element, scrollable h-screen container
    const fsEl = {
      appendChild: vi.fn(),
      requestFullscreen: vi.fn().mockResolvedValue(undefined),
    };
    view.fwTree.props.ref.current = fsEl;
    globalThis.document.fullscreenElement = fsEl;
    docListeners.get("fullscreenchange")?.forEach((cb) => cb());
    view = renderFocusAndCustom();

    expect(view.header.props.workspaceMode).toBe("custom");
    expect(view.header.props.isDeepFocus).toBe(true);
    expect(view.cwEl.props.portalContainer).toBe(fsEl);
    expect(view.fwTree.props.className).toContain("h-screen overflow-y-auto");
    expect(
      view.toolbar.props.instances.map((i) => ({
        id: i.id,
        type: i.type,
        visible: i.visible,
        layout: i.layout,
        config: i.config,
      }))
    ).toEqual(snapshotBeforeFS);
    expect(
      view.toolbar.props.instances.find((i) => i.id === normalAdded.id)?.config.customTitle
    ).toBe("Normal List");

    // 2. Modify layout & config in fullscreen (add notes instance + hide default-checklist)
    const fsNotes = view.toolbar.props.onAddInstance("notes");
    expect(fsNotes).toBeTruthy();
    view = renderFocusAndCustom();
    view.toolbar.props.onConfigureInstance(fsNotes.id);
    view = renderFocusAndCustom();
    view.dialog.props.onSave(fsNotes.id, { customTitle: "FS Scratchpad" });
    view = renderFocusAndCustom();
    expect(
      view.toolbar.props.instances.find((i) => i.id === "default-checklist")?.visible
    ).toBe(true);
    view.toolbar.props.onToggleVisibility("default-checklist");
    view = renderFocusAndCustom();

    const snapshotAfterFSEdit = view.toolbar.props.instances.map((i) => ({
      id: i.id,
      type: i.type,
      visible: i.visible,
      layout: i.layout,
      config: i.config,
    }));

    // Exit fullscreen via browser Escape / external fullscreenchange
    globalThis.document.fullscreenElement = null;
    docListeners.get("fullscreenchange")?.forEach((cb) => cb());
    view = renderFocusAndCustom();

    expect(view.header.props.workspaceMode).toBe("custom");
    expect(view.header.props.isDeepFocus).toBe(false);
    expect(view.cwEl.props.portalContainer).toBeUndefined();
    expect(
      view.toolbar.props.instances.map((i) => ({
        id: i.id,
        type: i.type,
        visible: i.visible,
        layout: i.layout,
        config: i.config,
      }))
    ).toEqual(snapshotAfterFSEdit);
    expect(
      view.toolbar.props.instances.find((i) => i.id === fsNotes.id)?.config.customTitle
    ).toBe("FS Scratchpad");
    expect(
      view.toolbar.props.instances.find((i) => i.id === "default-checklist")?.visible
    ).toBe(false);

    // 4. Repeated fullscreen enter/exit cycles do not duplicate instances, reload storage,
    // reset layout, or create any fullscreen-specific storage key
    const setCallsBeforeLoop = globalThis.localStorage.setItem.mock.calls.length;
    for (let i = 0; i < 3; i++) {
      globalThis.document.fullscreenElement = fsEl;
      docListeners.get("fullscreenchange")?.forEach((cb) => cb());
      view = renderFocusAndCustom();

      globalThis.document.fullscreenElement = null;
      docListeners.get("fullscreenchange")?.forEach((cb) => cb());
      view = renderFocusAndCustom();
    }

    expect(view.toolbar.props.instances).toHaveLength(snapshotAfterFSEdit.length);
    expect(view.toolbar.props.instances.map((i) => i.id)).toEqual(
      snapshotAfterFSEdit.map((i) => i.id)
    );
    const loadsAfterLoop = globalThis.localStorage.getItem.mock.calls.filter((c) =>
      String(c[0]).startsWith("focus_custom_workspace_v4_")
    ).length;
    expect(loadsAfterLoop).toBe(loadsBeforeFS);
    expect(globalThis.localStorage.setItem.mock.calls.length).toBe(setCallsBeforeLoop);

    // Only canonical mode + workspace keys exist (no fullscreen-specific preference/layout keys)
    const keys = Array.from(storage.keys());
    expect(keys.some((k) => /fullscreen/i.test(k))).toBe(false);
    expect(keys).toContain("focus_workspace_mode_v3_user-parity");
    expect(keys).toContain("focus_custom_workspace_v4_user-parity");
  });

  it("5. Responsive width shrinking and keyboard adjustment while constrained never overwrite canonical sibling layouts or untouched widget dimensions", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );

    const canonicalTask = { x: 16, y: 16, width: 720, height: 176, zIndex: 1 };
    const canonicalNotes = { x: 752, y: 16, width: 432, height: 416, zIndex: 1 };

    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-resp",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          { id: "task-1", type: "task", visible: true, layout: canonicalTask, config: {} },
          { id: "notes-1", type: "notes", visible: true, layout: canonicalNotes, config: {} },
        ],
      })
    );

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const baseProps = {
      userId: "user-resp",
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

    const renderCW = (mockCanvasEl = null) => {
      const tree = profiler.render("CW-Resp", CustomWorkspace, baseProps);
      if (mockCanvasEl) {
        const canvasNode = findElements(tree, (n) => n.props?.ref)[0];
        if (canvasNode) canvasNode.props.ref.current = mockCanvasEl;
      }
      profiler.flushEffects();
      return {
        tree,
        toolbar: findElements(tree, (n) => n.type === WorkspaceToolbar)[0],
        widgets: findElements(tree, (n) => n.type === WorkspaceWidget),
      };
    };

    const canvasEl = {
      clientWidth: 1280,
      getBoundingClientRect: () => ({ top: 140 }),
    };

    // Initial wide desktop view matches canonical coordinates
    let view = renderCW(canvasEl);
    expect(view.widgets.find((w) => w.props.widget.id === "task-1").props.widget.layout).toEqual(
      canonicalTask
    );

    // Constrain container to 1040px (freeform still active, fitLayoutToContainer scales display)
    canvasEl.clientWidth = 1040;
    globalThis.window.innerWidth = 1040;
    expect(resizeObservers.length).toBeGreaterThan(0);
    resizeObservers[resizeObservers.length - 1].cb([{ contentRect: { width: 1040 } }]);
    winListeners.get("resize")?.forEach((cb) => cb());
    view = renderCW(canvasEl);

    const displayedNotes = view.widgets.find((w) => w.props.widget.id === "notes-1").props.widget.layout;
    expect(displayedNotes.x + displayedNotes.width).toBeLessThanOrEqual(1040 - 16);
    expect(displayedNotes.x).toBeLessThan(canonicalNotes.x);

    // Enter edit mode & nudge task-1 down via keyboard while constrained
    view.toolbar.props.setIsEditMode(true);
    view = renderCW(canvasEl);
    view.widgets
      .find((w) => w.props.widget.id === "task-1")
      .props.onKeyboardAdjust("task-1", { type: "move", dx: 0, dy: 16 });
    vi.advanceTimersByTime(300);
    view = renderCW(canvasEl);

    const persistedRaw = JSON.parse(
      globalThis.localStorage.getItem("focus_custom_workspace_v4_user-resp")
    );
    const persisted = persistedRaw.workspace ?? persistedRaw;
    const savedTask = persisted.instances.find((i) => i.id === "task-1").layout;
    const savedNotes = persisted.instances.find((i) => i.id === "notes-1").layout;

    // Sibling canonical layout & moved task's canonical width/height stay completely uncorrupted!
    expect(savedNotes).toEqual(canonicalNotes);
    expect(savedTask.width).toBe(canonicalTask.width);
    expect(savedTask.height).toBe(canonicalTask.height);
    expect(savedTask.y).toBe(32);

    // Constrain further to tablet (820px -> stacked 2-col grid) and back to 1280px
    canvasEl.clientWidth = 820;
    globalThis.window.innerWidth = 820;
    winListeners.get("resize")?.forEach((cb) => cb());
    view = renderCW(canvasEl);
    expect(view.toolbar.props.isFreeform).toBe(false);

    canvasEl.clientWidth = 1280;
    globalThis.window.innerWidth = 1280;
    winListeners.get("resize")?.forEach((cb) => cb());
    view = renderCW(canvasEl);
    resizeObservers[resizeObservers.length - 1].cb([{ contentRect: { width: 1280 } }]);
    view = renderCW(canvasEl);
    expect(view.toolbar.props.isFreeform).toBe(true);
    // Canonical saved notes-1 remains untouched at x=752 (right-aligned in ref 1200px),
    // while rendered notes-1 projects flush right at 1280px (832 + 432 = 1264).
    const afterRestoreNotes = view.widgets.find((w) => w.props.widget.id === "notes-1").props.widget.layout;
    expect(afterRestoreNotes.x + afterRestoreNotes.width).toBe(1280 - 16);
    expect(afterRestoreNotes.width).toBe(canonicalNotes.width);
    expect(afterRestoreNotes.y).toBe(canonicalNotes.y);
    const savedAfterRestoreRaw = JSON.parse(
      globalThis.localStorage.getItem("focus_custom_workspace_v4_user-resp")
    );
    const savedAfterRestore = savedAfterRestoreRaw.workspace ?? savedAfterRestoreRaw;
    expect(savedAfterRestore.instances.find((i) => i.id === "notes-1").layout).toEqual(
      canonicalNotes
    );
  });

  it("6. Restores the correct user workspace layout and selected mode across account switching while in fullscreen", async () => {
    const { FocusWorkspace } = await import("../components/workspace/FocusWorkspace.jsx");
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { FocusHeader } = await import("../components/workspace/FocusHeader.jsx");
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );

    globalThis.localStorage.setItem("focus_workspace_mode_v3_user-A", "custom");
    globalThis.localStorage.setItem("focus_workspace_mode_v3_user-B", "custom");

    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-A",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          {
            id: "a-chk",
            type: "checklist",
            visible: true,
            layout: { x: 16, y: 16, width: 352, height: 384, zIndex: 1 },
            config: { customTitle: "Alice Queue" },
          },
        ],
      })
    );
    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-B",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          {
            id: "b-notes",
            type: "notes",
            visible: true,
            layout: { x: 48, y: 48, width: 432, height: 416, zIndex: 1 },
            config: { customTitle: "Bob Scratchpad" },
          },
        ],
      })
    );

    const fsEl = { appendChild: vi.fn(), requestFullscreen: vi.fn().mockResolvedValue(undefined) };
    globalThis.document.fullscreenElement = fsEl;

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const renderAccount = (userId) => {
      const fwTree = profiler.render("FW-Acct", FocusWorkspace, makeFocusProps(userId));
      profiler.flushEffects();
      const header = findElements(fwTree, (n) => n.type === FocusHeader)[0];
      const cwEl = findElements(fwTree, (n) => n.type === CustomWorkspace)[0];
      const cwTree = profiler.render("CW-Acct", CustomWorkspace, cwEl.props);
      profiler.flushEffects();
      const toolbar = findElements(cwTree, (n) => n.type === WorkspaceToolbar)[0];
      return { header, toolbar };
    };

    docListeners.get("fullscreenchange")?.forEach((cb) => cb());
    let view = renderAccount("user-A");
    expect(view.header.props.workspaceMode).toBe("custom");
    expect(view.toolbar.props.instances.map((i) => i.id)).toEqual(["a-chk"]);
    expect(view.toolbar.props.instances[0].config.customTitle).toBe("Alice Queue");

    // Switch account while remaining in fullscreen
    view = renderAccount("user-B");
    view = renderAccount("user-B");
    expect(view.header.props.workspaceMode).toBe("custom");
    expect(view.toolbar.props.instances.map((i) => i.id)).toEqual(["b-notes"]);
    expect(view.toolbar.props.instances[0].config.customTitle).toBe("Bob Scratchpad");
  });
});
