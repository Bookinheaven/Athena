import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, "../../..");

const {
  mockNavigate,
  mockAuthState,
  mockScheduleService,
  mockRoutineService,
  mockToast,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockAuthState: {
    user: { id: "user-1", _id: "user-1", name: "User One" },
  },
  mockScheduleService: {
    getScheduleBlocks: vi.fn(),
    getCapacityAlert: vi.fn(),
    createScheduleBlock: vi.fn(),
    updateScheduleBlock: vi.fn(),
    deleteScheduleBlock: vi.fn(),
    dismissCapacityAlert: vi.fn(),
    snoozeCapacityAlert: vi.fn(),
  },
  mockRoutineService: {
    getOccurrencesByDate: vi.fn(),
  },
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
}));

vi.mock("../../../../contexts/AuthContext.jsx", async () => {
  const ReactMod = await import("react");
  return {
    AuthContext: ReactMod.createContext(mockAuthState),
  };
});

vi.mock("../../../../services/scheduleService.js", () => ({
  default: mockScheduleService,
}));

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
  DialogTitle: ({ children, className }) => <h3 className={className}>{children}</h3>,
  DialogDescription: ({ children, className }) => <p className={className}>{children}</p>,
  DialogFooter: ({ children, className }) => <div className={className}>{children}</div>,
}));

vi.mock("@/components/ui/select.jsx", () => ({
  Select: ({ value, onValueChange, children }) => (
    <div data-testid="mock-select" data-value={value} onValueChange={onValueChange}>
      {children}
    </div>
  ),
  SelectTrigger: ({ children, ...props }) => (
    <button type="button" {...props}>
      {children}
    </button>
  ),
  SelectValue: ({ children }) => <span>{children}</span>,
  SelectContent: ({ children }) => <div>{children}</div>,
  SelectItem: ({ children, value, disabled }) => (
    <div data-value={value} data-disabled={disabled ? "true" : "false"}>
      {children}
    </div>
  ),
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

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("Page 02 P2-D — Timeline UX Polish & Reliability", () => {
  let runner;

  beforeEach(() => {
    vi.clearAllMocks();
    runner = createHookRunner();
    mockScheduleService.getScheduleBlocks.mockResolvedValue([]);
    mockScheduleService.getCapacityAlert.mockResolvedValue(null);
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
  });

  it("prevents duplicate tasks when task creation succeeds and block scheduling fails, allowing retry without re-creating the task", async () => {
    const { default: TimelineView } = await import("../components/TimelineView.jsx");
    const { usePlannerStore } = await import("../../../stores/plannerStore.js");
    usePlannerStore.getState().reset();
    usePlannerStore.getState().setSelectedDate("2026-12-16");

    const onCreateTask = vi.fn().mockResolvedValue({
      ok: true,
      task: { _id: "task-created-99", title: "Draft Schema" },
    });
    mockScheduleService.createScheduleBlock
      .mockRejectedValueOnce(new Error("Block conflict 409"))
      .mockResolvedValueOnce({
        _id: "blk-retried-1",
        status: "scheduled",
        taskId: { _id: "task-created-99", title: "Draft Schema" },
        startTime: new Date(2026, 11, 16, 10, 0, 0, 0).toISOString(),
        endTime: new Date(2026, 11, 16, 11, 0, 0, 0).toISOString(),
        durationMinutes: 60,
      });

    const props = { tasks: [], goals: [], onOpenCreateTask: vi.fn(), onCreateTask };
    let tree = runner.renderComponent("tl-partial", TimelineView, props);
    await flushMicrotasks();
    tree = runner.renderComponent("tl-partial", TimelineView, props);

    const grid = findAllElements(
      tree,
      (el) => typeof el.props?.onEmptySlotClick === "function"
    )[0];
    grid.props.onEmptySlotClick(600); // 10:00 AM
    tree = runner.renderComponent("tl-partial", TimelineView, props);

    const titleInput = findAllElements(
      tree,
      (el) => el.props?.["aria-label"] === "New task title"
    )[0];
    titleInput.props.onChange({ target: { value: "Draft Schema" } });
    tree = runner.renderComponent("tl-partial", TimelineView, props);

    let form = findAllElements(tree, (el) => el.type === "form")[0];
    await form.props.onSubmit({ preventDefault: vi.fn() });
    await flushMicrotasks();
    tree = runner.renderComponent("tl-partial", TimelineView, props);

    // Task was created once; dialog stayed open with preserved task & accurate error
    expect(onCreateTask).toHaveBeenCalledTimes(1);
    const dialog = findAllElements(
      tree,
      (el) => el.props && "open" in el.props && typeof el.props.onOpenChange === "function"
    )[0];
    expect(dialog?.props?.open).toBe(true);
    const dialogText = getElementText(dialog);
    expect(dialogText).toContain("Draft Schema");
    expect(dialogText).toContain("Block conflict 409");
    expect(dialogText).toContain("no duplicate task will be created");
    expect(dialogText).toContain("Retry Scheduling");

    // Retrying schedules the existing task ID without calling onCreateTask a second time
    form = findAllElements(tree, (el) => el.type === "form")[0];
    await form.props.onSubmit({ preventDefault: vi.fn() });
    await flushMicrotasks();
    tree = runner.renderComponent("tl-partial", TimelineView, props);

    expect(onCreateTask).toHaveBeenCalledTimes(1);
    expect(mockScheduleService.createScheduleBlock).toHaveBeenCalledTimes(2);
    expect(mockScheduleService.createScheduleBlock).toHaveBeenLastCalledWith(
      expect.objectContaining({ taskId: "task-created-99", date: "2026-12-16" })
    );
    const closedDialog = findAllElements(
      tree,
      (el) => el.props && "open" in el.props && typeof el.props.onOpenChange === "function"
    )[0];
    expect(closedDialog?.props?.open).toBe(false);
  });

  it("clamps late-day slot defaults (23:15 -> 45m, 23:30 -> 30m, 23:45 -> 15m) so final slots open valid without cross-midnight overflow", async () => {
    const {
      default: TimelineView,
      getDefaultSlotDuration,
      validateSlotSelection,
    } = await import("../components/TimelineView.jsx");
    const { usePlannerStore } = await import("../../../stores/plannerStore.js");
    usePlannerStore.getState().reset();
    usePlannerStore.getState().setSelectedDate("2026-12-16");

    expect(getDefaultSlotDuration(23 * 60 + 15)).toBe(45);
    expect(getDefaultSlotDuration(23 * 60 + 30)).toBe(30);
    expect(getDefaultSlotDuration(23 * 60 + 45)).toBe(15);
    expect(getDefaultSlotDuration(10 * 60)).toBe(60);

    expect(
      validateSlotSelection({
        selectedDate: "2026-12-16",
        timeInput: "23:15",
        durationMinutes: 45,
        blocks: [],
      }).valid
    ).toBe(true);

    const props = { tasks: [], goals: [], onOpenCreateTask: vi.fn(), onCreateTask: vi.fn() };
    let tree = runner.renderComponent("tl-late", TimelineView, props);
    await flushMicrotasks();
    tree = runner.renderComponent("tl-late", TimelineView, props);

    const grid = findAllElements(
      tree,
      (el) => typeof el.props?.onEmptySlotClick === "function"
    )[0];
    grid.props.onEmptySlotClick(23 * 60 + 15); // Click 23:15
    tree = runner.renderComponent("tl-late", TimelineView, props);

    const durSelect = findAllElements(
      tree,
      (el) => el.props?.value === "45" && typeof el.props?.onValueChange === "function"
    );
    expect(durSelect).toHaveLength(1);
    const alerts = findAllElements(tree, (el) => el.props?.role === "alert");
    expect(alerts).toHaveLength(0);
  });

  it("clamps drop placement and resize boundaries to day start/end and adjacent sibling blocks with zero cross-midnight or overlaps", async () => {
    const { resolveTimelineDropPlacement } = await import("../components/TimelineGrid.jsx");
    const { computeResizedBlockRange } = await import("../components/ScheduleBlockItem.jsx");
    const { findNextAvailableSlot } = await import("../components/TimelineView.jsx");
    const { START_HOUR, END_HOUR, TOTAL_MINUTES } = await import("../hooks/useTimelineData.js");

    const t = (h, m = 0) => new Date(2026, 11, 16, h, m, 0, 0);
    const existingBlocks = [
      {
        _id: "b-morning",
        startTime: t(8, 0).toISOString(),
        endTime: t(9, 0).toISOString(),
        durationMinutes: 60,
      },
      {
        _id: "b-mid",
        startTime: t(10, 0).toISOString(),
        endTime: t(11, 0).toISOString(),
        durationMinutes: 60,
      },
      {
        _id: "b-afternoon",
        startTime: t(12, 0).toISOString(),
        endTime: t(13, 0).toISOString(),
        durationMinutes: 60,
      },
    ];

    // Drop near bottom edge (23:45) for a 60m block clamps start to 23:00 and end to 24:00
    const lateDrop = resolveTimelineDropPlacement({
      clientY: TOTAL_MINUTES,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
      selectedDate: "2026-12-16",
      durationMinutes: 60,
      blocks: existingBlocks,
    });
    expect(lateDrop.valid).toBe(true);
    expect(lateDrop.startTime).toEqual(t(23, 0));
    expect(lateDrop.endTime).toEqual(t(END_HOUR, 0));

    // Drop onto occupied 10:15 slot is rejected with overlap reason
    const overlapDrop = resolveTimelineDropPlacement({
      clientY: 10 * 60 + 15 - START_HOUR * 60,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
      selectedDate: "2026-12-16",
      durationMinutes: 60,
      blocks: existingBlocks,
    });
    expect(overlapDrop.valid).toBe(false);
    expect(overlapDrop.reason).toBe("overlap");

    // Moving b-mid slightly (e.g. 10:00->10:15) excludes itself cleanly when 11:00-11:15 is free
    const selfShiftDrop = resolveTimelineDropPlacement({
      clientY: 10 * 60 + 15 - START_HOUR * 60,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
      selectedDate: "2026-12-16",
      durationMinutes: 60,
      blocks: existingBlocks,
      excludeBlockId: "b-mid",
    });
    expect(selfShiftDrop.valid).toBe(true);

    // Resizing b-mid (10:00-11:00) against sibling bounds [09:00..12:00] prevents overlap
    const clampedTop = computeResizedBlockRange({
      startTime: t(10, 0).toISOString(),
      endTime: t(11, 0).toISOString(),
      direction: "top",
      clientY: (7 - START_HOUR) * 60,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
      minBoundaryMinutes: 9 * 60,
      maxBoundaryMinutes: 12 * 60,
    });
    expect(clampedTop.startTime).toEqual(t(9, 0));

    const clampedBottom = computeResizedBlockRange({
      startTime: t(10, 0).toISOString(),
      endTime: t(11, 0).toISOString(),
      direction: "bottom",
      clientY: (15 - START_HOUR) * 60,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
      minBoundaryMinutes: 9 * 60,
      maxBoundaryMinutes: 12 * 60,
    });
    expect(clampedBottom.endTime).toEqual(t(12, 0));

    // Quick-schedule helper skips overlapping hours and picks first open 9:00 gap
    const quickSlot = findNextAvailableSlot({
      selectedDate: "2026-12-16",
      durationMinutes: 60,
      blocks: existingBlocks,
    });
    expect(quickSlot.startTime).toEqual(t(9, 0));
    expect(quickSlot.endTime).toEqual(t(10, 0));
  });

  it("exposes compact bottom resize handles on 15m/30m blocks, accurate 15m height, skipped semantics, and touch controls", async () => {
    const { default: ScheduleBlockItem } = await import("../components/ScheduleBlockItem.jsx");
    const { TOTAL_MINUTES } = await import("../hooks/useTimelineData.js");

    const t = (h, m = 0) => new Date(2026, 11, 16, h, m, 0, 0).toISOString();
    const block15 = {
      _id: "blk-15",
      status: "scheduled",
      startTime: t(10, 0),
      endTime: t(10, 15),
      durationMinutes: 15,
      taskId: { _id: "t15", title: "Quick Triage" },
    };
    const skippedCompact = {
      _id: "blk-skip-30",
      status: "skipped",
      startTime: t(11, 0),
      endTime: t(11, 30),
      durationMinutes: 30,
      taskId: { _id: "ts30", title: "Skipped Sync" },
    };
    const skippedLong = {
      _id: "blk-skip-60",
      status: "skipped",
      startTime: t(13, 0),
      endTime: t(14, 0),
      durationMinutes: 60,
      taskId: { _id: "ts60", title: "Skipped Review" },
    };

    const html15 = renderToStaticMarkup(
      <ScheduleBlockItem
        block={block15}
        onStartFocus={vi.fn()}
        onUpdateBlock={vi.fn()}
        onDeleteBlock={vi.fn()}
        onEditBlock={vi.fn()}
      />
    );
    // Exact 15m grid height (15 / 1080 * 100%) avoids overflowing adjacent 15m slots
    expect(html15).toContain(`height:${(15 / TOTAL_MINUTES) * 100}%`);
    expect(html15).toContain('data-testid="resize-bottom-handle"');
    // Touch-visible controls + Reschedule trigger present
    expect(html15).toContain("opacity-100 [@media(hover:hover)]:opacity-0");
    expect(html15).toContain('aria-label="Reschedule block"');

    const htmlSkip30 = renderToStaticMarkup(
      <ScheduleBlockItem
        block={skippedCompact}
        onStartFocus={vi.fn()}
        onUpdateBlock={vi.fn()}
        onDeleteBlock={vi.fn()}
      />
    );
    expect(htmlSkip30).toContain('data-status="skipped"');
    expect(htmlSkip30).toContain('data-testid="block-status-skipped"');
    expect(htmlSkip30).toContain("Skipped");
    expect(htmlSkip30).toContain("line-through");
    expect(htmlSkip30).toContain("border-dashed");
    expect(htmlSkip30).toContain("bg-card");

    const htmlSkip60 = renderToStaticMarkup(
      <ScheduleBlockItem
        block={skippedLong}
        onStartFocus={vi.fn()}
        onUpdateBlock={vi.fn()}
        onDeleteBlock={vi.fn()}
      />
    );
    expect(htmlSkip60).toContain('data-testid="block-status-skipped"');
    expect(htmlSkip60).toContain("Skipped");
  });

  it("renders tablet switcher at lg:hidden, explicit Timeline error/retry state on load failure, and partial routine warnings", async () => {
    const { default: TimelineView } = await import("../components/TimelineView.jsx");
    const { usePlannerStore } = await import("../../../stores/plannerStore.js");
    usePlannerStore.getState().reset();
    usePlannerStore.getState().setSelectedDate("2026-12-16");

    // 1. Primary schedule block API fails -> explicit error UI with Retry (not "Nothing scheduled yet")
    mockScheduleService.getScheduleBlocks.mockRejectedValueOnce(new Error("Service unavailable"));
    const props = { tasks: [], goals: [], onOpenCreateTask: vi.fn(), onCreateTask: vi.fn() };

    let tree = runner.renderComponent("tl-err", TimelineView, props);
    await flushMicrotasks();
    tree = runner.renderComponent("tl-err", TimelineView, props);

    const switcher = findAllElements(
      tree,
      (el) => el.props?.["data-testid"] === "timeline-view-switcher"
    )[0];
    expect(switcher.props.className).toContain("lg:hidden");

    const errBox = findAllElements(
      tree,
      (el) => el.props?.["data-testid"] === "timeline-error-state"
    )[0];
    expect(errBox).toBeTruthy();
    expect(getElementText(errBox)).toContain("Service unavailable");
    expect(getElementText(tree)).not.toContain("Nothing scheduled yet");

    // Retry succeeds with partial routine failure -> TimelineGrid renders + routines warning shown
    mockScheduleService.getScheduleBlocks.mockResolvedValueOnce([]);
    mockRoutineService.getOccurrencesByDate.mockRejectedValueOnce(
      new Error("Routines endpoint down")
    );
    const retryBtn = findAllElements(
      errBox,
      (el) => typeof el.props?.onClick === "function" && getElementText(el).includes("Retry")
    )[0];
    retryBtn.props.onClick();
    await flushMicrotasks();
    tree = runner.renderComponent("tl-err", TimelineView, props);

    const routineWarn = findAllElements(
      tree,
      (el) => el.props?.["data-testid"] === "timeline-routines-warning"
    )[0];
    expect(routineWarn).toBeTruthy();
    expect(getElementText(routineWarn)).toContain("Routines endpoint down");
    const recoveredGrid = findAllElements(
      tree,
      (el) => typeof el.props?.onEmptySlotClick === "function"
    )[0];
    expect(recoveredGrid).toBeTruthy();
    expect(
      findAllElements(tree, (el) => el.props?.["data-testid"] === "timeline-error-state")
    ).toHaveLength(0);
  });

  it("enforces semantic theme tokens and reduced-motion guards across all Timeline source files", () => {
    const timelineFiles = [
      "features/planner/hooks/useTimelineData.js",
      "features/planner/components/TimelineView.jsx",
      "features/planner/components/TimelineHeader.jsx",
      "features/planner/components/TimelineGrid.jsx",
      "features/planner/components/ScheduleBlockItem.jsx",
      "features/planner/components/UnscheduledTasks.jsx",
    ];
    for (const rel of timelineFiles) {
      const content = fs.readFileSync(path.join(FRONTEND_SRC, rel), "utf8");
      expect(content).not.toMatch(
        /\b(?:text|bg|border|ring)-(?:emerald|amber|red|blue|sky|violet|indigo)-\d{2,3}\b/
      );
      expect(content).not.toMatch(/var\([^)]*,\s*#[0-9a-fA-F]{3,8}\s*\)/);
      expect(content).not.toMatch(/(?<!motion-safe:)animate-(ping|pulse|spin|bounce|in)\b/);
    }
  });
});
