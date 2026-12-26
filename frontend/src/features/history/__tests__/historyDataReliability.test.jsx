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
const mockAuthUser = vi.hoisted(() => ({ user: { id: "user-1" } }));
const mockStreakService = vi.hoisted(() => ({
  fetchMonthly: vi.fn(),
}));
const mockOccurrenceService = vi.hoisted(() => ({
  getOccurrences: vi.fn(),
}));
const mockRoutineService = vi.hoisted(() => ({
  getOccurrencesByDate: vi.fn(),
}));
const mockSessionService = vi.hoisted(() => ({
  getHistory: vi.fn(),
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const r = () => runnerHolder.current;
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => (r() ? r().useState(i) : actual.useState(i)),
      useRef: (i) => (r() ? r().useRef(i) : actual.useRef(i)),
      useMemo: (fn, d) => (r() ? r().useMemo(fn, d) : actual.useMemo(fn, d)),
      useCallback: (fn, d) => (r() ? r().useCallback(fn, d) : actual.useCallback(fn, d)),
      useEffect: (fn, d) => (r() ? r().useEffect(fn, d) : actual.useEffect(fn, d)),
      useContext: () => mockAuthUser,
      useSyncExternalStore: (sub, getSnap) =>
        r() ? getSnap() : actual.useSyncExternalStore(sub, getSnap),
      useDebugValue: () => {},
    },
    useState: (i) => (r() ? r().useState(i) : actual.useState(i)),
    useRef: (i) => (r() ? r().useRef(i) : actual.useRef(i)),
    useMemo: (fn, d) => (r() ? r().useMemo(fn, d) : actual.useMemo(fn, d)),
    useCallback: (fn, d) => (r() ? r().useCallback(fn, d) : actual.useCallback(fn, d)),
    useEffect: (fn, d) => (r() ? r().useEffect(fn, d) : actual.useEffect(fn, d)),
    useContext: () => mockAuthUser,
    useSyncExternalStore: (sub, getSnap) =>
      r() ? getSnap() : actual.useSyncExternalStore(sub, getSnap),
    useDebugValue: () => {},
  };
});

vi.mock("@contexts/AuthContext", () => {
  const Ctx = React.createContext(mockAuthUser);
  return { AuthContext: Ctx, useAuth: () => mockAuthUser };
});
vi.mock("../../../../contexts/AuthContext.jsx", () => {
  const Ctx = React.createContext(mockAuthUser);
  return { AuthContext: Ctx, useAuth: () => mockAuthUser };
});
vi.mock("../../../../services/streakService.js", () => ({ default: mockStreakService }));
vi.mock("../../../../services/taskOccurrenceService.js", () => ({ default: mockOccurrenceService }));
vi.mock("../../../../services/routineService.js", () => ({ default: mockRoutineService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));

function installMockWindow() {
  const listeners = new Map();
  globalThis.window = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const set = listeners.get(evt?.type);
      if (set) {
        for (const fn of Array.from(set)) fn(evt);
      }
      return true;
    },
  };
  return listeners;
}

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

function expandElement(node, runner, path = "root") {
  if (node === null || node === undefined || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    return node.map((item, idx) => expandElement(item, runner, `${path}.${idx}`));
  }
  const current = node;
  const targetType =
    typeof current.type === "function"
      ? current.type
      : typeof current.type?.type === "function"
      ? current.type.type
      : current.type;
  const historyComponents = new Set([
    "HistoryHeader",
    "MonthlyCalendar",
    "DayCell",
    "SelectedDaySummary",
    "TaskOccurrenceList",
    "SessionHistoryList",
    "SessionExpandedDetail",
    "HistoryFilters",
    "EmptyState",
  ]);
  if (typeof targetType === "function") {
    const rawName = targetType.displayName || targetType.name || "";
    const compName = rawName.replace(/\d+$/, "");
    if (historyComponents.has(compName)) {
      const rendered = runner.renderComponent(`${path}:${compName}`, targetType, current.props || {});
      return expandElement(rendered, runner, `${path}:${compName}`);
    }
  }
  if (current.props?.children) {
    return {
      ...current,
      props: {
        ...current.props,
        children: expandElement(current.props.children, runner, `${path}.c`),
      },
    };
  }
  return current;
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

describe("Batch H1 — History Data Integrity, Partial States & Contract Alignment", () => {
  beforeEach(async () => {
    installMockWindow();
    runnerHolder.current = createHookRunner();
    mockAuthUser.user = { id: "user-1" };

    const { clearMonthlyHistoryCache } = await import("../hooks/useMonthlyHistory.js");
    const { clearDayHistoryCache } = await import("../hooks/useDayHistory.js");
    clearMonthlyHistoryCache();
    clearDayHistoryCache();

    const { getTodayProductDate } = await import("../utils/dateUtils.js");
    const today = getTodayProductDate();

    mockStreakService.fetchMonthly.mockResolvedValue([
      { productDate: today, focusMinutes: 120, tasksCompleted: 2, sessions: 3 },
    ]);
    mockOccurrenceService.getOccurrences.mockResolvedValue({
      occurrences: [
        {
          _id: "occ-1",
          status: "completed",
          taskSnapshot: { title: "Review PR", priority: "high", estimatedMinutes: 25 },
        },
      ],
    });
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [
        {
          _id: "sess-1",
          duration: 1500,
          completionType: "completed",
          scheduleSnapshot: { scheduleBlockId: "blk-1", taskTitle: "Deep Work" },
        },
      ],
      pagination: { page: 1, limit: 15, total: 20, totalPages: 2, hasNextPage: true },
    });
  });

  afterEach(() => {
    runnerHolder.current?.unmountAll();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("1-2. session pagination and completionType filters never refetch task occurrences", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const r = runnerHolder.current;

    let tree = r.renderAndFlush("HistoryView", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    expect(mockOccurrenceService.getOccurrences).toHaveBeenCalledTimes(1);
    expect(mockSessionService.getHistory).toHaveBeenCalledTimes(1);

    // Change page -> sessions refetch, occurrences DO NOT refetch
    const sessionList = collectNodes(
      tree,
      (n) => typeof n.props?.onPageChange === "function"
    )[0];
    sessionList.props.onPageChange(2);
    r.renderAndFlush("HistoryView", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    expect(mockSessionService.getHistory).toHaveBeenCalledTimes(2);
    expect(mockOccurrenceService.getOccurrences).toHaveBeenCalledTimes(1);

    // Change completion filter -> sessions refetch, occurrences DO NOT refetch
    const filterNode = collectNodes(
      tree,
      (n) => typeof n.props?.onCompletionTypeChange === "function"
    )[0];
    filterNode.props.onCompletionTypeChange("completed");
    r.renderAndFlush("HistoryView", HistoryView);
    await flushMicrotasks();
    r.renderAndFlush("HistoryView", HistoryView);

    expect(mockSessionService.getHistory).toHaveBeenCalledTimes(3);
    expect(mockOccurrenceService.getOccurrences).toHaveBeenCalledTimes(1);
  });

  it("3-6. isolates occurrence and session failures, keeps filters visible, offers independent Retry, and never renders Neutral Day on error", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const r = runnerHolder.current;

    // 3. Occurrences fail while sessions succeed
    mockOccurrenceService.getOccurrences.mockRejectedValueOnce(new Error("Occ service down"));
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [
        {
          _id: "sess-ok",
          duration: 1500,
          completionType: "completed",
          title: "Still Visible Session",
        },
      ],
      pagination: { page: 1, limit: 15, total: 1, totalPages: 1 },
    });

    let tree = r.renderAndFlush("HistoryView", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    const expandedOccErr = expandElement(tree, r, "occErr");
    const serializedOccErr = JSON.stringify(expandedOccErr);
    expect(serializedOccErr).toContain("occurrences-error-state");
    expect(serializedOccErr).toContain("Still Visible Session");
    expect(serializedOccErr).not.toContain("Neutral Day");

    // Clicking occurrence Retry reloads ONLY occurrences, not sessions
    mockOccurrenceService.getOccurrences.mockResolvedValueOnce({ occurrences: [] });
    const occRetryBtn = collectNodes(
      expandedOccErr,
      (n) =>
        typeof n.props?.onClick === "function" &&
        JSON.stringify(n.props?.children || "").includes("Retry")
    )[0];
    expect(occRetryBtn).toBeTruthy();
    const callsBeforeOccRetry = mockSessionService.getHistory.mock.calls.length;
    occRetryBtn.props.onClick();
    await flushMicrotasks();
    r.renderAndFlush("HistoryView", HistoryView);
    expect(mockOccurrenceService.getOccurrences).toHaveBeenCalledTimes(2);
    expect(mockSessionService.getHistory).toHaveBeenCalledTimes(callsBeforeOccRetry);

    // 4. Reset runner for sessions failing while occurrences succeed
    runnerHolder.current.unmountAll();
    const { clearDayHistoryCache } = await import("../hooks/useDayHistory.js");
    clearDayHistoryCache();
    mockOccurrenceService.getOccurrences.mockResolvedValue({
      occurrences: [
        { _id: "occ-visible", status: "planned", taskSnapshot: { title: "Planned Task Ok" } },
      ],
    });
    mockSessionService.getHistory.mockRejectedValueOnce(new Error("Sessions timeout"));

    tree = r.renderAndFlush("HistoryView-sessErr", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-sessErr", HistoryView);

    const expandedSessErr = expandElement(tree, r, "sessErr");
    const serializedSessErr = JSON.stringify(expandedSessErr);
    expect(serializedSessErr).toContain("sessions-error-state");
    expect(serializedSessErr).toContain("Planned Task Ok");
    expect(serializedSessErr).not.toContain("Neutral Day");
    // HistoryFilters remains visible during session error
    const filterVisible = collectNodes(
      tree,
      (n) => typeof n.props?.onCompletionTypeChange === "function"
    );
    expect(filterVisible.length).toBe(1);

    // Clicking session Retry reloads ONLY sessions
    mockSessionService.getHistory.mockResolvedValueOnce({
      sessions: [],
      pagination: { page: 1, limit: 15, total: 0, totalPages: 1 },
    });
    const occCallsBeforeSessRetry = mockOccurrenceService.getOccurrences.mock.calls.length;
    const sessCallsBeforeRetry = mockSessionService.getHistory.mock.calls.length;
    const sessRetryBtn = collectNodes(
      expandedSessErr,
      (n) =>
        typeof n.props?.onClick === "function" &&
        JSON.stringify(n.props?.children || "").includes("Retry")
    )[0];
    sessRetryBtn.props.onClick();
    await flushMicrotasks();
    expect(mockSessionService.getHistory).toHaveBeenCalledTimes(sessCallsBeforeRetry + 1);
    expect(mockOccurrenceService.getOccurrences).toHaveBeenCalledTimes(occCallsBeforeSessRetry);

    // 6. Both day endpoints fail -> neither renders Neutral Day
    runnerHolder.current.unmountAll();
    clearDayHistoryCache();
    mockOccurrenceService.getOccurrences.mockRejectedValueOnce(new Error("Occ fail"));
    mockSessionService.getHistory.mockRejectedValueOnce(new Error("Sess fail"));
    tree = r.renderAndFlush("HistoryView-bothErr", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-bothErr", HistoryView);
    const expandedBothErr = JSON.stringify(expandElement(tree, r, "bothErr"));
    expect(expandedBothErr).toContain("occurrences-error-state");
    expect(expandedBothErr).toContain("sessions-error-state");
    expect(expandedBothErr).not.toContain("Neutral Day");
  });

  it("7. background refresh failure preserves previously loaded valid data and shows refresh error banners", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const r = runnerHolder.current;

    let tree = r.renderAndFlush("HistoryView", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    // Verify valid initial data loaded
    let expanded = JSON.stringify(expandElement(tree, r, "initial"));
    expect(expanded).toContain("Review PR");
    expect(expanded).toContain("Deep Work");
    expect(expanded).toContain("2h 0m");

    // Force refresh to fail on all three endpoints
    mockStreakService.fetchMonthly.mockRejectedValueOnce(new Error("Monthly refresh err"));
    mockOccurrenceService.getOccurrences.mockRejectedValueOnce(new Error("Occ refresh err"));
    mockSessionService.getHistory.mockRejectedValueOnce(new Error("Sess refresh err"));

    const headerNode = collectNodes(tree, (n) => typeof n.props?.onRefresh === "function")[0];
    headerNode.props.onRefresh();
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    expanded = JSON.stringify(expandElement(tree, r, "afterRefreshFail"));
    expect(expanded).toContain("Review PR");
    expect(expanded).toContain("Deep Work");
    expect(expanded).toContain("2h 0m");
    expect(expanded).toContain("monthly-refresh-error");
    expect(expanded).toContain("occurrences-refresh-error");
    expect(expanded).toContain("sessions-refresh-error");
  });

  it("8. renders monthly loading skeleton and error placeholders instead of 0 KPIs, and treats routine-only days as non-empty", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const { getTodayProductDate } = await import("../utils/dateUtils.js");
    const r = runnerHolder.current;

    // Monthly pending while first load runs
    let resolveMonthly;
    mockStreakService.fetchMonthly.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveMonthly = res;
        })
    );
    mockOccurrenceService.getOccurrences.mockResolvedValueOnce({ occurrences: [] });
    mockSessionService.getHistory.mockResolvedValueOnce({
      sessions: [],
      pagination: { page: 1, limit: 15, total: 0, totalPages: 1 },
    });

    let tree = r.renderAndFlush("HistoryView", HistoryView);
    const loadingExpanded = JSON.stringify(expandElement(tree, r, "loading"));
    expect(loadingExpanded).toContain("monthly-kpi-skeleton");

    // Resolve with routine-only day activity
    const today = getTodayProductDate();
    resolveMonthly([
      { productDate: today, focusMinutes: 0, tasksCompleted: 0, sessions: 0, routinesPlanned: 2 },
    ]);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    const routineOnlyExpanded = JSON.stringify(expandElement(tree, r, "routineOnly"));
    expect(routineOnlyExpanded).not.toContain("Neutral Day");

    // Initial monthly error shows monthly-error-banner + "—" instead of fake 0 KPIs
    runnerHolder.current.unmountAll();
    const { clearMonthlyHistoryCache } = await import("../hooks/useMonthlyHistory.js");
    clearMonthlyHistoryCache();
    mockStreakService.fetchMonthly.mockRejectedValueOnce(new Error("Monthly down"));

    tree = r.renderAndFlush("HistoryView-mErr", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-mErr", HistoryView);
    const monthlyErrExpanded = JSON.stringify(expandElement(tree, r, "mErr"));
    expect(monthlyErrExpanded).toContain("monthly-error-banner");
    expect(monthlyErrExpanded).toContain("—");
  });

  it("9. invalidates monthly cache and refetches on APP_EVENTS.ROUTINES_CHANGED", async () => {
    vi.useFakeTimers();
    const { useMonthlyHistory } = await import("../hooks/useMonthlyHistory.js");
    const { APP_EVENTS } = await import("../../../config/events.js");
    const r = runnerHolder.current;

    const Harness = () => {
      const state = useMonthlyHistory(2026, 12);
      return { type: "div", props: { state } };
    };

    r.renderAndFlush("MonthlyHarness", Harness);
    await flushMicrotasks();
    expect(mockStreakService.fetchMonthly).toHaveBeenCalledTimes(1);

    globalThis.window.dispatchEvent({ type: APP_EVENTS.ROUTINES_CHANGED });
    vi.advanceTimersByTime(350);
    await flushMicrotasks();

    expect(mockStreakService.fetchMonthly).toHaveBeenCalledTimes(2);
  });

  it("10. marks SelectedDaySummary focus as unavailable rather than summing partial/filtered sessions", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const { SelectedDaySummary } = await import("../components/SelectedDaySummary.jsx");
    const { getTodayProductDate } = await import("../utils/dateUtils.js");
    const r = runnerHolder.current;

    // Authoritative monthly stats missing for selected date while pagination has totalPages > 1
    mockStreakService.fetchMonthly.mockResolvedValueOnce([]);
    mockOccurrenceService.getOccurrences.mockResolvedValueOnce({ occurrences: [] });
    mockSessionService.getHistory.mockResolvedValueOnce({
      sessions: [{ _id: "s1", duration: 1500, completionType: "completed" }],
      pagination: { page: 1, limit: 15, total: 22, totalPages: 2 },
    });

    let tree = r.renderAndFlush("HistoryView", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView", HistoryView);

    const summaryNode = collectNodes(
      tree,
      (n) => n.props && "stats" in n.props && "productDate" in n.props
    )[0];
    expect(summaryNode.props.stats.focusUnavailable).toBe(true);
    expect(summaryNode.props.stats.totalFocusMinutes).toBeNull();

    const html = renderToStaticMarkup(
      <SelectedDaySummary
        productDate={getTodayProductDate()}
        stats={summaryNode.props.stats}
        occurrenceCount={0}
        sessionCount={22}
      />
    );
    expect(html).toContain("day-focus-unavailable");
    expect(html).toContain("focus total unavailable");
  });

  it("11-12. aligns SessionHistoryList scheduled/title fallbacks and TaskOccurrenceList case-insensitive priority & estimate", async () => {
    const { SessionHistoryList } = await import("../components/SessionHistoryList.jsx");
    const { TaskOccurrenceList } = await import("../components/TaskOccurrenceList.jsx");
    const r = runnerHolder.current;

    // 11. SessionHistoryList scheduled badge + title fallbacks
    const sessProps = {
      sessions: [
        {
          _id: "s-curr",
          duration: 1800,
          completionType: "completed",
          scheduleSnapshot: { scheduleBlockId: "blk-curr", taskTitle: "Snapshot Title" },
        },
        {
          _id: "s-legacy",
          duration: 900,
          completionType: "partial",
          scheduleSnapshot: { blockId: "blk-legacy" },
          tasks: [{ snapshotTitle: "Hydrated Task Title" }],
        },
        {
          _id: "s-routine",
          duration: 600,
          completionType: "completed",
          routineTitle: "Morning Routine",
        },
      ],
      pagination: { page: 1, limit: 15, total: 3, totalPages: 1 },
      isLoading: false,
      onPageChange: vi.fn(),
    };
    const sessTree = r.renderComponent("SessionHistoryList-H1", SessionHistoryList, sessProps);
    const sessSerialized = JSON.stringify(sessTree);
    expect(sessSerialized).toContain("session-scheduled-badge-s-curr");
    expect(sessSerialized).toContain("session-scheduled-badge-s-legacy");
    expect(sessSerialized).toContain("Snapshot Title");
    expect(sessSerialized).toContain("Hydrated Task Title");
    expect(sessSerialized).toContain("Morning Routine");

    // 12. TaskOccurrenceList case-insensitive high priority and estimatedMinutes display
    const occHtml = renderToStaticMarkup(
      <TaskOccurrenceList
        isLoading={false}
        occurrences={[
          {
            _id: "occ-lower",
            outcome: "completed",
            taskSnapshot: { title: "Lowercase High", priority: "high", estimatedMinutes: 30 },
          },
          {
            _id: "occ-title",
            outcome: "pending",
            snapshotTitle: "Titlecase High",
            snapshotPriority: "High",
            snapshotEstimatedMinutes: 45,
          },
        ]}
      />
    );
    expect(occHtml).toContain("Lowercase High");
    expect(occHtml).toContain("Titlecase High");
    expect(occHtml).toContain("High");
    expect(occHtml).toContain("~30m");
    expect(occHtml).toContain("~45m");
  });

  it("13. never renders Neutral Day when occurrences and sessions are empty and monthly history fails", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const r = runnerHolder.current;

    mockOccurrenceService.getOccurrences.mockResolvedValueOnce({ occurrences: [] });
    mockSessionService.getHistory.mockResolvedValueOnce({
      sessions: [],
      pagination: { page: 1, limit: 15, total: 0, totalPages: 1 },
    });
    mockStreakService.fetchMonthly.mockRejectedValueOnce(new Error("Monthly unreachable"));

    let tree = r.renderAndFlush("HistoryView-monthlyFailEmptyDay", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-monthlyFailEmptyDay", HistoryView);

    const expanded = expandElement(tree, r, "monthlyFailEmptyDay");
    const serialized = JSON.stringify(expanded);
    expect(serialized).toContain("monthly-error-banner");
    expect(serialized).toContain("day-status-unavailable");
    expect(serialized).toContain("Plan status unavailable");
    expect(serialized).not.toContain("Neutral Day");

    // Once monthly history succeeds authoritatively with no commitments, Neutral Day appears
    mockStreakService.fetchMonthly.mockResolvedValueOnce([]);
    const unavailableSection = collectNodes(
      expanded,
      (n) => n.props?.["data-testid"] === "day-status-unavailable"
    )[0];
    const retryBtn = collectNodes(
      unavailableSection,
      (n) => typeof n.props?.onClick === "function"
    )[0];
    retryBtn.props.onClick();
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-monthlyFailEmptyDay", HistoryView);

    const recoveredSerialized = JSON.stringify(expandElement(tree, r, "monthlyRecovered"));
    expect(recoveredSerialized).toContain("Neutral Day");
    expect(recoveredSerialized).not.toContain("day-status-unavailable");
  });

  it("14. enforces session title precedence: session.title > tasks[0].snapshotTitle > routineTitle > legacy scheduleSnapshot.taskTitle > Untitled Session", async () => {
    const { SessionHistoryList } = await import("../components/SessionHistoryList.jsx");
    const r = runnerHolder.current;

    const sessTree = r.renderComponent("SessionHistoryList-precedence", SessionHistoryList, {
      sessions: [
        {
          _id: "s-title-wins",
          title: "Current Hydrated Session",
          routineTitle: "Routine Name",
          duration: 1500,
          completionType: "completed",
          tasks: [{ snapshotTitle: "Task Snapshot Title" }],
          scheduleSnapshot: {
            scheduleBlockId: "blk-new",
            taskTitle: "Stale Snapshot Task Title",
          },
        },
        {
          _id: "s-task-wins",
          routineTitle: "Routine Fallback",
          duration: 900,
          completionType: "completed",
          tasks: [{ snapshotTitle: "Primary Hydrated Task" }],
          scheduleSnapshot: {
            blockId: "blk-old",
            taskTitle: "Legacy Block Task",
          },
        },
        {
          _id: "s-routine-wins",
          routineTitle: "Evening Wind Down",
          duration: 600,
          completionType: "completed",
          scheduleSnapshot: { taskTitle: "Legacy Routine Block" },
        },
        {
          _id: "s-legacy-fallback",
          duration: 600,
          completionType: "completed",
          scheduleSnapshot: { taskTitle: "Legacy Snapshot Only" },
        },
        {
          _id: "s-untitled",
          duration: 300,
          completionType: "completed",
        },
      ],
      pagination: { page: 1, limit: 15, total: 5, totalPages: 1 },
      isLoading: false,
      onPageChange: vi.fn(),
    });

    const serialized = JSON.stringify(sessTree);
    expect(serialized).toContain("Current Hydrated Session");
    expect(serialized).not.toContain("Stale Snapshot Task Title");
    expect(serialized).toContain("Primary Hydrated Task");
    expect(serialized).not.toContain("Legacy Block Task");
    expect(serialized).toContain("Evening Wind Down");
    expect(serialized).not.toContain("Legacy Routine Block");
    expect(serialized).toContain("Legacy Snapshot Only");
    expect(serialized).toContain("Untitled Session");
    expect(serialized).toContain("session-scheduled-badge-s-title-wins");
    expect(serialized).toContain("session-scheduled-badge-s-task-wins");
  });
});
