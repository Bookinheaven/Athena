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
const mockAuthUser = vi.hoisted(() => ({ user: { id: "user-h3" } }));
const mockStreakService = vi.hoisted(() => ({ fetchMonthly: vi.fn() }));
const mockOccurrenceService = vi.hoisted(() => ({ getOccurrences: vi.fn() }));
const mockRoutineService = vi.hoisted(() => ({ getOccurrencesByDate: vi.fn() }));
const mockSessionService = vi.hoisted(() => ({ getHistory: vi.fn() }));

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

function expandElement(node, runner, pathKey = "root") {
  if (node === null || node === undefined || typeof node !== "object") return node;
  if (Array.isArray(node)) {
    return node.map((item, idx) => expandElement(item, runner, `${pathKey}.${idx}`));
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
    "RoutineOccurrenceList",
    "SessionHistoryList",
    "SessionExpandedDetail",
    "HistoryFilters",
    "EmptyState",
  ]);
  if (typeof targetType === "function") {
    const rawName = targetType.displayName || targetType.name || "";
    const compName = rawName.replace(/\d+$/, "");
    if (historyComponents.has(compName)) {
      const rendered = runner.renderComponent(
        `${pathKey}:${compName}`,
        targetType,
        current.props || {}
      );
      return expandElement(rendered, runner, `${pathKey}:${compName}`);
    }
  }
  if (current.props?.children) {
    return {
      ...current,
      props: {
        ...current.props,
        children: expandElement(current.props.children, runner, `${pathKey}.c`),
      },
    };
  }
  return current;
}

function extractText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (node.props?.children !== undefined) return extractText(node.props.children);
  return "";
}

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

describe("Batch H3 — Routine Journal Integration & Session Breakdown Polish", () => {
  beforeEach(async () => {
    installMockWindow();
    runnerHolder.current = createHookRunner();
    mockAuthUser.user = { id: "user-h3" };

    const { clearMonthlyHistoryCache } = await import("../hooks/useMonthlyHistory.js");
    const { clearDayHistoryCache } = await import("../hooks/useDayHistory.js");
    clearMonthlyHistoryCache();
    clearDayHistoryCache();

    mockStreakService.fetchMonthly.mockResolvedValue([]);
    mockOccurrenceService.getOccurrences.mockResolvedValue({ occurrences: [] });
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [],
      pagination: { page: 1, limit: 5, total: 0, totalPages: 1 },
    });
  });

  afterEach(() => {
    runnerHolder.current?.unmountAll();
    vi.clearAllMocks();
  });

  it("1. loads routine occurrences for selected date, never refetches on session pagination/filter, isolates failure, retries only routines, and blocks stale responses on date change", async () => {
    const { useDayHistory, getRoutinesCacheSnapshot } = await import("../hooks/useDayHistory.js");
    const { HistoryView } = await import("../HistoryView.jsx");
    const r = runnerHolder.current;

    // Slow resolve for date A, then switch to date B before date A resolves -> date A result must be ignored
    let resolveDateA;
    mockRoutineService.getOccurrencesByDate.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveDateA = res;
        })
    );

    const DayHarness = ({ date, page, filters }) => {
      const state = useDayHistory(date, page, filters);
      return { type: "div", props: { state } };
    };

    let out = r.renderAndFlush("DayHarness", DayHarness, {
      date: "2026-12-10",
      page: 1,
      filters: { completionType: "all" },
    });
    expect(out.props.state.isLoadingRoutines).toBe(true);

    mockRoutineService.getOccurrencesByDate.mockResolvedValueOnce([
      {
        id: "r-new",
        snapshotTitle: "Date B Evening Wind Down",
        status: "completed",
        totalSteps: 2,
        completedSteps: 2,
      },
    ]);
    out = r.renderAndFlush("DayHarness", DayHarness, {
      date: "2026-12-11",
      page: 1,
      filters: { completionType: "all" },
    });
    await flushMicrotasks();
    out = r.renderAndFlush("DayHarness", DayHarness, {
      date: "2026-12-11",
      page: 1,
      filters: { completionType: "all" },
    });

    // Resolve stale date A response now — must NOT overwrite date B routines or cache date B key
    resolveDateA([
      { id: "r-stale", snapshotTitle: "Stale Date A Routine", status: "missed" },
    ]);
    await flushMicrotasks();
    out = r.renderAndFlush("DayHarness", DayHarness, {
      date: "2026-12-11",
      page: 1,
      filters: { completionType: "all" },
    });
    expect(out.props.state.routineOccurrences).toHaveLength(1);
    expect(out.props.state.routineOccurrences[0].snapshotTitle).toBe("Date B Evening Wind Down");

    // Verify user+date isolation in routine cache
    const cache = getRoutinesCacheSnapshot();
    expect(cache.has("user-h3:2026-12-11")).toBe(true);
    expect(cache.has("user-h3:2026-12-10")).toBe(false);

    // Changing session page or filter does NOT trigger another getOccurrencesByDate call
    const routineCallsBeforeFilter = mockRoutineService.getOccurrencesByDate.mock.calls.length;
    r.renderAndFlush("DayHarness", DayHarness, {
      date: "2026-12-11",
      page: 2,
      filters: { completionType: "completed" },
    });
    await flushMicrotasks();
    expect(mockRoutineService.getOccurrencesByDate).toHaveBeenCalledTimes(routineCallsBeforeFilter);

    // Full HistoryView routine error isolation & routine-only Retry
    runnerHolder.current.unmountAll();
    const { clearDayHistoryCache } = await import("../hooks/useDayHistory.js");
    clearDayHistoryCache();
    mockOccurrenceService.getOccurrences.mockResolvedValue({
      occurrences: [
        { _id: "occ-ok", outcome: "completed", taskSnapshot: { title: "Task Still Visible" } },
      ],
    });
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [
        { _id: "sess-ok", title: "Session Still Visible", duration: 900, completionType: "completed" },
      ],
      pagination: { page: 1, limit: 5, total: 1, totalPages: 1 },
    });
    mockRoutineService.getOccurrencesByDate.mockRejectedValueOnce(new Error("Routines API down"));

    let viewTree = r.renderAndFlush("HistoryView-routineErr", HistoryView);
    await flushMicrotasks();
    viewTree = r.renderAndFlush("HistoryView-routineErr", HistoryView);

    const expanded = expandElement(viewTree, r, "routineErr");
    const serialized = JSON.stringify(expanded);
    expect(serialized).toContain("routines-error-state");
    expect(serialized).toContain("Task Still Visible");
    expect(serialized).toContain("Session Still Visible");
    expect(serialized).not.toContain("Neutral Day");

    // Routine Retry reloads ONLY getOccurrencesByDate
    const occCallsBefore = mockOccurrenceService.getOccurrences.mock.calls.length;
    const sessCallsBefore = mockSessionService.getHistory.mock.calls.length;
    const routineCallsBefore = mockRoutineService.getOccurrencesByDate.mock.calls.length;
    mockRoutineService.getOccurrencesByDate.mockResolvedValueOnce([
      { id: "r-ok", snapshotTitle: "Morning Mobility", status: "completed", estimatedMinutes: 15 },
    ]);

    const routineErrNode = collectNodes(
      expanded,
      (n) => n.props?.["data-testid"] === "routines-error-state"
    )[0];
    const retryBtn = collectNodes(
      routineErrNode,
      (n) => typeof n.props?.onClick === "function"
    )[0];
    retryBtn.props.onClick();
    await flushMicrotasks();
    viewTree = r.renderAndFlush("HistoryView-routineErr", HistoryView);

    expect(mockRoutineService.getOccurrencesByDate).toHaveBeenCalledTimes(routineCallsBefore + 1);
    expect(mockOccurrenceService.getOccurrences).toHaveBeenCalledTimes(occCallsBefore);
    expect(mockSessionService.getHistory).toHaveBeenCalledTimes(sessCallsBefore);
    const recoveredStr = JSON.stringify(expandElement(viewTree, r, "routineRecovered"));
    expect(recoveredStr).toContain("Morning Mobility");
  });

  it("2. renders routine-only days with Routine Outcomes and honest status labels (without Neutral Day)", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const r = runnerHolder.current;

    mockOccurrenceService.getOccurrences.mockResolvedValue({ occurrences: [] });
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [],
      pagination: { page: 1, limit: 5, total: 0, totalPages: 1 },
    });
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([
      {
        id: "r-1",
        snapshotTitle: "Evening Review",
        status: "skipped",
        totalSteps: 3,
        completedSteps: 1,
        estimatedMinutes: 20,
        targetTime: "20:00",
      },
      {
        id: "r-2",
        snapshotTitle: "Legacy Unmarked Routine",
        status: null,
      },
    ]);

    let tree = r.renderAndFlush("HistoryView-routineOnly", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-routineOnly", HistoryView);

    const expandedTree = expandElement(tree, r, "routineOnly");
    const expanded = JSON.stringify(expandedTree);
    const expandedText = extractText(expandedTree);
    expect(expanded).toContain("routine-outcomes-section");
    expect(expandedText).toContain("Evening Review");
    expect(expandedText).toContain("Skipped");
    expect(expandedText).toContain("1/3 steps");
    expect(expandedText).toContain("~20m");
    expect(expandedText).toContain("20:00");
    expect(expandedText).toContain("Legacy Unmarked Routine");
    expect(expandedText).toContain("Status unavailable");
    expect(expandedText).not.toContain("Neutral Day");
  });

  it("3. renders detailed pause events, deduplicated multi-task allocations, and distinct feedback/distraction fields without fabricating missing data", async () => {
    const { SessionHistoryList } = await import("../components/SessionHistoryList.jsx");
    const r = runnerHolder.current;

    const props = {
      sessions: [
        {
          _id: "sess-rich",
          title: "Deep Architecture Build",
          duration: 3600,
          plannedDuration: 3600,
          completionType: "completed",
          sessionStats: {
            focusSegmentsCompleted: 2,
            breakSegmentsCompleted: 1,
            pauseCount: 2,
            totalPauseDuration: 420, // 7m
          },
          pauseEvents: [
            {
              id: "p1",
              reason: "Team check-in",
              duration: 300,
              startTime: "2026-12-16T10:15:00.000Z",
              endTime: "2026-12-16T10:20:00.000Z",
            },
            {
              id: "p2",
              // Missing reason -> must be omitted rather than fabricated
              duration: 120,
            },
          ],
          tasks: [
            {
              taskId: "t1",
              snapshotTitle: "Design Cache Layer",
              allocatedFocusSeconds: 2400, // 40m
            },
            {
              taskId: "t2",
              snapshotTitle: "Write Migration",
              allocatedFocusSeconds: null, // omitted cleanly
            },
          ],
          todos: [
            { id: "t1", taskId: "t1", title: "Design Cache Layer" }, // overlaps -> deduped
            { id: "t3", taskId: "t3", title: "Legacy Todo Only" },
          ],
          feedback: {
            focus: 4,
            mood: 5,
            distractions: "Slack pings",
            distractionsNotes: "Urgent prod alert at 10:15",
            notes: "Recovered quickly afterwards",
          },
        },
        {
          _id: "sess-legacy",
          title: "Legacy Pauses Session",
          duration: 1500,
          completionType: "partial",
          pauses: 3,
          sessionStats: {
            focusSegmentsCompleted: 1,
            interruptions: 3,
          },
        },
      ],
      pagination: { page: 1, totalPages: 2, total: 8, hasPrevPage: false, hasNextPage: true },
      isLoading: false,
      onPageChange: vi.fn(),
    };

    // Expand rich session
    let tree = r.renderComponent("SessionList-H3", SessionHistoryList, props);
    const richBtn = collectNodes(
      tree,
      (n) => n.props?.["data-testid"] === "session-item-sess-rich"
    )[0];
    richBtn.props.onClick();
    tree = r.renderComponent("SessionList-H3", SessionHistoryList, props);
    const expandedRich = expandElement(tree, r, "richExpanded");
    const richStr = JSON.stringify(expandedRich);

    // Pause count, total pause duration, reasons when provided, omitted when absent
    expect(richStr).toContain("session-pauses-sess-rich");
    expect(richStr).toContain("Team check-in");
    expect(richStr).toContain("7m");
    expect(richStr).toContain("5m");
    expect(richStr).toContain("2m");
    expect(richStr).not.toContain("Manual Pause");

    // Multi-task links with deduplicated todos and non-fabricated allocation
    const tasksSection = collectNodes(
      expandedRich,
      (n) => n.props?.["data-testid"] === "session-tasks-sess-rich"
    )[0];
    const taskListItems = collectNodes(tasksSection, (n) => n.type === "li");
    expect(taskListItems).toHaveLength(3); // t1 (deduped), t2, t3
    expect(JSON.stringify(tasksSection)).toContain("Design Cache Layer");
    expect(JSON.stringify(tasksSection)).toContain("40m");
    expect(JSON.stringify(tasksSection)).toContain("Write Migration");
    expect(JSON.stringify(tasksSection)).toContain("Legacy Todo Only");
    expect(JSON.stringify(taskListItems[1])).not.toContain("0m");

    // Distinct feedback fields preserved
    const richText = extractText(expandedRich);
    expect(richText).toContain("4 / 5");
    expect(richText).toContain("5 / 5");
    expect(richStr).toContain("Slack pings");
    expect(richStr).toContain("Urgent prod alert at 10:15");
    expect(richStr).toContain("Recovered quickly afterwards");

    // Expand legacy session cleanly
    const legacyBtn = collectNodes(
      tree,
      (n) => n.props?.["data-testid"] === "session-item-sess-legacy"
    )[0];
    legacyBtn.props.onClick();
    tree = r.renderComponent("SessionList-H3", SessionHistoryList, props);
    const legacyStr = JSON.stringify(expandElement(tree, r, "legacyExpanded"));
    expect(legacyStr).toContain("session-detail-sess-legacy");
    expect(legacyStr).toContain("3");
  });

  it("4. enforces context-aware empty states across planned/no-sessions, neutral day, future unplanned day, filtered zero results, and error states", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const { formatProductDate, parseProductDate, getTodayProductDate } = await import(
      "../utils/dateUtils.js"
    );
    const r = runnerHolder.current;

    // A. Planned work (tasks or routines) with 0 sessions -> renders EmptyState(plan_no_sessions)
    mockOccurrenceService.getOccurrences.mockResolvedValue({
      occurrences: [
        { _id: "occ-p", outcome: "pending", taskSnapshot: { title: "Planned Task" } },
      ],
    });
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [],
      pagination: { page: 1, limit: 5, total: 0, totalPages: 1 },
    });

    let tree = r.renderAndFlush("HistoryView-planNoSess", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-planNoSess", HistoryView);
    const planNoSessStr = JSON.stringify(expandElement(tree, r, "planNoSess"));
    expect(planNoSessStr).toContain("No Sessions Executed");
    expect(planNoSessStr).not.toContain("Neutral Day");

    // B. Future date with nothing planned renders Nothing Scheduled Yet instead of Neutral Day
    runnerHolder.current.unmountAll();
    const { clearDayHistoryCache } = await import("../hooks/useDayHistory.js");
    clearDayHistoryCache();
    mockOccurrenceService.getOccurrences.mockResolvedValue({ occurrences: [] });
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [],
      pagination: { page: 1, limit: 5, total: 0, totalPages: 1 },
    });

    let futureTree = r.renderAndFlush("HistoryView-future", HistoryView);
    await flushMicrotasks();
    futureTree = r.renderAndFlush("HistoryView-future", HistoryView);
    const calNode = collectNodes(
      futureTree,
      (n) => typeof n.props?.onSelectDate === "function"
    )[0];
    const todayParsed = parseProductDate(getTodayProductDate());
    const nextYear = todayParsed.month === 12 ? todayParsed.year + 1 : todayParsed.year;
    const nextMonth = todayParsed.month === 12 ? 1 : todayParsed.month + 1;
    const futureDateStr = formatProductDate(nextYear, nextMonth, 15);
    calNode.props.onSelectDate(futureDateStr);

    futureTree = r.renderAndFlush("HistoryView-future", HistoryView);
    await flushMicrotasks();
    futureTree = r.renderAndFlush("HistoryView-future", HistoryView);
    const futureStr = JSON.stringify(expandElement(futureTree, r, "futureEmpty"));
    expect(futureStr).toContain("Nothing Scheduled Yet");
    expect(futureStr).not.toContain("Neutral Day");

    // C. Truly empty past/today date retains Neutral Day
    calNode.props.onSelectDate(getTodayProductDate());
    futureTree = r.renderAndFlush("HistoryView-future", HistoryView);
    await flushMicrotasks();
    futureTree = r.renderAndFlush("HistoryView-future", HistoryView);
    expect(JSON.stringify(expandElement(futureTree, r, "todayNeutral"))).toContain("Neutral Day");

    // D. SessionHistoryList error NEVER falls back to plan_no_sessions even if hasPlannedWork is true
    const { SessionHistoryList } = await import("../components/SessionHistoryList.jsx");
    const errHtml = renderToStaticMarkup(
      <SessionHistoryList
        sessions={[]}
        isLoading={false}
        error="Session backend error"
        emptyStateType="plan_no_sessions"
        onRetry={vi.fn()}
      />
    );
    expect(errHtml).toContain("sessions-error-state");
    expect(errHtml).not.toContain("No Sessions Executed");
  });

  it("5. keeps page 1 rows visible without skeleton flash, header spin, or unstable sibling props while paging sessions", async () => {
    const { HistoryView } = await import("../HistoryView.jsx");
    const { getTodayProductDate } = await import("../utils/dateUtils.js");
    const r = runnerHolder.current;

    const today = getTodayProductDate();
    mockStreakService.fetchMonthly.mockResolvedValue([
      { productDate: today, focusMinutes: 90, tasksCompleted: 1, sessions: 8 },
    ]);
    mockOccurrenceService.getOccurrences.mockResolvedValue({ occurrences: [] });
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);

    let resolvePage2;
    mockSessionService.getHistory
      .mockResolvedValueOnce({
        sessions: [
          { _id: "p1-s1", title: "Page 1 Session", duration: 1500, completionType: "completed" },
        ],
        pagination: { page: 1, limit: 5, total: 8, totalPages: 2, hasNextPage: true, hasPrevPage: false },
      })
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolvePage2 = res;
          })
      );

    let tree = r.renderAndFlush("HistoryView-paging", HistoryView);
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-paging", HistoryView);

    const summaryBefore = collectNodes(
      tree,
      (n) => n.props && "stats" in n.props && "productDate" in n.props
    )[0];
    const headerBefore = collectNodes(tree, (n) => typeof n.props?.onRefresh === "function")[0];
    const sessionListBefore = collectNodes(
      tree,
      (n) => typeof n.props?.onPageChange === "function"
    )[0];
    const filtersBefore = collectNodes(
      tree,
      (n) => typeof n.props?.onCompletionTypeChange === "function"
    )[0];

    expect(headerBefore.props.isRefreshing).toBe(false);
    expect(sessionListBefore.props.sessions[0]._id).toBe("p1-s1");

    // Click next page -> while page 2 is in flight, page 1 stays visible (no skeleton wipe) & header stays idle
    sessionListBefore.props.onPageChange(2);
    tree = r.renderAndFlush("HistoryView-paging", HistoryView);

    const headerDuring = collectNodes(tree, (n) => typeof n.props?.onRefresh === "function")[0];
    const summaryDuring = collectNodes(
      tree,
      (n) => n.props && "stats" in n.props && "productDate" in n.props
    )[0];
    const sessionListDuring = collectNodes(
      tree,
      (n) => typeof n.props?.onPageChange === "function"
    )[0];
    const filtersDuring = collectNodes(
      tree,
      (n) => typeof n.props?.onCompletionTypeChange === "function"
    )[0];

    expect(headerDuring.props.isRefreshing).toBe(false);
    expect(sessionListDuring.props.isLoading).toBe(false);
    expect(sessionListDuring.props.isRefreshing).toBe(true);
    expect(sessionListDuring.props.sessions[0]._id).toBe("p1-s1");
    expect(summaryDuring.props.stats).toBe(summaryBefore.props.stats);
    expect(filtersDuring.props.onCompletionTypeChange).toBe(
      filtersBefore.props.onCompletionTypeChange
    );

    // Resolve page 2 -> updates sessions and clears isRefreshing
    resolvePage2({
      sessions: [
        { _id: "p2-s1", title: "Page 2 Session", duration: 1200, completionType: "completed" },
      ],
      pagination: { page: 2, limit: 5, total: 8, totalPages: 2, hasNextPage: false, hasPrevPage: true },
    });
    await flushMicrotasks();
    tree = r.renderAndFlush("HistoryView-paging", HistoryView);

    const sessionListAfter = collectNodes(
      tree,
      (n) => typeof n.props?.onPageChange === "function"
    )[0];
    expect(sessionListAfter.props.isRefreshing).toBe(false);
    expect(sessionListAfter.props.sessions[0]._id).toBe("p2-s1");
  });
});
