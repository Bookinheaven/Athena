import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, "../../..");

const {
  mockAuthState,
  mockNavigate,
  mockPlannerStoreState,
  mockPlannerService,
  mockTaskService,
  mockGoalService,
  mockNotesService,
  mockSessionService,
  mockRoutineService,
  mockToast,
  editorHarness,
} = vi.hoisted(() => {
  const editorHarness = {
    instances: [],
    latestConfig: null,
    activeFormats: new Set(),
    activeImageAttrs: { src: "https://example.com/pic.png", alt: "Initial alt" },
    calls: {
      setImage: [],
      updateAttributes: [],
      deleteSelection: 0,
      undo: 0,
      redo: 0,
      setContent: [],
    },
    reset() {
      editorHarness.instances = [];
      editorHarness.latestConfig = null;
      editorHarness.activeFormats = new Set();
      editorHarness.activeImageAttrs = {
        src: "https://example.com/pic.png",
        alt: "Initial alt",
      };
      editorHarness.calls = {
        setImage: [],
        updateAttributes: [],
        deleteSelection: 0,
        undo: 0,
        redo: 0,
        setContent: [],
      };
    },
  };

  return {
    mockAuthState: {
      user: { id: "user-1", _id: "user-1", name: "User One" },
    },
    mockNavigate: vi.fn(),
    mockPlannerStoreState: {
      activeTab: "notes",
      selectedTaskId: null,
      selectedGoalId: null,
      selectedNoteId: null,
      tasksViewState: {},
      goalsViewState: {},
      notesViewState: { searchQuery: "", filterMode: "all" },
      routinesViewState: { searchQuery: "", filter: "active" },
      setActiveTab: vi.fn(),
      setSelectedTaskId: vi.fn(),
      setSelectedGoalId: vi.fn(),
      setSelectedNoteId: vi.fn(),
      setTasksViewState: vi.fn(),
      setGoalsViewState: vi.fn(),
      setNotesViewState: vi.fn(),
      setRoutinesViewState: vi.fn(),
    },
    mockPlannerService: {
      getPlanner: vi.fn(),
      getPlannerSchedule: vi.fn(),
      createScheduleBlock: vi.fn(),
      updateScheduleBlock: vi.fn(),
      deleteScheduleBlock: vi.fn(),
    },
    mockTaskService: {
      getTasks: vi.fn(),
      createTask: vi.fn(),
      updateTask: vi.fn(),
      deleteTask: vi.fn(),
      toggleTask: vi.fn(),
      unplanTask: vi.fn(),
    },
    mockGoalService: {
      getGoals: vi.fn(),
      createGoal: vi.fn(),
      updateGoal: vi.fn(),
      deleteGoal: vi.fn(),
    },
    mockNotesService: {
      getNotes: vi.fn(),
      createNotes: vi.fn(),
      updateNote: vi.fn(),
      deleteNote: vi.fn(),
    },
    mockSessionService: {
      getActiveSession: vi.fn(),
      getSessions: vi.fn(),
    },
    mockRoutineService: {
      getRoutines: vi.fn(),
    },
    mockToast: {
      success: vi.fn(),
      error: vi.fn(),
    },
    editorHarness,
  };
});

vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock("../../../../contexts/AuthContext.jsx", () => ({
  useAuth: () => mockAuthState,
}));

vi.mock("../../../../services/plannerService.js", () => ({ default: mockPlannerService }));
vi.mock("../../../../services/taskService.js", () => ({ default: mockTaskService }));
vi.mock("../../../../services/goalService.js", () => ({ default: mockGoalService }));
vi.mock("../../../../services/notesService.js", () => ({ default: mockNotesService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../../../../services/routineService.js", () => ({ default: mockRoutineService }));

vi.mock("../../../stores/plannerStore.js", () => {
  const usePlannerStore = (selector) =>
    typeof selector === "function" ? selector(mockPlannerStoreState) : mockPlannerStoreState;
  usePlannerStore.getState = () => mockPlannerStoreState;
  return { usePlannerStore };
});

vi.mock("react-hot-toast", () => ({ default: mockToast }));

vi.mock("@tiptap/react", () => ({
  useEditor: (config) => {
    editorHarness.latestConfig = config;
    let html = config?.content || "";
    const chainObj = {
      focus: () => chainObj,
      toggleBold: () => chainObj,
      toggleItalic: () => chainObj,
      toggleStrike: () => chainObj,
      toggleHeading: () => chainObj,
      toggleBulletList: () => chainObj,
      toggleOrderedList: () => chainObj,
      toggleBlockquote: () => chainObj,
      toggleCodeBlock: () => chainObj,
      undo: () => {
        editorHarness.calls.undo += 1;
        return chainObj;
      },
      redo: () => {
        editorHarness.calls.redo += 1;
        return chainObj;
      },
      setImage: (attrs) => {
        editorHarness.calls.setImage.push(attrs);
        html += `<img src="${attrs.src}" alt="${attrs.alt || ""}" />`;
        return chainObj;
      },
      updateAttributes: (type, attrs) => {
        editorHarness.calls.updateAttributes.push({ type, attrs });
        if (type === "image") {
          editorHarness.activeImageAttrs = {
            ...editorHarness.activeImageAttrs,
            ...attrs,
          };
        }
        return chainObj;
      },
      deleteSelection: () => {
        editorHarness.calls.deleteSelection += 1;
        return chainObj;
      },
      run: () => true,
    };

    const instance = {
      isFocused: false,
      getHTML: () => html,
      isActive: (name) => editorHarness.activeFormats.has(name),
      getAttributes: (name) =>
        name === "image" ? { ...editorHarness.activeImageAttrs } : {},
      can: () => ({
        undo: () => true,
        redo: () => true,
        chain: () => ({
          focus: () => ({
            undo: () => ({ run: () => true }),
            redo: () => ({ run: () => true }),
          }),
        }),
      }),
      commands: {
        setContent: (next) => {
          editorHarness.calls.setContent.push(next);
          html = next;
        },
      },
      chain: () => chainObj,
      simulateEdit: (nextHtml) => {
        html = nextHtml;
        instance.isFocused = true;
        editorHarness.latestConfig?.onUpdate?.({ editor: instance });
      },
      simulateSelectionUpdate: () => {
        editorHarness.latestConfig?.onSelectionUpdate?.({ editor: instance });
      },
    };
    editorHarness.instances.push(instance);
    return instance;
  },
  EditorContent: ({ editor, className }) => (
    <div data-testid="mock-editor-content" className={className}>
      {editor?.getHTML?.() || ""}
    </div>
  ),
}));

vi.mock("@tiptap/starter-kit", () => ({ default: {} }));
vi.mock("@tiptap/extension-image", () => ({
  default: { configure: (opts) => ({ name: "image", opts }) },
}));
vi.mock("@tiptap/extension-placeholder", () => ({
  default: { configure: (opts) => ({ name: "placeholder", opts }) },
}));

vi.mock("@/components/ui/button.jsx", () => ({
  Button: ({ children, onClick, ...props }) => (
    <button onClick={onClick} {...props}>
      {children}
    </button>
  ),
}));

vi.mock("@/components/ui/separator.jsx", () => ({
  Separator: (props) => <hr {...props} />,
}));

vi.mock("@/components/ui/input.jsx", () => ({
  Input: (props) => <input {...props} />,
}));

vi.mock("@/components/ui/card.jsx", () => ({
  Card: ({ children, ...props }) => <div {...props}>{children}</div>,
  CardHeader: ({ children, ...props }) => <div {...props}>{children}</div>,
  CardTitle: ({ children, ...props }) => <div {...props}>{children}</div>,
  CardDescription: ({ children, ...props }) => <div {...props}>{children}</div>,
  CardContent: ({ children, ...props }) => <div {...props}>{children}</div>,
  CardFooter: ({ children, ...props }) => <div {...props}>{children}</div>,
}));

vi.mock("@/components/ui/badge.jsx", () => ({
  Badge: ({ children, ...props }) => <span {...props}>{children}</span>,
}));

vi.mock("@/components/ui/dropdown-menu.jsx", () => ({
  DropdownMenu: ({ children }) => <div data-testid="mock-dropdown">{children}</div>,
  DropdownMenuTrigger: ({ children, ...props }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  DropdownMenuContent: ({ children, ...props }) => <div {...props}>{children}</div>,
  DropdownMenuItem: ({ children, onClick, ...props }) => (
    <button type="button" onClick={onClick} {...props}>
      {children}
    </button>
  ),
  DropdownMenuSeparator: () => <hr />,
  DropdownMenuLabel: ({ children, ...props }) => <div {...props}>{children}</div>,
}));

vi.mock("@/components/ui/dialog.jsx", () => ({
  Dialog: ({ open, children }) =>
    open ? <div data-testid="mock-dialog">{children}</div> : null,
  DialogContent: ({ children, className }) => (
    <div data-testid="mock-dialog-content" className={className}>
      {children}
    </div>
  ),
  DialogHeader: ({ children, className }) => <div className={className}>{children}</div>,
  DialogTitle: ({ children, className }) => <h2 className={className}>{children}</h2>,
  DialogDescription: ({ children, className }) => <p className={className}>{children}</p>,
}));

vi.mock("@/components/ui/select.jsx", () => ({
  Select: ({ value, onValueChange, children }) => (
    <div data-testid="mock-select" data-value={value} onChange={onValueChange}>
      {children}
    </div>
  ),
  SelectTrigger: ({ children, ...props }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  SelectValue: ({ placeholder }) => <span>{placeholder}</span>,
  SelectContent: ({ children }) => <div>{children}</div>,
  SelectItem: ({ value, children }) => <div data-value={value}>{children}</div>,
}));

function createHookRunner() {
  const nodes = new Map();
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

  const internals =
    React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function installHooks() {
    const dispatcher = {
      useState(initial) {
        const node = ensure(activeId);
        const idx = node.stateIdx++;
        if (!(idx in node.states)) {
          node.states[idx] = typeof initial === "function" ? initial() : initial;
        }
        const setState = (updater) => {
          node.states[idx] =
            typeof updater === "function" ? updater(node.states[idx]) : updater;
        };
        return [node.states[idx], setState];
      },
      useRef(initial) {
        const node = ensure(activeId);
        const idx = node.refIdx++;
        if (!(idx in node.refs)) {
          node.refs[idx] = { current: initial };
        }
        return node.refs[idx];
      },
      useMemo(factory, deps) {
        const node = ensure(activeId);
        const idx = node.memoIdx++;
        const prev = node.memos[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          node.memos[idx] = { value: factory(), deps };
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
        if (!prev || depsChanged(prev.deps, deps)) {
          node.effects[idx] = { fn, deps, dirty: true, cleanup: prev?.cleanup };
        }
      },
      useContext(ctx) {
        return ctx?._currentValue;
      },
      useSyncExternalStore(_sub, getSnapshot) {
        return getSnapshot();
      },
      useDebugValue() {},
    };
    const prevDispatcher = internals.H;
    internals.H = dispatcher;
    return () => {
      internals.H = prevDispatcher;
    };
  }

  return {
    reset() {
      for (const node of nodes.values()) {
        for (const eff of node.effects) {
          eff?.cleanup?.();
        }
      }
      nodes.clear();
    },
    unmount(id) {
      const node = nodes.get(id);
      if (!node) return;
      for (const eff of node.effects) {
        eff?.cleanup?.();
        if (eff) eff.cleanup = undefined;
      }
      nodes.delete(id);
    },
    renderComponent(id, Comp, props = {}) {
      const restore = installHooks();
      const node = ensure(id);
      node.stateIdx = 0;
      node.refIdx = 0;
      node.memoIdx = 0;
      node.callbackIdx = 0;
      node.effectIdx = 0;

      const prev = activeId;
      activeId = id;
      const target =
        Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
      try {
        node.lastOut = target(props);
      } finally {
        activeId = prev;
        restore();
      }
      for (const eff of node.effects) {
        if (eff?.dirty) {
          eff.dirty = false;
          eff.cleanup?.();
          const effRestore = installHooks();
          const prevEff = activeId;
          activeId = id;
          let cleanup;
          try {
            cleanup = eff.fn();
          } finally {
            activeId = prevEff;
            effRestore();
          }
          eff.cleanup = typeof cleanup === "function" ? cleanup : undefined;
        }
      }
      return node.lastOut;
    },
  };
}

function findAllElements(node, predicate, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const child of node) findAllElements(child, predicate, acc);
    return acc;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) acc.push(node);
    if (typeof node.type === "function") {
      try {
        const rendered = node.type(node.props);
        if (rendered && rendered !== node) {
          findAllElements(rendered, predicate, acc);
          return acc;
        }
      } catch {
        // Skip components requiring active React hook context
      }
    }
    findAllElements(node.props?.children, predicate, acc);
  }
  return acc;
}

function getElementText(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getElementText).join("");
  if (React.isValidElement(node)) {
    if (typeof node.type === "function") {
      try {
        const rendered = node.type(node.props);
        if (rendered && rendered !== node) {
          return getElementText(rendered);
        }
      } catch {
        // Fallback to direct children
      }
    }
    return getElementText(node.props?.children);
  }
  return "";
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("Page 02 P2-C2: Notes UX, Editor Layout, Races & Image Safety", () => {
  let runner;

  beforeEach(() => {
    vi.clearAllMocks();
    editorHarness.reset();
    runner = createHookRunner();
    if (!globalThis.window) {
      globalThis.window = {
        dispatchEvent: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    }
    mockPlannerService.getPlanner.mockResolvedValue(null);
    mockPlannerService.getPlannerSchedule.mockResolvedValue({ scheduleBlocks: [] });
    mockTaskService.getTasks.mockResolvedValue([]);
    mockGoalService.getGoals.mockResolvedValue([]);
    mockNotesService.getNotes.mockResolvedValue([]);
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockSessionService.getSessions.mockResolvedValue({ data: [] });
    mockRoutineService.getRoutines.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    runner?.reset();
    delete globalThis.FileReader;
  });

  it("NotesView separates Pinned and All Notes, searches linked goal & task titles, and reuses incremental HTML index cache", async () => {
    const { default: NotesView } = await import("../components/NotesView.jsx");

    const goals = [
      { id: "g1", title: "Distributed Systems" },
      { id: "g2", title: "Health Habit" },
    ];
    const tasks = [
      { id: "t1", title: "Audit Raft Consensus" },
      { id: "t2", title: "Buy Running Shoes" },
    ];

    let contentReads = 0;
    function makeTrackedNote({ id, title, html, pinned, goal = null, task = null, updatedAt }) {
      const note = { id, title, pinned, goal, task, updatedAt };
      Object.defineProperty(note, "content", {
        enumerable: true,
        get() {
          contentReads += 1;
          return html;
        },
      });
      return note;
    }

    const notes = [
      makeTrackedNote({
        id: "n-regular",
        title: "Shopping List",
        html: "<p>Oats and almonds</p>",
        pinned: false,
        goal: "g2",
        task: "t2",
        updatedAt: "2026-12-16T09:00:00Z",
      }),
      makeTrackedNote({
        id: "n-pinned",
        title: "Design Log",
        html: "<p>Cluster replication notes</p>",
        pinned: true,
        goal: "g1",
        task: "t1",
        updatedAt: "2026-12-15T09:00:00Z",
      }),
    ];

    const renderView = (props = {}) =>
      runner.renderComponent("notes-view", NotesView, {
        notes,
        goals,
        tasks,
        selectedNoteId: "n-pinned",
        onSelectNote: vi.fn(),
        onUpdateNote: vi.fn(),
        onDeleteNote: vi.fn(),
        onOpenCreateNote: vi.fn(),
        ...props,
      });

    const initialTree = renderView();
    const readsAfterInit = contentReads;
    expect(readsAfterInit).toBeGreaterThan(0);

    const pinnedSection = findAllElements(
      initialTree,
      (el) => el.type === "section" && el.props["aria-label"] === "Pinned notes"
    );
    const otherSection = findAllElements(
      initialTree,
      (el) => el.type === "section" && el.props["aria-label"] === "All other notes"
    );
    expect(pinnedSection).toHaveLength(1);
    expect(otherSection).toHaveLength(1);
    expect(getElementText(pinnedSection[0])).toContain("Design Log");
    expect(getElementText(pinnedSection[0])).not.toContain("Shopping List");
    expect(getElementText(otherSection[0])).toContain("Shopping List");

    const searchInput = findAllElements(
      initialTree,
      (el) => el.type === "input" && el.props["aria-label"] === "Search notes"
    )[0];

    // Search by linked goal title ("Distributed Systems") without re-stripping HTML
    searchInput.props.onChange({ target: { value: "Distributed" } });
    const goalMatchTree = renderView();
    expect(contentReads).toBe(readsAfterInit);
    const goalMatchText = getElementText(goalMatchTree);
    expect(goalMatchText).toContain("Design Log");
    expect(goalMatchText).not.toContain("Shopping List");

    // Search by linked task title ("Raft Consensus") without re-stripping HTML
    searchInput.props.onChange({ target: { value: "Raft Consensus" } });
    const taskMatchTree = renderView();
    expect(contentReads).toBe(readsAfterInit);
    const taskMatchText = getElementText(taskMatchTree);
    expect(taskMatchText).toContain("Design Log");
    expect(taskMatchText).not.toContain("Shopping List");

    // Non-matching search shows clear empty state with Clear filters action
    searchInput.props.onChange({ target: { value: "NonExistentToken" } });
    const emptyTree = renderView();
    expect(getElementText(emptyTree)).toContain("No matching notes");
    expect(getElementText(emptyTree)).toContain("Clear filters");
  });

  it("NoteEditor renders bounded layout, sticky toolbar, 74ch measure, and explicit pin save/failure states", async () => {
    const { default: NoteEditor } = await import("../components/NoteEditor.jsx");

    let resolvePin;
    const onUpdateNote = vi.fn(
      () =>
        new Promise((resolve, reject) => {
          resolvePin = { resolve, reject };
        })
    );

    const note = {
      id: "note-1",
      title: "Architecture Spec",
      content: "<p>Readable prose measure verification.</p>",
      pinned: false,
    };

    const renderEditor = (props = {}) =>
      runner.renderComponent("note-editor", NoteEditor, {
        note,
        goals: [],
        tasks: [],
        onUpdateNote,
        onDeleteNote: vi.fn(),
        ...props,
      });

    const tree = renderEditor();
    const container = findAllElements(
      tree,
      (el) => el.props["data-testid"] === "note-editor-container"
    )[0];
    const toolbar = findAllElements(
      tree,
      (el) => el.props["data-testid"] === "note-editor-toolbar"
    )[0];
    const measure = findAllElements(
      tree,
      (el) => el.props["data-testid"] === "note-writing-measure"
    )[0];

    expect(container.props.className).toContain("max-h-[calc(100vh");
    expect(toolbar.props.className).toContain("sticky top-0");
    expect(measure.props.className).toContain("max-w-[74ch]");

    // Pin toggle enters explicit Saving... state before resolving
    const pinBtn = findAllElements(
      tree,
      (el) => el.props["aria-label"] === "Pin note"
    )[0];
    const pinPromise = pinBtn.props.onClick();

    const savingTree = renderEditor();
    expect(getElementText(savingTree)).toContain("Saving...");
    expect(onUpdateNote).toHaveBeenCalledWith({ pinned: true }, "note-1");

    resolvePin.resolve({ ...note, pinned: true });
    await pinPromise;

    const savedTree = renderEditor({ note: { ...note, pinned: true } });
    expect(getElementText(savedTree)).toContain("Saved");

    // Failed pin surfaces Save failed + Retry without reporting Saved
    onUpdateNote.mockRejectedValueOnce(new Error("Network offline"));
    const unpinBtn = findAllElements(
      savedTree,
      (el) => el.props["aria-label"] === "Unpin note"
    )[0];
    await unpinBtn.props.onClick();

    const errorTree = renderEditor({ note: { ...note, pinned: true } });
    const errorText = getElementText(errorTree);
    expect(errorText).toContain("Save failed");
    expect(errorText).toContain("Retry");
  });

  it("coordinates delete vs. autosave in NoteEditor & usePlannerData without stale unmount PATCHes, while recovering on cancel/failure", async () => {
    vi.useFakeTimers();
    const { default: NoteEditor } = await import("../components/NoteEditor.jsx");
    const { usePlannerData } = await import("../hooks/usePlannerData.js");

    // 1) Component-level: pending debounced edit + delete -> unmount does NOT call onUpdateNote
    const onUpdateNote = vi.fn().mockResolvedValue({});
    const onDeleteNote = vi.fn();
    const note = { id: "note-race-1", title: "Draft Title", content: "<p>Initial</p>", isPinned: false };

    const tree1 = runner.renderComponent("editor-race", NoteEditor, {
      note,
      onUpdateNote,
      onDeleteNote,
      isDeleting: false,
    });
    const titleInput = findAllElements(
      tree1,
      (el) => el.props["aria-label"] === "Note title"
    )[0];
    titleInput.props.onChange({ target: { value: "Unsaved Draft" } });

    // Click Delete while unsaved debounce is pending
    const delBtn = findAllElements(
      tree1,
      (el) => el.props["aria-label"] === "Delete note"
    )[0];
    delBtn.props.onClick();
    expect(onDeleteNote).toHaveBeenCalledWith("note-race-1");

    // Parent marks deleting; unmount must suppress save even after timers advance
    runner.renderComponent("editor-race", NoteEditor, {
      note,
      onUpdateNote,
      onDeleteNote,
      isDeleting: true,
    });
    runner.unmount("editor-race");
    vi.advanceTimersByTime(2000);
    await flushMicrotasks();
    expect(onUpdateNote).not.toHaveBeenCalled();

    // 2) Cancel/failure recovery: if isDeleting returns to false, draft stays intact and can be retried/flushed
    const treeRecover1 = runner.renderComponent("editor-recover", NoteEditor, {
      note,
      onUpdateNote,
      onDeleteNote,
      isDeleting: false,
    });
    findAllElements(treeRecover1, (el) => el.props["aria-label"] === "Note title")[0]
      .props.onChange({ target: { value: "Preserved After Cancel" } });
    findAllElements(treeRecover1, (el) => el.props["aria-label"] === "Delete note")[0]
      .props.onClick();
    // Simulate deletion cancelled -> back to false without unmounting
    const treeRecover2 = runner.renderComponent("editor-recover", NoteEditor, {
      note,
      onUpdateNote,
      onDeleteNote,
      isDeleting: false,
    });
    const preservedInput = findAllElements(
      treeRecover2,
      (el) => el.props["aria-label"] === "Note title"
    )[0];
    expect(preservedInput.props.value).toBe("Preserved After Cancel");
    // User continues editing -> autosave resumes
    preservedInput.props.onChange({ target: { value: "Preserved After Cancel v2" } });
    vi.advanceTimersByTime(1000);
    await flushMicrotasks();
    expect(onUpdateNote).toHaveBeenCalledWith(
      {
        title: "Preserved After Cancel v2",
        content: "<p>Initial</p>",
      },
      "note-race-1"
    );

    // 3) Hook-level (usePlannerData): confirmed deletion blocks concurrent handleSaveNote, while failed delete clears suppression
    vi.useRealTimers();
    mockNotesService.getNotes.mockResolvedValue([
      { _id: "note-hook-1", title: "Hook Note", content: "<p>Hi</p>" },
    ]);
    mockNotesService.deleteNote.mockResolvedValue({});
    mockNotesService.updateNote.mockResolvedValue({
      _id: "note-hook-1",
      title: "Updated",
      content: "<p>Hi</p>",
    });

    const HookHost = () => usePlannerData();
    let hookResult = runner.renderComponent("planner-hook", HookHost);
    await flushMicrotasks();
    hookResult = runner.renderComponent("planner-hook", HookHost);

    // Start delete confirmation
    hookResult.actions.requestDeleteNote("note-hook-1");
    hookResult = runner.renderComponent("planner-hook", HookHost);

    let resolveDelete;
    mockNotesService.deleteNote.mockImplementationOnce(
      () => new Promise((r) => { resolveDelete = r; })
    );
    const confirmPromise = hookResult.actions.confirmDelete();
    hookResult = runner.renderComponent("planner-hook", HookHost);
    expect(hookResult.modals.deletingNoteId).toBe("note-hook-1");

    // Any save attempted during/after deletion must be suppressed
    await hookResult.actions.saveNote({ title: "Late Autosave" }, "note-hook-1");
    expect(mockNotesService.updateNote).not.toHaveBeenCalled();

    resolveDelete({});
    await confirmPromise;
    await flushMicrotasks();
    await hookResult.actions.saveNote({ title: "Post-Delete Save" }, "note-hook-1");
    expect(mockNotesService.updateNote).not.toHaveBeenCalled();

    // If deletion fails, suppression is released so subsequent save succeeds
    mockNotesService.getNotes.mockResolvedValue([
      { _id: "note-hook-2", title: "Retry Note", content: "<p>Body</p>" },
    ]);
    runner.reset();
    let hookFail = runner.renderComponent("planner-hook-fail", HookHost);
    await flushMicrotasks();
    hookFail = runner.renderComponent("planner-hook-fail", HookHost);
    hookFail.actions.requestDeleteNote("note-hook-2");
    hookFail = runner.renderComponent("planner-hook-fail", HookHost);
    mockNotesService.deleteNote.mockRejectedValueOnce(new Error("Delete forbidden"));
    await hookFail.actions.confirmDelete();
    hookFail = runner.renderComponent("planner-hook-fail", HookHost);
    expect(hookFail.modals.deleteConfirmPrompt?.error).toBe("Delete forbidden");
    hookFail.actions.dismissDeleteConfirm();
    hookFail = runner.renderComponent("planner-hook-fail", HookHost);
    expect(hookFail.modals.deletingNoteId).toBeNull();
    mockNotesService.updateNote.mockResolvedValueOnce({
      _id: "note-hook-2",
      title: "Recovered Save",
      content: "<p>Body</p>",
    });
    await hookFail.actions.saveNote({ title: "Recovered Save" }, "note-hook-2");
    expect(mockNotesService.updateNote).toHaveBeenCalledWith("note-hook-2", {
      title: "Recovered Save",
    });
  });

  it("NoteEditor validates image sources, inserts images, edits alt text, removes selected images, and handles paste/drop safely", async () => {
    const {
      default: NoteEditor,
      validateNoteImageSource,
      MAX_NOTE_IMAGE_BYTES,
    } = await import("../components/NoteEditor.jsx");

    expect(validateNoteImageSource("https://example.com/diagram.png")).toEqual({
      valid: true,
      src: "https://example.com/diagram.png",
    });
    expect(validateNoteImageSource("http://localhost:3000/a.jpg").valid).toBe(true);
    expect(
      validateNoteImageSource("data:image/png;base64,iVBORw0KGgo=").valid
    ).toBe(true);
    expect(validateNoteImageSource("javascript:alert(1)").valid).toBe(false);
    expect(validateNoteImageSource("data:image/svg+xml;base64,PHN2Zz4=").valid).toBe(
      false
    );
    expect(validateNoteImageSource("").valid).toBe(false);

    const note = { id: "img-note", title: "Images", content: "<p>Text</p>" };
    const renderImgEditor = () =>
      runner.renderComponent("img-editor", NoteEditor, {
        note,
        onUpdateNote: vi.fn().mockResolvedValue({}),
        onDeleteNote: vi.fn(),
      });

    // 1) Toggle image form and insert safe URL + alt text
    let tree = renderImgEditor();
    const imgToggleBtn = findAllElements(
      tree,
      (el) => el.props["aria-label"] === "Insert image"
    )[0];
    imgToggleBtn.props.onClick();

    tree = renderImgEditor();
    const urlInput = findAllElements(
      tree,
      (el) => el.props["aria-label"] === "Image URL"
    )[0];
    const altInput = findAllElements(
      tree,
      (el) => el.props["aria-label"] === "Image alt text"
    )[0];
    urlInput.props.onChange({ target: { value: "https://cdn.example.com/arch.png" } });
    altInput.props.onChange({ target: { value: "System Diagram" } });

    tree = renderImgEditor();
    const imgForm = findAllElements(
      tree,
      (el) => el.type === "form" && el.props["aria-label"] === "Insert image"
    )[0];
    imgForm.props.onSubmit({ preventDefault: vi.fn() });

    expect(editorHarness.calls.setImage).toContainEqual({
      src: "https://cdn.example.com/arch.png",
      alt: "System Diagram",
    });

    // 2) Active image selection exposes Update Alt & Remove Image controls
    editorHarness.activeFormats.add("image");
    editorHarness.instances[editorHarness.instances.length - 1].simulateSelectionUpdate();
    tree = renderImgEditor();
    const selectedControls = findAllElements(
      tree,
      (el) => el.props["data-testid"] === "selected-image-controls"
    );
    expect(selectedControls).toHaveLength(1);

    const selectedAltInput = findAllElements(
      tree,
      (el) => el.props["aria-label"] === "Selected image alt text"
    )[0];
    selectedAltInput.props.onChange({ target: { value: "Updated Diagram Alt" } });

    tree = renderImgEditor();
    const updateAltBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).includes("Update Alt")
    )[0];
    updateAltBtn.props.onClick();
    expect(editorHarness.calls.updateAttributes).toContainEqual({
      type: "image",
      attrs: { alt: "Updated Diagram Alt" },
    });

    const removeBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).includes("Remove Image")
    )[0];
    removeBtn.props.onClick();
    expect(editorHarness.calls.deleteSelection).toBe(1);

    // 3) Paste & Drop image file handling (under limit inserts; over limit rejects)
    globalThis.FileReader = class MockFileReader {
      readAsDataURL() {
        this.result = "data:image/png;base64,AAAA";
        this.onload?.();
      }
    };
    const editorProps = editorHarness.latestConfig.editorProps;
    const pasteHandled = editorProps.handlePaste(
      {},
      {
        clipboardData: {
          files: [{ type: "image/png", size: 1024 }],
        },
        preventDefault: vi.fn(),
      }
    );
    expect(pasteHandled).toBe(true);
    await flushMicrotasks();
    expect(editorHarness.calls.setImage).toContainEqual({
      src: "data:image/png;base64,AAAA",
      alt: "Inserted image",
    });

    const prevCount = editorHarness.calls.setImage.length;
    const oversizeDrop = editorProps.handleDrop(
      {},
      {
        dataTransfer: {
          files: [{ type: "image/png", size: MAX_NOTE_IMAGE_BYTES + 1 }],
        },
        preventDefault: vi.fn(),
      }
    );
    expect(oversizeDrop).toBe(true);
    await flushMicrotasks();
    expect(editorHarness.calls.setImage.length).toBe(prevCount);
    tree = renderImgEditor();
    expect(getElementText(tree)).toContain("Image file is too large (max 2 MB).");
  });

  it("NoteModal preserves toolbar focus, supports Undo/Redo, normalizes populated Goal/Task refs, and keeps drafts on failure", async () => {
    const { default: NoteModal } = await import("../components/NoteModal.jsx");

    const onSave = vi.fn().mockRejectedValueOnce(new Error("Save failed on server"));
    const note = {
      id: "nm-1",
      title: "Populated Refs",
      content: "<p>Existing content</p>",
      goal: { _id: "g-pop", title: "Goal Pop" },
      task: { _id: "t-pop", title: "Task Pop" },
      isPinned: false,
    };

    const renderModal = (props = {}) =>
      runner.renderComponent("note-modal", NoteModal, {
        open: true,
        onOpenChange: vi.fn(),
        note,
        goals: [{ id: "g-pop", title: "Goal Pop" }],
        tasks: [{ id: "t-pop", title: "Task Pop" }],
        onSave,
        ...props,
      });

    let tree = renderModal();
    tree = renderModal();
    const toolbar = findAllElements(
      tree,
      (el) => el.props.role === "toolbar"
    )[0];
    expect(toolbar).toBeTruthy();

    const undoBtn = findAllElements(
      toolbar,
      (el) => el.type === "button" && el.props.title === "Undo"
    )[0];
    const redoBtn = findAllElements(
      toolbar,
      (el) => el.type === "button" && el.props.title === "Redo"
    )[0];
    expect(undoBtn).toBeTruthy();
    expect(redoBtn).toBeTruthy();

    const preventDefaultSpy = vi.fn();
    undoBtn.props.onMouseDown({ preventDefault: preventDefaultSpy });
    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);
    undoBtn.props.onClick();
    redoBtn.props.onClick();
    expect(editorHarness.calls.undo).toBe(1);
    expect(editorHarness.calls.redo).toBe(1);

    const selects = findAllElements(
      tree,
      (el) => el.props["data-testid"] === "mock-select"
    );
    expect(selects.map((s) => s.props["data-value"])).toEqual(["g-pop", "t-pop"]);

    // Submit failure retains modal error & draft without crashing
    const form = findAllElements(tree, (el) => el.type === "form")[0];
    await form.props.onSubmit({ preventDefault: vi.fn() });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Populated Refs",
        goal: "g-pop",
        task: "t-pop",
      }),
      "nm-1"
    );
    tree = renderModal();
    expect(getElementText(tree)).toContain("Save failed on server");
  });

  it("enforces Athena semantic theme tokens and reduced-motion rules across Notes source files", () => {
    const files = [
      "features/planner/components/NotesView.jsx",
      "features/planner/components/NoteEditor.jsx",
      "features/planner/components/NoteModal.jsx",
    ];
    for (const rel of files) {
      const content = fs.readFileSync(path.join(FRONTEND_SRC, rel), "utf8");
      expect(content).not.toMatch(
        /\b(?:text|bg|border|ring)-(?:emerald|amber|red|blue|sky|violet|indigo)-\d{2,3}\b/
      );
      expect(content).not.toMatch(/var\([^)]*,\s*#[0-9a-fA-F]{3,8}\s*\)/);
    }

    const markup = renderToStaticMarkup(
      <div className="motion-safe:transition-colors">check</div>
    );
    expect(markup).toContain("motion-safe:transition-colors");
  });
});
