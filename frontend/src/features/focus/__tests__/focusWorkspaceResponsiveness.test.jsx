import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const portalCalls = vi.hoisted(() => []);
const toastMock = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));
const navigateMock = vi.hoisted(() => vi.fn());
const hookHarness = vi.hoisted(() => ({ current: null }));

function createHookRunner() {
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
      const n = ensure(id);
      n.stateIdx = 0;
      n.refIdx = 0;
      n.memoIdx = 0;
      n.callbackIdx = 0;
      n.effectIdx = 0;
      const prev = activeId;
      activeId = id;
      try {
        const target = Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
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

vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createPortal: (node, container) => {
      portalCalls.push({ kind: "react-dom", container, node });
      return node;
    },
  };
});

vi.mock("react-hot-toast", () => ({
  default: toastMock,
  Toaster: () => React.createElement("div", { "data-testid": "toaster" }),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => navigateMock,
  useLocation: () => ({ pathname: "/focus-page" }),
  Outlet: () => null,
  NavLink: ({ children }) => React.createElement("a", null, children),
  Link: ({ children }) => React.createElement("a", null, children),
}));

vi.mock("@/components/layout/Sidebar", () => ({
  Sidebar: () => null,
}));
vi.mock("@/components/layout/Topbar", () => ({
  Topbar: () => null,
}));
vi.mock("@/components/layout/MobileNav", () => ({
  MobileNav: () => null,
}));

vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "u-1" }, logout: vi.fn() }),
}));

vi.mock("@services/streakService", () => ({
  default: { fetchStreakDetails: vi.fn().mockResolvedValue({ currentStreak: 4 }) },
}));

vi.mock("@services/userStateService", () => ({
  getUserScopedKey: (k, u) => `${k}_${u || "anon"}`,
  registerTransientCacheCleaner: () => () => {},
}));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }) => (open ? React.createElement("div", { "data-slot": "dialog-root" }, children) : null),
  DialogContent: ({ children, container }) => {
    portalCalls.push({ kind: "dialog", container });
    return React.createElement("div", { "data-slot": "dialog-content" }, children);
  },
  DialogHeader: ({ children }) => React.createElement("div", null, children),
  DialogTitle: ({ children }) => React.createElement("h2", null, children),
  DialogDescription: ({ children }) => React.createElement("p", null, children),
  DialogFooter: ({ children }) => React.createElement("div", null, children),
}));

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: ({ children }) => React.createElement("div", null, children),
  DropdownMenuTrigger: ({ children, ...rest }) => React.createElement("button", rest, children),
  DropdownMenuContent: ({ children, container }) => {
    portalCalls.push({ kind: "dropdown", container });
    return React.createElement("div", null, children);
  },
  DropdownMenuItem: ({ children }) => React.createElement("div", null, children),
  DropdownMenuSeparator: () => null,
}));

vi.mock("framer-motion", () => ({
  AnimatePresence: ({ children }) => React.createElement(React.Fragment, null, children),
  motion: new Proxy({}, {
    get: (_t, tag) => ({ children, ...rest }) => React.createElement(tag, rest, children),
  }),
}));

vi.mock("@tiptap/react", () => ({
  useEditor: () => null,
  EditorContent: () => null,
}));
vi.mock("@tiptap/starter-kit", () => ({ default: {} }));
vi.mock("@tiptap/extension-placeholder", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-image", () => ({ default: {} }));

function makeRuntime(overrides = {}) {
  return {
    phase: "running",
    sessionId: "sess-1",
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
      retryComplete: vi.fn(),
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
    ...overrides,
  };
}

describe("Athena Focus F2-A — Workspace Responsiveness, Fullscreen & Interaction", () => {
  let docListeners;
  let winListeners;

  beforeEach(() => {
    portalCalls.length = 0;
    toastMock.success.mockReset();
    toastMock.error.mockReset();
    navigateMock.mockReset();
    hookHarness.current = null;
    docListeners = new Map();
    winListeners = new Map();

    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    };

    const storageMap = new Map();
    globalThis.localStorage = {
      getItem: vi.fn((k) => (storageMap.has(k) ? storageMap.get(k) : null)),
      setItem: vi.fn((k, v) => storageMap.set(String(k), String(v))),
      removeItem: vi.fn((k) => storageMap.delete(String(k))),
    };

    globalThis.window = {
      innerWidth: 1280,
      confirm: vi.fn(() => {
        throw new Error("window.confirm should not be called by Focus F2-A flows");
      }),
      addEventListener: vi.fn((ev, cb) => {
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev).add(cb);
      }),
      removeEventListener: vi.fn((ev, cb) => {
        winListeners.get(ev)?.delete(cb);
      }),
      history: { replaceState: vi.fn() },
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
      removeEventListener: vi.fn((ev, cb) => {
        docListeners.get(ev)?.delete(cb);
      }),
    };
  });

  afterEach(() => {
    hookHarness.current?.cleanup();
    hookHarness.current = null;
    vi.restoreAllMocks();
  });

  describe("1. Responsive layouts (CustomWorkspace, ZenWorkspace, StandardWorkspace)", () => {
    it("fits CustomWorkspace coordinates proportionally inside constrained desktop widths without overlap or storage mutation", async () => {
      const {
        SNAP_GRID,
        getRect,
        rectsOverlap,
        fitLayoutToContainer,
      } = await import("../components/workspace/custom/layoutEngine.js");
      const { createDefaultWorkspace } = await import(
        "../components/workspace/custom/workspaceSchema.js"
      );
      const { COMPONENT_REGISTRY } = await import(
        "../components/workspace/custom/componentRegistry.js"
      );

      const defaultInstances = createDefaultWorkspace().instances;

      // Wide desktop returns exact same array reference
      const wideResult = fitLayoutToContainer(defaultInstances, 1280, COMPONENT_REGISTRY);
      expect(wideResult).toBe(defaultInstances);

      // Constrained 1024px desktop fits all visible widgets within bounds with zero collisions
      const fitted = fitLayoutToContainer(defaultInstances, 1024, COMPONENT_REGISTRY);
      const visibleFitted = fitted.filter((w) => w.visible);
      expect(visibleFitted.length).toBe(5);
      for (const w of visibleFitted) {
        const r = getRect(w);
        expect(r.x).toBeGreaterThanOrEqual(SNAP_GRID);
        expect(r.x + r.width).toBeLessThanOrEqual(1024 - SNAP_GRID);
      }
      for (let i = 0; i < visibleFitted.length; i++) {
        for (let j = i + 1; j < visibleFitted.length; j++) {
          expect(rectsOverlap(visibleFitted[i], visibleFitted[j])).toBe(false);
        }
      }
    });

    it("switches CustomWorkspace to a responsive 2-column grid on tablet width (820px), disables Edit Layout, and keeps Add Widget working", async () => {
      globalThis.window.innerWidth = 820;
      const { CustomWorkspace } = await import(
        "../components/workspace/custom/CustomWorkspace.jsx"
      );
      const { WorkspaceToolbar } = await import(
        "../components/workspace/custom/WorkspaceToolbar.jsx"
      );
      const { WorkspaceWidget } = await import(
        "../components/workspace/custom/WorkspaceWidget.jsx"
      );

      const runner = createHookRunner();
      hookHarness.current = runner;

      const tree = runner.render("CustomWorkspace", CustomWorkspace, {
        userId: "u-1",
        runtime: makeRuntime(),
        settings: {},
        notesProps: { notes: [], tasks: [] },
        todos: [],
        newTodo: "",
        setNewTodo: vi.fn(),
        onAddTodo: vi.fn(),
        onUpdateTodoStatus: vi.fn(),
        onUpdateTodoTitle: vi.fn(),
        onDeleteTodo: vi.fn(),
        sessionReview: {},
        onDistractionToggle: vi.fn(),
        navContext: null,
        handleStart: vi.fn(),
        handleStop: vi.fn(),
        handleReset: vi.fn(),
        selectedDuration: 1500,
        setSelectedDuration: vi.fn(),
      });

      const toolbars = findElements(tree, (n) => n.type === WorkspaceToolbar);
      expect(toolbars).toHaveLength(1);
      expect(toolbars[0].props.isFreeform).toBe(false);

      const tabletGrid = findElements(
        tree,
        (n) => typeof n.props?.className === "string" && n.props.className.includes("md:grid-cols-2")
      );
      expect(tabletGrid).toHaveLength(1);

      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      expect(widgets.every((w) => w.props.isStackedGrid === true && w.props.isEditMode === false)).toBe(true);

      // Locked tablet toolbar hides Add Widget / chrome and exposes subtle Customize toggle
      hookHarness.current = null;
      const lockedToolbarHtml = renderToStaticMarkup(<WorkspaceToolbar {...toolbars[0].props} />);
      expect(lockedToolbarHtml).toContain("Customize");
      expect(lockedToolbarHtml).not.toContain("Custom Workspace");
      expect(lockedToolbarHtml).not.toContain("Add Widget");
      expect(lockedToolbarHtml).not.toContain("Edit Layout");

      // In edit mode on tablet, Add Widget & Customize Mode appear without Edit Layout drag mode
      const editingToolbarHtml = renderToStaticMarkup(
        <WorkspaceToolbar {...toolbars[0].props} isEditMode={true} />
      );
      expect(editingToolbarHtml).toContain("Customize Mode");
      expect(editingToolbarHtml).toContain("Add Widget");
      expect(editingToolbarHtml).not.toContain("Edit Layout");
    });

    it("surfaces CustomWorkspace layout save failure state when localStorage throws", async () => {
      globalThis.localStorage.setItem = vi.fn(() => {
        throw new Error("QuotaExceededError");
      });
      const { CustomWorkspace } = await import(
        "../components/workspace/custom/CustomWorkspace.jsx"
      );
      const { WorkspaceToolbar } = await import(
        "../components/workspace/custom/WorkspaceToolbar.jsx"
      );

      const runner = createHookRunner();
      hookHarness.current = runner;

      const baseProps = {
        userId: "u-1",
        runtime: makeRuntime(),
        settings: {},
        notesProps: { notes: [], tasks: [] },
        todos: [],
        newTodo: "",
        setNewTodo: vi.fn(),
        onAddTodo: vi.fn(),
        onUpdateTodoStatus: vi.fn(),
        onUpdateTodoTitle: vi.fn(),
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

      let tree = runner.render("CustomWorkspace", CustomWorkspace, baseProps);
      let toolbar = findElements(tree, (n) => n.type === WorkspaceToolbar)[0];
      toolbar.props.onSaveLayout();

      tree = runner.render("CustomWorkspace", CustomWorkspace, baseProps);
      toolbar = findElements(tree, (n) => n.type === WorkspaceToolbar)[0];
      expect(toolbar.props.saveStatus).toBe("error");
      expect(toastMock.error).toHaveBeenCalledWith("Could not save workspace layout locally.");

      hookHarness.current = null;
      const html = renderToStaticMarkup(<WorkspaceToolbar {...toolbar.props} />);
      expect(html).toContain("Save failed");
    });

    it("places ZenWorkspace Exit Zen in a non-overlapping flow row and labels Z as Exit Zen", async () => {
      const { ZenWorkspace } = await import("../components/workspace/zen/ZenWorkspace.jsx");
      const html = renderToStaticMarkup(
        <ZenWorkspace
          runtime={makeRuntime()}
          todos={[]}
          navContext={null}
          handleStart={vi.fn()}
          handleStop={vi.fn()}
          handleReset={vi.fn()}
          selectedDuration={1500}
          setSelectedDuration={vi.fn()}
          toggleZenMode={vi.fn()}
          onDistractionToggle={vi.fn()}
          onUpdateTodoTitle={vi.fn()}
        />
      );

      expect(html).toContain("Exit Zen");
      expect(html).not.toContain("absolute top-0 right-4");
      expect(html).toContain('aria-label="Exit Zen Mode (Z)"');
      // Zen shortcut label reflects Exit Zen rather than redundant Zen entry hint
      expect(html).not.toMatch(/<\/kbd>\s*Zen<\/span>/);
    });
  });

  describe("2. Fullscreen reliability, portal targets & error feedback", () => {
    it("handles requestFullscreen rejection and fullscreenerror with toast feedback and synced state", async () => {
      const { FocusWorkspace } = await import("../components/workspace/FocusWorkspace.jsx");
      const runner = createHookRunner();
      hookHarness.current = runner;

      const props = {
        userId: "u-1",
        runtime: makeRuntime(),
        settings: { confirmReset: true },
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
        sessionReview: { mood: null, focus: null, distractions: "" },
        onReviewUpdate: vi.fn(),
        onDistractionToggle: vi.fn(),
        onFinalSaveAndStartNew: vi.fn(),
        navContext: null,
      };

      let tree = runner.render("FocusWorkspace", FocusWorkspace, props);
      runner.flushEffects();

      // Simulate missing / unsupported requestFullscreen on containerRef
      const header = findElements(tree, (n) => n.props?.toggleDeepFocus)[0];
      await header.props.toggleDeepFocus();
      expect(toastMock.error).toHaveBeenCalledWith(
        "Fullscreen mode is not supported in this browser."
      );

      // Simulate rejected requestFullscreen
      toastMock.error.mockReset();
      const fsEl = {
        appendChild: vi.fn(),
        requestFullscreen: vi.fn().mockRejectedValue(new Error("Permission denied")),
      };
      // Attach container ref via FocusWorkspace rendered div ref
      tree.props.ref.current = fsEl;
      await header.props.toggleDeepFocus();
      expect(fsEl.requestFullscreen).toHaveBeenCalledTimes(1);
      expect(toastMock.error).toHaveBeenCalledWith(
        "Fullscreen mode was blocked or unavailable."
      );

      // Simulate fullscreen enter then Escape exit via fullscreenchange listener
      globalThis.document.fullscreenElement = fsEl;
      docListeners.get("fullscreenchange")?.forEach((cb) => cb());
      tree = runner.render("FocusWorkspace", FocusWorkspace, props);
      let updatedHeader = findElements(tree, (n) => n.props?.toggleDeepFocus)[0];
      expect(updatedHeader.props.isDeepFocus).toBe(true);
      expect(updatedHeader.props.portalContainer).toBe(fsEl);

      globalThis.document.fullscreenElement = null;
      docListeners.get("fullscreenchange")?.forEach((cb) => cb());
      tree = runner.render("FocusWorkspace", FocusWorkspace, props);
      updatedHeader = findElements(tree, (n) => n.props?.toggleDeepFocus)[0];
      expect(updatedHeader.props.isDeepFocus).toBe(false);
      expect(updatedHeader.props.portalContainer).toBeUndefined();
    });

    it("uses fullscreen-safe confirmation Dialog for Stop and Reset instead of window.confirm", async () => {
      const { FocusWorkspace } = await import("../components/workspace/FocusWorkspace.jsx");
      const runner = createHookRunner();
      hookHarness.current = runner;

      const runtime = makeRuntime({ isRunning: true });
      const props = {
        userId: "u-1",
        runtime,
        settings: { confirmReset: true },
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
        sessionReview: { mood: null, focus: null, distractions: "" },
        onReviewUpdate: vi.fn(),
        onDistractionToggle: vi.fn(),
        onFinalSaveAndStartNew: vi.fn(),
        navContext: null,
      };

      let tree = runner.render("FocusWorkspace", FocusWorkspace, props);
      const std = findElements(tree, (n) => typeof n.props?.handleStop === "function")[0];

      // Trigger Stop -> opens confirmation Dialog, does NOT immediately discard or call window.confirm
      std.props.handleStop();
      expect(runtime.commands.discard).not.toHaveBeenCalled();

      tree = runner.render("FocusWorkspace", FocusWorkspace, props);
      const dialogs = findElements(tree, (n) => n.props?.open === true);
      expect(dialogs).toHaveLength(1);

      const confirmBtn = findElements(
        tree,
        (n) => n.props?.variant === "destructive" && typeof n.props?.onClick === "function"
      )[0];
      confirmBtn.props.onClick();
      expect(runtime.commands.discard).toHaveBeenCalledTimes(1);
    });

    it("routes ActiveSessionPromptModal, ShortcutsCheatSheet, ConfirmModal, and AppShell Toaster into document.fullscreenElement", async () => {
      const fsElement = { nodeType: 1, appendChild: vi.fn() };
      globalThis.document.fullscreenElement = fsElement;

      const { ActiveSessionPromptModal } = await import("../components/shared/ActiveSessionPromptModal.jsx");
      const { default: ShortcutsCheatSheet } = await import("@/components/ShortcutsCheatSheet");
      const { ConfirmModal } = await import("@/components/ConfirmModal");
      const { AppShell } = await import("@/components/layout/AppShell");

      renderToStaticMarkup(
        <ActiveSessionPromptModal
          session={{ title: "API Integration", plannedDuration: 1500, sessionSegments: [{}] }}
          onResume={vi.fn()}
          onStartNew={vi.fn()}
        />
      );
      const cheatHtml = renderToStaticMarkup(<ShortcutsCheatSheet isOpen={true} onClose={vi.fn()} />);
      renderToStaticMarkup(
        <ConfirmModal
          isOpen={true}
          title="Delete?"
          message="Proceed"
          onConfirm={vi.fn()}
          onCancel={vi.fn()}
        />
      );
      renderToStaticMarkup(<AppShell><div>child</div></AppShell>);

      const portaledContainers = portalCalls
        .filter((p) => p.kind === "react-dom")
        .map((p) => p.container);
      expect(portaledContainers.filter((c) => c === fsElement).length).toBeGreaterThanOrEqual(4);

      // Focus shortcuts are also documented in ShortcutsCheatSheet
      expect(cheatHtml).toContain("Focus Session");
      expect(cheatHtml).toContain("F11");
      expect(cheatHtml).toContain("Toggle Zen Mode");
    });
  });

  describe("3. Touch, keyboard ergonomics & mobile save status", () => {
    it("renders visible saveStatus on mobile and triggers onRequestExitConfirm on Back when running", async () => {
      const { FocusHeader } = await import("../components/workspace/FocusHeader.jsx");
      const html = renderToStaticMarkup(
        <FocusHeader
          isDeepFocus={false}
          toggleDeepFocus={vi.fn()}
          workspaceMode="standard"
          setWorkspaceMode={vi.fn()}
          toggleQuotes={vi.fn()}
          showQuotes={false}
          activeDrawers={{}}
          toggleDrawer={vi.fn()}
          isRunning={true}
          isPaused={false}
          isIdle={false}
          saveStatus="error"
          todoCount={{ completed: 1, total: 3 }}
        />
      );

      expect(html).toContain("Sync Failed");
      expect(html).not.toMatch(/hidden md:flex[^>]*Sync Failed/);
      expect(html).toContain('aria-label="Exit Focus Workspace"');
      expect(html).toContain('aria-label="Enter Fullscreen"');
      expect(html).toContain('aria-pressed="false"');

      // Verify onRequestExitConfirm avoids window.confirm
      const onRequestExitConfirm = vi.fn();
      const runner = createHookRunner();
      hookHarness.current = runner;
      const tree = runner.render("FocusHeader", FocusHeader, {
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
        saveStatus: "saving",
        todoCount: { completed: 0, total: 0 },
        onRequestExitConfirm,
      });
      const backBtn = findElements(
        tree,
        (n) => n.type === "button" && n.props?.["aria-label"] === "Exit Focus Workspace"
      )[0];
      backBtn.props.onClick();
      expect(onRequestExitConfirm).toHaveBeenCalledTimes(1);
    });

    it("supports touch-none handles and keyboard Arrow move/resize on WorkspaceWidget", async () => {
      const { WorkspaceWidget } = await import(
        "../components/workspace/custom/WorkspaceWidget.jsx"
      );
      const onKeyboardAdjust = vi.fn();
      const runner = createHookRunner();
      hookHarness.current = runner;

      const tree = runner.render("Widget", WorkspaceWidget, {
        widget: { id: "timer", x: 16, y: 208, width: 352, height: 416, zIndex: 2 },
        isEditMode: true,
        isSelected: true,
        isDragging: false,
        isResizing: false,
        isMobile: false,
        onSelect: vi.fn(),
        onDragStart: vi.fn(),
        onResizeStart: vi.fn(),
        onKeyboardAdjust,
        onHide: vi.fn(),
        children: React.createElement("div", null, "Timer"),
      });

      const dragBtn = findElements(
        tree,
        (n) => n.type === "button" && String(n.props?.["aria-label"] || "").includes("Move timer")
      )[0];
      const resizeBtn = findElements(
        tree,
        (n) => n.type === "button" && String(n.props?.["aria-label"] || "").includes("Resize timer")
      )[0];

      expect(dragBtn.props.className).toContain("touch-none");
      expect(resizeBtn.props.className).toContain("touch-none");

      dragBtn.props.onKeyDown({
        key: "ArrowRight",
        shiftKey: true,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
      expect(onKeyboardAdjust).toHaveBeenCalledWith("timer", { type: "move", dx: 32, dy: 0 });

      resizeBtn.props.onKeyDown({
        key: "ArrowDown",
        shiftKey: false,
        preventDefault: vi.fn(),
        stopPropagation: vi.fn(),
      });
      expect(onKeyboardAdjust).toHaveBeenCalledWith("timer", { type: "resize", dw: 0, dh: 16 });
    });

    it("guards Focus shortcuts inside dialogs and typing inputs", async () => {
      const { resolveFocusWorkspaceShortcutAction } = await import(
        "../components/workspace/FocusWorkspace.jsx"
      );

      expect(
        resolveFocusWorkspaceShortcutAction({
          key: "z",
          code: "KeyZ",
          target: { tagName: "DIV", closest: (s) => (s.includes("role='dialog'") ? {} : null) },
        })
      ).toBeNull();

      expect(
        resolveFocusWorkspaceShortcutAction({
          key: " ",
          code: "Space",
          target: { tagName: "INPUT", closest: () => null },
        })
      ).toBeNull();

      expect(
        resolveFocusWorkspaceShortcutAction({
          key: "z",
          code: "KeyZ",
          target: { tagName: "BODY", closest: () => null },
        })
      ).toBe("toggle_zen");
    });

    it("renders TodoList and Notes rows with non-nested semantic buttons and touch-accessible actions", async () => {
      const { TodoList } = await import("../components/task/TodoList.jsx");
      const { Notes } = await import("../components/notes/Notes.jsx");

      const todoHtml = renderToStaticMarkup(
        <TodoList
          todos={[{ id: "t-1", title: "Verify portals", status: "In Progress" }]}
          newTodo=""
          setNewTodo={vi.fn()}
          onAddTodo={vi.fn()}
          onUpdateStatus={vi.fn()}
          onDeleteTodo={vi.fn()}
        />
      );
      expect(todoHtml).toContain('aria-expanded="false"');
      expect(todoHtml).toContain('aria-label="Delete task Verify portals"');
      expect(todoHtml).toContain("opacity-100 sm:opacity-0");

      const notesHtml = renderToStaticMarkup(
        <Notes
          notes={[
            {
              id: "n-1",
              title: "Scratchpad note",
              content: "<p>Hello world</p>",
              updatedAt: new Date().toISOString(),
            },
          ]}
          todos={[]}
          tasks={[]}
          createNote={vi.fn()}
          updateNote={vi.fn()}
          deleteNote={vi.fn()}
        />
      );
      expect(notesHtml).toContain('aria-label="Delete note Scratchpad note"');
      expect(notesHtml).toContain('aria-label="Open note Scratchpad note"');
      expect(notesHtml).toContain("opacity-100 sm:opacity-0");
    });
  });
});
