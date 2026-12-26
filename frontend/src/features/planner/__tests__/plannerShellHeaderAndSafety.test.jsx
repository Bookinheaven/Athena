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
  mockSearchParamsState,
  mockNavigate,
  mockAuthState,
  mockPlannerService,
  mockTaskService,
  mockGoalService,
  mockNotesService,
  mockSessionService,
  mockRoutineService,
  mockToast,
} = vi.hoisted(() => ({
  mockSearchParamsState: {
    params: new URLSearchParams(),
  },
  mockNavigate: vi.fn(),
  mockAuthState: {
    user: { id: "user-1", _id: "user-1", name: "User One" },
  },
  mockPlannerService: {
    getPlanner: vi.fn(),
  },
  mockTaskService: {
    createTask: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
    cancelTask: vi.fn(),
    createSubtask: vi.fn(),
    completeParentWithSubtasks: vi.fn(),
    reparentTask: vi.fn(),
    batchUpdateTasks: vi.fn(),
  },
  mockGoalService: {
    createGoal: vi.fn(),
    updateGoal: vi.fn(),
    deleteGoal: vi.fn(),
  },
  mockNotesService: {
    createNotes: vi.fn(),
    updateNote: vi.fn(),
    deleteNote: vi.fn(),
  },
  mockSessionService: {
    getActiveSession: vi.fn(),
  },
  mockRoutineService: {
    getRoutines: vi.fn(),
  },
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
  useSearchParams: () => [mockSearchParamsState.params, vi.fn()],
  MemoryRouter: ({ children }) => <div>{children}</div>,
}));

vi.mock("@contexts/AuthContext", async () => {
  const ReactMod = await import("react");
  const AuthContext = ReactMod.createContext(null);
  return {
    AuthContext,
    useAuth: () => mockAuthState,
  };
});

vi.mock("../../../../contexts/AuthContext.jsx", async () => {
  const ReactMod = await import("react");
  const AuthContext = ReactMod.createContext(null);
  return {
    AuthContext,
    useAuth: () => mockAuthState,
  };
});

vi.mock("../../../../services/plannerService.js", () => ({
  default: mockPlannerService,
}));
vi.mock("../../../../services/taskService.js", () => ({
  default: mockTaskService,
}));
vi.mock("../../../../services/goalService.js", () => ({
  default: mockGoalService,
}));
vi.mock("../../../../services/notesService.js", () => ({
  default: mockNotesService,
}));
vi.mock("../../../../services/sessionService.js", () => ({
  default: mockSessionService,
}));
vi.mock("../../../../services/routineService.js", () => ({
  default: mockRoutineService,
}));
vi.mock("react-hot-toast", () => ({
  default: mockToast,
}));

vi.mock("framer-motion", () => ({
  AnimatePresence: ({ children }) => <>{children}</>,
  motion: {
    div: ({ children, ...rest }) => <div {...rest}>{children}</div>,
  },
}));

vi.mock("../hooks/useRoutinesData.js", () => ({
  useRoutinesData: () => ({
    routines: [
      {
        _id: "r-1",
        title: "Morning Reset",
        status: "active",
        recurrence: { type: "daily" },
        steps: [{ title: "Hydrate" }],
      },
    ],
    filteredRoutines: [
      {
        _id: "r-1",
        title: "Morning Reset",
        status: "active",
        recurrence: { type: "daily" },
        steps: [{ title: "Hydrate" }],
      },
    ],
    stats: { active: 1, paused: 0, archived: 0, total: 1 },
    isLoading: false,
    isError: false,
    activeFilter: "active",
    setActiveFilter: vi.fn(),
    searchQuery: "",
    setSearchQuery: vi.fn(),
    isModalOpen: false,
    setIsModalOpen: vi.fn(),
    editingRoutine: null,
    routineToDelete: null,
    setRoutineToDelete: vi.fn(),
    isDeleting: false,
    loadRoutines: vi.fn(),
    openCreateRoutine: vi.fn(),
    openEditRoutine: vi.fn(),
    saveRoutine: vi.fn(),
    toggleRoutineStatus: vi.fn(),
    archiveRoutine: vi.fn(),
    confirmDeleteRoutine: vi.fn(),
  }),
}));

vi.mock("@tiptap/react", () => ({
  useEditor: () => ({
    getHTML: () => "<p>Body</p>",
    isActive: () => false,
    can: () => ({
      chain: () => ({
        focus: () => ({
          undo: () => ({ run: () => false }),
          redo: () => ({ run: () => false }),
        }),
      }),
    }),
    commands: { setContent: vi.fn() },
    chain: () => ({
      focus: () => ({
        toggleBold: () => ({ run: vi.fn() }),
        toggleItalic: () => ({ run: vi.fn() }),
        toggleStrike: () => ({ run: vi.fn() }),
        toggleHeading: () => ({ run: vi.fn() }),
        toggleBulletList: () => ({ run: vi.fn() }),
        toggleOrderedList: () => ({ run: vi.fn() }),
        toggleBlockquote: () => ({ run: vi.fn() }),
        toggleCodeBlock: () => ({ run: vi.fn() }),
        undo: () => ({ run: vi.fn() }),
        redo: () => ({ run: vi.fn() }),
      }),
    }),
  }),
  EditorContent: () => <div data-testid="mock-editor" />,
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

  function currentNode() {
    const node = ensure(activeId);
    return node;
  }

  const internals =
    React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

  function installHooks() {
    const dispatcher = {
      useState(initial) {
        const node = currentNode();
        const idx = node.stateIdx++;
        if (!(idx in node.states)) {
          node.states[idx] = typeof initial === "function" ? initial() : initial;
        }
        const setState = (updater) => {
          const nextVal =
            typeof updater === "function" ? updater(node.states[idx]) : updater;
          node.states[idx] = nextVal;
        };
        return [node.states[idx], setState];
      },
      useRef(initial) {
        const node = currentNode();
        const idx = node.refIdx++;
        if (!(idx in node.refs)) {
          node.refs[idx] = { current: initial };
        }
        return node.refs[idx];
      },
      useMemo(factory, deps) {
        const node = currentNode();
        const idx = node.memoIdx++;
        const prev = node.memos[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          node.memos[idx] = { value: factory(), deps };
        }
        return node.memos[idx].value;
      },
      useCallback(fn, deps) {
        const node = currentNode();
        const idx = node.callbackIdx++;
        const prev = node.callbacks[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          node.callbacks[idx] = { fn, deps };
        }
        return node.callbacks[idx].fn;
      },
      useEffect(fn, deps) {
        const node = currentNode();
        const idx = node.effectIdx++;
        const prev = node.effects[idx];
        if (!prev || depsChanged(prev.deps, deps)) {
          node.effects[idx] = { fn, deps, dirty: true, cleanup: prev?.cleanup };
        }
      },
      useContext(ctx) {
        return ctx?._currentValue;
      },
      useSyncExternalStore(_subscribe, getSnapshot) {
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
    renderComponent(id, Comp, props = {}) {
      const restoreDispatcher = installHooks();
      const node = ensure(id);
      node.stateIdx = 0;
      node.refIdx = 0;
      node.memoIdx = 0;
      node.callbackIdx = 0;
      node.effectIdx = 0;
      node.renders += 1;

      const prev = activeId;
      activeId = id;
      try {
        node.lastOut = Comp(props);
      } finally {
        activeId = prev;
        restoreDispatcher();
      }
      for (const eff of node.effects) {
        if (eff?.dirty) {
          eff.dirty = false;
          eff.cleanup?.();
          const effRestore = installHooks();
          const prevEffId = activeId;
          activeId = id;
          let cleanup;
          try {
            cleanup = eff.fn();
          } finally {
            activeId = prevEffId;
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
    findAllElements(node.props?.children, predicate, acc);
  }
  return acc;
}

function getElementText(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getElementText).join("");
  if (React.isValidElement(node)) return getElementText(node.props?.children);
  return "";
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

import PlannerHeader from "../components/PlannerHeader.jsx";
import TodayPlanView from "../components/TodayPlanView.jsx";
import TasksView from "../components/TasksView.jsx";
import RoutinesView from "../components/RoutinesView.jsx";
import GoalsView from "../components/GoalsView.jsx";
import NotesView from "../components/NotesView.jsx";
import NoteEditor from "../components/NoteEditor.jsx";
import { ConfirmModal } from "../../../components/ConfirmModal.jsx";
import { usePlannerData } from "../hooks/usePlannerData.js";
import Planner from "../../../pages/user/planner/Planner.jsx";
import { usePlannerStore } from "../../../stores/plannerStore.js";
import { AVAILABLE_THEMES, parseCssThemeTokens } from "../../../styles/themes/catalog.js";
import { getTodayProductDate } from "../../../utils/dateUtils.js";

describe("Page 02 Planner — P2-A Shell, Header, Theme & Safety Foundations", () => {
  let hadWindow = false;
  let prevWindow;

  beforeEach(() => {
    hadWindow = "window" in globalThis;
    prevWindow = globalThis.window;
    if (!hadWindow || !globalThis.window) {
      const target = new EventTarget();
      globalThis.window = {
        addEventListener: target.addEventListener.bind(target),
        removeEventListener: target.removeEventListener.bind(target),
        dispatchEvent: target.dispatchEvent.bind(target),
      };
    }
    vi.clearAllMocks();
    mockSearchParamsState.params = new URLSearchParams();
    mockAuthState.user = { id: "user-1", _id: "user-1", name: "User One" };
    usePlannerStore.setState({
      activeTab: "today",
      selectedTaskId: null,
      selectedGoalId: null,
      selectedNoteId: null,
    });
    mockPlannerService.getPlanner.mockResolvedValue({
      tasks: [
        { _id: "t-1", title: "Task One", status: "todo", plannedDate: getTodayProductDate() },
        { _id: "t-2", title: "Task Two", status: "todo", goal: "g-1" },
      ],
      goals: [
        { _id: "g-1", title: "Goal One" },
        { _id: "g-2", title: "Goal Two" },
      ],
      notes: [
        { _id: "n-1", title: "Note One", content: "<p>First</p>" },
        { _id: "n-2", title: "Note Two", content: "<p>Second</p>" },
      ],
    });
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockRoutineService.getRoutines.mockResolvedValue([]);
  });

  afterEach(() => {
    if (!hadWindow) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  });

  it("1. PlannerHeader exposes a single contextual CTA per tab across all 6 tabs and supports WAI-ARIA tablist keyboard navigation", () => {
    const runner = createHookRunner();
    const onTabChange = vi.fn();
    const handlers = {
      onOpenCreateTask: vi.fn(),
      onOpenCreateRoutine: vi.fn(),
      onOpenCreateGoal: vi.fn(),
      onOpenCreateNote: vi.fn(),
    };

    const cases = [
      { tab: "today", expectedLabel: "New Task", expectedKey: "onOpenCreateTask" },
      { tab: "timeline", expectedLabel: "New Task", expectedKey: "onOpenCreateTask" },
      { tab: "tasks", expectedLabel: "New Task", expectedKey: "onOpenCreateTask" },
      { tab: "routines", expectedLabel: "New Routine", expectedKey: "onOpenCreateRoutine" },
      { tab: "goals", expectedLabel: "New Goal", expectedKey: "onOpenCreateGoal" },
      { tab: "notes", expectedLabel: "New Note", expectedKey: "onOpenCreateNote" },
    ];

    for (const c of cases) {
      vi.clearAllMocks();
      const tree = runner.renderComponent(`header-${c.tab}`, PlannerHeader, {
        activeTab: c.tab,
        onTabChange,
        todayCount: 1,
        tasksCount: 2,
        routinesCount: 1,
        goalsCount: 2,
        notesCount: 2,
        ...handlers,
      });

      const ctaButtons = findAllElements(
        tree,
        (el) => typeof el.props?.onClick === "function" && el.props?.size === "sm"
      );
      expect(ctaButtons).toHaveLength(1);
      expect(getElementText(ctaButtons[0]).trim()).toBe(c.expectedLabel);
      ctaButtons[0].props.onClick();
      expect(handlers[c.expectedKey]).toHaveBeenCalledTimes(1);

      const tablists = findAllElements(tree, (el) => el.props?.role === "tablist");
      expect(tablists).toHaveLength(1);
      const tabButtons = findAllElements(tree, (el) => el.props?.role === "tab");
      expect(tabButtons).toHaveLength(6);

      const activeBtn = tabButtons.find((el) => el.props["aria-selected"] === true);
      expect(activeBtn?.props.id).toBe(`planner-tab-${c.tab}`);
      expect(activeBtn?.props.tabIndex).toBe(0);
      expect(activeBtn?.props["aria-controls"]).toBe(`planner-panel-${c.tab}`);
      for (const btn of tabButtons) {
        if (btn !== activeBtn) {
          expect(btn.props["aria-selected"]).toBe(false);
          expect(btn.props.tabIndex).toBe(-1);
        }
      }
    }

    // Keyboard navigation: ArrowRight, ArrowLeft, End, Home
    const navTree = runner.renderComponent("header-kbd", PlannerHeader, {
      activeTab: "today",
      onTabChange,
      ...handlers,
    });
    const navTabs = findAllElements(navTree, (el) => el.props?.role === "tab");
    const focusSpies = {};
    navTabs.forEach((btn) => {
      const spy = vi.fn();
      focusSpies[btn.props.id] = spy;
      const refProp = btn.props?.ref;
      if (typeof refProp === "function") {
        refProp({ focus: spy });
      }
    });

    navTabs[0].props.onKeyDown({ key: "ArrowRight", preventDefault: vi.fn() });
    expect(onTabChange).toHaveBeenLastCalledWith("timeline");
    expect(focusSpies["planner-tab-timeline"]).toHaveBeenCalledTimes(1);

    navTabs[0].props.onKeyDown({ key: "ArrowLeft", preventDefault: vi.fn() });
    expect(onTabChange).toHaveBeenLastCalledWith("notes");
    expect(focusSpies["planner-tab-notes"]).toHaveBeenCalledTimes(1);

    navTabs[2].props.onKeyDown({ key: "End", preventDefault: vi.fn() });
    expect(onTabChange).toHaveBeenLastCalledWith("notes");
    expect(focusSpies["planner-tab-notes"]).toHaveBeenCalledTimes(2);

    navTabs[5].props.onKeyDown({ key: "Home", preventDefault: vi.fn() });
    expect(onTabChange).toHaveBeenLastCalledWith("today");
    expect(focusSpies["planner-tab-today"]).toHaveBeenCalledTimes(1);

    runner.reset();
  });

  it("2. removes redundant duplicate top create buttons from Planner sub-views while preserving contextual creation CTAs", () => {
    const todayHtml = renderToStaticMarkup(
      <TodayPlanView
        tasks={[{ _id: "t-1", title: "Task 1", status: "todo", plannedDate: getTodayProductDate() }]}
        goals={[]}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onAddToToday={vi.fn()}
        onRemoveFromToday={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onOpenCreateTask={vi.fn()}
      />
    );
    const leftTodaySection = todayHtml.split("Task Inventory")[0];
    expect(todayHtml).not.toContain("Add Task for Today");
    expect(leftTodaySection).not.toContain("max-h-[420px]");
    expect(leftTodaySection).not.toContain("overflow-y-auto");
    expect(todayHtml).toContain('data-testid="task-inventory-scroll"');
    expect(todayHtml).toContain("focus-visible:ring-2");

    const tasksHtml = renderToStaticMarkup(
      <TasksView
        tasks={[{ _id: "t-1", title: "Task 1", status: "todo" }]}
        goals={[]}
        selectedTaskId={null}
        onSelectTask={vi.fn()}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onAddToToday={vi.fn()}
        onRemoveFromToday={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onOpenCreateTask={vi.fn()}
      />
    );
    expect(tasksHtml).not.toContain("New Task");

    const routinesHtml = renderToStaticMarkup(<RoutinesView goals={[]} />);
    expect(routinesHtml).not.toContain("New Routine");

    const goalsHtml = renderToStaticMarkup(
      <GoalsView
        goals={[{ _id: "g-1", title: "Goal 1" }]}
        tasks={[]}
        selectedGoalId={null}
        onSelectGoal={vi.fn()}
        onToggleTaskStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onEditGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onOpenCreateGoal={vi.fn()}
        onOpenCreateTaskForGoal={vi.fn()}
      />
    );
    expect(goalsHtml).not.toContain("New Goal");

    // Empty state Goal creation still renders
    const emptyGoalsHtml = renderToStaticMarkup(
      <GoalsView
        goals={[]}
        tasks={[]}
        selectedGoalId={null}
        onSelectGoal={vi.fn()}
        onToggleTaskStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onEditGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onOpenCreateGoal={vi.fn()}
        onOpenCreateTaskForGoal={vi.fn()}
      />
    );
    expect(emptyGoalsHtml).toContain("Create Goal");

    const notesHtml = renderToStaticMarkup(
      <NotesView
        notes={[{ _id: "n-1", id: "n-1", title: "Note 1", content: "<p>Body</p>" }]}
        goals={[]}
        tasks={[]}
        selectedNoteId="n-1"
        onSelectNote={vi.fn()}
        onCreateNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onOpenCreateNote={vi.fn()}
      />
    );
    expect(notesHtml).not.toContain("New Note");
  });

  it("3. URL deep-linking restores tab and selection for taskId, goalId, and noteId, survives reload, and handles invalid IDs without loops", async () => {
    const runner = createHookRunner();

    // A. /planner?tab=tasks&taskId=t-2
    mockSearchParamsState.params = new URLSearchParams("tab=tasks&taskId=t-2");
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();

    expect(usePlannerStore.getState().activeTab).toBe("tasks");
    expect(usePlannerStore.getState().selectedTaskId).toBe("t-2");

    // Reload simulation (fresh runner)
    runner.reset();
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    expect(usePlannerStore.getState().activeTab).toBe("tasks");
    expect(usePlannerStore.getState().selectedTaskId).toBe("t-2");

    // Local selection change does not snap back to t-2 when URL didn't change
    usePlannerStore.getState().setSelectedTaskId("t-1");
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    expect(usePlannerStore.getState().selectedTaskId).toBe("t-1");

    // B. /planner?goalId=g-2 (tab inferred as goals)
    runner.reset();
    mockSearchParamsState.params = new URLSearchParams("goalId=g-2");
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    expect(usePlannerStore.getState().activeTab).toBe("goals");
    expect(usePlannerStore.getState().selectedGoalId).toBe("g-2");

    // C. /planner?noteId=n-2 (tab inferred as notes)
    runner.reset();
    mockSearchParamsState.params = new URLSearchParams("noteId=n-2");
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    expect(usePlannerStore.getState().activeTab).toBe("notes");
    expect(usePlannerStore.getState().selectedNoteId).toBe("n-2");

    // D. Invalid taskId fails gracefully -> clears to null and stays stable
    runner.reset();
    usePlannerStore.getState().setSelectedTaskId("t-1");
    mockSearchParamsState.params = new URLSearchParams("tab=tasks&taskId=does-not-exist");
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    runner.renderComponent("planner-page", Planner);
    await flushMicrotasks();
    expect(usePlannerStore.getState().activeTab).toBe("tasks");
    expect(usePlannerStore.getState().selectedTaskId).toBeNull();

    runner.reset();
  });

  it("4. resets Planner modal states and temporary selections cleanly on account switch", async () => {
    const runner = createHookRunner();
    const renderHook = () => runner.renderComponent("planner-hook", usePlannerData);

    renderHook();
    await flushMicrotasks();
    let hook = renderHook();

    // Open multiple modals & select previous account items
    usePlannerStore.getState().setSelectedTaskId("t-1");
    usePlannerStore.getState().setSelectedGoalId("g-1");
    usePlannerStore.getState().setSelectedNoteId("n-1");
    hook.actions.openCreateTask("g-1", true);
    hook.actions.openCreateGoal();
    hook.actions.openCreateNote();
    hook.actions.startFocus([{ _id: "t-1", title: "Task One" }]);
    hook.actions.requestDeleteTask("t-1");

    hook = renderHook();
    expect(hook.modals.taskModalOpen).toBe(true);
    expect(hook.modals.goalModalOpen).toBe(true);
    expect(hook.modals.noteModalOpen).toBe(true);
    expect(hook.modals.durationModalOpen).toBe(true);
    expect(hook.modals.deleteConfirmPrompt).not.toBeNull();

    // Switch authenticated user account
    mockAuthState.user = { id: "user-2", _id: "user-2", name: "User Two" };
    hook = renderHook();
    await flushMicrotasks();
    hook = renderHook();

    expect(hook.modals.taskModalOpen).toBe(false);
    expect(hook.modals.goalModalOpen).toBe(false);
    expect(hook.modals.noteModalOpen).toBe(false);
    expect(hook.modals.durationModalOpen).toBe(false);
    expect(hook.modals.tasksToStart).toEqual([]);
    expect(hook.modals.deleteConfirmPrompt).toBeNull();
    expect(usePlannerStore.getState().selectedTaskId).toBeNull();
    expect(usePlannerStore.getState().selectedGoalId).toBeNull();
    expect(usePlannerStore.getState().selectedNoteId).toBeNull();

    runner.reset();
  });

  it("5. permanent deletion requires ConfirmModal confirmation, catches HTTP 409 task conflicts with Cancel Task Instead, and handles errors safely", async () => {
    const runner = createHookRunner();
    const renderHook = () => runner.renderComponent("planner-delete", usePlannerData);

    renderHook();
    await flushMicrotasks();
    let hook = renderHook();

    // A. Requesting delete never mutates backend until confirmed; cancel skips mutation
    hook.actions.requestDeleteGoal("g-1");
    hook = renderHook();
    expect(hook.modals.deleteConfirmPrompt?.kind).toBe("goal");
    expect(hook.modals.deleteConfirmPrompt?.message).toContain("unlinked");
    expect(mockGoalService.deleteGoal).not.toHaveBeenCalled();

    hook.actions.dismissDeleteConfirm();
    hook = renderHook();
    expect(hook.modals.deleteConfirmPrompt).toBeNull();
    expect(mockGoalService.deleteGoal).not.toHaveBeenCalled();

    // B. Goal deletion error keeps modal open with error & preserves goal
    mockGoalService.deleteGoal.mockRejectedValueOnce(new Error("Network timeout"));
    hook.actions.requestDeleteGoal("g-1");
    hook = renderHook();
    await hook.actions.confirmDelete();
    hook = renderHook();
    expect(hook.modals.deleteConfirmPrompt).not.toBeNull();
    expect(hook.modals.deleteConfirmPrompt.error).toBe("Network timeout");
    expect(hook.goals.some((g) => g._id === "g-1")).toBe(true);

    // C. Successful goal deletion removes goal and unlinks tasks
    mockGoalService.deleteGoal.mockResolvedValueOnce({ success: true });
    await hook.actions.confirmDelete();
    hook = renderHook();
    expect(hook.modals.deleteConfirmPrompt).toBeNull();
    expect(hook.goals.some((g) => g._id === "g-1")).toBe(false);
    expect(hook.tasks.find((t) => t._id === "t-2")?.goal).toBeNull();

    // D. HTTP 409 on task delete offers Cancel Task Instead
    const conflictErr = new Error("Task has focus sessions");
    conflictErr.status = 409;
    mockTaskService.deleteTask.mockRejectedValueOnce(conflictErr);

    hook.actions.requestDeleteTask("t-1");
    hook = renderHook();
    await hook.actions.confirmDelete();
    hook = renderHook();

    expect(hook.modals.deleteConfirmPrompt).not.toBeNull();
    expect(hook.modals.deleteConfirmPrompt.canCancelInstead).toBe(true);
    expect(hook.modals.deleteConfirmPrompt.error).toBe("Task has focus sessions");

    // E. Selecting Cancel Task Instead invokes cancelTask and dismisses delete prompt
    mockTaskService.cancelTask.mockResolvedValueOnce({ success: true });
    await hook.actions.resolveTaskDeleteConflictWithCancel();
    hook = renderHook();
    expect(mockTaskService.cancelTask).toHaveBeenCalledWith("t-1");
    expect(hook.modals.deleteConfirmPrompt).toBeNull();

    // F. Note delete confirmation & NoteEditor single trash click -> onDeleteNote
    mockNotesService.deleteNote.mockResolvedValueOnce({ success: true });
    hook.actions.requestDeleteNote("n-1");
    hook = renderHook();
    expect(hook.modals.deleteConfirmPrompt?.kind).toBe("note");
    await hook.actions.confirmDelete();
    hook = renderHook();
    expect(mockNotesService.deleteNote).toHaveBeenCalledWith("n-1");
    expect(hook.notes.some((n) => n._id === "n-1")).toBe(false);

    const onDeleteNote = vi.fn();
    const editorTree = runner.renderComponent("note-editor-del", NoteEditor, {
      note: { _id: "n-2", title: "Note Two", content: "<p>Second</p>" },
      goals: [],
      tasks: [],
      onUpdateNote: vi.fn(),
      onDeleteNote,
    });
    const trashBtn = findAllElements(
      editorTree,
      (el) => el.props?.["aria-label"] === "Delete note"
    )[0];
    expect(trashBtn).toBeTruthy();
    trashBtn.props.onClick();
    expect(onDeleteNote).toHaveBeenCalledWith("n-2");

    // ConfirmModal renders conflict secondary CTA & error visibly with destructive-foreground
    const confirmHtml = renderToStaticMarkup(
      <ConfirmModal
        isOpen={true}
        type="delete"
        title="Delete task permanently?"
        message="Cannot be undone."
        notice="Cancel instead."
        error="Task has focus history"
        secondaryLabel="Cancel Task Instead"
        onSecondary={vi.fn()}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(confirmHtml).toContain("Cancel Task Instead");
    expect(confirmHtml).toContain("Task has focus history");
    expect(confirmHtml).toContain("text-destructive-foreground");
    expect(confirmHtml).not.toContain("backdrop-blur-xl");

    runner.reset();
  });

  it("6. Planner files use semantic tokens + motion-safe animations, and all 13 CSS themes expose required semantic variables", () => {
    const plannerSrc = fs.readFileSync(
      path.join(FRONTEND_SRC, "pages/user/planner/Planner.jsx"),
      "utf8"
    );
    expect(plannerSrc).toContain("max-w-[1440px]");
    expect(plannerSrc).toContain("px-5 sm:px-7 md:px-10 2xl:px-14");

    const plannerFiles = [
      "pages/user/planner/Planner.jsx",
      "components/ConfirmModal.jsx",
      "features/planner/components/PlannerHeader.jsx",
      "features/planner/components/TodayPlanView.jsx",
      "features/planner/components/TasksView.jsx",
      "features/planner/components/TaskFrictionBadge.jsx",
      "features/planner/components/TaskBreakdownModal.jsx",
      "features/planner/components/TaskHierarchyConfirmDialog.jsx",
      "features/planner/components/RoutinesView.jsx",
      "features/planner/components/RoutineCard.jsx",
      "features/planner/components/GoalsView.jsx",
      "features/planner/components/NotesView.jsx",
      "features/planner/components/NoteEditor.jsx",
      "features/planner/components/TimelineHeader.jsx",
      "features/planner/components/TimelineView.jsx",
      "features/planner/components/ScheduleBlockItem.jsx",
      "features/planner/utils/dragPreview.js",
    ];

    const forbiddenPalette =
      /\b(emerald|amber|red|blue|sky|violet|indigo|green|orange|purple|pink|slate|zinc)-\d{2,3}\b|\btext-white\b|\bbg-gradient-|backdrop-blur-xl|backdrop-blur-md/;
    const unguardedAnimate = /(?<!motion-safe:)animate-(ping|pulse|spin|bounce|in)\b/;

    for (const relPath of plannerFiles) {
      const content = fs.readFileSync(path.join(FRONTEND_SRC, relPath), "utf8");
      expect(content, `${relPath} hardcoded colors/blur`).not.toMatch(forbiddenPalette);
      expect(content, `${relPath} unguarded animate-*`).not.toMatch(unguardedAnimate);
      if (relPath !== "features/planner/utils/dragPreview.js") {
        expect(content, `${relPath} #6366f1 fallback`).not.toContain("#6366f1");
      }
    }

    const dragPreviewSrc = fs.readFileSync(
      path.join(FRONTEND_SRC, "features/planner/utils/dragPreview.js"),
      "utf8"
    );
    expect(dragPreviewSrc).not.toMatch(/#[0-9a-fA-F]{3,6}/);

    const themesDir = path.join(FRONTEND_SRC, "styles/themes");
    const requiredTokens = [
      "primary",
      "primary-foreground",
      "destructive",
      "destructive-foreground",
      "success",
      "warning",
      "info",
    ];
    for (const entry of AVAILABLE_THEMES.filter((t) => t.id !== "system")) {
      const css = fs.readFileSync(path.join(themesDir, `${entry.id}.css`), "utf8");
      const tokens = parseCssThemeTokens(css);
      for (const token of requiredTokens) {
        expect(tokens[token], `${entry.id}.css missing --${token}`).toBeTruthy();
      }
    }
  });

  it("7. defaults Tasks to active tasks and bounds Task Inventory, Tasks, Routines, Goals, Notes list & Note editor scroll containers", async () => {
    const store = usePlannerStore.getState();
    store.reset();
    expect(usePlannerStore.getState().taskFilter).toBe("active");

    const tasksDefaultHtml = renderToStaticMarkup(
      <TasksView
        tasks={[
          { _id: "t-act", title: "Active Task", status: "todo" },
          { _id: "t-done", title: "Finished Task", status: "completed" },
        ]}
        goals={[]}
        selectedTaskId={null}
        onSelectTask={vi.fn()}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onAddToToday={vi.fn()}
        onRemoveFromToday={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onOpenCreateTask={vi.fn()}
      />
    );
    expect(tasksDefaultHtml).toContain("Active Task");
    expect(tasksDefaultHtml).not.toContain("Finished Task");
    expect(tasksDefaultHtml).toContain('data-testid="tasks-list-scroll"');
    expect(tasksDefaultHtml).toContain("lg:max-h-[calc(100vh-var(--titlebar-height,0px)-17.5rem)]");

    const emptyTasksHtml = renderToStaticMarkup(
      <TasksView
        tasks={[]}
        goals={[]}
        selectedTaskId={null}
        onSelectTask={vi.fn()}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onAddToToday={vi.fn()}
        onRemoveFromToday={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onOpenCreateTask={vi.fn()}
      />
    );
    expect(emptyTasksHtml).toContain("No tasks created yet.");

    const todayHtml = renderToStaticMarkup(
      <TodayPlanView
        tasks={[{ _id: "t-inv", title: "Backlog Item", status: "todo" }]}
        goals={[]}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onAddToToday={vi.fn()}
        onRemoveFromToday={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onOpenCreateTask={vi.fn()}
      />
    );
    expect(todayHtml).toContain('data-testid="task-inventory-scroll"');
    expect(todayHtml).toContain("lg:max-h-[calc(100vh-var(--titlebar-height,0px)-16.5rem)]");

    const goalsGridHtml = renderToStaticMarkup(
      <GoalsView
        goals={[{ _id: "g-1", title: "Goal One" }]}
        tasks={[]}
        selectedGoalId={null}
        onSelectGoal={vi.fn()}
        onToggleTaskStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onEditGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onOpenCreateGoal={vi.fn()}
        onOpenCreateTaskForGoal={vi.fn()}
      />
    );
    expect(goalsGridHtml).toContain('data-testid="goals-list-scroll"');
    expect(goalsGridHtml).toContain("max-h-[calc(100vh-var(--titlebar-height,0px)-18rem)]");

    const goalDetailHtml = renderToStaticMarkup(
      <GoalsView
        goals={[{ _id: "g-1", title: "Goal One" }]}
        tasks={[]}
        selectedGoalId="g-1"
        onSelectGoal={vi.fn()}
        onToggleTaskStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onEditGoal={vi.fn()}
        onDeleteGoal={vi.fn()}
        onOpenCreateGoal={vi.fn()}
        onOpenCreateTaskForGoal={vi.fn()}
      />
    );
    expect(goalDetailHtml).toContain('data-testid="goal-detail-scroll"');
    expect(goalDetailHtml).toContain("max-h-[calc(100vh-var(--titlebar-height,0px)-15.5rem)]");

    const notesHtml = renderToStaticMarkup(
      <NotesView
        notes={[{ _id: "n-1", id: "n-1", title: "Note One", content: "<p>Text</p>" }]}
        goals={[]}
        tasks={[]}
        selectedNoteId="n-1"
        onSelectNote={vi.fn()}
        onUpdateNote={vi.fn()}
        onDeleteNote={vi.fn()}
        onOpenCreateNote={vi.fn()}
      />
    );
    expect(notesHtml).toContain('data-testid="notes-list-card"');
    expect(notesHtml).toContain('data-testid="notes-list-scroll"');
    expect(notesHtml).toContain('data-testid="note-editor-container"');
    expect(notesHtml).toContain("lg:max-h-[calc(100vh-var(--titlebar-height,0px)-15.5rem)]");

    const routinesSrc = fs.readFileSync(
      path.join(FRONTEND_SRC, "features/planner/components/RoutinesView.jsx"),
      "utf8"
    );
    expect(routinesSrc).toContain('data-testid="routines-list-scroll"');
    expect(routinesSrc).toContain("max-h-[calc(100vh-var(--titlebar-height,0px)-18rem)]");
  });
});
