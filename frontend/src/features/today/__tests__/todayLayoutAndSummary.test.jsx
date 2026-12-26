import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import TodayHeader from "../components/TodayHeader.jsx";
import DailyProgress from "../components/DailyProgress.jsx";
import StreakSummary from "../components/StreakSummary.jsx";
import TodayWork from "../components/TodayWork.jsx";
import TodayRoutines from "../components/TodayRoutines.jsx";
import TodayRoutineItem from "../components/TodayRoutineItem.jsx";
import DayAtAGlance from "../components/DayAtAGlance.jsx";
import TodaySkeleton from "../components/TodaySkeleton.jsx";
import { computeDayWorkloadSummary } from "../utils/daySummary.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, "../../..");

function createHookRunner() {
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

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  }

  return {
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
    useRef(initial) {
      const idx = refIdx++;
      if (!(idx in refs)) refs[idx] = { current: initial };
      return refs[idx];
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
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
    flushEffects() {
      for (const eff of effects) {
        if (eff && eff.pending) {
          eff.pending = false;
          if (typeof eff.cleanup === "function") eff.cleanup();
          eff.cleanup = eff.fn();
        }
      }
    },
  };
}

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (predicate(node)) return node;
  return node.props?.children ? findElement(node.props.children, predicate) : null;
}

function getText(node) {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getText).join("");
  return typeof node === "object" && node.props?.children ? getText(node.props.children) : "";
}

describe("Page 01 Today Dashboard — P1-B Information Hierarchy & Layout Consolidation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1 & 2. TodayHeader exposes New Task & Wrap Up Today even with zero planned tasks and triggers scroll/focus on New Task", async () => {
    const onNewTask = vi.fn();
    const onOpenCloseout = vi.fn();
    const headerHtml = renderToStaticMarkup(
      <TodayHeader
        greeting="Good evening, Alex"
        currentDate="Wednesday, December 16"
        onNewTask={onNewTask}
        onOpenCloseout={onOpenCloseout}
      />
    );
    expect(headerHtml).toContain("Good evening, Alex");
    expect(headerHtml).toContain("New Task");
    expect(headerHtml).toContain("Wrap Up Today");
    expect(headerHtml).toContain("flex-col sm:flex-row");

    // Verify UserDashboard wires New Task & Wrap Up Today regardless of tasks.length and opens Closeout with 0 tasks
    vi.resetModules();
    const runner = createHookRunner();
    const mockTodayHookState = {
      isLoading: false,
      isRefreshing: false,
      isError: false,
      error: null,
      refreshError: null,
      partialErrors: {},
      refetch: vi.fn(),
      header: { greeting: "Good evening, Alex", currentDate: "Dec 16" },
      tasks: { all: [], today: [], completed: [], nextTask: null, goals: [] },
      routines: { occurrences: [], isLoading: false, isError: false, refreshError: null },
      progress: {
        focusMinutes: 15,
        targetMinutes: 25,
        progressPercent: 60,
        remainingMinutes: 10,
        adaptiveTarget: null,
        adaptiveTargetEnabled: true,
        isUnavailable: false,
        refreshError: null,
      },
      streak: { streakDays: 2, focusMinutes: 15, targetMinutes: 25, isUnavailable: false, refreshError: null },
      insight: { sessions: 1, longest_focus: 900 },
      insightStatus: { isUnavailable: false, refreshError: null },
      hierarchyConfirmPrompt: null,
      isHierarchyConfirmSubmitting: false,
      actions: {
        handleStartFocus: vi.fn(),
        handleStartRoutineStepFocus: vi.fn(),
        handleToggleTaskStatus: vi.fn(),
        confirmHierarchyPrompt: vi.fn(),
        dismissHierarchyPrompt: vi.fn(),
        handleQuickAddTask: vi.fn(),
        handleApplyTarget: vi.fn(),
        handleDismissTarget: vi.fn(),
        handlePresentTarget: vi.fn(),
        handleCompleteRoutineStep: vi.fn(),
        handleSkipRoutineOccurrence: vi.fn(),
        handleUnskipRoutineOccurrence: vi.fn(),
        handleRefetchRoutines: vi.fn(),
      },
    };

    const MockInput = (props) => props;
    const MockTodayWorkComp = (props) => props;

    vi.doMock("react", async () => {
      const actual = await vi.importActual("react");
      return {
        ...actual,
        default: {
          ...actual,
          memo: (c) => c,
          useState: (i) => runner.useState(i),
          useRef: (i) => runner.useRef(i),
          useMemo: (f, d) => runner.useMemo(f, d),
          useCallback: (f, d) => runner.useCallback(f, d),
          useEffect: (f, d) => runner.useEffect(f, d),
        },
        useState: (i) => runner.useState(i),
        useRef: (i) => runner.useRef(i),
        useMemo: (f, d) => runner.useMemo(f, d),
        useCallback: (f, d) => runner.useCallback(f, d),
        useEffect: (f, d) => runner.useEffect(f, d),
      };
    });
    vi.doMock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
    vi.doMock("@/components/ui/input.jsx", () => ({ Input: MockInput }));
    vi.doMock("../../../features/today", () => ({
      useTodayData: () => mockTodayHookState,
      TodayHeader,
      DailyProgress: () => null,
      StreakSummary: () => null,
      NextAction: () => null,
      TodayRoutines: () => null,
      TodayWork: MockTodayWorkComp,
      DayAtAGlance,
      TodaySkeleton,
      TodayError: () => null,
      DailyCloseoutModal: (props) => props,
    }));
    vi.doMock("../../../features/planner", () => ({
      TaskHierarchyConfirmDialog: () => null,
    }));

    const { default: UserDashboard } = await import(
      "../../../pages/user/dashboard/UserDashboard.jsx"
    );

    const renderDash = () => {
      runner.beginRender();
      const tree = UserDashboard();
      runner.flushEffects();
      return tree;
    };

    let tree = renderDash();
    const headerEl = findElement(tree, (el) => el.type === TodayHeader);
    expect(typeof headerEl.props.onNewTask).toBe("function");
    expect(typeof headerEl.props.onOpenCloseout).toBe("function");

    // Clicking Wrap Up Today opens DailyCloseoutModal even with 0 planned tasks
    headerEl.props.onOpenCloseout();
    tree = renderDash();
    const closeoutEl = findElement(tree, (el) => el.props && "todayTasks" in el.props && "open" in el.props);
    expect(closeoutEl.props.open).toBe(true);
    expect(closeoutEl.props.todayTasks).toEqual([]);

    // Clicking New Task sets isAddingTask=true and increments quickAddFocusNonce
    headerEl.props.onNewTask();
    tree = renderDash();
    const todayWorkEl = findElement(tree, (el) => el.type === MockTodayWorkComp);
    expect(todayWorkEl.props.isAddingTask).toBe(true);
    expect(todayWorkEl.props.quickAddFocusNonce).toBe(1);

    // Exercise TodayWork scrollIntoView & focus when quickAddFocusNonce > 0
    vi.resetModules();
    runner.reset();
    vi.doMock("react", async () => {
      const actual = await vi.importActual("react");
      return {
        ...actual,
        default: {
          ...actual,
          memo: (c) => c,
          useState: (i) => runner.useState(i),
          useRef: (i) => runner.useRef(i),
          useMemo: (f, d) => runner.useMemo(f, d),
          useCallback: (f, d) => runner.useCallback(f, d),
          useEffect: (f, d) => runner.useEffect(f, d),
        },
        useState: (i) => runner.useState(i),
        useRef: (i) => runner.useRef(i),
        useMemo: (f, d) => runner.useMemo(f, d),
        useCallback: (f, d) => runner.useCallback(f, d),
        useEffect: (f, d) => runner.useEffect(f, d),
      };
    });
    vi.doMock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
    const { default: HookedTodayWork } = await import("../components/TodayWork.jsx");
    runner.beginRender();
    const workTree = HookedTodayWork({
      tasks: [],
      completedTasks: [],
      goals: [],
      onToggleStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onQuickAddTask: vi.fn(),
      isAddingTask: true,
      setIsAddingTask: vi.fn(),
      quickAddFocusNonce: 1,
    });
    const formEl = findElement(workTree, (el) => el.type === "form");
    const inputEl = findElement(workTree, (el) => el.props?.["aria-label"] === "New task for today");
    const scrollIntoView = vi.fn();
    const focus = vi.fn();
    formEl.props.ref.current = { scrollIntoView };
    inputEl.props.ref.current = { focus };
    runner.flushEffects();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("3 & 4. DailyProgress keeps adaptive recommendation collapsed behind Adjust while Accept & Dismiss stay immediately actionable", async () => {
    const sampleRec = {
      status: "recommended",
      direction: "increase",
      currentTargetMinutes: 25,
      proposedTargetMinutes: 30,
      adaptiveTargetEnabled: true,
      recommendationId: "rec-p1b",
      recommendationStatus: "generated",
      summary: "Your recent focus pattern supports a 30-minute target",
      explanation: "Based on 6 successful days out of 6 active days.",
      badgeText: "+5m Recommendation",
      evidence: { minTargetMinutes: 20, maxTargetMinutes: 90, medianFocusMinutes: 40 },
    };

    // Initial SSR HTML: Adjust button present with aria-expanded="false", presets/stepper NOT rendered yet
    const collapsedHtml = renderToStaticMarkup(
      <DailyProgress
        focusMinutes={20}
        targetMinutes={25}
        progressPercent={80}
        remainingMinutes={5}
        adaptiveTarget={sampleRec}
        adaptiveTargetEnabled={true}
      />
    );
    expect(collapsedHtml).toContain("Your recent focus pattern supports a 30-minute target");
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).toContain("Adjust");
    expect(collapsedHtml).toContain("Accept 30m");
    expect(collapsedHtml).toContain("Dismiss");
    expect(collapsedHtml).not.toContain("Target options:");
    expect(collapsedHtml).not.toContain("Based on 6 successful days");

    // Interactive Adjust toggle, Accept, and Dismiss callbacks
    vi.resetModules();
    const runner = createHookRunner();
    vi.doMock("react", async () => {
      const actual = await vi.importActual("react");
      return {
        ...actual,
        default: {
          ...actual,
          memo: (c) => c,
          useState: (i) => runner.useState(i),
          useRef: (i) => runner.useRef(i),
          useMemo: (f, d) => runner.useMemo(f, d),
          useCallback: (f, d) => runner.useCallback(f, d),
          useEffect: (f, d) => runner.useEffect(f, d),
        },
        useState: (i) => runner.useState(i),
        useRef: (i) => runner.useRef(i),
        useMemo: (f, d) => runner.useMemo(f, d),
        useCallback: (f, d) => runner.useCallback(f, d),
        useEffect: (f, d) => runner.useEffect(f, d),
      };
    });
    const onApplyTarget = vi.fn().mockResolvedValue({ ok: true });
    const onDismissTarget = vi.fn().mockResolvedValue({ ok: true });
    const { default: HookedDailyProgress } = await import("../components/DailyProgress.jsx");

    const renderProgress = () => {
      runner.beginRender();
      const tree = HookedDailyProgress({
        focusMinutes: 20,
        targetMinutes: 25,
        progressPercent: 80,
        remainingMinutes: 5,
        adaptiveTarget: sampleRec,
        adaptiveTargetEnabled: true,
        onApplyTarget,
        onDismissTarget,
      });
      runner.flushEffects();
      return tree;
    };

    let tree = renderProgress();
    const adjustBtn = findElement(
      tree,
      (el) => el.props && "aria-expanded" in el.props && getText(el).includes("Adjust")
    );
    expect(adjustBtn).toBeTruthy();
    expect(adjustBtn.props["aria-expanded"]).toBe(false);

    // Expand Adjust panel
    adjustBtn.props.onClick();
    tree = renderProgress();
    expect(findElement(tree, (el) => el.props?.id === "adaptive-target-adjust-rec-p1b")).toBeTruthy();
    expect(findElement(tree, (el) => el.type === "span" && getText(el).includes("Target options:"))).toBeTruthy();

    // Accept button works with selected target
    const acceptBtn = findElement(
      tree,
      (el) => el.props && typeof el.props.onClick === "function" && getText(el).includes("Accept 30m")
    );
    await acceptBtn.props.onClick();
    expect(onApplyTarget).toHaveBeenCalledWith(30, "rec-p1b");

    // Re-render fresh & trigger Dismiss
    runner.reset();
    tree = renderProgress();
    const dismissBtn = findElement(
      tree,
      (el) => el.props?.["aria-label"] === "Dismiss adaptive target recommendation"
    );
    await dismissBtn.props.onClick();
    expect(onDismissTarget).toHaveBeenCalledWith("rec-p1b");
  });

  it("5. Partial-failure states in DailyProgress, StreakSummary, and DayAtAGlance never fake zero progress or fabricated insights", () => {
    const onRetry = vi.fn();

    const progressUnavailHtml = renderToStaticMarkup(
      <DailyProgress isUnavailable={true} onRetry={onRetry} />
    );
    expect(progressUnavailHtml).toContain("Unavailable");
    expect(progressUnavailHtml).toContain("Could not load daily focus progress and target.");
    expect(progressUnavailHtml).toContain("Retry");
    expect(progressUnavailHtml).not.toContain("0m / 25m");
    expect(progressUnavailHtml).not.toContain("0% of daily target");

    const progressStaleHtml = renderToStaticMarkup(
      <DailyProgress
        focusMinutes={20}
        targetMinutes={30}
        progressPercent={67}
        remainingMinutes={10}
        isUnavailable={false}
        refreshError="Network blip"
        onRetry={onRetry}
      />
    );
    expect(progressStaleHtml).toContain("20m / 30m");
    expect(progressStaleHtml).toContain("showing last loaded data");

    const streakUnavailHtml = renderToStaticMarkup(
      <StreakSummary isUnavailable={true} onRetry={onRetry} />
    );
    expect(streakUnavailHtml).toContain("Unavailable");
    expect(streakUnavailHtml).toContain("Could not load streak right now.");
    expect(streakUnavailHtml).not.toContain("0 days");

    const glancePartialHtml = renderToStaticMarkup(
      <DayAtAGlance
        todayTasks={[]}
        routineOccurrences={[]}
        streakUnavailable={true}
        insightUnavailable={true}
        onRetry={onRetry}
      />
    );
    expect(glancePartialHtml).toContain("Could not load daily focus goal.");
    expect(glancePartialHtml).toContain("Could not load today&#x27;s focus insights.");
    expect(glancePartialHtml).not.toContain("Complete a focus session today to start building");
  });

  it("6 & 7. computeDayWorkloadSummary & DayAtAGlance prevent double counting, flag incomplete estimates, and separate workload from focus target", () => {
    const summary = computeDayWorkloadSummary({
      todayTasks: [
        { _id: "t1", title: "API refactor", status: "todo", estimatedMinutes: 45 },
        { _id: "t2", title: "Unestimated task", status: "todo", estimatedMinutes: null },
        { _id: "t3", title: "Completed task", status: "completed", estimatedMinutes: 60 },
        {
          _id: "t4",
          title: "Task already mirroring routine step",
          status: "todo",
          estimatedMinutes: 15,
          routineOccurrenceId: "occ-dup",
          routineStepOccurrenceId: "step-dup",
        },
      ],
      routineOccurrences: [
        // Step-dup already covered by t4 -> only step-2 counts (20m)
        {
          id: "occ-dup",
          status: "in_progress",
          estimatedMinutes: 35,
          totalSteps: 2,
          steps: [
            { id: "step-dup", title: "Step 1", status: "pending", estimatedMinutes: 15 },
            { id: "step-2", title: "Step 2", status: "pending", estimatedMinutes: 20 },
          ],
        },
        // Unrepresented single-step routine with occurrence estimate (30m)
        {
          id: "occ-solo",
          status: "pending",
          estimatedMinutes: 30,
          totalSteps: 1,
          steps: [{ id: "step-solo", title: "Read", status: "pending" }],
        },
        // Linked to existing task t1 via taskId -> must NOT double count 45m
        {
          id: "occ-linked",
          status: "pending",
          taskId: "t1",
          estimatedMinutes: 45,
          totalSteps: 1,
          steps: [{ id: "step-linked", taskId: "t1", status: "pending", estimatedMinutes: 45 }],
        },
        // Completed & skipped routines ignored
        { id: "occ-done", status: "completed", estimatedMinutes: 20, steps: [] },
        { id: "occ-skip", status: "skipped", estimatedMinutes: 20, steps: [] },
      ],
    });

    // 45 (t1) + 15 (t4) + 20 (step-2) + 30 (occ-solo) = 110m (1h 50m)
    expect(summary.estimatedMinutes).toBe(110);
    expect(summary.totalRemainingItems).toBe(5); // 3 incomplete tasks + 2 remaining routines
    expect(summary.estimatedItemsCount).toBe(4);
    expect(summary.missingEstimatesCount).toBe(1);
    expect(summary.hasIncompleteEstimates).toBe(true);

    const glanceHtml = renderToStaticMarkup(
      <DayAtAGlance
        todayTasks={[
          { _id: "t1", status: "todo", estimatedMinutes: 45 },
          { _id: "t2", status: "todo" },
        ]}
        routineOccurrences={[
          { id: "r1", status: "completed", totalSteps: 1, steps: [{ id: "s1", status: "completed" }] },
        ]}
        completedTasksCount={1}
        totalTasksCount={3}
        completedRoutinesCount={1}
        totalRoutinesCount={1}
        targetMinutes={25}
        remainingFocusMinutes={10}
        insight={{ sessions: 2, focus_blocks: 3, longest_focus: 1500 }}
      />
    );
    expect(glanceHtml).toContain("Day at a Glance");
    expect(glanceHtml).toContain("Remaining Workload");
    expect(glanceHtml).toContain("~45m");
    expect(glanceHtml).toContain("1 of 2 remaining items (1 unestimated)");
    expect(glanceHtml).toContain("Daily Focus Goal");
    expect(glanceHtml).toContain("10m left");
    expect(glanceHtml).toContain("Daily target: 25m");
    expect(glanceHtml).toContain("1 of 3");
    expect(glanceHtml).toContain("All done");
    expect(glanceHtml).toContain("Completed 2 focus sessions (3 focus blocks). Longest stretch: 25m.");

    // When all remaining items lack estimates, clear explicit state shown
    const unestimatedHtml = renderToStaticMarkup(
      <DayAtAGlance
        todayTasks={[{ _id: "t1", status: "todo" }]}
        routineOccurrences={[]}
        completedTasksCount={0}
        totalTasksCount={1}
        targetMinutes={25}
        remainingFocusMinutes={25}
      />
    );
    expect(unestimatedHtml).toContain("Unestimated");
    expect(unestimatedHtml).toContain("Time estimates not set for 1 remaining item.");
  });

  it("8, 9 & 10. Removes nested scrollbars, adds progressive step disclosure, aligns TodaySkeleton, and preserves desktop/mobile order", () => {
    // 1. No nested max-h/overflow-y-auto in TodayWork, TodayRoutines, TodayRoutineItem
    for (const rel of [
      "features/today/components/TodayWork.jsx",
      "features/today/components/TodayRoutines.jsx",
      "features/today/components/TodayRoutineItem.jsx",
    ]) {
      const src = fs.readFileSync(path.join(FRONTEND_SRC, rel), "utf8");
      expect(src).not.toMatch(/overflow-y-auto|max-h-\[/);
    }

    // 2. Large routine (>6 steps) discloses progressively instead of inner scroll
    const manySteps = Array.from({ length: 8 }, (_, idx) => ({
      id: `s-${idx + 1}`,
      title: `Step ${idx + 1}`,
      status: "pending",
    }));
    const routineHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayRoutineItem
          occurrence={{
            id: "occ-large",
            title: "Full Routine",
            status: "pending",
            totalSteps: 8,
            completedSteps: 0,
            steps: manySteps,
          }}
          initiallyExpanded={true}
          onCompleteStep={vi.fn()}
          onSkipOccurrence={vi.fn()}
          onUnskipOccurrence={vi.fn()}
          onStartFocusStep={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(routineHtml).toContain("Step 6");
    expect(routineHtml).not.toContain("Step 7");
    expect(routineHtml).toContain("Show all 8 steps (2 more)");

    // 3. Compact empty states when 0 tasks / 0 routines
    const emptyWorkHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayWork
          tasks={[]}
          completedTasks={[]}
          goals={[]}
          isAddingTask={false}
          setIsAddingTask={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(emptyWorkHtml).toContain("Your today task list will appear here.");
    expect(emptyWorkHtml).not.toContain("No tasks scheduled for today");

    const emptyRoutinesHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayRoutines occurrences={[]} />
      </MemoryRouter>
    );
    expect(emptyRoutinesHtml).toContain("No routines scheduled for today.");
    expect(emptyRoutinesHtml).toContain("Set up routines");

    // 4. QuickContext and TodayInsight removed cleanly
    expect(fs.existsSync(path.join(FRONTEND_SRC, "features/today/components/QuickContext.jsx"))).toBe(false);
    expect(fs.existsSync(path.join(FRONTEND_SRC, "features/today/components/TodayInsight.jsx"))).toBe(false);

    // 5. TodaySkeleton reflects updated unified structure
    const skeletonHtml = renderToStaticMarkup(<TodaySkeleton />);
    expect(skeletonHtml).toContain('data-testid="today-skeleton"');
    expect(skeletonHtml).toContain("h-64");

    // 6. UserDashboard uses 1440px max-width desktop container, min-w-0 grid tracks, and preserves desktop/mobile order
    const dashboardSrc = fs.readFileSync(
      path.join(FRONTEND_SRC, "pages/user/dashboard/UserDashboard.jsx"),
      "utf8"
    );
    expect(dashboardSrc).toContain("w-full max-w-[1440px] mx-auto");
    expect(dashboardSrc).toContain("px-5 sm:px-7 md:px-10 2xl:px-14");
    expect(dashboardSrc).not.toContain("max-w-6xl");
    expect(dashboardSrc.indexOf("<TodayWork")).toBeLessThan(dashboardSrc.indexOf("<DayAtAGlance"));
    expect(dashboardSrc).toContain("lg:col-span-7 xl:col-span-8 space-y-6 min-w-0");
    expect(dashboardSrc).toContain("lg:col-span-5 xl:col-span-4 lg:sticky lg:top-8 min-w-0");
  });
});
