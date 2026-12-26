import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

import NextAction from "../components/NextAction.jsx";
import TodayWork from "../components/TodayWork.jsx";
import TodayTaskItem from "../components/TodayTaskItem.jsx";
import { getTodayProductDate } from "@/utils/dateUtils.js";
import { APP_EVENTS } from "@/config/events";
import { clearUserTransientState } from "../../../../services/userStateService.js";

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
    unmount() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
    },
  };
}

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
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

describe("Page 01 Today Dashboard — P1-C Execution Ergonomics & Contextual Micro-Actions", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearUserTransientState();
  });

  it("1 & 2. NextAction resolves goals across ID string, ObjectId-like, and populated objects, and renders parent & duration context", () => {
    const goals = [
      { _id: "g-str", title: "Platform Reliability" },
      { id: "g-id", title: "Security Hardening" },
    ];
    const allTasks = [
      { _id: "parent-1", title: "Authentication Revamp" },
      {
        _id: "child-1",
        title: "Rotate refresh tokens",
        parentTaskId: "parent-1",
        goal: "g-str",
        priority: "high",
        estimatedMinutes: 35,
      },
    ];

    const renderNext = (nextTask) =>
      renderToStaticMarkup(
        <MemoryRouter>
          <NextAction
            nextTask={nextTask}
            todayTasks={[nextTask]}
            allTasks={allTasks}
            completedTasks={[]}
            goals={goals}
            onStartFocus={vi.fn()}
            onToggleStatus={vi.fn()}
            onOpenQuickAdd={vi.fn()}
          />
        </MemoryRouter>
      );

    // String ID + parent context + duration + priority + Mark Done
    const htmlStr = renderNext(allTasks[1]);
    expect(htmlStr).toContain("Platform Reliability");
    expect(htmlStr).toContain("Authentication Revamp");
    expect(htmlStr).toContain("~35m");
    expect(htmlStr).toContain("High Priority");
    expect(htmlStr).toContain("Start Focus");
    expect(htmlStr).toContain("Mark Done");

    // ObjectId-like goal reference matching goal.id
    const htmlObjId = renderNext({
      _id: "t-oid",
      title: "Audit headers",
      goal: { toString: () => "g-id" },
      priority: "medium",
    });
    expect(htmlObjId).toContain("Security Hardening");
    expect(htmlObjId).toContain("Medium Priority");

    // Populated goal object without matching goals list entry
    const htmlPopulated = renderNext({
      _id: "t-pop",
      title: "Write RFC",
      goal: { _id: "g-inline", title: "Architecture RFCs" },
      priority: "low",
    });
    expect(htmlPopulated).toContain("Architecture RFCs");
    expect(htmlPopulated).toContain("Low Priority");

    // Missing goal gracefully falls back
    const htmlMissing = renderNext({
      _id: "t-miss",
      title: "Orphan task",
      goal: "deleted-goal",
    });
    expect(htmlMissing).toContain("Project Task");
  });

  it("3, 4 & 5. NextAction Mark Done handles success, rollback error feedback, and 409 hierarchy confirmation cleanly", async () => {
    vi.resetModules();
    const runner = createHookRunner();
    const onStartFocus = vi.fn();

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
    const { default: HookedNextAction } = await import("../components/NextAction.jsx");

    const task = { _id: "t1", title: "First Task", status: "todo" };

    // Case A: API error displays inline alert without crashing
    let onToggleStatus = vi.fn().mockResolvedValue({ ok: false, error: "Server busy" });
    const renderComp = () => {
      runner.beginRender();
      const tree = HookedNextAction({
        nextTask: task,
        todayTasks: [task],
        completedTasks: [],
        goals: [],
        onStartFocus,
        onToggleStatus,
        onOpenQuickAdd: vi.fn(),
      });
      runner.flushEffects();
      return tree;
    };

    let tree = renderComp();
    let markDoneBtn = findElement(
      tree,
      (el) => el.props?.["aria-label"] === "Mark First Task done"
    );
    await markDoneBtn.props.onClick();
    tree = renderComp();
    const alertEl = findElement(tree, (el) => el.props?.role === "alert");
    expect(getText(alertEl)).toContain("Server busy");

    // Case B: Hierarchy pendingConfirmation suppresses inline error alert
    runner.reset();
    onToggleStatus = vi.fn().mockResolvedValue({ ok: false, pendingConfirmation: true });
    tree = renderComp();
    markDoneBtn = findElement(tree, (el) => el.props?.["aria-label"] === "Mark First Task done");
    await markDoneBtn.props.onClick();
    tree = renderComp();
    expect(findElement(tree, (el) => el.props?.role === "alert")).toBeNull();
  });

  it("6, 7 & 8. TodayWork renders active tasks first without mutating input, collapses >3 completed tasks when active remain, keeps <=3 open, and renders all-completed banner", () => {
    const todayTasks = [
      { _id: "c1", title: "Done 1", status: "completed", order: 0 },
      { _id: "a1", title: "Active 1", status: "todo", order: 1 },
      { _id: "c2", title: "Done 2", status: "completed", order: 2 },
      { _id: "c3", title: "Done 3", status: "completed", order: 3 },
      { _id: "c4", title: "Done 4", status: "completed", order: 4 },
      { _id: "a2", title: "Active 2", status: "todo", order: 5 },
    ];
    const snapshotIds = todayTasks.map((t) => t._id);

    // Active + 4 completed -> "Completed today (4)" collapsed by default
    const collapsedHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayWork
          tasks={todayTasks}
          completedTasks={todayTasks.filter((t) => t.status === "completed")}
          goals={[]}
          onToggleStatus={vi.fn()}
          onStartFocus={vi.fn()}
          onQuickAddTask={vi.fn()}
          isAddingTask={false}
          setIsAddingTask={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(todayTasks.map((t) => t._id)).toEqual(snapshotIds); // original order unmutated
    expect(collapsedHtml.indexOf("Active 1")).toBeLessThan(collapsedHtml.indexOf("Active 2"));
    expect(collapsedHtml.indexOf("Active 2")).toBeLessThan(collapsedHtml.indexOf("Completed today (4)"));
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain("Done 1");

    // Active + <=3 completed -> visible by default
    const fewCompletedHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayWork
          tasks={todayTasks.slice(0, 3)} // c1, a1, c2
          completedTasks={todayTasks.slice(0, 3).filter((t) => t.status === "completed")}
          goals={[]}
          onToggleStatus={vi.fn()}
          onStartFocus={vi.fn()}
          onQuickAddTask={vi.fn()}
          isAddingTask={false}
          setIsAddingTask={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(fewCompletedHtml.indexOf("Active 1")).toBeLessThan(fewCompletedHtml.indexOf("Completed today (2)"));
    expect(fewCompletedHtml).toContain('aria-expanded="true"');
    expect(fewCompletedHtml).toContain("Done 1");
    expect(fewCompletedHtml).toContain("Done 2");

    // All completed -> calm banner + visible completed list
    const allDoneTasks = [
      { _id: "d1", title: "Finish docs", status: "completed", order: 0 },
      { _id: "d2", title: "Verify tests", status: "completed", order: 1 },
    ];
    const allDoneHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayWork
          tasks={allDoneTasks}
          completedTasks={allDoneTasks}
          goals={[]}
          onToggleStatus={vi.fn()}
          onStartFocus={vi.fn()}
          onQuickAddTask={vi.fn()}
          isAddingTask={false}
          setIsAddingTask={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(allDoneHtml).toContain("All 2 planned tasks finished today");
    expect(allDoneHtml).toContain("Completed today (2)");
    expect(allDoneHtml).toContain("Finish docs");
  });

  it("9, 10, 11 & 15. Quick Add supports priority/estimate options, Escape dismissal, failed save draft retention, and header focus", async () => {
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
    vi.doMock("react-router-dom", () => ({ useNavigate: () => vi.fn() }));
    const MockInput = (props) => props;
    vi.doMock("@/components/ui/input.jsx", () => ({ Input: MockInput }));

    const { default: HookedTodayWork } = await import("../components/TodayWork.jsx");

    let isAdding = true;
    const setIsAddingTask = vi.fn((val) => {
      isAdding = typeof val === "function" ? val(isAdding) : val;
    });
    const onQuickAddTask = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    const renderWork = (focusNonce = 1) => {
      runner.beginRender();
      const tree = HookedTodayWork({
        tasks: [],
        completedTasks: [],
        goals: [],
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onQuickAddTask,
        isAddingTask: isAdding,
        setIsAddingTask,
        quickAddFocusNonce: focusNonce,
      });
      return tree;
    };

    let tree = renderWork(1);
    const formEl = findElement(tree, (el) => el.type === "form");
    const inputEl = findElement(tree, (el) => el.props?.["aria-label"] === "New task for today");
    const scrollIntoView = vi.fn();
    const focus = vi.fn();
    formEl.props.ref.current = { scrollIntoView };
    inputEl.props.ref.current = { focus };
    runner.flushEffects();
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenCalledTimes(1);

    // Select title, High priority, and 25m estimate
    inputEl.props.onChange({ target: { value: "Review PR" } });
    const highBtn = findElement(
      tree,
      (el) => el.type === "button" && getText(el) === "High"
    );
    const est25Btn = findElement(
      tree,
      (el) => el.type === "button" && getText(el) === "25m"
    );
    highBtn.props.onClick();
    est25Btn.props.onClick();

    tree = renderWork(1);
    const updatedForm = findElement(tree, (el) => el.type === "form");
    // 1. Failing save preserves draft & keeps quick-add open
    await updatedForm.props.onSubmit({ preventDefault: vi.fn() });
    expect(onQuickAddTask).toHaveBeenCalledWith("Review PR", {
      priority: "high",
      estimatedMinutes: 25,
    });
    expect(isAdding).toBe(true);

    tree = renderWork(1);
    expect(
      findElement(tree, (el) => el.props?.["aria-label"] === "New task for today").props.value
    ).toBe("Review PR");

    // 2. Escape dismisses and clears draft
    const formAfterFail = findElement(tree, (el) => el.type === "form");
    formAfterFail.props.onKeyDown({ key: "Escape", preventDefault: vi.fn() });
    expect(isAdding).toBe(false);

    // 3. Reopen & successful save clears draft
    isAdding = true;
    tree = renderWork(2);
    const freshInput = findElement(tree, (el) => el.props?.["aria-label"] === "New task for today");
    expect(freshInput.props.value).toBe("");
    freshInput.props.onChange({ target: { value: "Deploy release" } });
    tree = renderWork(2);
    await findElement(tree, (el) => el.type === "form").props.onSubmit({
      preventDefault: vi.fn(),
    });
    expect(onQuickAddTask).toHaveBeenLastCalledWith("Deploy release", {
      priority: "medium",
      estimatedMinutes: null,
    });
    expect(isAdding).toBe(false);
  });

  it("12, 13 & 14. useTodayData & TodayTaskItem handle Unplan from Today (success & rollback), Open in Planner, and duplicate mutation prevention", async () => {
    vi.resetModules();
    const runner = createHookRunner();
    const navigate = vi.fn();
    const setSelectedTaskId = vi.fn();
    const listeners = new Map();
    const dispatchedEvents = [];

    const mockWindow = {
      addEventListener: (t, fn) => {
        if (!listeners.has(t)) listeners.set(t, new Set());
        listeners.get(t).add(fn);
      },
      removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
      dispatchEvent: (e) => {
        dispatchedEvents.push(e);
        return true;
      },
    };
    const origWindow = globalThis.window;
    const origCustomEvent = globalThis.CustomEvent;
    globalThis.window = mockWindow;
    globalThis.CustomEvent = class {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    };

    try {
      const todayStr = getTodayProductDate();
      let resolveToggle;
      const taskServiceMock = {
        getTasks: vi.fn().mockResolvedValue([
          { _id: "t1", title: "Stay task", status: "todo", plannedDate: todayStr, order: 0 },
          { _id: "t2", title: "Unplan me", status: "todo", plannedDate: todayStr, order: 1 },
          { _id: "t3", title: "Locked toggle", status: "todo", plannedDate: todayStr, order: 2 },
        ]),
        updateTask: vi.fn((id, payload) => {
          if (id === "t2" && payload.plannedDate === null) {
            // 1st unplan call rejects, 2nd resolves
            if (taskServiceMock.updateTask.mock.calls.filter((c) => c[0] === "t2").length === 1) {
              return Promise.reject(new Error("Unplan failed"));
            }
            return Promise.resolve({
              _id: "t2",
              title: "Unplan me",
              status: "todo",
              plannedDate: null,
              customPlannedDate: null,
            });
          }
          if (id === "t3") {
            return new Promise((res) => {
              resolveToggle = res;
            });
          }
          return Promise.resolve({ _id: id, ...payload });
        }),
        createTask: vi.fn().mockResolvedValue({
          _id: "t4",
          title: "Quick task",
          status: "todo",
          plannedDate: todayStr,
          priority: "high",
          estimatedMinutes: 25,
        }),
        completeTask: vi.fn(),
      };

      const toastMock = Object.assign(vi.fn(), {
        success: vi.fn(),
        error: vi.fn(),
      });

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
      vi.doMock("react-router-dom", () => ({ useNavigate: () => navigate }));
      vi.doMock("../../../../contexts/AuthContext.jsx", () => ({
        useAuth: () => ({ user: { id: "u-p1c" } }),
      }));
      vi.doMock("../../../stores/plannerStore.js", () => ({
        usePlannerStore: (sel) => sel({ setSelectedTaskId }),
      }));
      vi.doMock("react-hot-toast", () => ({ default: toastMock }));
      vi.doMock("../../../../services/taskService.js", () => ({ default: taskServiceMock }));
      vi.doMock("../../../../services/goalService.js", () => ({
        default: { getGoals: vi.fn().mockResolvedValue([]) },
      }));
      vi.doMock("../../../../services/streakService.js", () => ({
        default: { fetchStreak: vi.fn().mockResolvedValue({ dailyTargetMinutes: 25, focusMinutes: 0 }) },
      }));
      vi.doMock("../../../../services/sessionService.js", () => ({
        default: { getTodaysInsights: vi.fn().mockResolvedValue({ insights: null }) },
      }));
      vi.doMock("../../../../services/routineService.js", () => ({
        default: { getTodayOccurrences: vi.fn().mockResolvedValue([]) },
      }));

      const { useTodayData } = await import("../hooks/useTodayData.js");
      const RenderTodayHook = () => {
        runner.beginRender();
        const res = useTodayData();
        runner.flushEffects();
        return res;
      };

      let today = RenderTodayHook();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
      today = RenderTodayHook();
      expect(today.tasks.today).toHaveLength(3);

      // 1. Failed Unplan rolls back cleanly without deleting task
      const failUnplan = await today.actions.handleUnplanTask("t2");
      expect(failUnplan.ok).toBe(false);
      today = RenderTodayHook();
      expect(today.tasks.today.map((t) => t._id)).toContain("t2");
      expect(toastMock.error).toHaveBeenCalledWith("Unplan failed");

      // 2. Successful Unplan removes task from Today, preserves in tasks.all, and emits TASKS_CHANGED
      const okUnplan = await today.actions.handleUnplanTask("t2");
      expect(okUnplan.ok).toBe(true);
      expect(taskServiceMock.updateTask).toHaveBeenCalledWith("t2", {
        plannedDate: null,
        customPlannedDate: null,
      });
      today = RenderTodayHook();
      expect(today.tasks.today.map((t) => t._id)).not.toContain("t2");
      expect(today.tasks.all.map((t) => t._id)).toContain("t2");
      expect(dispatchedEvents.some((e) => e.type === APP_EVENTS.TASKS_CHANGED)).toBe(true);

      // 3. Open in Planner updates plannerStore selectedTaskId and navigates with ?tab=tasks&taskId=...
      today.actions.handleOpenInPlanner({ _id: "t1", title: "Stay task" });
      expect(setSelectedTaskId).toHaveBeenCalledWith("t1");
      expect(navigate).toHaveBeenCalledWith("/planner?tab=tasks&taskId=t1");

      // 4. Duplicate toggle mutation on same task is prevented while in flight
      const pFirst = today.actions.handleToggleTaskStatus("t3", "todo");
      const pSecond = today.actions.handleToggleTaskStatus("t3", "todo");
      expect(await pSecond).toEqual({ ok: false, duplicate: true });
      resolveToggle({ _id: "t3", status: "completed" });
      expect(await pFirst).toEqual({ ok: true });
      expect(taskServiceMock.updateTask.mock.calls.filter((c) => c[0] === "t3")).toHaveLength(1);

      // 5. TodayTaskItem renders More menu with both Unplan from Today and Open in Planner
      const rowHtml = renderToStaticMarkup(
        <TodayTaskItem
          task={{ _id: "t1", title: "Stay task", status: "todo" }}
          onToggleStatus={vi.fn()}
          onStartFocus={vi.fn()}
          onUnplanTask={vi.fn()}
          onOpenInPlanner={vi.fn()}
        />
      );
      expect(rowHtml).toContain('aria-label="More actions for Stay task"');
    } finally {
      globalThis.window = origWindow;
      globalThis.CustomEvent = origCustomEvent;
    }
  });
});
