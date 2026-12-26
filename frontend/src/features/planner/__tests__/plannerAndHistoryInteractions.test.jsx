import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

function createHookRunner() {
  const nodes = new Map();
  const dirtyIds = new Set();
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

  return {
    dirtyIds,
    renderComponent(id, Comp, props = {}) {
      const target = Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
      const node = ensure(id);
      dirtyIds.delete(id);
      node.stateIdx = 0;
      node.refIdx = 0;
      node.memoIdx = 0;
      node.callbackIdx = 0;
      node.effectIdx = 0;
      node.renders += 1;

      const prev = activeId;
      activeId = id;
      try {
        node.lastOut = target(props);
      } finally {
        activeId = prev;
      }
      return node.lastOut;
    },
    flushEffects() {
      for (const node of Array.from(nodes.values())) {
        const prev = activeId;
        activeId = node.id;
        try {
          for (const eff of node.effects) {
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
    renderAndFlush(id, Comp, props = {}) {
      let out = this.renderComponent(id, Comp, props);
      this.flushEffects();
      let guard = 0;
      while (dirtyIds.has(id) && guard++ < 15) {
        out = this.renderComponent(id, Comp, props);
        this.flushEffects();
      }
      return out;
    },
    unmountAll() {
      for (const node of nodes.values()) {
        for (const eff of node.effects) {
          if (typeof eff?.cleanup === "function") eff.cleanup();
        }
      }
      nodes.clear();
      dirtyIds.clear();
    },
    useState(initial) {
      const id = activeId;
      const node = ensure(id);
      const idx = node.stateIdx++;
      if (!(idx in node.states)) {
        node.states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (updater) => {
        const prev = node.states[idx];
        const next = typeof updater === "function" ? updater(prev) : updater;
        if (!Object.is(prev, next)) {
          node.states[idx] = next;
          dirtyIds.add(id);
        }
      };
      return [node.states[idx], setState];
    },
    useRef(initial) {
      const node = ensure(activeId);
      const idx = node.refIdx++;
      if (!(idx in node.refs)) node.refs[idx] = { current: initial };
      return node.refs[idx];
    },
    useMemo(fn, deps) {
      const node = ensure(activeId);
      const idx = node.memoIdx++;
      const prev = node.memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        node.memos[idx] = { value: fn(), deps };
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
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      node.effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
  };
}

const runnerHolder = vi.hoisted(() => ({ current: null }));
const mockScheduleService = vi.hoisted(() => ({
  getScheduleBlocks: vi.fn(),
  createScheduleBlock: vi.fn(),
  updateScheduleBlock: vi.fn(),
  deleteScheduleBlock: vi.fn(),
  getCapacityAlert: vi.fn(),
  dismissCapacityAlert: vi.fn(),
  snoozeCapacityAlert: vi.fn(),
}));
const mockRoutineService = vi.hoisted(() => ({
  getOccurrencesByDate: vi.fn(),
  getRoutines: vi.fn(),
}));
const mockSessionService = vi.hoisted(() => ({
  getHistory: vi.fn(),
}));
const mockOccurrenceService = vi.hoisted(() => ({
  getOccurrences: vi.fn(),
}));
const mockStreakService = vi.hoisted(() => ({
  fetchMonthly: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const r = () => runnerHolder.current;
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => r() ? r().useState(i) : actual.useState(i),
      useRef: (i) => r() ? r().useRef(i) : actual.useRef(i),
      useMemo: (fn, d) => r() ? r().useMemo(fn, d) : actual.useMemo(fn, d),
      useCallback: (fn, d) => r() ? r().useCallback(fn, d) : actual.useCallback(fn, d),
      useEffect: (fn, d) => r() ? r().useEffect(fn, d) : actual.useEffect(fn, d),
      useContext: () => ({ user: { id: "user-1" } }),
      useSyncExternalStore: (sub, getSnap) =>
        r() ? getSnap() : actual.useSyncExternalStore(sub, getSnap),
      useDebugValue: () => {},
    },
    useState: (i) => r() ? r().useState(i) : actual.useState(i),
    useRef: (i) => r() ? r().useRef(i) : actual.useRef(i),
    useMemo: (fn, d) => r() ? r().useMemo(fn, d) : actual.useMemo(fn, d),
    useCallback: (fn, d) => r() ? r().useCallback(fn, d) : actual.useCallback(fn, d),
    useEffect: (fn, d) => r() ? r().useEffect(fn, d) : actual.useEffect(fn, d),
    useContext: () => ({ user: { id: "user-1" } }),
    useSyncExternalStore: (sub, getSnap) =>
      r() ? getSnap() : actual.useSyncExternalStore(sub, getSnap),
    useDebugValue: () => {},
  };
});

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));
vi.mock("@contexts/AuthContext", () => {
  const Ctx = React.createContext({ user: { id: "user-1" } });
  return { AuthContext: Ctx, useAuth: () => ({ user: { id: "user-1" } }) };
});
vi.mock("../../../../contexts/AuthContext.jsx", () => {
  const Ctx = React.createContext({ user: { id: "user-1" } });
  return { AuthContext: Ctx, useAuth: () => ({ user: { id: "user-1" } }) };
});
vi.mock("../../../../services/scheduleService.js", () => ({ default: mockScheduleService }));
vi.mock("../../../../services/routineService.js", () => ({ default: mockRoutineService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../../../../services/taskOccurrenceService.js", () => ({ default: mockOccurrenceService }));
vi.mock("../../../../services/streakService.js", () => ({ default: mockStreakService }));
vi.mock("react-hot-toast", () => ({ default: { success: vi.fn(), error: vi.fn() } }));
vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    create: (initializer) => {
      const api = actual.createStore(initializer);
      const useBoundStore = (selector) => (selector ? selector(api.getState()) : api.getState());
      return Object.assign(useBoundStore, api);
    },
  };
});
vi.mock("@/components/ui/dialog.jsx", () => ({
  Dialog: ({ open, onOpenChange, children }) => ({
    type: "MockDialog",
    props: { open, onOpenChange, children },
  }),
  DialogContent: ({ children }) => ({ type: "MockDialogContent", props: { children } }),
  DialogDescription: ({ children }) => ({ type: "MockDialogDescription", props: { children } }),
  DialogFooter: ({ children }) => ({ type: "MockDialogFooter", props: { children } }),
  DialogHeader: ({ children }) => ({ type: "MockDialogHeader", props: { children } }),
  DialogTitle: ({ children }) => ({ type: "MockDialogTitle", props: { children } }),
}));
vi.mock("@/components/ui/select.jsx", () => ({
  Select: function Select({ value, onValueChange, children }) {
    return React.createElement("div", { "data-slot": "select", value, onValueChange }, children);
  },
  SelectTrigger: function SelectTrigger({ children, "aria-label": ariaLabel }) {
    return React.createElement("button", { type: "button", "aria-label": ariaLabel }, children);
  },
  SelectValue: function SelectValue({ children }) {
    return React.createElement("span", { "data-slot": "select-value" }, children);
  },
  SelectContent: function SelectContent({ children }) {
    return React.createElement("div", { "data-slot": "select-content" }, children);
  },
  SelectItem: function SelectItem({ children, value }) {
    return React.createElement("div", { "data-value": value }, children);
  },
}));

function collectNodes(node, predicate, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node)) {
    for (const item of node) collectNodes(item, predicate, acc);
    return acc;
  }
  if (predicate(node)) acc.push(node);
  if (node.props?.children) collectNodes(node.props.children, predicate, acc);
  return acc;
}

describe("Batch 3.2 — Planner and History UX Improvements", () => {
  beforeEach(() => {
    runnerHolder.current = createHookRunner();
    if (typeof globalThis.window === "undefined") {
      globalThis.window = {
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }
    mockScheduleService.getScheduleBlocks.mockResolvedValue([]);
    mockScheduleService.createScheduleBlock.mockResolvedValue({
      _id: "blk-new",
      startTime: new Date(2026, 11, 16, 10, 0, 0, 0).toISOString(),
      endTime: new Date(2026, 11, 16, 11, 0, 0, 0).toISOString(),
      durationMinutes: 60,
    });
    mockScheduleService.getCapacityAlert.mockResolvedValue(null);
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
    mockRoutineService.getRoutines.mockResolvedValue([]);
    mockStreakService.fetchMonthly.mockResolvedValue([]);
    mockOccurrenceService.getOccurrences.mockResolvedValue({ occurrences: [] });
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [],
      pagination: { page: 1, limit: 5, total: 0, totalPages: 1 },
    });
  });

  afterEach(() => {
    runnerHolder.current?.unmountAll();
    vi.clearAllMocks();
  });

  it("1-6. empty timeline slot opens scheduling popover, prefills time, supports existing & new task creation, enforces boundaries/overlap, and never mutates on cancel/close", async () => {
    const {
      default: TimelineView,
      validateSlotSelection,
    } = await import("../components/TimelineView.jsx");
    const { usePlannerStore } = await import("../../../stores/plannerStore.js");
    usePlannerStore.getState().reset();
    usePlannerStore.getState().setSelectedDate("2026-12-16");

    // Existing overlapping block from 14:00 - 15:00
    mockScheduleService.getScheduleBlocks.mockResolvedValue([
      {
        _id: "blk-1400",
        taskId: { _id: "t-scheduled", title: "Already Scheduled" },
        startTime: new Date(2026, 11, 16, 14, 0, 0, 0).toISOString(),
        endTime: new Date(2026, 11, 16, 15, 0, 0, 0).toISOString(),
        durationMinutes: 60,
      },
    ]);

    // Validation checks: overlap & midnight boundary
    expect(
      validateSlotSelection({
        selectedDate: "2026-12-16",
        timeInput: "23:30",
        durationMinutes: 60,
        blocks: [],
      })
    ).toMatchObject({ valid: false, reason: "boundary" });

    expect(
      validateSlotSelection({
        selectedDate: "2026-12-16",
        timeInput: "14:30",
        durationMinutes: 60,
        blocks: [
          {
            startTime: new Date(2026, 11, 16, 14, 0, 0, 0).toISOString(),
            endTime: new Date(2026, 11, 16, 15, 0, 0, 0).toISOString(),
          },
        ],
      })
    ).toMatchObject({ valid: false, reason: "overlap" });

    const onCreateTask = vi.fn().mockResolvedValue({
      ok: true,
      task: { _id: "t-created-inline", title: "Write Release Notes" },
    });

    const props = {
      tasks: [
        { _id: "t-done", title: "Done Task", status: "completed" },
        { _id: "t-scheduled", title: "Already Scheduled", status: "todo" },
        { _id: "t-open-1", title: "First Open Task", status: "todo" },
        { _id: "t-open-2", title: "Second Open Task", status: "todo" },
      ],
      goals: [],
      onOpenCreateTask: vi.fn(),
      onCreateTask,
    };

    const r = runnerHolder.current;
    let tree = r.renderAndFlush("TimelineView", TimelineView, props);
    for (let i = 0; i < 6; i++) await Promise.resolve();
    tree = r.renderAndFlush("TimelineView", TimelineView, props);

    const grid = collectNodes(tree, (n) => typeof n.props?.onEmptySlotClick === "function")[0];
    // 1. Clicking empty slot 10:15 (615 mins) opens dialog WITHOUT calling createScheduleBlock
    grid.props.onEmptySlotClick(615);
    tree = r.renderAndFlush("TimelineView", TimelineView, props);
    expect(mockScheduleService.createScheduleBlock).not.toHaveBeenCalled();

    const isDialog = (n) => n.props && "open" in n.props && typeof n.props.onOpenChange === "function";
    let dialog = collectNodes(tree, isDialog)[0];
    expect(dialog.props.open).toBe(true);

    // 2. Time prefilled to 10:15, completed/already-scheduled tasks excluded
    const timeInput = collectNodes(dialog, (n) => n.props?.["aria-label"] === "Schedule start time")[0];
    expect(timeInput.props.value).toBe("10:15");
    const items = collectNodes(dialog, (n) => typeof n.props?.value === "string" && n.type?.name === "SelectItem");
    const itemValues = items.map((i) => i.props.value);
    expect(itemValues).toContain("t-open-1");
    expect(itemValues).toContain("t-open-2");
    expect(itemValues).not.toContain("t-done");
    expect(itemValues).not.toContain("t-scheduled");

    // 6. Cancel / close dialog -> zero mutations
    const cancelBtn = collectNodes(
      dialog,
      (n) => typeof n.props?.onClick === "function" && JSON.stringify(n.props?.children) === '"Cancel"'
    )[0];
    cancelBtn.props.onClick();
    tree = r.renderAndFlush("TimelineView", TimelineView, props);
    dialog = collectNodes(tree, isDialog)[0];
    expect(dialog.props.open).toBe(false);
    expect(mockScheduleService.createScheduleBlock).not.toHaveBeenCalled();
    expect(onCreateTask).not.toHaveBeenCalled();

    // 3. Re-open slot at 11:00, select Second Open Task, confirm -> creates block once
    grid.props.onEmptySlotClick(660);
    tree = r.renderAndFlush("TimelineView", TimelineView, props);
    dialog = collectNodes(tree, isDialog)[0];
    const itemSelect = collectNodes(
      dialog,
      (n) =>
        typeof n.props?.onValueChange === "function" &&
        collectNodes(n, (c) => c.props?.value === "t-open-2").length > 0
    )[0];
    itemSelect.props.onValueChange("t-open-2");
    tree = r.renderAndFlush("TimelineView", TimelineView, props);
    let form = collectNodes(tree, (n) => n.type === "form")[0];
    await form.props.onSubmit({ preventDefault: vi.fn() });
    expect(mockScheduleService.createScheduleBlock).toHaveBeenCalledTimes(1);
    expect(mockScheduleService.createScheduleBlock).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "t-open-2", date: "2026-12-16" })
    );

    // 4. Open slot at 16:00, switch to "New Task", enter title, confirm -> creates task AND block
    mockScheduleService.createScheduleBlock.mockClear();
    grid.props.onEmptySlotClick(960);
    tree = r.renderAndFlush("TimelineView", TimelineView, props);
    dialog = collectNodes(tree, isDialog)[0];
    const newTaskTab = collectNodes(
      dialog,
      (n) => typeof n.props?.onClick === "function" && JSON.stringify(n.props?.children).includes("New Task")
    )[0];
    newTaskTab.props.onClick();
    tree = r.renderAndFlush("TimelineView", TimelineView, props);
    dialog = collectNodes(tree, isDialog)[0];
    const titleInput = collectNodes(dialog, (n) => n.props?.["aria-label"] === "New task title")[0];
    titleInput.props.onChange({ target: { value: "Write Release Notes" } });
    tree = r.renderAndFlush("TimelineView", TimelineView, props);
    form = collectNodes(tree, (n) => n.type === "form")[0];
    await form.props.onSubmit({ preventDefault: vi.fn() });
    expect(onCreateTask).toHaveBeenCalledWith({
      title: "Write Release Notes",
      priority: "medium",
      plannedDate: "2026-12-16",
    });
    expect(mockScheduleService.createScheduleBlock).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "t-created-inline", date: "2026-12-16" })
    );
  });

  it("7-10. keeps History filters visible on zero results, supports Reset, synchronizes month/day navigation, and keeps Month Overview independent of paginated day data", async () => {
    const {
      HistoryView,
      resolveSelectedDateForMonthChange,
      computeMonthOverview,
    } = await import("../../history/HistoryView.jsx");
    const { clearMonthlyHistoryCache } = await import("../../history/hooks/useMonthlyHistory.js");
    const { clearDayHistoryCache } = await import("../../history/hooks/useDayHistory.js");
    clearMonthlyHistoryCache();
    clearDayHistoryCache();

    // 9. Unit sync helper across month boundaries & today month return
    expect(
      resolveSelectedDateForMonthChange({
        currentYear: 2026,
        currentMonth: 12,
        delta: -1,
        todayDate: "2026-12-16",
      })
    ).toEqual({ year: 2026, month: 11, selectedDate: "2026-11-01" });

    expect(
      resolveSelectedDateForMonthChange({
        currentYear: 2026,
        currentMonth: 11,
        delta: 1,
        todayDate: "2026-12-16",
      })
    ).toEqual({ year: 2026, month: 12, selectedDate: "2026-12-16" });

    // 10. Month overview strictly derives from statsMap regardless of day page/filter
    const map = new Map([
      ["2026-12-05", { focusMinutes: 90, tasksCompleted: 3, sessions: 4 }],
      ["2026-12-10", { focusMinutes: 45, tasksCompleted: 1, sessions: 2 }],
    ]);
    expect(computeMonthOverview(map)).toEqual({
      focusStr: "2h 15m",
      totalCompletedTasks: 4,
      totalSessions: 6,
      activeDaysCount: 2,
    });

    // Component flow: day with sessions initially, then filtering to 'abandoned' returns 0 sessions
    mockStreakService.fetchMonthly.mockResolvedValue([
      { productDate: "2026-12-16", focusMinutes: 120, tasksCompleted: 2, sessions: 6 },
      { productDate: "2026-12-10", focusMinutes: 60, tasksCompleted: 1, sessions: 2 },
    ]);
    mockOccurrenceService.getOccurrences.mockResolvedValue({ occurrences: [] });
    mockSessionService.getHistory.mockImplementation(async (params) => {
      if (params?.completionType === "abandoned") {
        return { sessions: [], pagination: { page: 1, limit: 5, total: 0, totalPages: 1 } };
      }
      return {
        sessions: [{ _id: "s1", title: "Session 1", duration: 1500, completionType: "completed" }],
        pagination: { page: 1, limit: 5, total: 6, totalPages: 2, hasNextPage: true },
      };
    });

    const r = runnerHolder.current;
    let tree = r.renderAndFlush("HistoryView", HistoryView);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    // Filter is rendered initially
    let filterNode = collectNodes(
      tree,
      (n) => n.type?.name === "HistoryFilters" || typeof n.props?.onCompletionTypeChange === "function"
    )[0];
    expect(filterNode).toBeTruthy();

    // Switch filter to 'abandoned' (returns 0 sessions AND occurrences is [])
    filterNode.props.onCompletionTypeChange("abandoned");
    tree = r.renderAndFlush("HistoryView", HistoryView);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    // HistoryFilters MUST remain visible, empty filtered state offers Reset, and Month Overview stays 3h 0m / 8 sessions!
    filterNode = collectNodes(
      tree,
      (n) => n.type?.name === "HistoryFilters" || typeof n.props?.onCompletionTypeChange === "function"
    )[0];
    expect(filterNode).toBeTruthy();
    expect(filterNode.props.completionType).toBe("abandoned");

    const htmlTree = JSON.stringify(tree);
    expect(htmlTree).toContain("3h 0m");
    expect(htmlTree).toContain('"children":8');

    // Reset filter restores sessions without changing selected date
    filterNode.props.onResetFilters();
    tree = r.renderAndFlush("HistoryView", HistoryView);
    await Promise.resolve();
    await Promise.resolve();
    tree = r.renderAndFlush("HistoryView", HistoryView);
    filterNode = collectNodes(
      tree,
      (n) => n.type?.name === "HistoryFilters" || typeof n.props?.onCompletionTypeChange === "function"
    )[0];
    expect(filterNode.props.completionType).toBe("all");
  });

  it("11. preserves Planner search, filter, and scroll positions in plannerStore across tab switches", async () => {
    const { usePlannerStore } = await import("../../../stores/plannerStore.js");
    const store = usePlannerStore.getState();
    store.reset();

    // Simulate user interacting across multiple Planner tabs
    store.setTodaySearch("architecture");
    store.setTaskFilter("active");
    store.setTasksGoalFilter("goal-1");
    store.setTasksPriorityFilter("high");
    store.setTasksSearch("cache");
    store.setRoutinesFilter("paused");
    store.setRoutinesSearch("morning");
    store.setNotesSearch("design");
    store.setNotesFilterMode("pinned");
    store.setTabScrollPosition("tasks", 420);
    store.setActiveTab("timeline");
    store.setActiveTab("tasks");

    const afterSwitch = usePlannerStore.getState();
    expect(afterSwitch.todaySearch).toBe("architecture");
    expect(afterSwitch.taskFilter).toBe("active");
    expect(afterSwitch.tasksGoalFilter).toBe("goal-1");
    expect(afterSwitch.tasksPriorityFilter).toBe("high");
    expect(afterSwitch.tasksSearch).toBe("cache");
    expect(afterSwitch.routinesFilter).toBe("paused");
    expect(afterSwitch.routinesSearch).toBe("morning");
    expect(afterSwitch.notesSearch).toBe("design");
    expect(afterSwitch.notesFilterMode).toBe("pinned");
    expect(afterSwitch.tabScrollPositions.tasks).toBe(420);

    // NotesView and TodayPlanView honor controlled filter/search props cleanly
    const { default: NotesView } = await import("../components/NotesView.jsx");
    const { default: TodayPlanView } = await import("../components/TodayPlanView.jsx");
    const r = runnerHolder.current;

    const notesTree = r.renderComponent("NotesView-controlled", NotesView, {
      notes: [
        { _id: "n1", title: "Design Spec", content: "<p>Architecture</p>", pinned: true },
        { _id: "n2", title: "Groceries", content: "<p>Milk</p>", pinned: false },
      ],
      goals: [],
      tasks: [],
      selectedNoteId: null,
      onSelectNote: vi.fn(),
      onUpdateNote: vi.fn(),
      onDeleteNote: vi.fn(),
      onOpenCreateNote: vi.fn(),
      searchQuery: afterSwitch.notesSearch,
      onSearchChange: afterSwitch.setNotesSearch,
      filterMode: afterSwitch.notesFilterMode,
      onFilterModeChange: afterSwitch.setNotesFilterMode,
    });
    expect(JSON.stringify(notesTree)).toContain("Design Spec");
    expect(JSON.stringify(notesTree)).not.toContain("Groceries");

    const todayTree = r.renderComponent("TodayPlanView-controlled", TodayPlanView, {
      tasks: [
        { _id: "t1", title: "Architecture Audit", status: "todo", isPlannedToday: false },
        { _id: "t2", title: "Unrelated Item", status: "todo", isPlannedToday: false },
      ],
      goals: [],
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onAddToToday: vi.fn(),
      onRemoveFromToday: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
      onOpenCreateTask: vi.fn(),
      unplannedSearch: afterSwitch.todaySearch,
      onUnplannedSearchChange: afterSwitch.setTodaySearch,
    });
    expect(JSON.stringify(todayTree)).toContain("Architecture Audit");
    expect(JSON.stringify(todayTree)).not.toContain("Unrelated Item");

    // HistoryFilters Reset markup renders cleanly
    const { HistoryFilters } = await import("../../history/components/HistoryFilters.jsx");
    const filtersHtml = renderToStaticMarkup(
      <HistoryFilters completionType="abandoned" onCompletionTypeChange={vi.fn()} />
    );
    expect(filtersHtml).toContain("Reset");
  });
});
