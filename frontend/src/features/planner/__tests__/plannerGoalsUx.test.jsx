import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, "../../..");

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

import {
  formatGoalDateInput,
  formatGoalDateShort,
  getGoalDeadlineInfo,
  computeGoalMetrics,
} from "../utils/goalUtils.js";
import GoalsView from "../components/GoalsView.jsx";
import GoalModal from "../components/GoalModal.jsx";

describe("Page 02 Planner — P2-B2 Goals Core UX", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("1 & 2. supports Active/Completed status filtering, searching, and clean empty-filter reset", () => {
    const goals = [
      { _id: "g-1", title: "Ship V2 Release", description: "Launch milestone", status: "active" },
      { _id: "g-2", title: "Finish Marathon", description: "Health target", status: "completed" },
    ];
    const baseProps = {
      goals,
      tasks: [],
      routines: [],
      onSelectGoal: vi.fn(),
      onToggleTaskStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onEditGoal: vi.fn(),
      onDeleteGoal: vi.fn(),
      onOpenCreateGoal: vi.fn(),
      onOpenCreateTaskForGoal: vi.fn(),
    };

    const runner = createHookRunner();
    let tree = runner.renderComponent("goals-filter", GoalsView, baseProps);
    expect(getElementText(tree)).toContain("Ship V2 Release");
    expect(getElementText(tree)).toContain("Finish Marathon");

    // Switch to Completed filter
    const completedFilterBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).includes("Completed")
    )[0];
    completedFilterBtn.props.onClick();
    tree = runner.renderComponent("goals-filter", GoalsView, baseProps);
    expect(getElementText(tree)).not.toContain("Ship V2 Release");
    expect(getElementText(tree)).toContain("Finish Marathon");

    // Switch to Active filter & search non-matching text
    const activeFilterBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).includes("Active")
    )[0];
    activeFilterBtn.props.onClick();
    tree = runner.renderComponent("goals-filter", GoalsView, baseProps);
    expect(getElementText(tree)).toContain("Ship V2 Release");
    expect(getElementText(tree)).not.toContain("Finish Marathon");

    const searchInput = findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Search goals"
    )[0];
    searchInput.props.onChange({ target: { value: "nonexistent" } });
    tree = runner.renderComponent("goals-filter", GoalsView, baseProps);
    expect(getElementText(tree)).toContain("No goals match your filters");

    // Reset Filters restores all goals
    const resetBtn = findAllElements(
      tree,
      (el) => typeof el.props?.onClick === "function" && getElementText(el).includes("Reset Filters")
    )[0];
    resetBtn.props.onClick();
    tree = runner.renderComponent("goals-filter", GoalsView, baseProps);
    expect(getElementText(tree)).toContain("Ship V2 Release");
    expect(getElementText(tree)).toContain("Finish Marathon");

    runner.reset();
  });

  it("3. parses and formats goal deadlines safely without UTC off-by-one shifts", () => {
    // ISO date string & midnight UTC timestamp keep exact calendar date
    expect(formatGoalDateInput("2026-12-20")).toBe("2026-12-20");
    expect(formatGoalDateInput("2026-12-20T00:00:00.000Z")).toBe("2026-12-20");

    // Local Date instance uses local calendar getters, not toISOString()
    const localMidnight = new Date(2026, 11, 20, 0, 5, 0);
    expect(formatGoalDateInput(localMidnight)).toBe("2026-12-20");
    expect(formatGoalDateShort("2026-12-20")).toContain("Dec 20, 2026");

    const dueSoon = getGoalDeadlineInfo(
      { dueDate: "2026-12-20", status: "active" },
      "2026-12-16"
    );
    expect(dueSoon.state).toBe("due_soon");
    expect(dueSoon.label).toBe("4d left");

    const overdue = getGoalDeadlineInfo(
      { dueDate: "2026-12-10", status: "active" },
      "2026-12-16"
    );
    expect(overdue.state).toBe("overdue");
    expect(overdue.label).toBe("6d overdue");

    const dueToday = getGoalDeadlineInfo(
      { dueDate: "2026-12-16", status: "active" },
      "2026-12-16"
    );
    expect(dueToday.state).toBe("due_today");
    expect(dueToday.label).toBe("Due today");
  });

  it("4 & 5. GoalModal sends explicit null when clearing dates, validates dueDate >= startDate, exposes named colors, and preserves draft on error", async () => {
    const existingGoal = {
      _id: "g-1",
      title: "Original Goal",
      description: "Scope",
      color: "#3b82f6",
      status: "active",
      startDate: "2026-12-10",
      dueDate: "2026-12-25",
    };

    const runner = createHookRunner();
    const onSave = vi.fn().mockRejectedValueOnce(new Error("Server unavailable"));
    const onOpenChange = vi.fn();

    let tree = runner.renderComponent("goal-modal", GoalModal, {
      open: true,
      onOpenChange,
      goal: existingGoal,
      onSave,
    });
    // Re-render to observe effect-synced goal state on open
    tree = runner.renderComponent("goal-modal", GoalModal, {
      open: true,
      onOpenChange,
      goal: existingGoal,
      onSave,
    });

    // Named accessible color swatches with selected state
    const blueSwatch = findAllElements(
      tree,
      (el) => el.type === "button" && el.props?.["aria-label"] === "Blue"
    )[0];
    expect(blueSwatch).toBeTruthy();
    expect(blueSwatch.props["aria-pressed"]).toBe(true);

    // Invalid date ordering: dueDate earlier than startDate blocks save
    const dueInput = findAllElements(
      tree,
      (el) => el.props?.id === "goal-due-date-input"
    )[0];
    dueInput.props.onChange({ target: { value: "2026-12-01" } });
    tree = runner.renderComponent("goal-modal", GoalModal, {
      open: true,
      onOpenChange,
      goal: existingGoal,
      onSave,
    });
    await findAllElements(tree, (el) => el.type === "form")[0].props.onSubmit({
      preventDefault: vi.fn(),
    });
    expect(onSave).not.toHaveBeenCalled();

    tree = runner.renderComponent("goal-modal", GoalModal, {
      open: true,
      onOpenChange,
      goal: existingGoal,
      onSave,
    });
    expect(getElementText(tree)).toContain("Due date cannot be earlier than start date");

    // Clear both dates explicitly -> submits null (not undefined!), keeps modal open on rejection
    const startInput = findAllElements(
      tree,
      (el) => el.props?.id === "goal-start-date-input"
    )[0];
    const dueInput2 = findAllElements(
      tree,
      (el) => el.props?.id === "goal-due-date-input"
    )[0];
    startInput.props.onChange({ target: { value: "" } });
    dueInput2.props.onChange({ target: { value: "" } });
    tree = runner.renderComponent("goal-modal", GoalModal, {
      open: true,
      onOpenChange,
      goal: existingGoal,
      onSave,
    });
    await findAllElements(tree, (el) => el.type === "form")[0].props.onSubmit({
      preventDefault: vi.fn(),
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const [payload, goalId] = onSave.mock.calls[0];
    expect(goalId).toBe("g-1");
    expect(payload.startDate).toBeNull();
    expect(payload.dueDate).toBeNull();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    tree = runner.renderComponent("goal-modal", GoalModal, {
      open: true,
      onOpenChange,
      goal: existingGoal,
      onSave,
    });
    expect(getElementText(tree)).toContain("Server unavailable");

    runner.reset();
  });

  it("6 & 7 & 8. renders No tasks yet for empty goals, real progress & remaining effort, linked routines, and inline task creation in Goal Detail", async () => {
    const emptyGoal = { _id: "g-empty", title: "Empty Goal" };
    const populatedGoal = {
      _id: "g-pop",
      title: "Platform Migration",
      description: "Migrate core workloads",
      startDate: "2026-12-01",
      dueDate: "2026-12-30",
      status: "active",
    };
    const tasks = [
      { _id: "t-1", title: "Setup DB", goal: "g-pop", status: "completed", estimatedMinutes: 30 },
      { _id: "t-2", title: "Cutover API", goal: "g-pop", status: "todo", estimatedMinutes: 90 },
    ];
    const routines = [
      { _id: "r-1", title: "Migration Check", goal: "g-pop", status: "active", recurrence: { type: "daily" }, estimatedMinutes: 15 },
      { _id: "r-arch", title: "Old Check", goal: "g-pop", status: "archived", recurrence: { type: "daily" } },
    ];

    // Grid check: empty goal displays "No tasks yet" (NOT "0%"), populated shows 50%, remaining effort & active routine count
    const emptyStats = computeGoalMetrics(emptyGoal, [], []);
    expect(emptyStats.hasTasks).toBe(false);
    expect(emptyStats.progress).toBeNull();

    const gridHtml = renderToStaticMarkup(
      <GoalsView
        goals={[emptyGoal, populatedGoal]}
        tasks={tasks}
        routines={routines}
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
    expect(gridHtml).toContain("No tasks yet");
    expect(gridHtml).not.toContain(">0%<");
    expect(gridHtml).toContain("1/2 tasks");
    expect(gridHtml).toContain("50%");
    expect(gridHtml).toContain("1h 30m est.");
    expect(gridHtml).toContain("1 routine");
    expect(gridHtml).toContain("Dec 30, 2026");

    // Detail check: linked routines shown (excluding archived), Start Focus, inline task creation works
    const onCreateTask = vi.fn().mockResolvedValue({ ok: true });
    const runner = createHookRunner();
    let detailTree = runner.renderComponent("goal-detail", GoalsView, {
      goals: [populatedGoal],
      tasks,
      routines,
      selectedGoalId: "g-pop",
      onSelectGoal: vi.fn(),
      onToggleTaskStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onEditGoal: vi.fn(),
      onDeleteGoal: vi.fn(),
      onOpenCreateGoal: vi.fn(),
      onOpenCreateTaskForGoal: vi.fn(),
      onCreateTask,
      onSaveGoal: vi.fn(),
    });
    const detailText = getElementText(detailTree);
    expect(detailText).toContain("Migration Check");
    expect(detailText).not.toContain("Old Check");
    expect(detailText).toContain("Cutover API");

    const quickAddInput = findAllElements(
      detailTree,
      (el) => el.props?.["aria-label"] === "Quick-add task to goal"
    )[0];
    quickAddInput.props.onChange({ target: { value: "Verify telemetry" } });

    detailTree = runner.renderComponent("goal-detail", GoalsView, {
      goals: [populatedGoal],
      tasks,
      routines,
      selectedGoalId: "g-pop",
      onSelectGoal: vi.fn(),
      onToggleTaskStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onEditGoal: vi.fn(),
      onDeleteGoal: vi.fn(),
      onOpenCreateGoal: vi.fn(),
      onOpenCreateTaskForGoal: vi.fn(),
      onCreateTask,
      onSaveGoal: vi.fn(),
    });
    const inlineForm = findAllElements(detailTree, (el) => el.type === "form")[0];
    await inlineForm.props.onSubmit({ preventDefault: vi.fn() });
    expect(onCreateTask).toHaveBeenCalledWith(
      {
        title: "Verify telemetry",
        goal: "g-pop",
        priority: "medium",
        plannedDate: null,
      },
      null
    );

    runner.reset();
  });

  it("9 & 10. handles loading/error retry states cleanly and exposes keyboard-accessible goal card buttons without hardcoded palette colors", () => {
    const loadingHtml = renderToStaticMarkup(
      <GoalsView goals={[]} tasks={[]} isLoading={true} />
    );
    expect(loadingHtml).toContain("goals-loading-skeleton");

    const onRetry = vi.fn();
    const runner = createHookRunner();
    const errTree = runner.renderComponent("goals-err", GoalsView, {
      goals: [],
      tasks: [],
      isError: true,
      error: "Goals API timeout",
      onRetry,
    });
    expect(getElementText(errTree)).toContain("Goals API timeout");
    const retryBtn = findAllElements(
      errTree,
      (el) => typeof el.props?.onClick === "function" && getElementText(el).includes("Retry")
    )[0];
    retryBtn.props.onClick();
    expect(onRetry).toHaveBeenCalledTimes(1);

    // Keyboard-accessible card trigger button
    const onSelectGoal = vi.fn();
    const gridTree = runner.renderComponent("goals-kbd", GoalsView, {
      goals: [{ _id: "g-1", title: "Accessible Goal" }],
      tasks: [],
      onSelectGoal,
    });
    const cardBtn = findAllElements(
      gridTree,
      (el) => el.type === "button" && el.props?.["aria-label"] === "Open goal Accessible Goal"
    )[0];
    expect(cardBtn).toBeTruthy();
    cardBtn.props.onClick();
    expect(onSelectGoal).toHaveBeenCalledWith("g-1");

    // Verify no hardcoded palette classes or #6366f1 fallbacks remain in GoalsView
    const goalsSrc = fs.readFileSync(
      path.join(FRONTEND_SRC, "features/planner/components/GoalsView.jsx"),
      "utf8"
    );
    expect(goalsSrc).not.toMatch(/\b(emerald|amber|red|blue|sky|violet|indigo|green|orange|purple|pink)-\d{2,3}\b/);
    expect(goalsSrc).not.toContain("#6366f1");

    runner.reset();
  });
});
