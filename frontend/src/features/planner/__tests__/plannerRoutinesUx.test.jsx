import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, "../../..");

const { mockAuthState, mockRoutineService, mockToast } = vi.hoisted(() => ({
  mockAuthState: {
    user: { id: "user-1", _id: "user-1", name: "User One" },
  },
  mockRoutineService: {
    getRoutines: vi.fn(),
    createRoutine: vi.fn(),
    updateRoutine: vi.fn(),
    updateStatus: vi.fn(),
    deleteRoutine: vi.fn(),
  },
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("../../../../contexts/AuthContext.jsx", async () => {
  const ReactMod = await import("react");
  return {
    AuthContext: ReactMod.createContext(mockAuthState),
  };
});

vi.mock("../../../../services/routineService.js", () => ({
  default: mockRoutineService,
}));

vi.mock("react-hot-toast", () => ({
  default: mockToast,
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

vi.mock("@/components/ui/dropdown-menu.jsx", () => ({
  DropdownMenu: ({ children }) => <div data-testid="mock-dropdown">{children}</div>,
  DropdownMenuTrigger: ({ children, ...props }) => <button {...props}>{children}</button>,
  DropdownMenuContent: ({ children, ...props }) => <div {...props}>{children}</div>,
  DropdownMenuItem: ({ children, onClick, ...props }) => (
    <button type="button" onClick={onClick} {...props}>
      {children}
    </button>
  ),
  DropdownMenuSeparator: () => <hr />,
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
  computeStepsTotalMinutes,
  getNextScheduledLabel,
  validateRoutinePayload,
} from "../utils/routineUtils.js";
import { useRoutinesData } from "../hooks/useRoutinesData.js";
import RoutinesView from "../components/RoutinesView.jsx";
import RoutineCard from "../components/RoutineCard.jsx";
import RoutineModal from "../components/RoutineModal.jsx";
import { clearUserTransientState } from "../../../../services/userStateService.js";

describe("Page 02 Planner — P2-C1 Routines UX", () => {
  const sampleGoals = [
    { _id: "g-1", title: "Deep Work Mastery", color: "#6366f1" },
    { _id: "g-2", title: "Marathon Prep", color: "#10b981" },
  ];

  const sampleRoutines = [
    {
      _id: "r-active",
      title: "Morning Desk Startup",
      status: "active",
      recurrenceType: "daily",
      estimatedMinutes: 20,
      goalId: "g-1",
      steps: [
        { id: "s1", title: "Review top 3 priorities", estimatedMinutes: 5, sortOrder: 0 },
        { id: "s2", title: "Clear inbox to zero", estimatedMinutes: 15, sortOrder: 1 },
      ],
    },
    {
      _id: "r-paused",
      title: "Interval Conditioning",
      status: "paused",
      recurrenceType: "selected_days",
      recurrenceDays: [2, 4],
      estimatedMinutes: 35,
      goalId: "g-2",
      steps: [{ id: "s3", title: "Dynamic warm-up", estimatedMinutes: 10, sortOrder: 0 }],
    },
    {
      _id: "r-archived",
      title: "Legacy Weekly Audit",
      status: "archived",
      recurrenceType: "selected_days",
      recurrenceDays: [7],
      estimatedMinutes: 15,
      steps: [],
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    clearUserTransientState();
    mockAuthState.user = { id: "user-1", _id: "user-1", name: "User One" };
    mockRoutineService.getRoutines.mockResolvedValue(sampleRoutines);
  });

  it("1 & 2. exposes Active/Paused/Archived/All filters with accurate counts, search across step titles & linked goals, and per-filter empty states", async () => {
    const runner = createHookRunner();
    const renderView = (props = {}) =>
      runner.renderComponent("routines-view", RoutinesView, {
        goals: sampleGoals,
        ...props,
      });

    renderView();
    await flushMicrotasks();
    let tree = renderView();

    const textAllTabs = getElementText(tree);
    expect(textAllTabs).toContain("Active");
    expect(textAllTabs).toContain("Paused");
    expect(textAllTabs).toContain("Archived");
    expect(textAllTabs).toContain("All");

    const visibleCardTitles = (rootTree) =>
      findAllElements(rootTree, (el) => Boolean(el.props?.routine)).map(
        (el) => el.props.routine.title
      );

    // Default active filter shows only Active routine
    expect(visibleCardTitles(tree)).toEqual(["Morning Desk Startup"]);

    // Switch to Paused filter
    const pausedBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).startsWith("Paused")
    )[0];
    pausedBtn.props.onClick();
    tree = renderView();
    expect(visibleCardTitles(tree)).toEqual(["Interval Conditioning"]);

    // Switch to Archived filter
    const archivedBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).startsWith("Archived")
    )[0];
    archivedBtn.props.onClick();
    tree = renderView();
    expect(visibleCardTitles(tree)).toEqual(["Legacy Weekly Audit"]);

    // Switch to All filter -> search by step title ("Dynamic warm-up") and by linked goal ("Deep Work Mastery")
    const allBtn = findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).startsWith("All")
    )[0];
    allBtn.props.onClick();
    tree = renderView();
    expect(visibleCardTitles(tree)).toEqual([
      "Morning Desk Startup",
      "Interval Conditioning",
      "Legacy Weekly Audit",
    ]);

    const searchInput = findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Search routines"
    )[0];
    searchInput.props.onChange({ target: { value: "dynamic warm-up" } });
    tree = renderView();
    expect(visibleCardTitles(tree)).toEqual(["Interval Conditioning"]);

    const searchInput2 = findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Search routines"
    )[0];
    searchInput2.props.onChange({ target: { value: "Deep Work Mastery" } });
    tree = renderView();
    expect(visibleCardTitles(tree)).toEqual(["Morning Desk Startup"]);

    // Distinct empty state when Active filter has 0 routines
    clearUserTransientState();
    mockRoutineService.getRoutines.mockResolvedValue([sampleRoutines[1]]);
    const hookRunner = createHookRunner();
    let emptyTree = hookRunner.renderComponent("routines-empty-filter", RoutinesView, {
      goals: sampleGoals,
    });
    await flushMicrotasks();
    emptyTree = hookRunner.renderComponent("routines-empty-filter", RoutinesView, {
      goals: sampleGoals,
    });
    expect(getElementText(emptyTree)).toContain("No active routines");

    runner.reset();
    hookRunner.reset();
  });

  it("3. RoutineCard hides expansion controls when empty, exposes Pause/Edit + More menu, shows honest schedule metadata, and passes theme token checks", () => {
    const emptyRoutineHtml = renderToStaticMarkup(
      <RoutineCard
        routine={{
          _id: "r-empty",
          title: "Simple Reflection With A Long Descriptive Title",
          status: "active",
          recurrenceType: "daily",
          estimatedMinutes: 10,
          steps: [],
        }}
        onEdit={vi.fn()}
        onToggleStatus={vi.fn()}
        onArchive={vi.fn()}
        onDelete={vi.fn()}
      />
    );
    expect(emptyRoutineHtml).toContain("No steps");
    expect(emptyRoutineHtml).not.toMatch(/aria-expanded=/);
    expect(emptyRoutineHtml).toContain("More actions for Simple Reflection");
    expect(emptyRoutineHtml).toContain("Next: Today");

    // Without recurrence metadata, no next-scheduled label is fabricated
    expect(
      getNextScheduledLabel({ _id: "r-bare", title: "Bare", status: "active" })
    ).toBeNull();

    // Populated RoutineCard expands steps on click
    const runner = createHookRunner();
    const onToggleStatus = vi.fn();
    const onArchive = vi.fn();
    const onDelete = vi.fn();
    let cardTree = runner.renderComponent("routine-card", RoutineCard, {
      routine: sampleRoutines[0],
      linkedGoal: sampleGoals[0],
      onEdit: vi.fn(),
      onToggleStatus,
      onArchive,
      onDelete,
    });

    const expandBtn = findAllElements(
      cardTree,
      (el) => el.type === "button" && typeof el.props?.["aria-expanded"] === "boolean"
    )[0];
    expect(expandBtn.props["aria-expanded"]).toBe(false);
    expandBtn.props.onClick();
    cardTree = runner.renderComponent("routine-card", RoutineCard, {
      routine: sampleRoutines[0],
      linkedGoal: sampleGoals[0],
      onEdit: vi.fn(),
      onToggleStatus,
      onArchive,
      onDelete,
    });
    expect(getElementText(cardTree)).toContain("Review top 3 priorities");
    expect(getElementText(cardTree)).toContain("Clear inbox to zero");

    const cardSrc = fs.readFileSync(
      path.join(FRONTEND_SRC, "features/planner/components/RoutineCard.jsx"),
      "utf8"
    );
    expect(cardSrc).not.toMatch(/\b(emerald|amber|red|blue|sky|violet|indigo)-\d{2,3}\b/);
    expect(cardSrc).not.toContain("#6366f1");

    runner.reset();
  });

  it("4. RoutineModal uses stable localKey across reorder, validates empty step titles, calculates Match Steps total, and retains draft on save failure", async () => {
    expect(
      computeStepsTotalMinutes([
        { estimatedMinutes: "10" },
        { estimatedMinutes: "" },
        { estimatedMinutes: "25" },
      ])
    ).toBe(35);

    const validation = validateRoutinePayload({
      title: "Morning Sync",
      recurrenceType: "daily",
      recurrenceDays: [1, 2, 3, 4, 5, 6, 7],
      estimatedMinutes: 30,
      steps: [
        { title: "Hydrate", estimatedMinutes: 5 },
        { title: "   ", estimatedMinutes: 10 },
      ],
    });
    expect(validation.isValid).toBe(false);
    expect(validation.errors.stepTitles).toContain("Step #2");

    const runner = createHookRunner();
    const onSave = vi.fn().mockRejectedValueOnce(new Error("Routine save error"));
    const onOpenChange = vi.fn();

    const renderModal = (props = {}) =>
      runner.renderComponent("routine-modal", RoutineModal, {
        open: true,
        onOpenChange,
        goals: sampleGoals,
        onSave,
        ...props,
      });

    let tree = renderModal();
    tree = renderModal();
    // Fill routine title + first step, add second step without auto-populating placeholder title
    findAllElements(
      tree,
      (el) => el.props?.id === "routine-title-input"
    )[0].props.onChange({ target: { value: "Evening Wind-down" } });
    findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Step 1 title"
    )[0].props.onChange({ target: { value: "Journal" } });
    findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Step 1 estimated minutes"
    )[0].props.onChange({ target: { value: "12" } });

    findAllElements(
      tree,
      (el) => typeof el.props?.onClick === "function" && getElementText(el).includes("Add Step")
    )[0].props.onClick();

    tree = renderModal();
    const step2Input = findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Step 2 title"
    )[0];
    // Newly added step has blank value (does not pass validation silently!)
    expect(step2Input.props.value).toBe("");

    // Attempting submit while Step 2 title is empty blocks onSave and surfaces Step #2 error
    await findAllElements(tree, (el) => el.type === "form")[0].props.onSubmit({
      preventDefault: vi.fn(),
    });
    expect(onSave).not.toHaveBeenCalled();
    tree = renderModal();
    expect(getElementText(tree)).toContain("Step #2 requires a title");

    // Fill Step 2 title and duration, capture rendered React keys, then move Step 2 up via keyboard button
    findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Step 2 title"
    )[0].props.onChange({ target: { value: "Read book" } });
    findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Step 2 estimated minutes"
    )[0].props.onChange({ target: { value: "18" } });

    tree = renderModal();
    const beforeKeys = findAllElements(
      tree,
      (el) => typeof el.key === "string" && el.key.startsWith("routine-step-")
    ).map((el) => el.key);
    expect(beforeKeys).toHaveLength(2);
    expect(beforeKeys[0]).not.toBe(beforeKeys[1]);

    // Check summed duration + Match Steps (~30m)
    expect(getElementText(tree)).toContain("Steps total: ~30m");
    findAllElements(
      tree,
      (el) => el.type === "button" && getElementText(el).includes("Match Steps (~30m)")
    )[0].props.onClick();

    // Move Step 2 up -> stable keys reverse order and values stay with moved step
    findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "Move step 2 up"
    )[0].props.onClick();

    tree = renderModal();
    const afterKeys = findAllElements(
      tree,
      (el) => typeof el.key === "string" && el.key.startsWith("routine-step-")
    ).map((el) => el.key);
    expect(afterKeys).toEqual([beforeKeys[1], beforeKeys[0]]);
    expect(
      findAllElements(tree, (el) => el.props?.["aria-label"] === "Step 1 title")[0].props.value
    ).toBe("Read book");
    expect(
      findAllElements(tree, (el) => el.props?.id === "routine-duration-input")[0].props.value
    ).toBe(30);

    // Failed save retains draft and error, keeping modal open
    await findAllElements(tree, (el) => el.type === "form")[0].props.onSubmit({
      preventDefault: vi.fn(),
    });
    tree = renderModal();
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(getElementText(tree)).toContain("Routine save error");
    expect(
      findAllElements(tree, (el) => el.props?.id === "routine-title-input")[0].props.value
    ).toBe("Evening Wind-down");

    runner.reset();
  });

  it("5. pause, resume, archive, restore, and delete workflows call routineService cleanly", async () => {
    const runner = createHookRunner();
    const renderHook = () =>
      runner.renderComponent("routines-hook", useRoutinesData, { goals: sampleGoals });

    renderHook();
    await flushMicrotasks();
    let hook = renderHook();

    // Pause active routine
    mockRoutineService.updateStatus.mockResolvedValueOnce({
      ...sampleRoutines[0],
      status: "paused",
    });
    await hook.toggleRoutineStatus(sampleRoutines[0]);
    hook = renderHook();
    expect(mockRoutineService.updateStatus).toHaveBeenLastCalledWith("r-active", "paused");

    // Archive paused routine
    mockRoutineService.updateStatus.mockResolvedValueOnce({
      ...sampleRoutines[1],
      status: "archived",
    });
    await hook.archiveRoutine(sampleRoutines[1]);
    hook = renderHook();
    expect(mockRoutineService.updateStatus).toHaveBeenLastCalledWith("r-paused", "archived");

    // Restore archived routine
    mockRoutineService.updateStatus.mockResolvedValueOnce({
      ...sampleRoutines[2],
      status: "active",
    });
    await hook.archiveRoutine(sampleRoutines[2]);
    hook = renderHook();
    expect(mockRoutineService.updateStatus).toHaveBeenLastCalledWith("r-archived", "active");

    // Delete routine
    mockRoutineService.deleteRoutine.mockResolvedValueOnce({ success: true });
    hook.setRoutineToDelete(sampleRoutines[1]);
    hook = renderHook();
    await hook.confirmDeleteRoutine();
    hook = renderHook();
    expect(mockRoutineService.deleteRoutine).toHaveBeenCalledWith("r-paused");
    expect(hook.routineToDelete).toBeNull();
    expect(hook.routines.some((r) => (r._id || r.id) === "r-paused")).toBe(false);

    runner.reset();
  });
});
