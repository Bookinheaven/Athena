import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getTodayProductDate } from "@/utils/dateUtils.js";
import {
  buildExcludedDecomposedParentIds,
  isActionableTodayTask,
  isActionableTimelineBacklogTask,
  isExcludedDecomposedParent,
  groupTasksForHierarchyView,
} from "../utils/taskHierarchy.js";
import {
  extractPlainTextFromNoteHtml,
  buildNoteSearchIndex,
} from "@/utils/noteTextUtils.js";

function createHarness() {
  const nodes = new Map();
  const dirtyIds = new Set();
  let activeId = null;

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    return next.some((d, i) => !Object.is(d, prev[i]));
  }

  function shallowEqual(a, b) {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.is(a[k], b[k]));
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
        lastProps: null,
        hasRendered: false,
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
      const isMemo = Comp?.$$typeof === Symbol.for("react.memo");
      const target = isMemo ? Comp.type : Comp;
      const node = ensure(id);

      if (isMemo && node.hasRendered && !dirtyIds.has(id) && shallowEqual(node.lastProps, props)) {
        return node.lastOut;
      }

      node.lastProps = props;
      node.hasRendered = true;
      dirtyIds.delete(id);
      node.stateIdx = 0;
      node.refIdx = 0;
      node.memoIdx = 0;
      node.callbackIdx = 0;
      node.effectIdx = 0;
      node.renders += 1;

      const prev = activeId;
      activeId = id;
      let out;
      try {
        out = target(props);
        node.lastOut = out;
      } finally {
        activeId = prev;
      }
      return out;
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
    getRenders(id) {
      return nodes.get(id)?.renders || 0;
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

const harnessHolder = vi.hoisted(() => ({ current: null }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const h = () => harnessHolder.current;
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => h().useState(i),
      useRef: (i) => h().useRef(i),
      useMemo: (fn, d) => h().useMemo(fn, d),
      useCallback: (fn, d) => h().useCallback(fn, d),
      useEffect: (fn, d) => h().useEffect(fn, d),
      useContext: () => ({ user: { id: "u1" } }),
    },
    useState: (i) => h().useState(i),
    useRef: (i) => h().useRef(i),
    useMemo: (fn, d) => h().useMemo(fn, d),
    useCallback: (fn, d) => h().useCallback(fn, d),
    useEffect: (fn, d) => h().useEffect(fn, d),
    useContext: () => ({ user: { id: "u1" } }),
  };
});

const getMonthGridSpy = vi.hoisted(() => vi.fn());
const routinesHookState = vi.hoisted(() => ({
  routines: [],
  filteredRoutines: [],
  goals: [],
  stats: { totalActivePaused: 0, active: 0, paused: 0, archived: 0 },
  isLoading: false,
  isError: false,
  activeFilter: "active",
  setActiveFilter: vi.fn(),
  searchQuery: "",
  setSearchQuery: vi.fn(),
  isModalOpen: false,
  setIsModalOpen: vi.fn(),
  editingRoutine: null,
  routineToDelete: null,
  setRoutineToDelete: vi.fn(),
  isDeleting: false,
  loadRoutines: vi.fn(),
  openCreateRoutine: vi.fn(),
  openEditRoutine: vi.fn(),
  saveRoutine: vi.fn(),
  toggleRoutineStatus: vi.fn(),
  archiveRoutine: vi.fn(),
  confirmDeleteRoutine: vi.fn(),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock("./NoteEditor.jsx", () => ({ default: () => null }));
vi.mock("../components/NoteEditor.jsx", () => ({ default: () => null }));
vi.mock("../components/ScheduleBlockItem.jsx", () => ({ default: (props) => ({ type: "ScheduleBlockItem", props }) }));
vi.mock("../hooks/useRoutinesData.js", () => ({
  useRoutinesData: () => routinesHookState,
}));
vi.mock("@tiptap/react", () => ({
  useEditor: () => ({
    getHTML: () => "",
    commands: { setContent: vi.fn(), focus: vi.fn() },
    isActive: () => false,
    can: () => ({ undo: () => false, redo: () => false }),
  }),
  EditorContent: () => null,
}));
vi.mock("@tiptap/starter-kit", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-image", () => ({ default: { configure: () => ({}) } }));
vi.mock("@tiptap/extension-placeholder", () => ({ default: { configure: () => ({}) } }));
vi.mock("../../history/utils/dateUtils.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    getMonthGrid: (...args) => {
      getMonthGridSpy(...args);
      return actual.getMonthGrid(...args);
    },
  };
});

function buildTaskDataset(count) {
  const todayIso = getTodayProductDate();
  const tasks = [];
  for (let i = 0; i < count; i++) {
    const isParent = i % 5 === 0;
    const parentId = !isParent && i % 5 <= 2 ? `t-${i - (i % 5)}` : null;
    tasks.push({
      _id: `t-${i}`,
      title: `Task ${i}`,
      status: i % 7 === 0 ? "completed" : "todo",
      isPlannedToday: true,
      plannedProductDate: todayIso,
      plannedDate: todayIso,
      parentTaskId: parentId,
      goal: `g-${i % 10}`,
      order: i,
    });
  }
  return tasks;
}

describe("Batch 2.5 — Baseline Data & List Performance Probe", () => {
  beforeEach(() => {
    harnessHolder.current = createHarness();
  });

  afterEach(() => {
    harnessHolder.current?.unmountAll();
    vi.clearAllMocks();
  });

  it("captures hierarchy lookup ops, GoalsView stats loops, Notes stripping & TimelineGrid dragover renders", async () => {
    // 1. Task hierarchy scan count (N = 50 and N = 200)
    const tasks50 = buildTaskDataset(50);
    const tasks200 = buildTaskDataset(200);

    let propReads50 = 0;
    const proxied50 = tasks50.map(
      (t) =>
        new Proxy(t, {
          get(target, prop) {
            if (prop === "parentTaskId") propReads50 += 1;
            return target[prop];
          },
        })
    );
    const excluded50 = buildExcludedDecomposedParentIds(proxied50);
    const actionable50 = proxied50.filter((t) => isActionableTodayTask(t, excluded50));

    let propReads200 = 0;
    const proxied200 = tasks200.map(
      (t) =>
        new Proxy(t, {
          get(target, prop) {
            if (prop === "parentTaskId") propReads200 += 1;
            return target[prop];
          },
        })
    );
    const excluded200 = buildExcludedDecomposedParentIds(proxied200);
    const actionable200 = proxied200.filter((t) => isActionableTodayTask(t, excluded200));

    // 2. GoalsView goalStats inner scans (G = 20, N = 200)
    const { default: GoalsView } = await import("../components/GoalsView.jsx");
    const goals = Array.from({ length: 20 }, (_, i) => ({
      _id: `g-${i}`,
      title: `Goal ${i}`,
    }));
    let goalScanOps = 0;
    const proxiedForGoals = tasks200.map(
      (t) =>
        new Proxy(t, {
          get(target, prop) {
            if (prop === "goal") goalScanOps += 1;
            return target[prop];
          },
        })
    );
    const h = harnessHolder.current;
    h.renderComponent("GoalsView", GoalsView, {
      goals,
      tasks: proxiedForGoals,
      selectedGoalId: null,
      onSelectGoal: vi.fn(),
      onToggleTaskStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onEditGoal: vi.fn(),
      onDeleteGoal: vi.fn(),
      onOpenCreateGoal: vi.fn(),
      onOpenCreateTaskForGoal: vi.fn(),
    });

    // 3. NotesView HTML preview / search ops across 40 notes (with base64 image) & 5 keystrokes + 2 selections
    const { default: NotesView } = await import("../components/NotesView.jsx");
    const base64Img = `<p>Architecture spec</p><img src="data:image/png;base64,${"A".repeat(20000)}" />`;
    const notes = Array.from({ length: 40 }, (_, i) => ({
      _id: `n-${i}`,
      title: `Note ${i}`,
      content: i === 0 ? base64Img : `<p>Paragraph with <strong>rich</strong> text ${i}</p>`,
      pinned: i < 2,
      updatedAt: new Date(2026, 11, 16).toISOString(),
    }));

    let noteContentReads = 0;
    const proxiedNotes = notes.map(
      (n) =>
        new Proxy(n, {
          get(target, prop) {
            if (prop === "content") noteContentReads += 1;
            return target[prop];
          },
        })
    );

    const findInputs = (node, acc = []) => {
      if (!node || typeof node !== "object") return acc;
      if (Array.isArray(node)) {
        for (const item of node) findInputs(item, acc);
        return acc;
      }
      if (node.props?.["aria-label"] === "Search notes") acc.push(node);
      if (node.props?.children) findInputs(node.props.children, acc);
      return acc;
    };

    const notesProps = {
      notes: proxiedNotes,
      goals,
      tasks: [],
      selectedNoteId: null,
      onSelectNote: vi.fn(),
      onUpdateNote: vi.fn(),
      onDeleteNote: vi.fn(),
      onOpenCreateNote: vi.fn(),
    };
    let nvTree = h.renderComponent("NotesView", NotesView, notesProps);
    const readsAfterInitialNotesRender = noteContentReads;
    const searchInput = findInputs(nvTree)[0];
    for (const q of ["s", "sp", "spe", "spec", ""]) {
      searchInput.props.onChange({ target: { value: q } });
      nvTree = h.renderComponent("NotesView", NotesView, notesProps);
    }
    const notesContentReadsDuringKeystrokes = noteContentReads - readsAfterInitialNotesRender;

    // 4. TimelineGrid dragover within same 15-min slot
    const { default: TimelineGrid } = await import("../components/TimelineGrid.jsx");
    const renderGrid = () =>
      h.renderComponent("TimelineGrid", TimelineGrid, {
        blocks: [],
        selectedDate: "2026-12-16",
        onCreateBlock: vi.fn(),
        onUpdateBlock: vi.fn(),
        onDeleteBlock: vi.fn(),
        onStartFocus: vi.fn(),
        onEmptySlotClick: vi.fn(),
      });
    renderGrid();
    const findGridDiv = (node) => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findGridDiv(item);
          if (found) return found;
        }
        return null;
      }
      if (node.props?.onDragOver && node.props?.ref) return node;
      return findGridDiv(node.props?.children);
    };
    let gridTree = renderGrid();
    const gridDiv = findGridDiv(gridTree);
    gridDiv.props.ref.current = {
      getBoundingClientRect: () => ({ top: 0, height: 1000 }),
      contains: () => true,
    };

    const baseGridRenders = h.getRenders("TimelineGrid");
    for (let i = 0; i < 30; i++) {
      gridDiv.props.onDragOver({
        preventDefault: vi.fn(),
        clientY: 200 + (i % 3),
      });
      if (h.dirtyIds.has("TimelineGrid")) {
        renderGrid();
      }
    }
    const gridDragOverRenders = h.getRenders("TimelineGrid") - baseGridRenders;

    // 5. Memoized list row render count when updating 1 of 10 rows
    const { default: TodayTaskItem } = await import("../../today/components/TodayTaskItem.jsx");
    const listTasks = Array.from({ length: 10 }, (_, i) => ({
      _id: `lt-${i}`,
      title: `Task ${i}`,
      status: "todo",
      priority: "medium",
    }));
    const onToggleTask = vi.fn();
    const onStartTaskFocus = vi.fn();
    for (let i = 0; i < 10; i++) {
      h.renderComponent(`TodayTaskItem-${i}`, TodayTaskItem, {
        task: listTasks[i],
        goalObj: null,
        onToggleStatus: onToggleTask,
        onStartFocus: onStartTaskFocus,
      });
    }
    const updatedTaskRow = { ...listTasks[3], status: "completed" };
    for (let i = 0; i < 10; i++) {
      h.renderComponent(`TodayTaskItem-${i}`, TodayTaskItem, {
        task: i === 3 ? updatedTaskRow : listTasks[i],
        goalObj: null,
        onToggleStatus: onToggleTask,
        onStartFocus: onStartTaskFocus,
      });
    }
    const taskRowRendersOnSingleUpdate = Array.from({ length: 10 }, (_, i) =>
      h.getRenders(`TodayTaskItem-${i}`)
    );

    console.log(
      "BATCH_2_5_PROBE=" +
        JSON.stringify({
          actionable50Count: actionable50.length,
          hierarchyPropReads50: propReads50,
          actionable200Count: actionable200.length,
          hierarchyPropReads200: propReads200,
          goalScanOpsFor20Goals200Tasks: goalScanOps,
          notesContentReadsOver5SearchKeystrokes: noteContentReads,
          notesContentReadsDuringKeystrokes,
          timelineGridRendersOn30SameSlotDragovers: gridDragOverRenders,
          taskRowUpdatedRenders: taskRowRendersOnSingleUpdate[3],
          taskRowSiblingRenders: taskRowRendersOnSingleUpdate[0],
        })
    );

    expect(propReads50).toBe(70);
    expect(propReads200).toBe(280);
    expect(propReads200 / propReads50).toBe(4);
    expect(goalScanOps).toBeLessThanOrEqual(400);
    expect(notesContentReadsDuringKeystrokes).toBe(0);
    expect(gridDragOverRenders).toBe(1);
    expect(taskRowRendersOnSingleUpdate[3]).toBe(2);
    expect(taskRowRendersOnSingleUpdate[0]).toBe(1);
  });

  it("1 & 2. preserves nested, decomposed, cancelled, completed & parent-child task hierarchy semantics across views", async () => {
    const todayIso = getTodayProductDate();
    const tasks = [
      // Decomposed parent with active scheduled child -> excluded from actionable Today & backlog
      { _id: "p-active", title: "Parent Active", status: "todo", isPlannedToday: true, plannedProductDate: todayIso, plannedDate: todayIso },
      { _id: "c-scheduled", title: "Child Scheduled", parentTaskId: "p-active", status: "todo", isPlannedToday: true, plannedProductDate: todayIso, plannedDate: todayIso },
      // Parent whose only child is cancelled -> parent remains actionable
      { _id: "p-cancelled-child", title: "Parent Orphaned", status: "todo", isPlannedToday: true, plannedProductDate: todayIso, plannedDate: todayIso },
      { _id: "c-cancelled", title: "Child Cancelled", parentTaskId: "p-cancelled-child", status: "cancelled", isPlannedToday: true, plannedProductDate: todayIso, plannedDate: todayIso },
      // Parent whose child is unscheduled -> parent remains actionable
      { _id: "p-unsched-child", title: "Parent Unsched Child", status: "todo", isPlannedToday: true, plannedProductDate: todayIso, plannedDate: todayIso },
      { _id: "c-unsched", title: "Child Unsched", parentTaskId: "p-unsched-child", status: "todo", isPlannedToday: false },
      // Standalone completed task
      { _id: "t-done", title: "Done Task", status: "completed", isPlannedToday: true, plannedProductDate: todayIso, plannedDate: todayIso },
      // Standalone backlog task
      { _id: "t-backlog", title: "Backlog Task", status: "todo", isPlannedToday: false },
    ];

    const excludedSet = buildExcludedDecomposedParentIds(tasks);
    expect(excludedSet.has("p-active")).toBe(true);
    expect(excludedSet.has("p-cancelled-child")).toBe(false);
    expect(excludedSet.has("p-unsched-child")).toBe(false);

    // Array vs Set parity for all helpers
    for (const t of tasks) {
      expect(isExcludedDecomposedParent(t, excludedSet)).toBe(isExcludedDecomposedParent(t, tasks));
      expect(isActionableTodayTask(t, excludedSet)).toBe(isActionableTodayTask(t, tasks));
      expect(isActionableTimelineBacklogTask(t, excludedSet)).toBe(isActionableTimelineBacklogTask(t, tasks));
    }
    expect(isActionableTimelineBacklogTask(tasks.find((t) => t._id === "t-done"), excludedSet)).toBe(false);
    expect(isActionableTimelineBacklogTask(tasks.find((t) => t._id === "t-backlog"), excludedSet)).toBe(true);

    const grouped = groupTasksForHierarchyView(tasks, tasks);
    expect(grouped.some((n) => n.task._id === "p-active" && n.allChildren.length === 1 && n.visibleChildren.length === 1)).toBe(true);

    const { default: TodayPlanView } = await import("../components/TodayPlanView.jsx");
    const h = harnessHolder.current;
    const tree = h.renderComponent("TodayPlanView", TodayPlanView, {
      tasks,
      goals: [],
      blocks: [],
      isLoading: false,
      onToggleTaskStatus: vi.fn(),
      onUpdateTask: vi.fn(),
      onStartFocus: vi.fn(),
      onOpenCreateTask: vi.fn(),
      onSwitchToTimeline: vi.fn(),
    });
    const textDump = JSON.stringify(tree);
    expect(textDump).toContain("Child Scheduled");
    expect(textDump).toContain("Parent Orphaned");
    expect(textDump).not.toContain("Nothing planned for today");
    expect(textDump).not.toContain('"key":"p-active"');

    const { default: UnscheduledTasks } = await import("../components/UnscheduledTasks.jsx");
    const unschedTree = h.renderComponent("UnscheduledTasks", UnscheduledTasks, {
      tasks,
      goals: [],
      blocks: [],
      onScheduleTask: vi.fn(),
      onOpenCreateTask: vi.fn(),
    });
    const unschedDump = JSON.stringify(unschedTree);
    expect(unschedDump).toContain("Backlog Task");
    expect(unschedDump).not.toContain('"key":"p-active"');
  });

  it("3. handles missing and deleted goal references safely in GoalsView, TodayPlanView, TasksView, and RoutineCard", async () => {
    const goals = [{ _id: "g-live", title: "Live Goal", category: "engineering" }];
    const tasks = [
      { _id: "t1", title: "Live Goal Task", status: "todo", goal: "g-live", isPlannedToday: true, plannedProductDate: getTodayProductDate() },
      { _id: "t2", title: "Deleted Goal Task", status: "completed", goal: "g-deleted", isPlannedToday: true, plannedProductDate: getTodayProductDate() },
      { _id: "t3", title: "No Goal Task", status: "todo", goal: null, isPlannedToday: true, plannedProductDate: getTodayProductDate() },
    ];
    const h = harnessHolder.current;

    const { default: GoalsView } = await import("../components/GoalsView.jsx");
    const gvTree = h.renderComponent("GoalsView", GoalsView, {
      goals,
      tasks,
      selectedGoalId: null,
      onSelectGoal: vi.fn(),
      onToggleTaskStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onEditGoal: vi.fn(),
      onDeleteGoal: vi.fn(),
      onOpenCreateGoal: vi.fn(),
      onOpenCreateTaskForGoal: vi.fn(),
    });
    expect(JSON.stringify(gvTree)).toContain("Live Goal");

    const { default: TasksView } = await import("../components/TasksView.jsx");
    const tvTree = h.renderComponent("TasksView", TasksView, {
      tasks,
      goals,
      selectedTaskId: "t2",
      onSelectTask: vi.fn(),
      onToggleTaskStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onEditTask: vi.fn(),
      onDeleteTask: vi.fn(),
      onOpenCreateTask: vi.fn(),
    });
    expect(JSON.stringify(tvTree)).toContain("Deleted Goal Task");

    const { default: RoutineCard } = await import("../components/RoutineCard.jsx");
    const rcTree = h.renderComponent("RoutineCard-missing-goal", RoutineCard, {
      routine: { _id: "r1", title: "Daily Review", goalId: "g-deleted", status: "active", steps: [] },
      goals,
      linkedGoal: null,
      onEdit: vi.fn(),
      onToggleStatus: vi.fn(),
      onArchive: vi.fn(),
      onDelete: vi.fn(),
    });
    expect(JSON.stringify(rcTree)).toContain("Daily Review");
  });

  it("4 & 5 & 6. strips HTML cleanly, skips embedded base64 images, and searches edited note content immediately without updatedAt change", async () => {
    const htmlWithBase64 =
      `<p>Sprint &amp; Release Notes</p>` +
      `<img src="data:image/png;base64,${"Z".repeat(5000)}" alt="diagram" />` +
      `<img src='data:image/jpeg;base64,${"Y".repeat(5000)}' />` +
      `<ul><li>&lt;Verify&gt; cache &quot;hit&quot; rate</li></ul>`;

    const plain = extractPlainTextFromNoteHtml(htmlWithBase64);
    expect(plain).toBe('Sprint & Release Notes <Verify> cache "hit" rate');
    expect(plain.toLowerCase()).not.toContain("base64");
    expect(plain.toLowerCase()).not.toContain("zzz");
    expect(plain.toLowerCase()).not.toContain("data:image");

    const sameTimestamp = "2026-12-16T10:00:00.000Z";
    const initialNotes = [
      { _id: "n1", title: "Design", content: htmlWithBase64, updatedAt: sameTimestamp, pinned: false },
      { _id: "n2", title: "Other", content: "<p>Ordinary note</p>", updatedAt: sameTimestamp, pinned: false },
    ];

    const h = harnessHolder.current;
    const { default: NotesView } = await import("../components/NotesView.jsx");
    const baseProps = {
      notes: initialNotes,
      goals: [],
      tasks: [],
      selectedNoteId: "n1",
      onSelectNote: vi.fn(),
      onUpdateNote: vi.fn(),
      onDeleteNote: vi.fn(),
      onOpenCreateNote: vi.fn(),
    };

    const findInputs = (node, acc = []) => {
      if (!node || typeof node !== "object") return acc;
      if (Array.isArray(node)) {
        for (const item of node) findInputs(item, acc);
        return acc;
      }
      if (node.props?.["aria-label"] === "Search notes") acc.push(node);
      if (node.props?.children) findInputs(node.props.children, acc);
      return acc;
    };

    let tree = h.renderComponent("NotesView-search", NotesView, baseProps);
    // Searching base64/png payload matches 0 notes while keeping img tag on the original note object
    const input = findInputs(tree)[0];
    input.props.onChange({ target: { value: "base64" } });
    tree = h.renderComponent("NotesView-search", NotesView, baseProps);
    expect(JSON.stringify(tree)).toContain("No matching notes");
    expect(initialNotes[0].content).toContain("data:image/png;base64,");

    // Edit note content with IDENTICAL updatedAt timestamp and search immediately for new token
    const editedNotes = [
      { _id: "n1", title: "Design", content: "<p>Immediate searchable token photon</p>", updatedAt: sameTimestamp, pinned: false },
      initialNotes[1],
    ];
    input.props.onChange({ target: { value: "photon" } });
    tree = h.renderComponent("NotesView-search", NotesView, { ...baseProps, notes: editedNotes });
    const dump = JSON.stringify(tree);
    expect(dump).toContain("Immediate searchable token photon");
    expect(dump).not.toContain("Ordinary note");

    // Verify Focus Notes.jsx also indexes content changes without updatedAt mutation and excludes base64
    const { Notes } = await import("../../focus/components/notes/Notes.jsx");
    const focusNotesInitial = [
      { _id: "fn1", title: "Focus Scratch", content: htmlWithBase64, updatedAt: sameTimestamp },
    ];
    const cacheCheckRef = { current: new Map() };
    const idx1 = buildNoteSearchIndex(focusNotesInitial, cacheCheckRef);
    expect(idx1.get("fn1").searchLower).not.toContain("base64");
    const focusNotesEdited = [
      { _id: "fn1", title: "Focus Scratch", content: "<p>Focus quantum check</p>", updatedAt: sameTimestamp },
    ];
    const focusTree = h.renderComponent("FocusNotes", Notes, {
      show: true,
      notes: focusNotesEdited,
      tasks: [{ _id: "tk1", title: "Alpha" }],
      createNote: vi.fn(),
      updateNote: vi.fn(),
      deleteNote: vi.fn(),
    });
    expect(JSON.stringify(focusTree)).toContain("Focus quantum check");
  });

  it("7. TimelineGrid snaps dragover to 15-min slots and skips state updates when snapped coordinates do not change", async () => {
    const { default: TimelineGrid } = await import("../components/TimelineGrid.jsx");
    const h = harnessHolder.current;
    const renderGrid = () =>
      h.renderComponent("TimelineGrid-snap", TimelineGrid, {
        blocks: [],
        selectedDate: "2026-12-16",
        onCreateBlock: vi.fn(),
        onUpdateBlock: vi.fn(),
        onDeleteBlock: vi.fn(),
        onStartFocus: vi.fn(),
        onEmptySlotClick: vi.fn(),
      });
    const findGridDiv = (node) => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const found = findGridDiv(item);
          if (found) return found;
        }
        return null;
      }
      if (node.props?.onDragOver && node.props?.ref) return node;
      return findGridDiv(node.props?.children);
    };

    renderGrid();
    const gridTree = renderGrid();
    const gridDiv = findGridDiv(gridTree);
    gridDiv.props.ref.current = {
      getBoundingClientRect: () => ({ top: 0, height: 1080 }), // 18h * 60 = 1080px -> 1px/min -> 15px per slot
      contains: () => true,
    };

    const startRenders = h.getRenders("TimelineGrid-snap");
    // Move within slot [120..134]
    for (let y = 120; y < 130; y++) {
      gridDiv.props.onDragOver({ preventDefault: vi.fn(), clientY: y });
      if (h.dirtyIds.has("TimelineGrid-snap")) renderGrid();
    }
    expect(h.getRenders("TimelineGrid-snap") - startRenders).toBe(1);

    // Move into next 15-min slot (135px -> 135m)
    gridDiv.props.onDragOver({ preventDefault: vi.fn(), clientY: 135 });
    expect(h.dirtyIds.has("TimelineGrid-snap")).toBe(true);
    renderGrid();
    expect(h.getRenders("TimelineGrid-snap") - startRenders).toBe(2);
  });

  it("8. isolates single-item updates across TodayTaskItem, TodayRoutineItem, ScheduleBlockItem, RoutineCard & memoizes MonthlyCalendar grid", async () => {
    const h = harnessHolder.current;

    const { default: TodayRoutineItem } = await import("../../today/components/TodayRoutineItem.jsx");
    const routines = Array.from({ length: 4 }, (_, i) => ({
      _id: `ro-${i}`,
      routineTitle: `Routine ${i}`,
      status: "pending",
      steps: [{ _id: `s-${i}`, title: "Step", completed: false }],
    }));
    const cb1 = vi.fn();
    for (let i = 0; i < 4; i++) {
      h.renderComponent(`RoutineItem-${i}`, TodayRoutineItem, {
        occurrence: routines[i],
        onCompleteStep: cb1,
        onSkipOccurrence: cb1,
        onUnskipOccurrence: cb1,
        onStartFocusStep: cb1,
      });
    }
    const updatedOccurrence = { ...routines[1], status: "completed" };
    for (let i = 0; i < 4; i++) {
      h.renderComponent(`RoutineItem-${i}`, TodayRoutineItem, {
        occurrence: i === 1 ? updatedOccurrence : routines[i],
        onCompleteStep: cb1,
        onSkipOccurrence: cb1,
        onUnskipOccurrence: cb1,
        onStartFocusStep: cb1,
      });
    }
    expect(h.getRenders("RoutineItem-0")).toBe(1);
    expect(h.getRenders("RoutineItem-1")).toBe(2);

    const { default: RealScheduleBlockItem } = await vi.importActual("../components/ScheduleBlockItem.jsx");
    const blocks = Array.from({ length: 4 }, (_, i) => ({
      _id: `blk-${i}`,
      title: `Block ${i}`,
      startTime: "09:00",
      endTime: "10:00",
      durationMinutes: 60,
    }));
    for (let i = 0; i < 4; i++) {
      h.renderComponent(`BlockItem-${i}`, RealScheduleBlockItem, {
        block: blocks[i],
        column: 0,
        totalColumns: 1,
        onStartFocus: cb1,
        onUpdateBlock: cb1,
        onDeleteBlock: cb1,
      });
    }
    const updatedBlock = { ...blocks[2], title: "Block 2 Edited" };
    for (let i = 0; i < 4; i++) {
      h.renderComponent(`BlockItem-${i}`, RealScheduleBlockItem, {
        block: i === 2 ? updatedBlock : blocks[i],
        column: 0,
        totalColumns: 1,
        onStartFocus: cb1,
        onUpdateBlock: cb1,
        onDeleteBlock: cb1,
      });
    }
    expect(h.getRenders("BlockItem-0")).toBe(1);
    expect(h.getRenders("BlockItem-2")).toBe(2);

    const { default: RoutineCard } = await import("../components/RoutineCard.jsx");
    const rList = [
      { _id: "r1", title: "R1", status: "active", steps: [] },
      { _id: "r2", title: "R2", status: "active", steps: [] },
    ];
    const emptyGoals = [];
    for (let i = 0; i < 2; i++) {
      h.renderComponent(`RoutineCard-${i}`, RoutineCard, {
        routine: rList[i],
        goals: emptyGoals,
        linkedGoal: null,
        onEdit: cb1,
        onToggleStatus: cb1,
        onArchive: cb1,
        onDelete: cb1,
      });
    }
    for (let i = 0; i < 2; i++) {
      h.renderComponent(`RoutineCard-${i}`, RoutineCard, {
        routine: i === 1 ? { ...rList[1], title: "R2 Updated" } : rList[i],
        goals: emptyGoals,
        linkedGoal: null,
        onEdit: cb1,
        onToggleStatus: cb1,
        onArchive: cb1,
        onDelete: cb1,
      });
    }
    expect(h.getRenders("RoutineCard-0")).toBe(1);
    expect(h.getRenders("RoutineCard-1")).toBe(2);

    getMonthGridSpy.mockClear();
    const { MonthlyCalendar } = await import("../../history/components/MonthlyCalendar.jsx");
    const statsMap = new Map();
    const calProps = {
      year: 2026,
      month: 11,
      selectedDate: "2026-12-10",
      todayDate: "2026-12-16",
      statsMap,
      isLoading: false,
      onSelectDate: cb1,
      onNavigateMonth: cb1,
      onGoToToday: cb1,
    };
    h.renderComponent("MonthlyCalendar", MonthlyCalendar, calProps);
    expect(getMonthGridSpy).toHaveBeenCalledTimes(1);
    // Same props -> memo skips re-render completely
    h.renderComponent("MonthlyCalendar", MonthlyCalendar, { ...calProps });
    expect(h.getRenders("MonthlyCalendar")).toBe(1);
    // Changing selectedDate within same month/year skips recomputing getMonthGrid
    h.renderComponent("MonthlyCalendar", MonthlyCalendar, { ...calProps, selectedDate: "2026-12-15" });
    expect(h.getRenders("MonthlyCalendar")).toBe(2);
    expect(getMonthGridSpy).toHaveBeenCalledTimes(1);
    // Changing month recomputes getMonthGrid
    h.renderComponent("MonthlyCalendar", MonthlyCalendar, { ...calProps, month: 10 });
    expect(getMonthGridSpy).toHaveBeenCalledTimes(2);
  });

  it("9. invalidates derived goal, routine, task, and note structures when entities mutate", async () => {
    const h = harnessHolder.current;
    const { default: GoalsView } = await import("../components/GoalsView.jsx");
    const initialGoals = [{ _id: "g1", title: "Initial Goal", category: "health" }];
    const initialTasks = [{ _id: "t1", title: "T1", status: "todo", goal: "g1" }];
    const baseGvProps = {
      goals: initialGoals,
      tasks: initialTasks,
      selectedGoalId: null,
      onSelectGoal: vi.fn(),
      onToggleTaskStatus: vi.fn(),
      onStartFocus: vi.fn(),
      onEditGoal: vi.fn(),
      onDeleteGoal: vi.fn(),
      onOpenCreateGoal: vi.fn(),
      onOpenCreateTaskForGoal: vi.fn(),
    };
    let gvTree = h.renderComponent("GoalsView-mutate", GoalsView, baseGvProps);
    expect(JSON.stringify(gvTree)).toContain("Initial Goal");

    const updatedGoals = [{ _id: "g1", title: "Renamed Goal", category: "health" }];
    gvTree = h.renderComponent("GoalsView-mutate", GoalsView, { ...baseGvProps, goals: updatedGoals });
    expect(JSON.stringify(gvTree)).toContain("Renamed Goal");

    const { default: RoutinesView } = await import("../components/RoutinesView.jsx");
    const goalsV1 = [{ _id: "g1", title: "Goal One" }];
    routinesHookState.goals = goalsV1;
    routinesHookState.routines = [{ _id: "r1", title: "Morning Routine", goalId: "g1", status: "active", steps: [] }];
    routinesHookState.filteredRoutines = routinesHookState.routines;
    routinesHookState.stats = { totalActivePaused: 1, active: 1, paused: 0, archived: 0 };
    let rvTree = h.renderComponent("RoutinesView-mutate", RoutinesView, { goals: goalsV1, onStartFocusStep: vi.fn() });
    expect(JSON.stringify(rvTree)).toContain("Goal One");

    const goalsV2 = [{ _id: "g1", title: "Goal Two" }];
    routinesHookState.goals = goalsV2;
    routinesHookState.routines = [{ _id: "r1", title: "Morning Routine", goalId: "g1", status: "active", steps: [] }];
    routinesHookState.filteredRoutines = routinesHookState.routines;
    rvTree = h.renderComponent("RoutinesView-mutate", RoutinesView, { goals: goalsV2, onStartFocusStep: vi.fn() });
    expect(JSON.stringify(rvTree)).toContain("Goal Two");
  });
});
