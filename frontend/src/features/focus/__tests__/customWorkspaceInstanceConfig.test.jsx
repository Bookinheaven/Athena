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
  Dialog: ({ open, children }) => (open ? React.createElement("div", { "data-slot": "dialog" }, children) : null),
  DialogContent: ({ children }) => React.createElement("div", { "data-slot": "dialog-content" }, children),
  DialogHeader: ({ children }) => React.createElement("div", null, children),
  DialogTitle: ({ children }) => React.createElement("h2", null, children),
  DialogDescription: ({ children }) => React.createElement("p", null, children),
  DialogFooter: ({ children }) => React.createElement("div", null, children),
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }) =>
    React.createElement("div", { "data-slot": "select", "data-value": value, onValueChange }, children),
  SelectTrigger: ({ id, children }) => React.createElement("button", { id, type: "button" }, children),
  SelectValue: () => React.createElement("span", null, "value"),
  SelectContent: ({ children }) => React.createElement("div", null, children),
  SelectItem: ({ value, children }) => React.createElement("div", { "data-item": value }, children),
}));

vi.mock("@/components/ui/sheet", () => ({
  Sheet: ({ open, children }) => (open ? React.createElement("div", null, children) : null),
  SheetContent: ({ children }) => React.createElement("div", null, children),
  SheetHeader: ({ children }) => React.createElement("div", null, children),
  SheetTitle: ({ children }) => React.createElement("h2", null, children),
  SheetDescription: ({ children }) => React.createElement("p", null, children),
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
    sessionId: "sess-cw2",
    sessionTitle: "Deep Design System",
    saveStatus: "saved",
    completionError: null,
    segments: [
      { type: "focus", totalDuration: 1500, completedAt: null },
      { type: "break", totalDuration: 300, completedAt: null },
    ],
    segmentIndex: 0,
    currentSegment: { type: "focus", totalDuration: 1500 },
    isRunning: true,
    isPaused: false,
    isIdle: false,
    isCompleted: false,
    isCompleting: false,
    sessionStats: { pauseCount: 2 },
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
      segments: [
        { type: "focus", totalDuration: 1500, elapsedAtPause: 0, duration: 0 },
        { type: "break", totalDuration: 300, elapsedAtPause: 0, duration: 0 },
      ],
      taskIds: [],
      sessionTitle: "Deep Design System",
      pauseEvents: [],
    },
    ...overrides,
  };
}

describe("Athena CW-2 — Per-Instance Component Configuration", () => {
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

  it("1. WidgetConfigDialog renders registry-declared switches, selects, text inputs, and multiselect checkboxes dynamically", async () => {
    const { WidgetConfigDialog } = await import(
      "../components/workspace/custom/WidgetConfigDialog.jsx"
    );

    const statsHtml = renderToStaticMarkup(
      <WidgetConfigDialog
        open={true}
        instance={{
          id: "stats-1",
          type: "stats",
          config: { customTitle: "Sprint Metrics", visibleMetrics: ["focusSegments", "elapsed"], showGoalPill: true },
        }}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(statsHtml).toContain("Configure Session Metrics");
    expect(statsHtml).toContain("Sprint Metrics");
    expect(statsHtml).toContain("Focus Segments");
    expect(statsHtml).toContain("Elapsed Focus");
    expect(statsHtml).toContain('role="switch"');

    const checklistHtml = renderToStaticMarkup(
      <WidgetConfigDialog
        open={true}
        instance={{
          id: "chk-1",
          type: "checklist",
          config: { customTitle: "Queue", statusFilter: "active", hideCompleted: true, showQuickAdd: false, showCounter: true },
        }}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(checklistHtml).toContain("Configure Checklist");
    expect(checklistHtml).toContain("Status filter");
    expect(checklistHtml).toContain("Hide completed tasks");
  });

  it("2, 3 & 4. Save updates only the selected instance (preserving compatible unrelated keys), Cancel leaves saved config untouched, and Reset restores component defaults", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );
    const { WidgetConfigDialog } = await import(
      "../components/workspace/custom/WidgetConfigDialog.jsx"
    );

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const baseProps = {
      userId: "user-cfg",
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

    const renderAll = () => {
      const tree = profiler.render("CW-Cfg", CustomWorkspace, baseProps);
      profiler.flushEffects();
      return {
        tree,
        toolbar: findElements(tree, (n) => n.type === WorkspaceToolbar)[0],
        widgets: findElements(tree, (n) => n.type === WorkspaceWidget),
        dialog: findElements(tree, (n) => n.type === WidgetConfigDialog)[0],
      };
    };

    let view = renderAll();
    // Seed a 2nd checklist with an unrelated compatible key
    const secondChecklist = view.toolbar.props.onAddInstance("checklist");
    view = renderAll();

    // Open Configure for default-checklist and modify draft (live preview), then Cancel
    const firstWidget = view.widgets.find((w) => w.props.widget.id === "default-checklist");
    firstWidget.props.onConfigure("default-checklist");
    view = renderAll();
    expect(view.dialog.props.open).toBe(true);

    view.dialog.props.onPreviewChange("default-checklist", {
      customTitle: "Temp Preview Heading",
      statusFilter: "in_progress",
      hideCompleted: true,
      showQuickAdd: false,
      showCounter: false,
    });
    view = renderAll();
    const previewedNode = view.widgets.find((w) => w.props.widget.id === "default-checklist").props.children;
    expect(previewedNode.props.configOverride.customTitle).toBe("Temp Preview Heading");

    // Cancel -> reverts preview, stored config unchanged!
    view.dialog.props.onClose();
    view = renderAll();
    const afterCancelInst = view.toolbar.props.instances.find((i) => i.id === "default-checklist");
    expect(afterCancelInst.config.customTitle).toBe("Task Checklist");
    expect(afterCancelInst.config.statusFilter).toBe("all");

    // Save config on secondChecklist only (preserving unrelated key `futureFlag`)
    view.toolbar.props.onConfigureInstance(secondChecklist.id);
    view = renderAll();
    view.dialog.props.onSave(secondChecklist.id, {
      customTitle: "Focused Now",
      statusFilter: "in_progress",
      hideCompleted: true,
      showQuickAdd: false,
      showCounter: true,
      futureCompatTag: "v2-preserved",
    });
    view = renderAll();

    const persistedRaw = JSON.parse(globalThis.localStorage.getItem("focus_custom_workspace_v4_user-cfg"));
    const persisted = persistedRaw.workspace ?? persistedRaw;
    const savedFirst = persisted.instances.find((i) => i.id === "default-checklist");
    const savedSecond = persisted.instances.find((i) => i.id === secondChecklist.id);
    expect(savedFirst.config.customTitle).toBe("Task Checklist");
    expect(savedSecond.config).toMatchObject({
      customTitle: "Focused Now",
      statusFilter: "in_progress",
      hideCompleted: true,
      showQuickAdd: false,
      showCounter: true,
      futureCompatTag: "v2-preserved",
    });

    // Dialog Reset to Defaults restores defaults in draft & calls preview without throwing
    const onPreview = vi.fn();
    const dlgTree = profiler.render("DlgReset", WidgetConfigDialog, {
      open: true,
      instance: savedSecond,
      onPreviewChange: onPreview,
      onSave: vi.fn(),
      onClose: vi.fn(),
    });
    profiler.flushEffects();
    const resetBtn = findElements(
      dlgTree,
      (n) => typeof n.props?.onClick === "function" && JSON.stringify(n.props.children).includes("Reset to Defaults")
    )[0];
    resetBtn.props.onClick();
    expect(onPreview).toHaveBeenCalledWith(
      secondChecklist.id,
      expect.objectContaining({
        customTitle: "Task Checklist",
        statusFilter: "all",
        hideCompleted: false,
        showQuickAdd: true,
        showCounter: true,
        futureCompatTag: "v2-preserved",
      })
    );
  });

  it("5. Two checklist instances maintain independent filters, headings, counter/quick-add toggles, and draft inputs without mutating tasks", async () => {
    const { WidgetInstanceRenderer } = await import(
      "../components/workspace/custom/WidgetInstanceRenderer.jsx"
    );

    const todos = [
      { id: "t-1", title: "Draft API spec", status: "Not Started" },
      { id: "t-2", title: "Refactor timer", status: "In Progress" },
      { id: "t-3", title: "Verify coverage", status: "Completed" },
    ];

    const listAEl = WidgetInstanceRenderer.type({
      instance: {
        id: "chk-a",
        type: "checklist",
        config: {
          customTitle: "Active Only",
          statusFilter: "in_progress",
          hideCompleted: true,
          showQuickAdd: false,
          showCounter: false,
        },
      },
      runtime: makeRuntime(),
      todos,
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
    });

    const listBEl = WidgetInstanceRenderer.type({
      instance: {
        id: "chk-b",
        type: "checklist",
        config: {
          customTitle: "Completed Review",
          statusFilter: "completed",
          hideCompleted: false,
          showQuickAdd: true,
          showCounter: true,
        },
      },
      runtime: makeRuntime(),
      todos,
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
    });

    const htmlA = renderToStaticMarkup(listAEl);
    const htmlB = renderToStaticMarkup(listBEl);

    expect(htmlA).toContain("Active Only");
    expect(htmlA).toContain("Refactor timer");
    expect(htmlA).not.toContain("Draft API spec");
    expect(htmlA).not.toContain("Verify coverage");
    expect(htmlA).not.toContain("1 / 3");
    expect(htmlA).not.toContain("<input");

    expect(htmlB).toContain("Completed Review");
    expect(htmlB).toContain("Verify coverage");
    expect(htmlB).not.toContain("Refactor timer");
    expect(htmlB).toContain("1 / 3");
    expect(htmlB).toContain("<input");

    // Source todos remain untouched
    expect(todos.map((t) => t.status)).toEqual(["Not Started", "In Progress", "Completed"]);
  });

  it("6. Two Notes instances keep independent headings, default scopes, search/selector toggles without touching autosave or persisting note IDs", async () => {
    const { WidgetInstanceRenderer } = await import(
      "../components/workspace/custom/WidgetInstanceRenderer.jsx"
    );
    const { normalizeInstanceConfig } = await import(
      "../components/workspace/custom/workspaceSchema.js"
    );

    const notes = [
      { id: "n-1", title: "General Idea", content: "<p>hello</p>", taskId: null, updatedAt: new Date().toISOString() },
      { id: "n-2", title: "Linked Note", content: "<p>task</p>", taskId: "task-99", updatedAt: new Date().toISOString() },
    ];
    const notesProps = {
      notes,
      tasks: [{ id: "task-99", title: "Build Compiler" }],
      createNote: vi.fn(),
      updateNote: vi.fn(),
      deleteNote: vi.fn(),
    };

    const notesGeneralEl = WidgetInstanceRenderer.type({
      instance: {
        id: "notes-general",
        type: "notes",
        config: {
          customTitle: "General Inbox",
          defaultScope: "general",
          showTaskSelector: false,
          showSearch: false,
          compactEditor: true,
        },
      },
      runtime: makeRuntime(),
      todos: [],
      notesProps,
    });

    const notesAllEl = WidgetInstanceRenderer.type({
      instance: {
        id: "notes-all",
        type: "notes",
        config: {
          customTitle: "All Project Notes",
          defaultScope: "all",
          showTaskSelector: true,
          showSearch: true,
          compactEditor: false,
        },
      },
      runtime: makeRuntime(),
      todos: [],
      notesProps,
    });

    const htmlGen = renderToStaticMarkup(notesGeneralEl);
    const htmlAll = renderToStaticMarkup(notesAllEl);

    expect(htmlGen).toContain("General Inbox");
    expect(htmlGen).toContain("General Idea");
    expect(htmlGen).not.toContain("Linked Note");
    expect(htmlGen).not.toContain("Link Context");
    expect(htmlGen).not.toContain("Search notes");

    expect(htmlAll).toContain("All Project Notes");
    expect(htmlAll).toContain("General Idea");
    expect(htmlAll).toContain("Linked Note");
    expect(htmlAll).toContain("Link Context");

    // Registry does not define any database noteId field
    const normalized = normalizeInstanceConfig("notes", { defaultScope: "general" });
    expect(normalized).not.toHaveProperty("noteId");
  });

  it("7 & 8. Timer and Controls configurations apply visually while preserving useFocusTimer isolation and F1-A lifecycle commands", async () => {
    const { FocusTimerDisplay } = await import("../components/workspace/FocusTimerDisplay.jsx");
    const { FocusControls } = await import("../components/workspace/FocusControls.jsx");

    const compactTimerHtml = renderToStaticMarkup(
      <FocusTimerDisplay
        elapsed={100}
        timeLeft={1400}
        isIdle={true}
        isRunning={false}
        plannedDuration={1500}
        onSelectDuration={vi.fn()}
        totalFocusSegments={2}
        completedFocusSegments={1}
        totalBreakSegments={1}
        completedBreakSegments={0}
        config={{
          dialSize: "compact",
          showDurationPresets: false,
          showSegmentCounters: false,
          showAmbientGlow: false,
        }}
      />
    );
    expect(compactTimerHtml).toContain("w-40 h-40");
    expect(compactTimerHtml).not.toContain("15m");
    expect(compactTimerHtml).not.toContain("1 / 2");
    expect(compactTimerHtml).not.toContain("blur-[90px]");

    const onPause = vi.fn();
    const onSkipBreak = vi.fn();
    const pausedControlsHtml = renderToStaticMarkup(
      <FocusControls
        phase="paused"
        isRunning={false}
        isPaused={true}
        isCompleting={false}
        currentSegment={{ type: "break", totalDuration: 300 }}
        onPause={onPause}
        onResume={vi.fn()}
        onStop={vi.fn()}
        onReset={vi.fn()}
        onSkipBreak={onSkipBreak}
        config={{
          compactLayout: true,
          showShortcutHints: false,
          showPauseReasons: false,
        }}
      />
    );
    expect(pausedControlsHtml).toContain("Resume");
    expect(pausedControlsHtml).toContain('aria-label="Skip Break"');
    expect(pausedControlsHtml).not.toContain("Start/Pause");
    expect(pausedControlsHtml).not.toContain("Select Pause Reason");
  });

  it("9. Sanitizes invalid config inputs safely back to registry defaults and prevents blank heading submission", async () => {
    const { normalizeInstanceConfig } = await import(
      "../components/workspace/custom/workspaceSchema.js"
    );
    const { validateWidgetConfigDraft } = await import(
      "../components/workspace/custom/WidgetConfigDialog.jsx"
    );

    const sanitizedTimer = normalizeInstanceConfig("timer", {
      dialSize: "humongous",
      showDurationPresets: "yes",
      showAmbientGlow: null,
      __proto__: { polluted: true },
    });
    expect(sanitizedTimer.dialSize).toBe("standard");
    expect(sanitizedTimer.showDurationPresets).toBe(true);
    expect(sanitizedTimer.showAmbientGlow).toBe(false);
    expect({}.polluted).toBeUndefined();

    const sanitizedStats = normalizeInstanceConfig("stats", {
      customTitle: "   ",
      visibleMetrics: ["not_a_metric"],
      showGoalPill: "invalid",
    });
    expect(sanitizedStats.customTitle).toBe("Session Metrics");
    expect(sanitizedStats.visibleMetrics).toEqual(["focusSegments", "breakSegments", "pauses", "elapsed"]);
    expect(sanitizedStats.showGoalPill).toBe(true);

    const draftErrors = validateWidgetConfigDraft("stats", {
      customTitle: "   ",
      visibleMetrics: [],
    });
    expect(draftErrors.customTitle).toBeTruthy();
    expect(draftErrors.visibleMetrics).toBeTruthy();
  });

  it("10. Unrelated instances perform 0 re-renders when a sibling instance updates or previews configuration", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );
    const { WidgetInstanceRenderer } = await import(
      "../components/workspace/custom/WidgetInstanceRenderer.jsx"
    );
    const { WidgetConfigDialog } = await import(
      "../components/workspace/custom/WidgetConfigDialog.jsx"
    );

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;

    const props = {
      userId: "user-iso",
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

    const renderCycle = () => {
      const tree = profiler.render("CW-Iso", CustomWorkspace, props);
      profiler.flushEffects();
      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      for (const w of widgets) {
        profiler.render(`WW:${w.props.widget.id}`, WorkspaceWidget, w.props);
        const child = w.props.children;
        if (child && child.type === WidgetInstanceRenderer) {
          profiler.render(`WIR:${child.props.instance.id}`, WidgetInstanceRenderer, child.props);
        }
      }
      return {
        widgets,
        dialog: findElements(tree, (n) => n.type === WidgetConfigDialog)[0],
      };
    };

    let view = renderCycle();
    const timerWWBefore = profiler.getRenders("WW:default-timer");
    const timerWIRBefore = profiler.getRenders("WIR:default-timer");
    const checklistWIRBefore = profiler.getRenders("WIR:default-checklist");

    // Configure + preview + save on default-checklist ONLY
    view.widgets.find((w) => w.props.widget.id === "default-checklist").props.onConfigure("default-checklist");
    view = renderCycle();
    view.dialog.props.onPreviewChange("default-checklist", {
      customTitle: "Sprint Check",
      statusFilter: "active",
      hideCompleted: true,
      showQuickAdd: true,
      showCounter: true,
    });
    view = renderCycle();
    view.dialog.props.onSave("default-checklist", {
      customTitle: "Sprint Check",
      statusFilter: "active",
      hideCompleted: true,
      showQuickAdd: true,
      showCounter: true,
    });
    view = renderCycle();

    expect(profiler.getRenders("WIR:default-checklist")).toBeGreaterThan(checklistWIRBefore);
    expect(profiler.getRenders("WW:default-timer") - timerWWBefore).toBe(0);
    expect(profiler.getRenders("WIR:default-timer") - timerWIRBefore).toBe(0);
  });

  it("11. Preserves StandardWorkspace, ZenWorkspace, and FocusDrawers defaults unchanged alongside remaining configurable widgets", async () => {
    const { StandardWorkspace } = await import(
      "../components/workspace/standard/StandardWorkspace.jsx"
    );
    const { ZenWorkspace } = await import("../components/workspace/zen/ZenWorkspace.jsx");
    const { FocusDrawers } = await import("../components/workspace/FocusDrawers.jsx");
    const { CurrentProgress } = await import("../components/progress/CurrentProgress.jsx");
    const { DistractionsWidget } = await import(
      "../components/workspace/custom/widgets/DistractionsWidget.jsx"
    );
    const { MotivationalBanner } = await import("../components/shared/MotivationalBanner.jsx");
    const { FocusTaskCard } = await import("../components/task/FocusTaskCard.jsx");

    const stdHtml = renderToStaticMarkup(
      <StandardWorkspace
        runtime={makeRuntime()}
        timerData={{ elapsed: 0, timeLeft: 1500 }}
        todos={[]}
        navContext={null}
        handleStart={vi.fn()}
        handleStop={vi.fn()}
        handleReset={vi.fn()}
        selectedDuration={1500}
        setSelectedDuration={vi.fn()}
        showQuotes={false}
        setShowQuotes={vi.fn()}
        onDistractionToggle={vi.fn()}
        onUpdateTodoTitle={vi.fn()}
      />
    );
    expect(stdHtml).toContain("Deep Design System");
    expect(stdHtml).toContain("25:00");
    expect(stdHtml).toContain("Pause");

    const zenHtml = renderToStaticMarkup(
      <ZenWorkspace
        runtime={makeRuntime()}
        timerData={{ elapsed: 0, timeLeft: 1500 }}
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
    expect(zenHtml).toContain("Exit Zen");

    const drawersHtml = renderToStaticMarkup(
      <FocusDrawers
        activeDrawers={{ todos: true }}
        closeDrawer={vi.fn()}
        todos={[{ id: "t-1", title: "Drawer Task", status: "In Progress" }]}
        onAddTodo={vi.fn()}
        onUpdateTodoStatus={vi.fn()}
        onDeleteTodo={vi.fn()}
        runtime={makeRuntime()}
      />
    );
    expect(drawersHtml).toContain("Drawer Task");

    // Configured task/progress/distractions/motivation variants
    const taskCfgHtml = renderToStaticMarkup(
      <FocusTaskCard
        taskTitle="Locked Title"
        setTaskTitle={vi.fn()}
        plannedDuration={1500}
        totalSegments={2}
        config={{ compactMode: true, showSourceBadge: false, showSegmentBadge: false, allowInlineTitleEdit: false }}
      />
    );
    expect(taskCfgHtml).toContain("Locked Title");
    expect(taskCfgHtml).not.toContain("Quick Focus");
    expect(taskCfgHtml).not.toContain("Block 1 of 2");
    expect(taskCfgHtml).not.toContain('role="button"');

    const progCfgHtml = renderToStaticMarkup(
      <CurrentProgress
        todos={[
          { id: "p1", title: "Queued Item", status: "Not Started" },
          { id: "p2", title: "Active Item", status: "In Progress" },
        ]}
        runtime={makeRuntime()}
        config={{ statusScope: "not_started", showSegmentCard: false, showFooterSummary: false }}
      />
    );
    expect(progCfgHtml).toContain("Queued Item");
    expect(progCfgHtml).not.toContain("Active Item");
    expect(progCfgHtml).not.toContain("Focus Block 1");

    const distCfgHtml = renderToStaticMarkup(
      <DistractionsWidget
        sessionReview={{ distractions: "Phone" }}
        onDistractionToggle={vi.fn()}
        config={{ customTitle: "Interruptions", showPresets: false, showCustomInput: false, showCounter: false }}
      />
    );
    expect(distCfgHtml).toContain("Interruptions");
    expect(distCfgHtml).not.toContain("1 logged");
    expect(distCfgHtml).not.toContain("<input");

    const motCfgHtml = renderToStaticMarkup(
      <MotivationalBanner
        show={true}
        embedded={true}
        config={{ compact: true, showRefreshButton: false, showAuthor: false, backdropStyle: "none" }}
      />
    );
    expect(motCfgHtml).toContain("mt-0");
    expect(motCfgHtml).toContain("bg-transparent");
    expect(motCfgHtml).not.toContain("bg-secondary/30");
    expect(motCfgHtml).not.toContain('aria-label="New Quote"');
  });

  it("12. Full-width CustomWorkspace, edit-only toolbar chrome, fixed borderless widget defaults, hidden headers, and single-instance limits", async () => {
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceToolbar } = await import(
      "../components/workspace/custom/WorkspaceToolbar.jsx"
    );
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );
    const { WidgetInstanceRenderer } = await import(
      "../components/workspace/custom/WidgetInstanceRenderer.jsx"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );
    const { DistractionsWidget } = await import(
      "../components/workspace/custom/widgets/DistractionsWidget.jsx"
    );
    const { SessionStatsWidget } = await import(
      "../components/workspace/custom/widgets/SessionStatsWidget.jsx"
    );
    const { FocusTimerDisplay } = await import(
      "../components/workspace/FocusTimerDisplay.jsx"
    );

    // Single-instance limits for non-repeatable components, 2 for timer & stats, 4 for checklist & notes
    for (const singleType of ["task", "controls", "progress", "distractions", "motivation"]) {
      expect(COMPONENT_REGISTRY[singleType].maxInstances).toBe(1);
    }
    expect(COMPONENT_REGISTRY.timer.maxInstances).toBe(2);
    expect(COMPONENT_REGISTRY.stats.maxInstances).toBe(2);
    expect(COMPONENT_REGISTRY.checklist.maxInstances).toBe(4);
    expect(COMPONENT_REGISTRY.notes.maxInstances).toBe(4);

    // CustomWorkspace uses full width without max-w-7xl cap
    const profiler = createTreeProfiler();
    hookHarness.current = profiler;
    const cwTree = profiler.render("CW-FullWidth", CustomWorkspace, {
      userId: "user-fw",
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
    });
    expect(cwTree.props.className).toContain("w-full");
    expect(cwTree.props.className).not.toContain("max-w-7xl");

    // WorkspaceToolbar hides chrome & Add Widget when locked, shows in edit mode
    hookHarness.current = null;
    const lockedBar = renderToStaticMarkup(
      <WorkspaceToolbar
        isEditMode={false}
        setIsEditMode={vi.fn()}
        isFreeform={true}
        saveStatus="saved"
        instances={[]}
      />
    );
    expect(lockedBar).toContain("Edit Layout");
    expect(lockedBar).not.toContain("Add Widget");
    expect(lockedBar).not.toContain("Custom Workspace");
    expect(lockedBar).not.toContain("Locked");
    expect(lockedBar).not.toContain("Layout saved");

    const editBar = renderToStaticMarkup(
      <WorkspaceToolbar
        isEditMode={true}
        setIsEditMode={vi.fn()}
        isFreeform={true}
        saveStatus="saved"
        instances={[]}
      />
    );
    expect(editBar).toContain("Add Widget");
    expect(editBar).toContain("Custom Workspace");
    expect(editBar).toContain("Editing Mode");
    expect(editBar).toContain("Layout saved");

    // WorkspaceWidget renders fixed/borderless by default when locked, and card surface when opted in
    const baseWidget = {
      id: "w-mot",
      type: "motivation",
      visible: true,
      layout: { x: 16, y: 16, width: 640, height: 96, zIndex: 1 },
      config: {},
    };
    const fixedHtml = renderToStaticMarkup(
      <WorkspaceWidget widget={baseWidget} isEditMode={false}>
        <span>Content</span>
      </WorkspaceWidget>
    );
    expect(fixedHtml).toContain("bg-transparent");
    expect(fixedHtml).toContain("border-transparent");
    expect(fixedHtml).not.toContain("bg-card ");

    const cardOptInHtml = renderToStaticMarkup(
      <WorkspaceWidget
        widget={{
          ...baseWidget,
          config: { surfaceStyle: "card", borderStyle: "solid" },
        }}
        isEditMode={false}
      >
        <span>Content</span>
      </WorkspaceWidget>
    );
    expect(cardOptInHtml).toContain("bg-card");
    expect(cardOptInHtml).toContain("border-border/80");

    // Disabling widget headers hides header bars in checklist, distractions, and stats
    const noHeaderChecklistHtml = renderToStaticMarkup(
      <WidgetInstanceRenderer
        instance={{
          id: "chk-nohdr",
          type: "checklist",
          visible: true,
          config: { showHeader: false, customTitle: "Secret Heading" },
        }}
        runtime={makeRuntime()}
        todos={[{ id: "1", title: "Alpha", status: "Not Started" }]}
      />
    );
    expect(noHeaderChecklistHtml).toContain("Alpha");
    expect(noHeaderChecklistHtml).not.toContain("Secret Heading");

    const noHeaderDistractionsHtml = renderToStaticMarkup(
      <DistractionsWidget
        sessionReview={{ distractions: "" }}
        onDistractionToggle={vi.fn()}
        config={{ showHeader: false, customTitle: "Hidden Dist Title" }}
      />
    );
    expect(noHeaderDistractionsHtml).not.toContain("Hidden Dist Title");

    const noHeaderStatsHtml = renderToStaticMarkup(
      <SessionStatsWidget
        runtime={makeRuntime()}
        timerData={{ elapsed: 15, timeLeft: 1485 }}
        totalFocusSegments={1}
        completedFocusSegments={0}
        totalBreakSegments={0}
        completedBreakSegments={0}
        config={{ showHeader: false, customTitle: "Hidden Stats", columns: "4", tileStyle: "minimal" }}
      />
    );
    expect(noHeaderStatsHtml).not.toContain("Hidden Stats");
    expect(noHeaderStatsHtml).toContain("sm:grid-cols-4");

    // Timer ring can be hidden cleanly for a pure typographic countdown
    const ringlessTimerHtml = renderToStaticMarkup(
      <FocusTimerDisplay
        runtime={makeRuntime()}
        timeLeft={1200}
        elapsed={300}
        isIdle={false}
        isRunning={true}
        plannedDuration={1500}
        config={{ showRing: false, showPhaseBadge: false }}
      />
    );
    expect(ringlessTimerHtml).toContain("20:00");
    expect(ringlessTimerHtml).not.toContain('viewBox="0 0 100 100"');
    expect(ringlessTimerHtml).not.toContain("Deep Focus");

    // Timer glow & ring progression controls: restored blurred aura + full countdown ring + no box clipping when borderless
    const glowingTimerHtml = renderToStaticMarkup(
      <FocusTimerDisplay
        runtime={makeRuntime()}
        timeLeft={1500}
        elapsed={0}
        isIdle={true}
        isRunning={false}
        plannedDuration={1500}
        config={{
          showRing: true,
          ringBehavior: "countdown",
          showRingGlow: true,
          showAmbientGlow: true,
          glowIntensity: "vivid",
          glowSpread: "wide",
        }}
      />
    );
    expect(glowingTimerHtml).toContain("-inset-12");
    expect(glowingTimerHtml).toContain("blur-[96px]");
    expect(glowingTimerHtml).toContain("opacity-40");
    expect(glowingTimerHtml).toContain('stroke-dashoffset="0"');

    const borderlessTimerWidgetHtml = renderToStaticMarkup(
      <WorkspaceWidget
        widget={{
          id: "t-seamless",
          type: "timer",
          visible: true,
          layout: { x: 16, y: 16, width: 352, height: 416, zIndex: 1 },
          config: { surfaceStyle: "transparent", borderStyle: "none" },
        }}
        isEditMode={false}
      >
        <span>Timer</span>
      </WorkspaceWidget>
    );
    expect(borderlessTimerWidgetHtml).toContain("overflow-visible");

    // WidgetConfigDialog footer clears negative margins for clean bottom padding and shows readable select labels
    const { WidgetConfigDialog } = await import(
      "../components/workspace/custom/WidgetConfigDialog.jsx"
    );
    const timerDialogHtml = renderToStaticMarkup(
      <WidgetConfigDialog
        open={true}
        instance={{
          id: "t-cfg",
          type: "timer",
          config: { ringBehavior: "countdown", showAmbientGlow: true, glowIntensity: "standard" },
        }}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />
    );
    expect(timerDialogHtml).toContain("px-5 py-4 border-t border-border/60");
    expect(timerDialogHtml).not.toContain("-mx-4 -mb-4");
    expect(timerDialogHtml).toContain("Countdown");
    expect(timerDialogHtml).toContain("Ring glow");
    expect(timerDialogHtml).toContain("Glow intensity");
    expect(timerDialogHtml).toContain("Glow spread");

    // CustomWorkspace variable canvas height: fits viewport initially in edit mode, expands for taller components
    globalThis.window.innerHeight = 768;
    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-dyn-h",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          {
            id: "compact-timer",
            type: "timer",
            visible: true,
            layout: { x: 16, y: 16, width: 352, height: 384, zIndex: 1 },
            config: {},
          },
        ],
      })
    );
    const hProfiler = createTreeProfiler();
    hookHarness.current = hProfiler;
    const hProps = {
      userId: "user-dyn-h",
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
    const renderHeightPass = () => {
      const t = hProfiler.render("CW-DynH", CustomWorkspace, hProps);
      hProfiler.flushEffects();
      return {
        toolbar: findElements(t, (n) => n.type === WorkspaceToolbar)[0],
        canvas: findElements(t, (n) => typeof n.props?.style?.minHeight === "string")[0],
      };
    };

    // Locked height tight-fits placed component (16 + 384 + 16 = 416px)
    let dynView = renderHeightPass();
    expect(dynView.canvas.props.style.minHeight).toBe("416px");

    // Enter edit mode -> fits available 768px screen height (768 - 140 - 24 = 604px), not hardcoded 880px
    dynView.toolbar.props.setIsEditMode(true);
    dynView = renderHeightPass();
    expect(dynView.canvas.props.style.minHeight).toBe("604px");

    // Place a tall bottom component beyond viewport -> editing canvas expands dynamically (> 604px)
    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-dyn-expand",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          {
            id: "low-notes",
            type: "notes",
            visible: true,
            layout: { x: 16, y: 800, width: 432, height: 416, zIndex: 1 },
            config: {},
          },
        ],
      })
    );
    const expProps = { ...hProps, userId: "user-dyn-expand" };
    let expTree = hProfiler.render("CW-DynExpand", CustomWorkspace, expProps);
    hProfiler.flushEffects();
    findElements(expTree, (n) => n.type === WorkspaceToolbar)[0].props.setIsEditMode(true);
    expTree = hProfiler.render("CW-DynExpand", CustomWorkspace, expProps);
    const expandedCanvas = findElements(expTree, (n) => typeof n.props?.style?.minHeight === "string")[0];
    expect(expandedCanvas.props.style.minHeight).toBe("1280px");
  });

  it("13. Covers independent SessionStatsWidget metrics, immutable default cloning, slot reuse after delete, reload persistence, account isolation, and fullscreen dialog portal forwarding", async () => {
    const { SessionStatsWidget } = await import(
      "../components/workspace/custom/widgets/SessionStatsWidget.jsx"
    );
    const { WidgetConfigDialog } = await import(
      "../components/workspace/custom/WidgetConfigDialog.jsx"
    );
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );
    const {
      getDefaultInstanceConfig,
      loadWorkspaceForUser,
      createComponentInstance,
    } = await import("../components/workspace/custom/workspaceSchema.js");

    // Independent stats configs display distinct current-session metric subsets
    const statsA = renderToStaticMarkup(
      <SessionStatsWidget
        runtime={makeRuntime()}
        timerData={{ elapsed: 90, timeLeft: 1410 }}
        totalFocusSegments={2}
        completedFocusSegments={1}
        totalBreakSegments={1}
        completedBreakSegments={0}
        config={{
          customTitle: "Focus Summary",
          visibleMetrics: ["focusSegments", "elapsed"],
          showGoalPill: true,
        }}
      />
    );
    const statsB = renderToStaticMarkup(
      <SessionStatsWidget
        runtime={makeRuntime()}
        timerData={{ elapsed: 90, timeLeft: 1410 }}
        totalFocusSegments={2}
        completedFocusSegments={1}
        totalBreakSegments={1}
        completedBreakSegments={0}
        config={{
          customTitle: "Break & Pauses",
          visibleMetrics: ["breakSegments", "pauses"],
          showGoalPill: false,
        }}
      />
    );
    expect(statsA).toContain("Focus Summary");
    expect(statsA).toContain("Focus Segments");
    expect(statsA).toContain("Elapsed Focus");
    expect(statsA).not.toContain("Break Segments");
    expect(statsA).not.toContain("Pauses Taken");
    expect(statsA).toContain("25m Goal");

    expect(statsB).toContain("Break &amp; Pauses");
    expect(statsB).toContain("Break Segments");
    expect(statsB).toContain("Pauses Taken");
    expect(statsB).not.toContain("Focus Segments");
    expect(statsB).not.toContain("Elapsed Focus");
    expect(statsB).not.toContain("25m Goal");

    // Default config cloning prevents shared mutable arrays across instances
    const defaultsOne = getDefaultInstanceConfig("stats");
    const defaultsTwo = getDefaultInstanceConfig("stats");
    defaultsOne.visibleMetrics.push("custom-mutated");
    expect(defaultsTwo.visibleMetrics).not.toContain("custom-mutated");
    expect(COMPONENT_REGISTRY.stats.defaultConfig.visibleMetrics).not.toContain("custom-mutated");

    // Deleting an instance frees its maxInstances slot cleanly
    const existing = [
      { id: "chk-1", type: "checklist", visible: true, layout: { x: 16, y: 16, width: 352, height: 384, zIndex: 1 }, config: {} },
      { id: "chk-2", type: "checklist", visible: true, layout: { x: 384, y: 16, width: 352, height: 384, zIndex: 1 }, config: {} },
      { id: "chk-3", type: "checklist", visible: true, layout: { x: 16, y: 416, width: 352, height: 384, zIndex: 1 }, config: {} },
      { id: "chk-4", type: "checklist", visible: true, layout: { x: 384, y: 416, width: 352, height: 384, zIndex: 1 }, config: {} },
    ];
    expect(createComponentInstance("checklist", { existingInstances: existing })).toBeNull();
    const afterDelete = existing.filter((i) => i.id !== "chk-4");
    const reopened = createComponentInstance("checklist", { existingInstances: afterDelete });
    expect(reopened).toBeTruthy();
    expect(reopened.type).toBe("checklist");

    // Persistence survives reload & stays isolated across accounts
    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_alice",
      JSON.stringify({
        schemaVersion: 1,
        instances: [
          {
            id: "alice-chk",
            type: "checklist",
            visible: true,
            layout: { x: 16, y: 16, width: 352, height: 384, zIndex: 1 },
            config: { customTitle: "Alice Only", statusFilter: "completed", showHeader: false },
          },
        ],
      })
    );
    const aliceReloaded = loadWorkspaceForUser("alice").workspace;
    expect(aliceReloaded.instances[0].config).toMatchObject({
      customTitle: "Alice Only",
      statusFilter: "completed",
      showHeader: false,
    });
    const bobReloaded = loadWorkspaceForUser("bob").workspace;
    expect(bobReloaded.instances.some((i) => i.config?.customTitle === "Alice Only")).toBe(false);

    // Fullscreen portalContainer flows cleanly into DialogContent and SelectContent
    const fsContainer = { nodeType: 1 };
    const profiler = createTreeProfiler();
    hookHarness.current = profiler;
    const chkDlgTree = profiler.render("DlgFS-Chk", WidgetConfigDialog, {
      open: true,
      portalContainer: fsContainer,
      instance: { id: "c-fs", type: "checklist", config: { statusFilter: "all" } },
      onSave: vi.fn(),
      onClose: vi.fn(),
    });
    const chkNodesWithContainer = findElements(
      chkDlgTree,
      (n) => n.props?.container !== undefined
    );
    expect(chkNodesWithContainer.length).toBeGreaterThanOrEqual(2);
    expect(chkNodesWithContainer.every((n) => n.props.container === fsContainer)).toBe(true);

    let timerDlgTree = profiler.render("DlgFS-Timer", WidgetConfigDialog, {
      open: true,
      portalContainer: fsContainer,
      instance: { id: "t-fs", type: "timer", config: { dialSize: "large" } },
      onSave: vi.fn(),
      onClose: vi.fn(),
    });
    const frameToggle = findElements(
      timerDlgTree,
      (n) => n.props?.["aria-expanded"] !== undefined && typeof n.props?.onClick === "function"
    )[0];
    frameToggle.props.onClick();
    timerDlgTree = profiler.render("DlgFS-Timer", WidgetConfigDialog, {
      open: true,
      portalContainer: fsContainer,
      instance: { id: "t-fs", type: "timer", config: { dialSize: "large" } },
      onSave: vi.fn(),
      onClose: vi.fn(),
    });
    hookHarness.current = null;
    const timerNodesWithContainer = findElements(
      timerDlgTree,
      (n) => n.props?.container !== undefined
    );
    expect(timerNodesWithContainer.length).toBeGreaterThanOrEqual(2);
    expect(timerNodesWithContainer.every((n) => n.props.container === fsContainer)).toBe(true);
  });

  it("14. Supports two synchronized timer instances and two independent stats instances sharing one runtime subscription without re-rendering unrelated siblings", async () => {
    const { WallClockTimer } = await import("../runtime/timerClock.js");
    const { PHASES } = await import("../runtime/constants.js");
    const { useFocusTimer } = await import("../hooks/useFocusTimer.js");
    const { COMPONENT_REGISTRY } = await import(
      "../components/workspace/custom/componentRegistry.js"
    );
    const { createComponentInstance } = await import(
      "../components/workspace/custom/workspaceSchema.js"
    );
    const { CustomWorkspace } = await import(
      "../components/workspace/custom/CustomWorkspace.jsx"
    );
    const { WorkspaceWidget } = await import(
      "../components/workspace/custom/WorkspaceWidget.jsx"
    );
    const { FocusTimerDisplay } = await import(
      "../components/workspace/FocusTimerDisplay.jsx"
    );
    const { SessionStatsWidget } = await import(
      "../components/workspace/custom/widgets/SessionStatsWidget.jsx"
    );

    // 1. Registry limits: timer = 2, stats = 2, others unchanged
    expect(COMPONENT_REGISTRY.timer.maxInstances).toBe(2);
    expect(COMPONENT_REGISTRY.stats.maxInstances).toBe(2);

    // 2. Coexistence, limit enforcement, and slot reuse after delete for timer
    const timer1 = createComponentInstance("timer", {
      existingInstances: [],
      id: "timer-primary",
      config: { dialSize: "large", showDurationPresets: true, showRing: true },
    });
    const timer2 = createComponentInstance("timer", {
      existingInstances: [timer1],
      id: "timer-secondary",
      config: { dialSize: "compact", showDurationPresets: false, showRing: false },
    });
    expect(timer1).toBeTruthy();
    expect(timer2).toBeTruthy();
    expect(timer1.id).not.toBe(timer2.id);
    expect(createComponentInstance("timer", { existingInstances: [timer1, timer2] })).toBeNull();
    const timerAfterDelete = createComponentInstance("timer", {
      existingInstances: [timer1],
      id: "timer-replacement",
    });
    expect(timerAfterDelete?.id).toBe("timer-replacement");

    // 3. Coexistence, limit enforcement, and slot reuse after delete for stats
    const stats1 = createComponentInstance("stats", {
      existingInstances: [timer1, timer2],
      id: "stats-focus",
      config: {
        customTitle: "Focus Progress",
        visibleMetrics: ["focusSegments", "elapsed"],
        showGoalPill: true,
        tileStyle: "card",
      },
    });
    const stats2 = createComponentInstance("stats", {
      existingInstances: [timer1, timer2, stats1],
      id: "stats-pacing",
      config: {
        customTitle: "Break & Pacing",
        visibleMetrics: ["breakSegments", "pauses"],
        showGoalPill: false,
        tileStyle: "minimal",
      },
    });
    expect(stats1).toBeTruthy();
    expect(stats2).toBeTruthy();
    expect(stats1.id).not.toBe(stats2.id);
    expect(
      createComponentInstance("stats", { existingInstances: [timer1, timer2, stats1, stats2] })
    ).toBeNull();
    const statsAfterDelete = createComponentInstance("stats", {
      existingInstances: [timer1, timer2, stats1],
      id: "stats-replacement",
    });
    expect(statsAfterDelete?.id).toBe("stats-replacement");

    // 4. Independent visual configs for two timers showing the exact same countdown
    const timerMarkupA = renderToStaticMarkup(
      <FocusTimerDisplay
        runtime={makeRuntime()}
        timeLeft={1425}
        elapsed={75}
        currentSegment={{ type: "focus", totalDuration: 1500 }}
        isIdle={false}
        isRunning={true}
        plannedDuration={1500}
        onSelectDuration={vi.fn()}
        totalFocusSegments={2}
        completedFocusSegments={1}
        totalBreakSegments={1}
        completedBreakSegments={0}
        config={timer1.config}
      />
    );
    const timerMarkupB = renderToStaticMarkup(
      <FocusTimerDisplay
        runtime={makeRuntime()}
        timeLeft={1425}
        elapsed={75}
        currentSegment={{ type: "focus", totalDuration: 1500 }}
        isIdle={false}
        isRunning={true}
        plannedDuration={1500}
        onSelectDuration={vi.fn()}
        totalFocusSegments={2}
        completedFocusSegments={1}
        totalBreakSegments={1}
        completedBreakSegments={0}
        config={timer2.config}
      />
    );
    expect(timerMarkupA).toContain("23:45");
    expect(timerMarkupB).toContain("23:45");
    expect(timerMarkupA).toContain("w-60 h-60");
    expect(timerMarkupA).toContain('viewBox="0 0 100 100"');
    expect(timerMarkupB).not.toContain("w-60 h-60");
    expect(timerMarkupB).not.toContain('viewBox="0 0 100 100"');

    // 5. Independent configs for two stats instances sharing authoritative current-session metrics
    const sharedStatsRuntime = makeRuntime({
      sessionStats: { pauseCount: 3 },
      state: { plannedDuration: 1800 },
    });
    const statsMarkupA = renderToStaticMarkup(
      <SessionStatsWidget
        runtime={sharedStatsRuntime}
        timerData={{ elapsed: 125, timeLeft: 1675 }}
        totalFocusSegments={3}
        completedFocusSegments={1}
        totalBreakSegments={2}
        completedBreakSegments={1}
        config={stats1.config}
      />
    );
    const statsMarkupB = renderToStaticMarkup(
      <SessionStatsWidget
        runtime={sharedStatsRuntime}
        timerData={{ elapsed: 125, timeLeft: 1675 }}
        totalFocusSegments={3}
        completedFocusSegments={1}
        totalBreakSegments={2}
        completedBreakSegments={1}
        config={stats2.config}
      />
    );
    expect(statsMarkupA).toContain("Focus Progress");
    expect(statsMarkupA).toContain("30m Goal");
    expect(statsMarkupA).toContain("1 / 3");
    expect(statsMarkupA).toContain("2m 5s");
    expect(statsMarkupA).toContain("bg-secondary/30");
    expect(statsMarkupA).not.toContain("Pauses Taken");

    expect(statsMarkupB).toContain("Break &amp; Pacing");
    expect(statsMarkupB).not.toContain("30m Goal");
    expect(statsMarkupB).toContain("1 / 2");
    expect(statsMarkupB).toContain("Pauses Taken");
    expect(statsMarkupB).toContain(">3<");
    expect(statsMarkupB).not.toContain("bg-secondary/30");
    expect(statsMarkupB).not.toContain("Elapsed Focus");

    // 6. Both timer instances (plus stats) share ONE runtime timer subscription & ONE setTimeout tick
    vi.useFakeTimers({
      now: new Date(2026, 11, 20, 10, 0, 0, 0).getTime(),
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });
    const docListeners = new Map();
    const winListeners = new Map();
    const prevDoc = globalThis.document;
    const prevWin = globalThis.window;
    let docAddCount = 0;
    let winAddCount = 0;
    let activeTimeouts = 0;
    const timeoutIds = new Set();
    const origSetTimeout = globalThis.setTimeout;
    const origClearTimeout = globalThis.clearTimeout;

    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout").mockImplementation((fn, ms) => {
      const id = origSetTimeout(() => {
        timeoutIds.delete(id);
        activeTimeouts = timeoutIds.size;
        fn();
      }, ms);
      timeoutIds.add(id);
      activeTimeouts = timeoutIds.size;
      return id;
    });
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation((id) => {
      timeoutIds.delete(id);
      activeTimeouts = timeoutIds.size;
      return origClearTimeout(id);
    });

    globalThis.document = {
      visibilityState: "visible",
      addEventListener: vi.fn((ev, cb) => {
        docAddCount += 1;
        if (!docListeners.has(ev)) docListeners.set(ev, new Set());
        docListeners.get(ev).add(cb);
      }),
      removeEventListener: vi.fn((ev, cb) => {
        docListeners.get(ev)?.delete(cb);
      }),
    };
    globalThis.window = {
      ...prevWin,
      addEventListener: vi.fn((ev, cb) => {
        winAddCount += 1;
        if (!winListeners.has(ev)) winListeners.set(ev, new Set());
        winListeners.get(ev).add(cb);
      }),
      removeEventListener: vi.fn((ev, cb) => {
        winListeners.get(ev)?.delete(cb);
      }),
    };

    try {
      const wallTimer = new WallClockTimer(0);
      wallTimer.start(Date.now());
      const sharedTimerRef = { current: wallTimer };
      const runningState = {
        phase: PHASES.RUNNING,
        segmentIndex: 0,
        segments: [{ type: "focus", totalDuration: 60, elapsedAtPause: 0, duration: 0 }],
      };
      const timerProfiler = createTreeProfiler();
      hookHarness.current = timerProfiler;

      const TimerConsumer = () => useFocusTimer({ timerRef: sharedTimerRef, runtimeState: runningState });
      const resA0 = timerProfiler.render("timer-A", TimerConsumer, {});
      const resB0 = timerProfiler.render("timer-B", TimerConsumer, {});
      const resS0 = timerProfiler.render("stats-A", TimerConsumer, {});
      timerProfiler.flushEffects();

      expect(resA0.elapsed).toBe(0);
      expect(resB0.elapsed).toBe(0);
      expect(resS0.elapsed).toBe(0);
      // Only ONE shared setTimeout and ONE set of wake listeners across all 3 subscribers
      expect(activeTimeouts).toBe(1);
      expect(docAddCount).toBe(1); // visibilitychange
      expect(winAddCount).toBe(2); // focus + pageshow

      vi.advanceTimersByTime(5000);
      const resA5 = timerProfiler.render("timer-A", TimerConsumer, {});
      const resB5 = timerProfiler.render("timer-B", TimerConsumer, {});
      const resS5 = timerProfiler.render("stats-A", TimerConsumer, {});
      expect(resA5.elapsed).toBe(5);
      expect(resB5.elapsed).toBe(5);
      expect(resS5.elapsed).toBe(5);
      expect(resA5.timeLeft).toBe(55);
      expect(resB5.timeLeft).toBe(55);
      expect(activeTimeouts).toBe(1);

      timerProfiler.cleanup();
      expect(activeTimeouts).toBe(0);
      expect(docListeners.get("visibilitychange")?.size || 0).toBe(0);
      expect(winListeners.get("focus")?.size || 0).toBe(0);
      expect(winListeners.get("pageshow")?.size || 0).toBe(0);
    } finally {
      hookHarness.current = null;
      setTimeoutSpy.mockRestore();
      clearTimeoutSpy.mockRestore();
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      vi.useRealTimers();
    }

    // 7. Unrelated siblings do not re-render when editing one timer or stats instance config
    const chk = createComponentInstance("checklist", {
      existingInstances: [timer1, timer2, stats1, stats2],
      id: "chk-sibling",
    });
    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-multi-ts",
      JSON.stringify({
        schemaVersion: 1,
        instances: [timer1, timer2, stats1, stats2, chk],
      })
    );
    const isoProfiler = createTreeProfiler();
    hookHarness.current = isoProfiler;
    const sharedProps = {
      userId: "user-multi-ts",
      runtime: sharedStatsRuntime,
      settings: {},
      notesProps: { notes: [], tasks: [] },
      todos: [],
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

    const renderWs = () => {
      const tree = isoProfiler.render("CW-Multi", CustomWorkspace, sharedProps);
      isoProfiler.flushEffects();
      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      const renderedById = {};
      for (const w of widgets) {
        const widgetId = w.props.widget.id;
        renderedById[widgetId] = w;
        isoProfiler.render(`WW-${widgetId}`, WorkspaceWidget, w.props);
      }
      return { tree, renderedById };
    };

    const first = renderWs();
    expect(Object.keys(first.renderedById)).toHaveLength(5);
    expect(isoProfiler.getRenders("WW-timer-primary")).toBe(1);
    expect(isoProfiler.getRenders("WW-timer-secondary")).toBe(1);
    expect(isoProfiler.getRenders("WW-stats-focus")).toBe(1);
    expect(isoProfiler.getRenders("WW-stats-pacing")).toBe(1);
    expect(isoProfiler.getRenders("WW-chk-sibling")).toBe(1);

    // Save config on timer-primary -> only timer-primary changes; siblings stay memoized
    const cfgDialog = findElements(
      first.tree,
      (n) => typeof n.props?.onSave === "function" && "instance" in (n.props || {})
    )[0];
    cfgDialog.props.onSave("timer-primary", { dialSize: "compact", showRingGlow: false });
    renderWs();

    expect(isoProfiler.getRenders("WW-timer-primary")).toBe(2);
    expect(isoProfiler.getRenders("WW-timer-secondary")).toBe(1);
    expect(isoProfiler.getRenders("WW-stats-focus")).toBe(1);
    expect(isoProfiler.getRenders("WW-stats-pacing")).toBe(1);
    expect(isoProfiler.getRenders("WW-chk-sibling")).toBe(1);

    // Save config on stats-focus -> only stats-focus changes; timer and other stats stay memoized
    cfgDialog.props.onSave("stats-focus", { customTitle: "Renamed Focus", visibleMetrics: ["elapsed"] });
    renderWs();

    expect(isoProfiler.getRenders("WW-stats-focus")).toBe(2);
    expect(isoProfiler.getRenders("WW-stats-pacing")).toBe(1);
    expect(isoProfiler.getRenders("WW-timer-primary")).toBe(2);
    expect(isoProfiler.getRenders("WW-timer-secondary")).toBe(1);
    expect(isoProfiler.getRenders("WW-chk-sibling")).toBe(1);

    isoProfiler.cleanup();
    hookHarness.current = null;
  });
});
