import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const {
  mockAuthState,
  mockPlannerService,
  mockTaskService,
  mockGoalService,
  mockNotesService,
  mockSessionService,
  mockRoutineService,
  mockScheduleService,
  mockToast,
} = vi.hoisted(() => ({
  mockAuthState: {
    user: { id: "user-1", _id: "user-1", name: "User One" },
  },
  mockPlannerService: { getPlanner: vi.fn() },
  mockTaskService: {
    getTaskHierarchy: vi.fn(),
    getTaskFriction: vi.fn(),
    dismissTaskFriction: vi.fn(),
    createTask: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
    cancelTask: vi.fn(),
    createSubtask: vi.fn(),
    breakdownTask: vi.fn(),
    completeParentWithSubtasks: vi.fn(),
    reparentTask: vi.fn(),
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
  mockSessionService: { getActiveSession: vi.fn() },
  mockRoutineService: { getRoutines: vi.fn() },
  mockScheduleService: { getScheduleBlocks: vi.fn() },
  mockToast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  MemoryRouter: ({ children }) => <div>{children}</div>,
}));

vi.mock("@contexts/AuthContext", async () => {
  const ReactMod = await import("react");
  return {
    AuthContext: ReactMod.createContext(mockAuthState),
    useAuth: () => mockAuthState,
  };
});

vi.mock("../../../../contexts/AuthContext.jsx", async () => {
  const ReactMod = await import("react");
  return {
    AuthContext: ReactMod.createContext(mockAuthState),
    useAuth: () => mockAuthState,
  };
});

vi.mock("../../../../services/plannerService.js", () => ({ default: mockPlannerService }));
vi.mock("../../../../services/taskService.js", () => ({ default: mockTaskService }));
vi.mock("../../../../services/goalService.js", () => ({ default: mockGoalService }));
vi.mock("../../../../services/notesService.js", () => ({ default: mockNotesService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../../../../services/routineService.js", () => ({ default: mockRoutineService }));
vi.mock("../../../../services/scheduleService.js", () => ({ default: mockScheduleService }));
vi.mock("react-hot-toast", () => ({ default: mockToast }));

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

vi.mock("@/components/ui/sheet.jsx", () => ({
  Sheet: ({ open, onOpenChange, children }) =>
    open ? (
      <div data-testid="mock-sheet" data-has-close={String(typeof onOpenChange === "function")}>
        {children}
      </div>
    ) : null,
  SheetContent: ({ children, className, "data-testid": dataTestId }) => (
    <div data-testid={dataTestId || "mock-sheet-content"} className={className}>
      {children}
    </div>
  ),
  SheetHeader: ({ children, className }) => <div className={className}>{children}</div>,
  SheetTitle: ({ children, className }) => <h2 className={className}>{children}</h2>,
  SheetDescription: ({ children, className }) => <p className={className}>{children}</p>,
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
      try {
        node.lastOut = Comp(props);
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

import {
  groupTasksForHierarchyView,
  validateBreakdownRows,
} from "../utils/taskHierarchy.js";
import TasksView from "../components/TasksView.jsx";
import TaskModal from "../components/TaskModal.jsx";
import TaskBreakdownModal from "../components/TaskBreakdownModal.jsx";
import DurationModal from "../components/DurationModal.jsx";
import { usePlannerData } from "../hooks/usePlannerData.js";
import { usePlannerStore } from "../../../stores/plannerStore.js";

describe("Page 02 Planner — P2-B1 Tasks Core UX", () => {
  let hadWindow = false;
  let prevWindow;

  beforeEach(() => {
    hadWindow = "window" in globalThis;
    prevWindow = globalThis.window;
    const target = new EventTarget();
    globalThis.window = {
      addEventListener: target.addEventListener.bind(target),
      removeEventListener: target.removeEventListener.bind(target),
      dispatchEvent: target.dispatchEvent.bind(target),
      matchMedia: () => ({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    };
    vi.clearAllMocks();
    usePlannerStore.setState({
      activeTab: "tasks",
      selectedTaskId: null,
      selectedGoalId: null,
      selectedNoteId: null,
    });
    mockPlannerService.getPlanner.mockResolvedValue({
      tasks: [],
      goals: [],
      notes: [],
    });
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockRoutineService.getRoutines.mockResolvedValue([]);
    mockTaskService.getTaskHierarchy.mockResolvedValue({ success: true, children: [] });
    mockTaskService.getTaskFriction.mockResolvedValue({ friction: null });
    mockScheduleService.getScheduleBlocks.mockResolvedValue([]);
  });

  afterEach(() => {
    if (!hadWindow) {
      delete globalThis.window;
    } else {
      globalThis.window = prevWindow;
    }
  });

  it("1 & 2. active hierarchy filtering hides completed subtasks, preserves parent-child semantics, and never mutates input arrays", () => {
    const parentActiveWithCompletedChild = {
      _id: "p-active",
      title: "Parent With Done Subtask",
      status: "in-progress",
      hasChildren: true,
      subtaskSummary: { completedCount: 1, activeCount: 0, completionPercent: 100 },
    };
    const completedChild = {
      _id: "c-done",
      parentTaskId: "p-active",
      title: "Finished Subtask",
      status: "completed",
    };
    const parentWithMix = {
      _id: "p-mix",
      title: "Mixed Parent",
      status: "todo",
      hasChildren: true,
      subtaskSummary: { completedCount: 1, activeCount: 1, completionPercent: 50 },
    };
    const activeChild = {
      _id: "c-todo",
      parentTaskId: "p-mix",
      title: "Pending Subtask",
      status: "todo",
    };
    const completedChildInMix = {
      _id: "c-mix-done",
      parentTaskId: "p-mix",
      title: "Already Done In Mix",
      status: "completed",
    };

    const allTasks = [
      parentActiveWithCompletedChild,
      completedChild,
      parentWithMix,
      activeChild,
      completedChildInMix,
    ];
    const snapshot = JSON.stringify(allTasks);
    const activeFiltered = allTasks.filter(
      (t) => t.status !== "completed" && t.status !== "cancelled"
    );

    const grouped = groupTasksForHierarchyView(allTasks, activeFiltered);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].visibleChildren).toEqual([]);
    expect(grouped[1].visibleChildren.map((c) => c._id)).toEqual(["c-todo"]);
    expect(JSON.stringify(allTasks)).toBe(snapshot);

    // Completed child never leaks into TasksView DOM under Active filter even when parent is expanded
    const runner = createHookRunner();
    let tree = runner.renderComponent("tasks-active-filter", TasksView, {
      tasks: allTasks,
      goals: [],
      filter: "active",
      onSelectTask: vi.fn(),
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onAddToToday: vi.fn(),
      onRemoveFromToday: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
    });
    const expandBtns = findAllElements(
      tree,
      (el) =>
        el.type === "button" &&
        typeof el.props?.["aria-label"] === "string" &&
        el.props["aria-label"].includes("Expand subtasks")
    );
    // Only p-mix (which has an active visible child) renders an expand chevron
    expect(expandBtns).toHaveLength(1);
    expect(expandBtns[0].props["aria-label"]).toContain("Mixed Parent");

    expandBtns[0].props.onClick();
    tree = runner.renderComponent("tasks-active-filter", TasksView, {
      tasks: allTasks,
      goals: [],
      filter: "active",
      onSelectTask: vi.fn(),
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onAddToToday: vi.fn(),
      onRemoveFromToday: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
    });
    const fullText = getElementText(tree);
    expect(fullText).toContain("Pending Subtask");
    expect(fullText).not.toContain("Already Done In Mix");
    expect(fullText).not.toContain("Finished Subtask");

    runner.reset();
  });

  it("3 & 4 & 9. renders bounded scrollable desktop inspector, opens mobile Sheet below lg, and keeps rows/actions keyboard & touch accessible", () => {
    const task = {
      id: "t-1",
      _id: "t-1",
      title: "Architecture Proposal",
      description: "Detailed plan",
      status: "todo",
      priority: "high",
      estimatedMinutes: 45,
    };

    // Desktop inspector renders bounded height + scroll + touch-visible Focus + semantic selection button
    const desktopHtml = renderToStaticMarkup(
      <TasksView
        tasks={[task]}
        goals={[{ _id: "g-1", title: "Very Long Strategic Goal Name" }]}
        selectedTaskId="t-1"
        onSelectTask={vi.fn()}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
        onAddToToday={vi.fn()}
        onRemoveFromToday={vi.fn()}
        onEditTask={vi.fn()}
        onDeleteTask={vi.fn()}
      />
    );
    expect(desktopHtml).toContain('data-testid="desktop-task-inspector"');
    expect(desktopHtml).toContain("max-h-[calc(100vh-var(--titlebar-height,0px)-3rem)]");
    expect(desktopHtml).toContain("overflow-y-auto");
    expect(desktopHtml).toContain("opacity-100 [@media(hover:hover)]:opacity-0");
    expect(desktopHtml).toContain('aria-pressed="true"');

    // Mobile/tablet viewport (< 1024px): opens mobile-task-inspector-sheet immediately on selection
    globalThis.window.matchMedia = () => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    const onSelectTask = vi.fn();
    const runner = createHookRunner();
    const mobileTree = runner.renderComponent("tasks-mobile", TasksView, {
      tasks: [task],
      goals: [],
      selectedTaskId: "t-1",
      onSelectTask,
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onAddToToday: vi.fn(),
      onRemoveFromToday: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
    });

    const mobileSheet = findAllElements(
      mobileTree,
      (el) => el.props?.["data-testid"] === "mobile-task-inspector-sheet"
    );
    expect(mobileSheet).toHaveLength(1);
    const sheetWrapper = findAllElements(
      mobileTree,
      (el) => el.props?.open === true && typeof el.props?.onOpenChange === "function"
    )[0];
    expect(sheetWrapper).toBeTruthy();
    sheetWrapper.props.onOpenChange(false);
    expect(onSelectTask).toHaveBeenCalledWith(null);

    runner.reset();
  });

  it("5. bulk actions normalize IDs, render responsive bar, lock duplicates, and handle 409 UNFINISHED_SUBTASKS without misleading completed states", async () => {
    const parentTask = {
      id: "p-1",
      _id: "p-1",
      title: "Parent Task",
      status: "todo",
      hasChildren: true,
    };
    const leafTask = {
      id: "leaf-1",
      title: "Leaf Without UnderscoreId",
      status: "todo",
    };

    mockPlannerService.getPlanner.mockResolvedValue({
      tasks: [parentTask, leafTask],
      goals: [],
      notes: [],
    });

    const runner = createHookRunner();
    const renderHook = () => runner.renderComponent("planner-batch", usePlannerData);
    renderHook();
    await flushMicrotasks();
    let hook = renderHook();

    // Leaf succeeds, parent rejects with 409 UNFINISHED_SUBTASKS
    const conflictErr = new Error("Has unfinished subtasks");
    conflictErr.status = 409;
    conflictErr.code = "UNFINISHED_SUBTASKS";
    conflictErr.data = { unfinishedChildrenCount: 2 };

    mockTaskService.updateTask
      .mockRejectedValueOnce(conflictErr)
      .mockResolvedValueOnce({ id: "leaf-1", status: "completed" });

    // Duplicate lock: while batch is in-flight, a second concurrent call is rejected cleanly
    const firstPromise = hook.actions.batchUpdateTasks(
      ["p-1", "leaf-1"],
      { status: "completed" },
      "2 tasks marked as completed"
    );
    const duplicateRes = await hook.actions.batchUpdateTasks(
      ["leaf-1"],
      { status: "completed" },
      "duplicate"
    );
    expect(duplicateRes.duplicate).toBe(true);

    const firstRes = await firstPromise;
    hook = renderHook();

    expect(firstRes.ok).toBe(false);
    expect(firstRes.updatedIds).toEqual(["leaf-1"]);
    expect(firstRes.conflictedIds).toEqual(["p-1"]);
    // Leaf stayed completed; conflicted parent restored cleanly (not misleadingly completed!)
    expect(hook.tasks.find((t) => (t._id || t.id) === "leaf-1")?.status).toBe("completed");
    expect(hook.tasks.find((t) => (t._id || t.id) === "p-1")?.status).toBe("todo");
    // Prompt opens for the single conflicted parent
    expect(hook.modals.hierarchyConfirmPrompt?.kind).toBe("unfinished_subtasks");
    expect(hook.modals.hierarchyConfirmPrompt?.taskId).toBe("p-1");
    expect(hook.modals.hierarchyConfirmPrompt?.unfinishedChildrenCount).toBe(2);

    // Responsive bulk action bar at 360-420px uses inset-x-3 & flex-wrap, works with `id`-only tasks
    let tv = runner.renderComponent("tv-batch", TasksView, {
      tasks: [leafTask],
      goals: [],
      onSelectTask: vi.fn(),
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onAddToToday: vi.fn(),
      onRemoveFromToday: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
      onBatchUpdateTasks: vi.fn(),
    });
    const selectBtn = findAllElements(
      tv,
      (el) => el.type === "button" && el.props?.["aria-label"] === "Select Leaf Without UnderscoreId"
    )[0];
    selectBtn.props.onClick();
    tv = runner.renderComponent("tv-batch", TasksView, {
      tasks: [leafTask],
      goals: [],
      onSelectTask: vi.fn(),
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onAddToToday: vi.fn(),
      onRemoveFromToday: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
      onBatchUpdateTasks: vi.fn(),
    });
    const bulkBar = findAllElements(
      tv,
      (el) => el.props?.["data-testid"] === "tasks-bulk-action-bar"
    )[0];
    expect(bulkBar).toBeTruthy();
    expect(bulkBar.props.className).toContain("inset-x-3");
    expect(bulkBar.props.className).toContain("flex-wrap");

    runner.reset();
  });

  it("6. TaskModal bounds viewport height, validates cleared custom planned dates, and retains draft on failure", async () => {
    const runner = createHookRunner();
    const onSave = vi.fn().mockRejectedValueOnce(new Error("Save failed"));
    const onOpenChange = vi.fn();

    let tree = runner.renderComponent("task-modal", TaskModal, {
      open: true,
      onOpenChange,
      goals: [],
      onSave,
    });
    const dialogContentEl = findAllElements(
      tree,
      (el) =>
        typeof el.props?.className === "string" &&
        el.props.className.includes("max-h-[90vh]")
    );
    expect(dialogContentEl.length).toBeGreaterThanOrEqual(1);

    // Enter title, switch to "Pick date", clear customPlannedDate -> validation blocks submit
    const titleInput = findAllElements(
      tree,
      (el) => el.props?.placeholder && el.props?.onChange && !el.props?.type
    )[0];
    titleInput.props.onChange({ target: { value: "Keep This Title" } });

    const pickDateBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).includes("Pick date")
    )[0];
    pickDateBtn.props.onClick();

    tree = runner.renderComponent("task-modal", TaskModal, {
      open: true,
      onOpenChange,
      goals: [],
      onSave,
    });
    const customDateInput = findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Custom planned date"
    )[0];
    customDateInput.props.onChange({ target: { value: "" } });

    tree = runner.renderComponent("task-modal", TaskModal, {
      open: true,
      onOpenChange,
      goals: [],
      onSave,
    });
    const form = findAllElements(tree, (el) => el.type === "form")[0];
    await form.props.onSubmit({ preventDefault: vi.fn() });
    expect(onSave).not.toHaveBeenCalled();

    tree = runner.renderComponent("task-modal", TaskModal, {
      open: true,
      onOpenChange,
      goals: [],
      onSave,
    });
    expect(getElementText(tree)).toContain("Select a valid planned date");

    // Provide valid date -> onSave fails -> dialog stays open and preserves title
    const customDateInput2 = findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Custom planned date"
    )[0];
    customDateInput2.props.onChange({ target: { value: "2026-12-22" } });
    tree = runner.renderComponent("task-modal", TaskModal, {
      open: true,
      onOpenChange,
      goals: [],
      onSave,
    });
    const form2 = findAllElements(tree, (el) => el.type === "form")[0];
    await form2.props.onSubmit({ preventDefault: vi.fn() });

    tree = runner.renderComponent("task-modal", TaskModal, {
      open: true,
      onOpenChange,
      goals: [],
      onSave,
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(getElementText(tree)).toContain("Save failed");
    const preservedInput = findAllElements(
      tree,
      (el) => el.props?.value === "Keep This Title"
    );
    expect(preservedInput).toHaveLength(1);

    runner.reset();
  });

  it("7 & 8. TaskBreakdownModal prevents premature Enter submission + uses true UI row numbers; DurationModal submits on Enter and validates range 5..999", () => {
    // True UI row numbering when row 1 is blank and row 2 has estimate without title
    const res = validateBreakdownRows([
      { title: "", estimatedMinutes: "" },
      { title: "", estimatedMinutes: "25" },
    ]);
    expect(res.valid).toBe(false);
    expect(res.error).toContain("Subtask #2");

    // TaskBreakdownModal Enter key in input calls preventDefault so form doesn't submit early
    const runner = createHookRunner();
    const bdTree = runner.renderComponent("breakdown-modal", TaskBreakdownModal, {
      open: true,
      onOpenChange: vi.fn(),
      task: { _id: "p1", title: "Parent", priority: "medium" },
      onSubmitBreakdown: vi.fn(),
    });
    const rowTitleInput = findAllElements(
      bdTree,
      (el) => el.props?.["aria-label"] === "Subtask 1 title"
    )[0];
    const preventDefaultSpy = vi.fn();
    rowTitleInput.props.onKeyDown({
      key: "Enter",
      metaKey: false,
      ctrlKey: false,
      preventDefault: preventDefaultSpy,
    });
    expect(preventDefaultSpy).toHaveBeenCalledTimes(1);

    // DurationModal: form submission via Enter + error on > 999
    const onConfirmStart = vi.fn();
    let dmTree = runner.renderComponent("duration-modal", DurationModal, {
      open: true,
      onOpenChange: vi.fn(),
      tasksToStart: [{ _id: "t1", title: "Task" }],
      defaultDurationMinutes: 25,
      onConfirmStart,
    });
    const durInput = findAllElements(
      dmTree,
      (el) => el.props?.id === "focus-duration-input"
    )[0];
    durInput.props.onChange({ target: { value: "1200" } });

    dmTree = runner.renderComponent("duration-modal", DurationModal, {
      open: true,
      onOpenChange: vi.fn(),
      tasksToStart: [{ _id: "t1", title: "Task" }],
      defaultDurationMinutes: 25,
      onConfirmStart,
    });
    const durForm = findAllElements(dmTree, (el) => el.type === "form")[0];
    durForm.props.onSubmit({ preventDefault: vi.fn() });
    expect(onConfirmStart).not.toHaveBeenCalled();

    dmTree = runner.renderComponent("duration-modal", DurationModal, {
      open: true,
      onOpenChange: vi.fn(),
      tasksToStart: [{ _id: "t1", title: "Task" }],
      defaultDurationMinutes: 25,
      onConfirmStart,
    });
    expect(getElementText(dmTree)).toContain("between 5 and 999 minutes");

    // Valid value submits cleanly on form submit
    const durInputValid = findAllElements(
      dmTree,
      (el) => el.props?.id === "focus-duration-input"
    )[0];
    durInputValid.props.onChange({ target: { value: "45" } });
    dmTree = runner.renderComponent("duration-modal", DurationModal, {
      open: true,
      onOpenChange: vi.fn(),
      tasksToStart: [{ _id: "t1", title: "Task" }],
      defaultDurationMinutes: 25,
      onConfirmStart,
    });
    findAllElements(dmTree, (el) => el.type === "form")[0].props.onSubmit({
      preventDefault: vi.fn(),
    });
    expect(onConfirmStart).toHaveBeenCalledWith(45, [{ _id: "t1", title: "Task" }]);

    runner.reset();
  });

  it("10. TasksView inspector avoids refetching hierarchy or friction when unrelated tasks change", async () => {
    const task1 = { _id: "t-1", title: "Selected Task", status: "todo", priority: "medium" };
    const task2 = { _id: "t-2", title: "Unrelated Task", status: "todo", priority: "low" };

    const runner = createHookRunner();
    const props = {
      tasks: [task1, task2],
      goals: [],
      selectedTaskId: "t-1",
      onSelectTask: vi.fn(),
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onAddToToday: vi.fn(),
      onRemoveFromToday: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
    };

    runner.renderComponent("tv-stability", TasksView, props);
    await flushMicrotasks();
    expect(mockTaskService.getTaskHierarchy).toHaveBeenCalledTimes(1);
    expect(mockTaskService.getTaskFriction).toHaveBeenCalledTimes(1);

    // Mutate unrelated task t-2 with a brand-new array reference -> zero extra inspector fetches!
    runner.renderComponent("tv-stability", TasksView, {
      ...props,
      tasks: [
        task1,
        { _id: "t-2", title: "Unrelated Task Updated", status: "completed", priority: "low" },
      ],
    });
    await flushMicrotasks();
    expect(mockTaskService.getTaskHierarchy).toHaveBeenCalledTimes(1);
    expect(mockTaskService.getTaskFriction).toHaveBeenCalledTimes(1);

    // Actually mutating selected task t-1 DOES trigger inspector sync
    runner.renderComponent("tv-stability", TasksView, {
      ...props,
      tasks: [
        { ...task1, updatedAt: "2026-12-16T22:00:00Z" },
        { _id: "t-2", title: "Unrelated Task Updated", status: "completed", priority: "low" },
      ],
    });
    await flushMicrotasks();
    expect(mockTaskService.getTaskHierarchy).toHaveBeenCalledTimes(2);
    expect(mockTaskService.getTaskFriction).toHaveBeenCalledTimes(2);

    runner.reset();
  });
});
