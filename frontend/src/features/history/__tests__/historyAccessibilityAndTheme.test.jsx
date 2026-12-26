import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
const mockAuthUser = vi.hoisted(() => ({ user: { id: "user-h2" } }));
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

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve();
  }
}

describe("Batch H2 — History Accessibility, Theme Unification, Motion & Responsive Polish", () => {
  beforeEach(async () => {
    installMockWindow();
    runnerHolder.current = createHookRunner();
    const { clearMonthlyHistoryCache } = await import("../hooks/useMonthlyHistory.js");
    const { clearDayHistoryCache } = await import("../hooks/useDayHistory.js");
    clearMonthlyHistoryCache();
    clearDayHistoryCache();

    mockStreakService.fetchMonthly.mockResolvedValue([]);
    mockOccurrenceService.getOccurrences.mockResolvedValue({ occurrences: [] });
    mockRoutineService.getOccurrencesByDate.mockResolvedValue([]);
    mockSessionService.getHistory.mockResolvedValue({
      sessions: [],
      pagination: { page: 1, limit: 15, total: 0, totalPages: 1 },
    });
  });

  afterEach(() => {
    runnerHolder.current?.unmountAll();
    vi.clearAllMocks();
  });

  it("1-2. session rows are native buttons with aria-expanded/aria-controls, zero nested interactive controls, and accessible pagination labels", async () => {
    const { SessionHistoryList } = await import("../components/SessionHistoryList.jsx");
    const r = runnerHolder.current;

    const props = {
      sessions: [
        {
          _id: "sess-a",
          title: "Architecture Audit",
          duration: 1500,
          completionType: "completed",
          sessionStats: { focusSegmentsCompleted: 1, interruptions: 0 },
        },
        {
          _id: "sess-b",
          title: "UI Cleanup",
          duration: 900,
          completionType: "partial",
          sessionStats: { focusSegmentsCompleted: 1, interruptions: 1 },
        },
      ],
      pagination: { page: 2, totalPages: 3, total: 35, hasPrevPage: true, hasNextPage: true },
      isLoading: false,
      onPageChange: vi.fn(),
    };

    let tree = r.renderComponent("SessionList", SessionHistoryList, props);
    const rowButtons = collectNodes(
      tree,
      (n) => n.type === "button" && n.props?.["data-testid"]?.startsWith("session-item-")
    );
    expect(rowButtons.length).toBe(2);
    expect(rowButtons[0].props.type).toBe("button");
    expect(rowButtons[0].props["aria-expanded"]).toBe(false);
    expect(rowButtons[0].props["aria-controls"]).toBe("session-detail-sess-a");
    expect(rowButtons[0].props.className).toContain("focus-visible:");

    // Ensure NO nested interactive elements inside row buttons
    for (const btn of rowButtons) {
      const nestedInteractive = collectNodes(
        btn.props.children,
        (c) =>
          c.type === "button" ||
          c.type === "a" ||
          c.type === "input" ||
          c.type === "select" ||
          c.props?.role === "button"
      );
      expect(nestedInteractive).toHaveLength(0);
    }

    // Activate row button -> sets aria-expanded=true and renders sibling detail with matching id
    rowButtons[0].props.onClick();
    tree = r.renderComponent("SessionList", SessionHistoryList, props);
    const expandedBtn = collectNodes(
      tree,
      (n) => n.props?.["data-testid"] === "session-item-sess-a"
    )[0];
    expect(expandedBtn.props["aria-expanded"]).toBe(true);

    const expandedTree = expandElement(tree, r, "sessExpanded");
    const detailNode = collectNodes(
      expandedTree,
      (n) => n.props?.id === "session-detail-sess-a"
    )[0];
    expect(detailNode).toBeTruthy();

    // Pagination buttons expose accessible labels
    const prevBtn = collectNodes(
      tree,
      (n) => n.props?.["aria-label"] === "Previous sessions page"
    )[0];
    const nextBtn = collectNodes(
      tree,
      (n) => n.props?.["aria-label"] === "Next sessions page"
    )[0];
    expect(prevBtn).toBeTruthy();
    expect(nextBtn).toBeTruthy();
    prevBtn.props.onClick();
    expect(props.onPageChange).toHaveBeenCalledWith(1);
    nextBtn.props.onClick();
    expect(props.onPageChange).toHaveBeenCalledWith(3);
  });

  it("3-4. MonthlyCalendar allows selecting adjacent-month dates, exposes aria-pressed/aria-current/status labels, and renders non-color legend indicators", async () => {
    const { MonthlyCalendar } = await import("../components/MonthlyCalendar.jsx");
    const { DayCell } = await import("../components/DayCell.jsx");
    const { HistoryView } = await import("../HistoryView.jsx");
    const onSelectDate = vi.fn();

    const statsMap = new Map([
      [
        "2026-09-15",
        { state: "successful", tasksPlanned: 4, tasksCompleted: 4, sessions: 3, focusMinutes: 90 },
      ],
      ["2026-09-16", { state: "partial", tasksPlanned: 2, tasksCompleted: 1, sessions: 1 }],
      ["2026-09-17", { state: "failed", tasksPlanned: 3, tasksCompleted: 0, sessions: 0 }],
    ]);

    const calHtml = renderToStaticMarkup(
      <MonthlyCalendar
        year={2026}
        month={9}
        selectedDate="2026-09-15"
        todayDate="2026-09-16"
        statsMap={statsMap}
        isLoading={false}
        onSelectDate={onSelectDate}
        onNavigateMonth={vi.fn()}
        onGoToToday={vi.fn()}
      />
    );

    // Adjacent month cell (2026-08-31 for Monday-first Sept 2026) is interactive and not disabled via pointer-events-none
    expect(calHtml).toContain('data-testid="day-cell-2026-08-31"');
    expect(calHtml).toContain('data-adjacent-month="true"');
    const adjMatch = calHtml.match(/<button[^>]*data-testid="day-cell-2026-08-31"[^>]*>/);
    expect(adjMatch?.[0]).toBeTruthy();
    expect(adjMatch[0]).not.toContain("pointer-events-none");

    // aria-pressed, aria-current, descriptive aria-label, and distinct shape/border classes
    expect(calHtml).toContain('aria-pressed="true"');
    expect(calHtml).toContain('aria-current="date"');
    expect(calHtml).toContain("Done, 4/4 tasks, 3 sessions, 90m focused");
    expect(calHtml).toContain("Partial, 1/2 tasks, 1 session");
    expect(calHtml).toContain("Missed, 0/3 tasks");
    expect(calHtml).toContain("border-dashed");
    expect(calHtml).toContain("border-dotted");
    expect(calHtml).toContain("Done");
    expect(calHtml).toContain("Partial");
    expect(calHtml).toContain("Missed");

    // DayCell exposes matching semantics
    const dayCellHtml = renderToStaticMarkup(
      <DayCell
        dayObj={{ day: 16, year: 2026, month: 9, productDate: "2026-09-16", isCurrentMonth: true }}
        stats={{ state: "partial", tasksPlanned: 2, tasksCompleted: 1 }}
        isSelected={true}
        isToday={true}
        onClick={vi.fn()}
      />
    );
    expect(dayCellHtml).toContain('aria-pressed="true"');
    expect(dayCellHtml).toContain('aria-current="date"');
    expect(dayCellHtml).toContain("2026-09-16, Partial, Today");

    // Clicking an adjacent-month cell in MonthlyCalendar fires onSelectDate; in HistoryView it switches month cleanly
    const r = runnerHolder.current;
    const calTree = r.renderComponent("MonthlyCalendar-btn", MonthlyCalendar.type, {
      year: 2026,
      month: 9,
      selectedDate: "2026-09-15",
      todayDate: "2026-09-16",
      statsMap,
      isLoading: false,
      onSelectDate,
      onNavigateMonth: vi.fn(),
      onGoToToday: vi.fn(),
    });
    const adjCell = collectNodes(
      calTree,
      (n) => n.props?.["data-testid"] === "day-cell-2026-08-31"
    )[0];
    expect(adjCell.type).toBe("button");
    adjCell.props.onClick();
    expect(onSelectDate).toHaveBeenCalledWith("2026-08-31");

    // Verify HistoryView switches month when selecting an adjacent date on calendar
    let viewTree = r.renderAndFlush("HistoryView-adj", HistoryView);
    await flushMicrotasks();
    viewTree = r.renderAndFlush("HistoryView-adj", HistoryView);
    const calNode = collectNodes(
      viewTree,
      (n) => typeof n.props?.onSelectDate === "function"
    )[0];
    expect(calNode).toBeTruthy();
    const renderedCal = r.renderComponent("HistoryView-Cal", calNode.type, calNode.props);
    const firstAdjBtn = collectNodes(
      renderedCal,
      (n) => n.props?.["data-adjacent-month"] === "true"
    )[0];
    expect(firstAdjBtn).toBeTruthy();
    const targetAdjDate = firstAdjBtn.props["data-testid"].replace("day-cell-", "");
    firstAdjBtn.props.onClick();
    viewTree = r.renderAndFlush("HistoryView-adj", HistoryView);
    await flushMicrotasks();
    viewTree = r.renderAndFlush("HistoryView-adj", HistoryView);
    const summaryNode = collectNodes(
      viewTree,
      (n) => n.props && "productDate" in n.props && "stats" in n.props
    )[0];
    expect(summaryNode.props.productDate).toBe(targetAdjDate);
  });

  it("5-6. HistoryFilters uses themed Select and Button Reset, and HistoryView/Header/Summary wrap cleanly within max-w-[1440px]", async () => {
    const { HistoryFilters } = await import("../components/HistoryFilters.jsx");
    const { HistoryHeader } = await import("../components/HistoryHeader.jsx");
    const { HistoryView } = await import("../HistoryView.jsx");
    const { SelectedDaySummary } = await import("../components/SelectedDaySummary.jsx");
    const onChange = vi.fn();
    const onReset = vi.fn();

    const filterHtml = renderToStaticMarkup(
      <HistoryFilters
        completionType="completed"
        onCompletionTypeChange={onChange}
        onResetFilters={onReset}
      />
    );
    expect(filterHtml).not.toContain("<select");
    expect(filterHtml).toContain('data-testid="history-outcome-filter-trigger"');
    expect(filterHtml).toContain('aria-label="Filter focus sessions by outcome"');
    expect(filterHtml).toContain('aria-label="Reset outcome filter"');
    expect(filterHtml).toContain("Completed");
    expect(filterHtml).toContain("flex-wrap");

    const headerHtml = renderToStaticMarkup(
      <HistoryHeader onRefresh={vi.fn()} isRefreshing={true} />
    );
    expect(headerHtml).toContain("flex-wrap");
    expect(headerHtml).toContain("motion-safe:animate-spin");

    const summaryHtml = renderToStaticMarkup(
      <SelectedDaySummary
        productDate="2026-12-16"
        stats={{ state: "successful", tasksPlanned: 2, tasksCompleted: 2, totalFocusMinutes: 50 }}
        occurrenceCount={2}
        sessionCount={1}
      />
    );
    expect(summaryHtml).toContain("flex-wrap");
    expect(summaryHtml).toContain("text-success");

    const r = runnerHolder.current;
    const filterTree = r.renderComponent("FiltersTree", HistoryFilters, {
      completionType: "partial",
      onCompletionTypeChange: onChange,
      onResetFilters: onReset,
    });
    const resetBtn = collectNodes(
      filterTree,
      (n) => n.props?.["aria-label"] === "Reset outcome filter"
    )[0];
    resetBtn.props.onClick();
    expect(onReset).toHaveBeenCalledTimes(1);

    const viewTree = r.renderAndFlush("HistoryView-layout", HistoryView);
    const viewStr = JSON.stringify(viewTree);
    expect(viewStr).toContain("w-full max-w-[1440px] mx-auto px-5 sm:px-7 md:px-10 2xl:px-14 py-6");
    expect(viewStr).toContain("flex-wrap items-center justify-between gap-2");
  });

  it("7. eliminates hardcoded palette colors, backdrop-blur, and unguarded animations across all History source files", () => {
    const historyDir = fileURLToPath(new URL("..", import.meta.url));
    const filesToCheck = [
      path.join(historyDir, "HistoryView.jsx"),
      ...fs
        .readdirSync(path.join(historyDir, "components"))
        .filter((f) => f.endsWith(".jsx"))
        .map((f) => path.join(historyDir, "components", f)),
    ];

    expect(filesToCheck.length).toBeGreaterThanOrEqual(8);

    for (const filePath of filesToCheck) {
      const content = fs.readFileSync(filePath, "utf8");
      expect(content, `Hardcoded Tailwind color in ${filePath}`).not.toMatch(
        /\b(emerald|amber|rose|blue|green|yellow|red)-\d{2,3}\b/
      );
      expect(content, `Unnecessary backdrop-blur in ${filePath}`).not.toMatch(
        /\bbackdrop-blur(?:-[a-z0-9]+)?\b/
      );
      expect(content, `Unguarded animate-* utility in ${filePath}`).not.toMatch(
        /(?<!motion-safe:)\banimate-(spin|pulse|bounce|ping|in|out)\b/
      );
      expect(content, `Unguarded transition utility in ${filePath}`).not.toMatch(
        /(?<!motion-safe:)\btransition-(all|colors|transform|opacity|shadow)\b/
      );
    }
  });
});
