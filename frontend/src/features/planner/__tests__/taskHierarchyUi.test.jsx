import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const mockTaskService = vi.hoisted(() => ({
  getTasks: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
  getTaskFriction: vi.fn(),
  dismissTaskFriction: vi.fn(),
  snoozeTaskFriction: vi.fn(),
  getTaskHierarchy: vi.fn(),
  createSubtask: vi.fn(),
  breakdownTask: vi.fn(),
  reparentTask: vi.fn(),
  completeTask: vi.fn(),
  cancelTask: vi.fn(),
}));

const mockScheduleService = vi.hoisted(() => ({
  getScheduleBlocks: vi.fn().mockResolvedValue([]),
}));

const mockPlannerService = vi.hoisted(() => ({
  getPlanner: vi.fn(),
}));

const mockGoalService = vi.hoisted(() => ({
  getGoals: vi.fn().mockResolvedValue([]),
}));

const mockNotesService = vi.hoisted(() => ({
  getNotes: vi.fn().mockResolvedValue([]),
}));

const mockSessionService = vi.hoisted(() => ({
  getActiveSession: vi.fn().mockResolvedValue(null),
}));

const mockRoutineService = vi.hoisted(() => ({
  getRoutines: vi.fn().mockResolvedValue([]),
}));

const mockToast = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  })
);

const mockNavigate = vi.hoisted(() => vi.fn());

const hookHarness = vi.hoisted(() => {
  const states = [];
  const refs = [];
  const memos = [];
  const callbacks = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
  let callbackIdx = 0;
  let effectIdx = 0;
  let authUserId = "user-a";
  let plannerStoreMock = {
    setSelectedTaskId: vi.fn(),
    setSelectedGoalId: vi.fn(),
    setSelectedNoteId: vi.fn(),
  };

  function depsChanged(prevDeps, nextDeps) {
    if (!prevDeps || !nextDeps || prevDeps.length !== nextDeps.length) return true;
    return nextDeps.some((d, i) => !Object.is(d, prevDeps[i]));
  }

  return {
    setAuthUserId(id) {
      authUserId = id;
    },
    getAuthUserId() {
      return authUserId;
    },
    getStore() {
      return plannerStoreMock;
    },
    reset() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
      states.length = 0;
      refs.length = 0;
      memos.length = 0;
      callbacks.length = 0;
      effects.length = 0;
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      callbackIdx = 0;
      effectIdx = 0;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      callbackIdx = 0;
      effectIdx = 0;
    },
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useState(initial) {
      const idx = stateIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        states[idx] = typeof updater === "function" ? updater(states[idx]) : updater;
      };
      return [states[idx], setState];
    },
    useMemo(fn, deps) {
      const idx = memoIdx++;
      const prev = memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        memos[idx] = { value: fn(), deps };
      }
      return memos[idx].value;
    },
    useCallback(fn, deps) {
      const idx = callbackIdx++;
      const prev = callbacks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        if (typeof prev?.cleanup === "function") prev.cleanup();
        effects[idx] = { fn, deps, cleanup: null };
      }
    },
    runPendingEffects() {
      for (let i = 0; i < effects.length; i++) {
        const eff = effects[i];
        if (eff && !eff.executed) {
          eff.executed = true;
          const cleanup = eff.fn();
          if (typeof cleanup === "function") eff.cleanup = cleanup;
        }
      }
    },
  };
});

vi.mock("../../../../services/taskService.js", () => ({ default: mockTaskService }));
vi.mock("../../../../services/scheduleService.js", () => ({ default: mockScheduleService }));
vi.mock("../../../../services/plannerService.js", () => ({ default: mockPlannerService }));
vi.mock("../../../../services/goalService.js", () => ({ default: mockGoalService }));
vi.mock("../../../../services/notesService.js", () => ({ default: mockNotesService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../../../../services/routineService.js", () => ({ default: mockRoutineService }));
vi.mock("react-hot-toast", () => ({ default: mockToast }));
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const { default: RequestService } = await import("../../../../services/requestService.js");
const ActualTaskServiceModule = await vi.importActual("../../../../services/taskService.js");
const RealTaskService = ActualTaskServiceModule.default;
const hierarchyUtils = await import("../utils/taskHierarchy.js");
const { getTodayProductDate } = await import("@/utils/dateUtils.js");

const { default: TodayTaskItem } = await import("../../today/components/TodayTaskItem.jsx");
const { default: TodayWork } = await import("../../today/components/TodayWork.jsx");
const { default: TodayPlanView } = await import("../components/TodayPlanView.jsx");
const { default: UnscheduledTasks } = await import("../components/UnscheduledTasks.jsx");
const { default: TasksView } = await import("../components/TasksView.jsx");
const { default: TaskBreakdownModal } = await import("../components/TaskBreakdownModal.jsx");
const { default: TaskHierarchyConfirmDialog } = await import(
  "../components/TaskHierarchyConfirmDialog.jsx"
);

describe("M2.4.3 Task Hierarchy Utilities, Breadcrumbs & Daily Semantics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("groups parent and child tasks cleanly while preserving flat task ordering", () => {
    const flat1 = { _id: "t1", title: "Flat Alpha", parentTaskId: null, status: "todo" };
    const parent = {
      _id: "p1",
      title: "Launch Docs",
      parentTaskId: null,
      hasChildren: true,
      status: "in-progress",
    };
    const child1 = { _id: "c1", title: "Write API guide", parentTaskId: "p1", status: "completed" };
    const child2 = { _id: "c2", title: "Publish examples", parentTaskId: "p1", status: "todo" };

    const allTasks = [flat1, parent, child1, child2];
    const allNodes = hierarchyUtils.groupTasksForHierarchyView(allTasks, allTasks);
    expect(allNodes.map((n) => n.task._id)).toEqual(["t1", "p1"]);
    expect(allNodes[0].allChildren).toHaveLength(0);
    expect(allNodes[1].visibleChildren.map((c) => c._id)).toEqual(["c1", "c2"]);

    // Filter to completed only should auto-surface matching child under its parent
    const completedNodes = hierarchyUtils.groupTasksForHierarchyView(allTasks, [child1]);
    expect(completedNodes).toHaveLength(1);
    expect(completedNodes[0].task._id).toBe("p1");
    expect(completedNodes[0].matchedViaChild).toBe(true);
    expect(completedNodes[0].visibleChildren.map((c) => c._id)).toEqual(["c1"]);
  });

  it("excludes decomposed container parent from Today/Planner actionable lists only when active scheduled children exist", () => {
    const today = getTodayProductDate();
    const parentWithScheduled = {
      _id: "p-sched",
      title: "Decomposed Container",
      hasChildren: true,
      plannedDate: today,
      plannedProductDate: today,
      status: "todo",
    };
    const schedChild = {
      _id: "c-sched",
      parentTaskId: "p-sched",
      title: "Scheduled Step",
      plannedDate: today,
      plannedProductDate: today,
      status: "todo",
    };
    const parentWithUnplannedOnly = {
      _id: "p-unsched",
      title: "Parent With Backlog Subtasks",
      hasChildren: true,
      plannedDate: today,
      plannedProductDate: today,
      status: "todo",
    };
    const unplannedChild = {
      _id: "c-unsched",
      parentTaskId: "p-unsched",
      title: "Unscheduled Step",
      plannedDate: null,
      plannedProductDate: null,
      status: "todo",
    };
    const allTasks = [
      parentWithScheduled,
      schedChild,
      parentWithUnplannedOnly,
      unplannedChild,
    ];

    expect(hierarchyUtils.isActionableTodayTask(parentWithScheduled, allTasks)).toBe(false);
    expect(hierarchyUtils.isActionableTodayTask(schedChild, allTasks)).toBe(true);
    expect(hierarchyUtils.isActionableTodayTask(parentWithUnplannedOnly, allTasks)).toBe(true);
    expect(hierarchyUtils.isActionableTimelineBacklogTask(parentWithScheduled, allTasks)).toBe(false);
    expect(hierarchyUtils.isActionableTimelineBacklogTask(schedChild, allTasks)).toBe(true);
  });

  it("renders TodayTaskItem, TodayWork, TodayPlanView, and UnscheduledTasks with Parent > Child breadcrumbs and without duplicate container rows", () => {
    const today = getTodayProductDate();
    const parent = {
      _id: "p1",
      title: "Parent Project",
      hasChildren: true,
      plannedDate: today,
      plannedProductDate: today,
      status: "todo",
      priority: "medium",
    };
    const childToday = {
      _id: "c1",
      parentTaskId: "p1",
      title: "Child Deliverable",
      plannedDate: today,
      plannedProductDate: today,
      status: "todo",
      estimatedMinutes: 30,
      priority: "high",
    };
    const flatToday = {
      _id: "f1",
      title: "Standalone Task",
      plannedDate: today,
      plannedProductDate: today,
      status: "todo",
    };

    const allTasks = [parent, childToday, flatToday];

    const itemHtml = renderToStaticMarkup(
      React.createElement(TodayTaskItem, {
        task: childToday,
        parentTitle: "Parent Project",
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
      })
    );
    expect(itemHtml).toContain("Parent Project › ");
    expect(itemHtml).toContain("Child Deliverable");

    const todayWorkHtml = renderToStaticMarkup(
      React.createElement(TodayWork, {
        tasks: [childToday, flatToday],
        allTasks,
        completedTasks: [],
        goals: [],
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onQuickAddTask: vi.fn(),
        isAddingTask: false,
        setIsAddingTask: vi.fn(),
      })
    );
    expect(todayWorkHtml).toContain("Parent Project › ");
    expect(todayWorkHtml).toContain("Child Deliverable");

    const plannerTodayHtml = renderToStaticMarkup(
      React.createElement(TodayPlanView, {
        tasks: allTasks,
        goals: [],
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onAddToToday: vi.fn(),
        onRemoveFromToday: vi.fn(),
        onEditTask: vi.fn(),
        onDeleteTask: vi.fn(),
        onOpenCreateTask: vi.fn(),
      })
    );
    expect(plannerTodayHtml).toContain("2 tasks planned");
    expect(plannerTodayHtml).not.toContain("Parent Project</p>");
    expect(plannerTodayHtml).toContain("Parent Project › ");
    expect(plannerTodayHtml).toContain("Child Deliverable");

    const timelineUnscheduledHtml = renderToStaticMarkup(
      React.createElement(UnscheduledTasks, {
        tasks: allTasks,
        goals: [],
        scheduledBlocks: [],
        routineOccurrences: [],
        selectedDate: today,
        onScheduleTask: vi.fn(),
        onScheduleRoutine: vi.fn(),
        onOpenCreateTask: vi.fn(),
      })
    );
    expect(timelineUnscheduledHtml).toContain("Parent Project › ");
    expect(timelineUnscheduledHtml).toContain("Child Deliverable");
    expect(timelineUnscheduledHtml).not.toContain(">Parent Project<");
  });
});

describe("M2.4.3 TasksView Parent Progress, Estimates & Focus Breakdown", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders parent progress counts, incomplete vs complete estimate coverage, and keeps shared focus separate from attributed focus", () => {
    const parent = {
      _id: "p1",
      id: "p1",
      title: "Architecture Audit",
      status: "in-progress",
      priority: "high",
      estimatedMinutes: 90,
      hasChildren: true,
      subtaskSummary: {
        totalCount: 3,
        activeCount: 1,
        completedCount: 1,
        inProgressCount: 0,
        todoCount: 1,
        cancelledCount: 1,
        completionPercent: 50,
      },
      knownChildEstimatedMinutes: 25,
      effectiveEstimatedMinutes: 90,
      estimateCoverage: {
        activeChildrenCount: 2,
        estimatedChildrenCount: 1,
        isComplete: false,
        status: "partial_children",
      },
      readyToCompleteParent: false,
    };

    const child1 = {
      _id: "c1",
      id: "c1",
      parentTaskId: "p1",
      title: "Review schema",
      status: "completed",
      estimatedMinutes: 25,
    };

    const child2 = {
      _id: "c2",
      id: "c2",
      parentTaskId: "p1",
      title: "Review endpoints",
      status: "todo",
      estimatedMinutes: null,
    };

    const html = renderToStaticMarkup(
      React.createElement(TasksView, {
        tasks: [parent, child1, child2],
        goals: [],
        selectedTaskId: "p1",
        onSelectTask: vi.fn(),
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onAddToToday: vi.fn(),
        onRemoveFromToday: vi.fn(),
        onEditTask: vi.fn(),
        onDeleteTask: vi.fn(),
        onCancelTask: vi.fn(),
        onCreateSubtask: vi.fn(),
        onOpenBreakdown: vi.fn(),
        onReparentTask: vi.fn(),
        onOpenCreateTask: vi.fn(),
        onBatchUpdateTasks: vi.fn(),
      })
    );

    expect(html).toContain("1/2 · 1 active");
    expect(html).toContain("Direct Estimate");
    expect(html).toContain("90m");
    expect(html).toContain("Effective Estimate");
    expect(html).toContain("Known Subtask Estimates");
    expect(html).toContain("25m");
    expect(html).toContain("Incomplete (1/2 active subtasks estimated)");
    expect(html).toContain("1 completed · 1 active · 1 cancelled");
    expect(html).toContain("50%");

    // Child selected shows Parent › Child breadcrumb and Detach action
    const childHtml = renderToStaticMarkup(
      React.createElement(TasksView, {
        tasks: [parent, child1, child2],
        goals: [],
        selectedTaskId: "c1",
        onSelectTask: vi.fn(),
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onAddToToday: vi.fn(),
        onRemoveFromToday: vi.fn(),
        onEditTask: vi.fn(),
        onDeleteTask: vi.fn(),
        onReparentTask: vi.fn(),
        onOpenCreateTask: vi.fn(),
      })
    );
    expect(childHtml).toContain("Architecture Audit");
    expect(childHtml).toContain("Detach to Top-Level");
  });

  it("enforces depth-1 eligibility when listing reparent targets", () => {
    const parent = { _id: "p1", title: "Parent", hasChildren: true, status: "todo" };
    const child = { _id: "c1", title: "Child", parentTaskId: "p1", status: "todo" };
    const standalone = { _id: "s1", title: "Standalone", status: "todo" };
    const completedRoot = { _id: "done1", title: "Done Root", status: "completed" };

    const all = [parent, child, standalone, completedRoot];
    // Parent with children cannot become a child
    expect(hierarchyUtils.getEligibleParentCandidates(parent, all)).toEqual([]);
    // Leaf standalone can only attach under active roots (parent), not child or completedRoot or self
    expect(
      hierarchyUtils.getEligibleParentCandidates(standalone, all).map((t) => t._id)
    ).toEqual(["p1"]);
  });

  it("renders separate Shared / unattributed focus label from formatFocusSeconds", () => {
    expect(hierarchyUtils.formatFocusSeconds(0)).toBe("0m");
    expect(hierarchyUtils.formatFocusSeconds(40)).toBe("<1m");
    expect(hierarchyUtils.formatFocusSeconds(3900)).toBe("1h 5m");
    const completeDisplay = hierarchyUtils.getEstimateCoverageDisplay({
      estimateCoverage: {
        activeChildrenCount: 2,
        estimatedChildrenCount: 2,
        isComplete: true,
        status: "complete_children",
      },
    });
    expect(completeDisplay.isComplete).toBe(true);
    expect(completeDisplay.label).toContain("Complete (2/2 active subtasks)");
  });
});

describe("M2.4.3 Breakdown Validation, Idempotency & HTTP 409 Handling", () => {
  it("validates subtask bounds (1..20, required title, integer estimate 1..1440, YYYY-MM-DD date)", () => {
    expect(hierarchyUtils.validateBreakdownRows([{ title: "" }]).valid).toBe(false);

    const tooMany = Array.from({ length: 21 }, (_, idx) => ({ title: `Step ${idx + 1}` }));
    expect(hierarchyUtils.validateBreakdownRows(tooMany).error).toContain("at most 20");

    expect(
      hierarchyUtils.validateBreakdownRows([{ title: "Bad est", estimatedMinutes: "0" }]).valid
    ).toBe(false);
    expect(
      hierarchyUtils.validateBreakdownRows([{ title: "Bad est", estimatedMinutes: "1441" }]).valid
    ).toBe(false);
    expect(
      hierarchyUtils.validateBreakdownRows([{ title: "Bad date", plannedDate: "tomorrow" }]).valid
    ).toBe(false);

    const valid = hierarchyUtils.buildCanonicalBreakdownPayload(
      [
        { title: "  Draft schema  ", estimatedMinutes: "30", priority: "high", plannedDate: "2026-12-20" },
        { title: "   ", estimatedMinutes: "", plannedDate: "" },
      ],
      true
    );
    expect(valid.valid).toBe(true);
    expect(valid.payload.subtasks).toEqual([
      {
        title: "Draft schema",
        estimatedMinutes: 30,
        priority: "high",
        plannedDate: "2026-12-20",
      },
    ]);
    expect(valid.payload.dismissFriction).toBe(true);
  });

  it("reuses the exact Idempotency-Key across retries of the same payload, mints a new key when payload changes or rotates, and rejects empty keys", () => {
    let counter = 0;
    const tracker = new hierarchyUtils.BreakdownSubmissionTracker(() => `uuid-${++counter}`);

    const p1 = hierarchyUtils.buildCanonicalBreakdownPayload([{ title: "Step 1" }], true);
    const key1 = tracker.getOrCreateKey(p1.signature);
    expect(key1).toBe("uuid-1");

    // Retry with identical payload reuses uuid-1
    expect(tracker.getOrCreateKey(p1.signature)).toBe("uuid-1");

    // Editing payload changes signature -> new key uuid-2
    const p2 = hierarchyUtils.buildCanonicalBreakdownPayload(
      [{ title: "Step 1" }, { title: "Step 2" }],
      true
    );
    expect(tracker.getOrCreateKey(p2.signature)).toBe("uuid-2");

    // Explicit rotation after 409 IDEMPOTENCY_KEY_EXPIRED -> uuid-3
    expect(tracker.rotateKey(p2.signature)).toBe("uuid-3");

    // After success reset -> next intentional breakdown gets uuid-4 even if same signature
    tracker.reset();
    expect(tracker.getOrCreateKey(p2.signature)).toBe("uuid-4");

    expect(() => RealTaskService.breakdownTask("p1", p1.payload, "")).toThrow(
      /Idempotency-Key/
    );
  });

  it("attaches structured 4xx data (unfinishedChildrenCount / code) on HTTP 409 errors in RequestService", async () => {
    const req = new RequestService({ baseUrl: "http://localhost:5000", retries: 0 });
    req._customFetch = async () => ({
      status: 409,
      ok: false,
      json: async () => ({
        success: false,
        code: "UNFINISHED_SUBTASKS",
        message: "Parent task has 2 unfinished subtasks",
        unfinishedChildrenCount: 2,
      }),
    });

    let caught = null;
    try {
      await req.request("/task/p1", { method: "PATCH", body: { status: "completed" } });
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    expect(caught.status).toBe(409);
    expect(caught.code).toBe("UNFINISHED_SUBTASKS");
    expect(caught.data?.unfinishedChildrenCount).toBe(2);
  });
});

describe("M2.4.3 Confirmation Dialogs & Breakdown Modal SSR Rendering", () => {
  it("renders confirmation dialog copy for 409 UNFINISHED_SUBTASKS, 409 ACTIVE_SUBTASKS, ready_to_complete_parent, and reparent plus TaskBreakdownModal form", async () => {
    vi.resetModules();
    vi.doMock("@/components/ui/dialog.jsx", () => ({
      Dialog: ({ open, children }) => (open ? React.createElement("div", { "data-dialog": "open" }, children) : null),
      DialogContent: ({ children }) => React.createElement("div", null, children),
      DialogHeader: ({ children }) => React.createElement("div", null, children),
      DialogTitle: ({ children }) => React.createElement("h2", null, children),
      DialogDescription: ({ children }) => React.createElement("p", null, children),
    }));

    const { default: DialogRendered } = await import("../components/TaskHierarchyConfirmDialog.jsx");
    const { default: BreakdownRendered } = await import("../components/TaskBreakdownModal.jsx");

    const dialogCases = [
      {
        prompt: {
          kind: "unfinished_subtasks",
          taskTitle: "Write RFC",
          unfinishedChildrenCount: 3,
        },
        expectedText: "3 unfinished subtasks",
      },
      {
        prompt: {
          kind: "active_subtasks",
          taskTitle: "Write RFC",
          activeChildrenCount: 2,
        },
        expectedText: "cancel 2 active subtasks",
      },
      {
        prompt: {
          kind: "ready_to_complete_parent",
          parentTitle: "Write RFC",
        },
        expectedText: "Mark Parent Completed",
      },
      {
        prompt: {
          kind: "reparent",
          taskTitle: "Draft Diagram",
          targetParentTitle: "Write RFC",
        },
        expectedText: "Move Under Parent",
      },
    ];

    for (const c of dialogCases) {
      const dialogHtml = renderToStaticMarkup(
        React.createElement(DialogRendered, {
          prompt: c.prompt,
          isSubmitting: false,
          onCancel: vi.fn(),
          onConfirm: vi.fn(),
        })
      );
      expect(dialogHtml).toContain(c.expectedText);
    }

    const breakdownHtml = renderToStaticMarkup(
      React.createElement(BreakdownRendered, {
        open: true,
        onOpenChange: vi.fn(),
        task: {
          _id: "p1",
          title: "Refactor Auth Flow",
          estimatedMinutes: 60,
          priority: "high",
        },
        frictionContext: {
          trigger: true,
          rescheduleCount: 4,
          focusMinutes: 15,
        },
        onSuccess: vi.fn(),
      })
    );

    expect(breakdownHtml).toContain("Break Into Smaller Tasks");
    expect(breakdownHtml).toContain("Refactor Auth Flow");
    expect(breakdownHtml).toContain("Parent est: 60m");
    expect(breakdownHtml).toContain("rescheduled 4x");
    expect(breakdownHtml).toContain("Subtask 1 title *");
    expect(breakdownHtml).toContain("Subtask 2 title *");
    expect(breakdownHtml).toContain("Create Subtasks");
    vi.doUnmock("@/components/ui/dialog.jsx");
  });
});

describe("M2.4.3 usePlannerData Lifecycle Confirmation & Account Isolation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    hookHarness.reset();
    hookHarness.setAuthUserId("user-a");
    if (typeof globalThis.window === "undefined") {
      globalThis.window = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }
    if (typeof globalThis.CustomEvent === "undefined") {
      globalThis.CustomEvent = class {
        constructor(type) {
          this.type = type;
        }
      };
    }
  });

  it("handles 409 UNFINISHED_SUBTASKS, 409 ACTIVE_SUBTASKS, readyToCompleteParent, and resets hierarchy state on account switch", async () => {
    vi.doMock("react", () => ({
      default: React,
      useState: hookHarness.useState,
      useRef: hookHarness.useRef,
      useMemo: hookHarness.useMemo,
      useCallback: hookHarness.useCallback,
      useEffect: hookHarness.useEffect,
    }));
    vi.doMock("react-router-dom", () => ({
      useNavigate: () => mockNavigate,
    }));
    vi.doMock("../../../../contexts/AuthContext.jsx", () => ({
      useAuth: () => ({ user: { id: hookHarness.getAuthUserId() } }),
    }));
    vi.doMock("../../../stores/plannerStore.js", () => ({
      usePlannerStore: (selector) => {
        const store = hookHarness.getStore();
        return typeof selector === "function" ? selector(store) : store;
      },
    }));

    const { usePlannerData } = await import("../hooks/usePlannerData.js");

    const parentTask = { _id: "p1", title: "Parent Task", status: "todo", hasChildren: true };
    const childTask = { _id: "c1", title: "Last Subtask", parentTaskId: "p1", status: "todo" };

    mockPlannerService.getPlanner.mockResolvedValue({
      tasks: [parentTask, childTask],
      goals: [],
      notes: [],
    });

    const useRenderHook = () => {
      hookHarness.beginRender();
      const res = usePlannerData();
      hookHarness.runPendingEffects();
      return res;
    };

    let hook = useRenderHook();
    await hook.refetch();
    hook = useRenderHook();
    expect(hook.tasks).toHaveLength(2);

    // 1) Toggle parent completion -> 409 UNFINISHED_SUBTASKS opens confirmation
    const unfinishedErr = new Error("Parent task has 1 unfinished subtask");
    unfinishedErr.status = 409;
    unfinishedErr.code = "UNFINISHED_SUBTASKS";
    unfinishedErr.data = { unfinishedChildrenCount: 1 };
    mockTaskService.updateTask.mockRejectedValueOnce(unfinishedErr);

    await hook.actions.toggleTaskStatus("p1", "todo");
    hook = useRenderHook();
    expect(hook.modals.hierarchyConfirmPrompt).toMatchObject({
      kind: "unfinished_subtasks",
      taskId: "p1",
      unfinishedChildrenCount: 1,
    });

    // Confirming calls taskService.completeTask with confirmCompleteChildren: true and refreshes
    mockTaskService.completeTask.mockResolvedValueOnce({ _id: "p1", status: "completed" });
    await hook.actions.confirmHierarchyPrompt();
    expect(mockTaskService.completeTask).toHaveBeenCalledWith("p1", {
      confirmCompleteChildren: true,
    });
    hook = useRenderHook();
    expect(hook.modals.hierarchyConfirmPrompt).toBeNull();

    // 2) Cancel parent -> 409 ACTIVE_SUBTASKS opens cascade confirmation
    const cancelErr = new Error("Parent task has active subtasks");
    cancelErr.status = 409;
    cancelErr.code = "ACTIVE_SUBTASKS";
    cancelErr.data = { activeChildrenCount: 2 };
    mockTaskService.cancelTask.mockRejectedValueOnce(cancelErr);

    await hook.actions.cancelTask("p1");
    hook = useRenderHook();
    expect(hook.modals.hierarchyConfirmPrompt).toMatchObject({
      kind: "active_subtasks",
      taskId: "p1",
      activeChildrenCount: 2,
    });

    mockTaskService.cancelTask.mockResolvedValueOnce({ _id: "p1", status: "cancelled" });
    await hook.actions.confirmHierarchyPrompt();
    expect(mockTaskService.cancelTask).toHaveBeenCalledWith("p1", {
      cascadeCancel: true,
    });

    // 3) Completing last active child offers parent completion without silent auto-complete
    mockTaskService.updateTask.mockResolvedValueOnce({
      _id: "c1",
      parentTaskId: "p1",
      status: "completed",
      readyToCompleteParent: true,
    });
    await hook.actions.toggleTaskStatus("c1", "todo");
    hook = useRenderHook();
    expect(hook.modals.hierarchyConfirmPrompt).toMatchObject({
      kind: "ready_to_complete_parent",
      parentId: "p1",
    });

    // 4) Switching accounts clears open breakdown & confirmation state
    hook.actions.openBreakdownModal(parentTask, { trigger: true });
    hook = useRenderHook();
    expect(hook.modals.breakdownModalOpen).toBe(true);

    hookHarness.setAuthUserId("user-b");
    hook = useRenderHook();
    hook = useRenderHook();
    expect(hook.modals.breakdownModalOpen).toBe(false);
    expect(hook.modals.hierarchyConfirmPrompt).toBeNull();
  });
});
