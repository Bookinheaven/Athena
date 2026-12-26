import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const testHarness = vi.hoisted(() => {
  const states = [];
  const refs = [];
  const effects = [];
  const callbacks = [];
  let stateIdx = 0;
  let refIdx = 0;
  let effectIdx = 0;
  let cbIdx = 0;

  return {
    reset() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
      states.length = 0;
      refs.length = 0;
      effects.length = 0;
      callbacks.length = 0;
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      cbIdx = 0;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      effectIdx = 0;
      cbIdx = 0;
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
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useCallback(fn, deps) {
      const idx = cbIdx++;
      const prev = callbacks[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        callbacks[idx] = { fn, deps };
      }
      return callbacks[idx].fn;
    },
    useMemo(fn) {
      return fn();
    },
    useEffect(fn, deps) {
      const idx = effectIdx++;
      const prev = effects[idx];
      const changed =
        !prev ||
        !deps ||
        !prev.deps ||
        deps.length !== prev.deps.length ||
        deps.some((d, i) => !Object.is(d, prev.deps[i]));
      effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
    flushEffects() {
      for (const eff of effects) {
        if (eff && eff.pending) {
          eff.pending = false;
          if (typeof eff.cleanup === "function") {
            eff.cleanup();
          }
          eff.cleanup = eff.fn();
        }
      }
    },
    cleanupAllEffects() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
    },
  };
});

const mockUserService = vi.hoisted(() => ({
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  resetSettings: vi.fn(),
}));

const mockStreakService = vi.hoisted(() => ({
  fetchStreak: vi.fn(),
  updateTargetSettings: vi.fn(),
}));

const mockTaskOccurrenceService = vi.hoisted(() => ({
  rollover: vi.fn(),
}));

const mockTaskService = vi.hoisted(() => ({
  updateTask: vi.fn(),
  createTask: vi.fn(),
  getTasks: vi.fn(),
}));

const mockPlannerService = vi.hoisted(() => ({ getPlanner: vi.fn() }));
const mockGoalService = vi.hoisted(() => ({ getGoals: vi.fn() }));
const mockNotesService = vi.hoisted(() => ({ getNotes: vi.fn() }));
const mockSessionService = vi.hoisted(() => ({ getActiveSession: vi.fn() }));
const mockRoutineService = vi.hoisted(() => ({ getRoutines: vi.fn() }));
const mockToast = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock("react", () => ({
  default: {
    useState: (i) => testHarness.useState(i),
    useRef: (i) => testHarness.useRef(i),
    useCallback: (fn, d) => testHarness.useCallback(fn, d),
    useMemo: (fn) => testHarness.useMemo(fn),
    useEffect: (fn, d) => testHarness.useEffect(fn, d),
  },
  useState: (i) => testHarness.useState(i),
  useRef: (i) => testHarness.useRef(i),
  useCallback: (fn, d) => testHarness.useCallback(fn, d),
  useMemo: (fn) => testHarness.useMemo(fn),
  useEffect: (fn, d) => testHarness.useEffect(fn, d),
}));

vi.mock("react-router-dom", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to, ...props }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock("../../../../contexts/AuthContext.jsx", () => ({
  useAuth: () => ({ user: { id: "user-1" } }),
}));
vi.mock("react-hot-toast", () => ({ default: mockToast }));
vi.mock("../../../../services/plannerService.js", () => ({ default: mockPlannerService }));
vi.mock("../../../../services/goalService.js", () => ({ default: mockGoalService }));
vi.mock("../../../../services/notesService.js", () => ({ default: mockNotesService }));
vi.mock("../../../../services/sessionService.js", () => ({ default: mockSessionService }));
vi.mock("../../../../services/routineService.js", () => ({ default: mockRoutineService }));
vi.mock("../../../stores/plannerStore.js", () => ({
  usePlannerStore: (selector) => {
    const store = {
      setSelectedTaskId: vi.fn(),
      setSelectedGoalId: vi.fn(),
      setSelectedNoteId: vi.fn(),
    };
    return typeof selector === "function" ? selector(store) : store;
  },
}));

vi.mock("../../../../services/userService.js", () => ({ default: mockUserService }));
vi.mock("@services/streakService", () => ({ default: mockStreakService }));
vi.mock("../../../../services/taskOccurrenceService.js", () => ({ default: mockTaskOccurrenceService }));
vi.mock("../../../../services/taskService.js", () => ({ default: mockTaskService }));
vi.mock("@/components/ConfirmModal", () => ({ ConfirmModal: () => null }));
vi.mock("@/components/ui/dialog.jsx", () => ({
  Dialog: ({ children }) => children,
  DialogContent: ({ children }) => children,
  DialogHeader: ({ children }) => children,
  DialogTitle: ({ children }) => children,
  DialogDescription: ({ children }) => children,
}));
vi.mock("@/components/ui/button.jsx", () => ({
  Button: (props) => ({ type: "button-comp", props }),
}));
vi.mock("@/components/ui/button", () => ({
  Button: (props) => ({ type: "button-comp", props }),
}));
vi.mock("@/components/ui/badge.jsx", () => ({
  Badge: ({ children }) => children,
}));
vi.mock("@/components/ui/input.jsx", () => ({
  Input: (props) => ({ type: "input-comp", props }),
}));
vi.mock("@/components/ui/textarea.jsx", () => ({
  Textarea: (props) => ({ type: "textarea-comp", props }),
}));

import DailyCloseoutModal, {
  reconcileCloseoutSelection,
} from "../../today/components/DailyCloseoutModal.jsx";
import FocusSettings, {
  validateFocusDurationMinutesInput,
} from "../components/FocusSettings.jsx";
import { useFocusSettings } from "../../focus/hooks/useFocusSettings.js";
import TaskModal from "../../planner/components/TaskModal.jsx";
import { usePlannerData } from "../../planner/hooks/usePlannerData.js";

function expandNode(node) {
  if (
    node &&
    typeof node === "object" &&
    !Array.isArray(node) &&
    typeof node.type === "function" &&
    node.type.name === "ToggleRow"
  ) {
    return node.type(node.props);
  }
  return node;
}

function findElements(rawNode, predicate, out = []) {
  const node = expandNode(rawNode);
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (predicate(node)) out.push(node);
  if (node.props?.children) findElements(node.props.children, predicate, out);
  return out;
}

function collectText(rawNode, out = []) {
  const node = expandNode(rawNode);
  if (node == null || typeof node === "boolean") return out;
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out);
    return out;
  }
  if (node.props?.children) collectText(node.props.children, out);
  return out;
}

describe("Batch 1.2B — Modal and Settings Reliability", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    testHarness.reset();
    vi.resetAllMocks();

    const store = new Map();
    globalThis.localStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
      clear: () => store.clear(),
    };
    globalThis.CustomEvent = class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    };
    globalThis.window = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(() => {
    testHarness.cleanupAllEffects();
    vi.useRealTimers();
  });

  it("DailyCloseoutModal reconciles selections cleanly on open, reopen, and pending task changes without clobbering active user choices", () => {
    // Pure reconciliation checks
    const opened = reconcileCloseoutSelection({
      prevSelectedIds: new Set(),
      prevTaskIds: [],
      nextTaskIds: ["t1", "t2"],
      isOpening: true,
    });
    expect(Array.from(opened)).toEqual(["t1", "t2"]);

    // User manually deselected t2; ordinary re-render with same task IDs must keep exact Set reference
    const manualChoice = new Set(["t1"]);
    const unchanged = reconcileCloseoutSelection({
      prevSelectedIds: manualChoice,
      prevTaskIds: ["t1", "t2"],
      nextTaskIds: ["t1", "t2"],
      isOpening: false,
    });
    expect(unchanged).toBe(manualChoice);

    // Meaningful change: t3 added while t2 remains unchecked -> t1 & t3 selected, t2 stays unchecked
    const updated = reconcileCloseoutSelection({
      prevSelectedIds: manualChoice,
      prevTaskIds: ["t1", "t2"],
      nextTaskIds: ["t1", "t2", "t3"],
      isOpening: false,
    });
    expect(Array.from(updated)).toEqual(["t1", "t3"]);

    // Component lifecycle: mount closed with empty tasks, then open after tasks arrive
    const RenderCloseout = (props) => {
      testHarness.beginRender();
      const tree = DailyCloseoutModal({ onOpenChange: vi.fn(), ...props });
      testHarness.flushEffects();
      return tree;
    };

    RenderCloseout({ open: false, todayTasks: [] });
    let tree = RenderCloseout({
      open: true,
      todayTasks: [
        { _id: "t1", title: "Task 1", status: "todo" },
        { _id: "t2", title: "Task 2", status: "todo" },
      ],
    });
    tree = RenderCloseout({
      open: true,
      todayTasks: [
        { _id: "t1", title: "Task 1", status: "todo" },
        { _id: "t2", title: "Task 2", status: "todo" },
      ],
    });
    let checkboxes = findElements(tree, (el) => el.type === "input" && el.props?.type === "checkbox");
    expect(checkboxes.every((cb) => cb.props.checked === true)).toBe(true);

    // User unchecks t2
    checkboxes[1].props.onChange();
    tree = RenderCloseout({
      open: true,
      todayTasks: [
        { _id: "t1", title: "Task 1", status: "todo" },
        { _id: "t2", title: "Task 2", status: "todo" },
      ],
    });
    checkboxes = findElements(tree, (el) => el.type === "input" && el.props?.type === "checkbox");
    expect(checkboxes[0].props.checked).toBe(true);
    expect(checkboxes[1].props.checked).toBe(false);

    // Close and reopen -> selections reset to all current pending tasks (including newly added t3)
    RenderCloseout({
      open: false,
      todayTasks: [
        { _id: "t1", title: "Task 1", status: "todo" },
        { _id: "t2", title: "Task 2", status: "todo" },
        { _id: "t3", title: "Task 3", status: "todo" },
      ],
    });
    tree = RenderCloseout({
      open: true,
      todayTasks: [
        { _id: "t1", title: "Task 1", status: "todo" },
        { _id: "t2", title: "Task 2", status: "todo" },
        { _id: "t3", title: "Task 3", status: "todo" },
      ],
    });
    tree = RenderCloseout({
      open: true,
      todayTasks: [
        { _id: "t1", title: "Task 1", status: "todo" },
        { _id: "t2", title: "Task 2", status: "todo" },
        { _id: "t3", title: "Task 3", status: "todo" },
      ],
    });
    checkboxes = findElements(tree, (el) => el.type === "input" && el.props?.type === "checkbox");
    expect(checkboxes.map((c) => c.props.checked)).toEqual([true, true, true]);
  });

  it("validateFocusDurationMinutesInput & FocusSettings handle intermediate typing, invalid rollback, Enter+blur dedupe, and Saving/Saved/Error states", async () => {
    expect(validateFocusDurationMinutesInput("", 1500)).toEqual({
      valid: false,
      error: "Enter a whole number between 5 and 240 minutes.",
      fallbackMinutes: 25,
    });
    expect(validateFocusDurationMinutesInput("3", 1500)).toEqual({
      valid: false,
      error: "Duration must be between 5 and 240 minutes.",
      fallbackMinutes: 25,
    });
    expect(validateFocusDurationMinutesInput("241", 1500).valid).toBe(false);
    expect(validateFocusDurationMinutesInput("30", 1500)).toEqual({
      valid: true,
      minutes: 30,
      seconds: 1800,
    });

    mockStreakService.fetchStreak.mockResolvedValue({});
    mockUserService.getSettings.mockResolvedValue({
      settings: { focusDuration: 1500, breakDuration: 300, autoStartBreaks: true },
    });
    mockUserService.updateSettings
      .mockResolvedValueOnce({
        settings: { focusDuration: 1800, breakDuration: 300, autoStartBreaks: true },
      })
      .mockRejectedValueOnce(new Error("Backend down"));

    const RenderFocusSettings = () => {
      testHarness.beginRender();
      const tree = FocusSettings();
      testHarness.flushEffects();
      return tree;
    };

    let tree = RenderFocusSettings();
    await Promise.resolve();
    await Promise.resolve();
    tree = RenderFocusSettings();

    const getCustomInput = (t) =>
      findElements(t, (el) => el.type === "input" && el.props?.["aria-label"] === "Custom default focus minutes")[0];

    let input = getCustomInput(tree);
    expect(input.props.value).toBe("25");

    // Intermediate typing: empty string & "3" do NOT trigger save or snap back
    input.props.onChange({ target: { value: "" } });
    tree = RenderFocusSettings();
    expect(getCustomInput(tree).props.value).toBe("");
    expect(mockUserService.updateSettings).not.toHaveBeenCalled();

    input = getCustomInput(tree);
    input.props.onChange({ target: { value: "3" } });
    tree = RenderFocusSettings();
    expect(getCustomInput(tree).props.value).toBe("3");
    expect(mockUserService.updateSettings).not.toHaveBeenCalled();

    // Invalid blur ("3" < 5) reverts to "25" and shows error without calling backend
    await getCustomInput(tree).props.onBlur({ currentTarget: { value: "3" } });
    tree = RenderFocusSettings();
    expect(getCustomInput(tree).props.value).toBe("25");
    expect(collectText(tree).join(" ")).toContain("Duration must be between 5 and 240 minutes.");
    expect(mockUserService.updateSettings).not.toHaveBeenCalled();

    // Typing "30" and pressing Enter followed by blur commits ONCE
    getCustomInput(tree).props.onChange({ target: { value: "30" } });
    tree = RenderFocusSettings();
    const enterPromise = getCustomInput(tree).props.onKeyDown({
      key: "Enter",
      preventDefault: vi.fn(),
      currentTarget: { value: "30" },
    });
    // Immediate blur right after Enter must be deduplicated
    await getCustomInput(tree).props.onBlur({ currentTarget: { value: "30" } });
    await enterPromise;
    tree = RenderFocusSettings();
    expect(mockUserService.updateSettings).toHaveBeenCalledTimes(1);
    expect(mockUserService.updateSettings).toHaveBeenCalledWith({ focusDuration: 1800 }, "session");
    expect(collectText(tree).join(" ")).toContain("Saved");

    // Failed toggle save must show Error (never Saved) and NOT clobber focusDuration=1800
    const switches = findElements(tree, (el) => el.type === "button" && el.props?.role === "switch");
    await switches[1].props.onClick();
    tree = RenderFocusSettings();
    const text = collectText(tree).join(" ");
    expect(text).toContain("Backend down");
    expect(text).not.toContain("Saved");
    expect(getCustomInput(tree).props.value).toBe("30");
  });

  it("useFocusSettings deduplicates concurrent identical saves and rolls back only failed keys while preserving other saved settings", async () => {
    let resolveFirst;
    mockUserService.getSettings.mockResolvedValue({
      settings: { focusDuration: 1500, breakDuration: 300, autoStartBreaks: true },
    });
    mockUserService.updateSettings
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockRejectedValueOnce(new Error("Focus update failed"));

    const RenderHook = () => {
      testHarness.beginRender();
      const h = useFocusSettings("user-1");
      testHarness.flushEffects();
      return h;
    };

    let hook = RenderHook();
    await Promise.resolve();
    await Promise.resolve();
    hook = RenderHook();

    // Identical concurrent calls deduplicate to 1 backend request
    const pA = hook.saveSettingsToBackend({ breakDuration: 600 });
    const pB = hook.saveSettingsToBackend({ breakDuration: 600 });
    expect(mockUserService.updateSettings).toHaveBeenCalledTimes(1);

    resolveFirst({ settings: { focusDuration: 1500, breakDuration: 600, autoStartBreaks: true } });
    const [resA, resB] = await Promise.all([pA, pB]);
    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(true);

    // Now fail focusDuration update; breakDuration=600 must be preserved!
    hook = RenderHook();
    hook.setSetting("focusDuration", 2700);
    const failRes = await hook.saveSettingsToBackend({ focusDuration: 2700 });
    expect(failRes.ok).toBe(false);

    hook = RenderHook();
    expect(hook.settings.focusDuration).toBe(1500);
    expect(hook.settings.breakDuration).toBe(600);
  });

  it("TaskModal closes only on success, preserves all entered form values after failure, and blocks duplicate submissions", async () => {
    let resolveSave;
    const onSave = vi.fn()
      .mockRejectedValueOnce(new Error("Server validation failed"))
      .mockImplementationOnce(() => new Promise((r) => { resolveSave = r; }));
    const onOpenChange = vi.fn();

    const RenderTaskModal = (props) => {
      testHarness.beginRender();
      const tree = TaskModal({
        open: true,
        onOpenChange,
        goals: [{ _id: "g1", title: "Goal 1" }],
        onSave,
        ...props,
      });
      testHarness.flushEffects();
      return tree;
    };

    let tree = RenderTaskModal();
    const getForm = (t) => findElements(t, (el) => el.type === "form")[0];
    const getTitleInput = (t) =>
      findElements(t, (el) => Boolean(el.props?.required) && "value" in (el.props || {}))[0];
    const getDescInput = (t) =>
      findElements(t, (el) => "rows" in (el.props || {}) && "value" in (el.props || {}))[0];

    // User enters task data
    getTitleInput(tree).props.onChange({ target: { value: "Write release notes" } });
    getDescInput(tree).props.onChange({ target: { value: "Include migration steps" } });
    tree = RenderTaskModal();

    // Failed save must NOT close modal and MUST preserve all entered values + show error
    await getForm(tree).props.onSubmit({ preventDefault: vi.fn() });
    tree = RenderTaskModal();

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(getTitleInput(tree).props.value).toBe("Write release notes");
    expect(getDescInput(tree).props.value).toBe("Include migration steps");
    expect(collectText(tree).join(" ")).toContain("Server validation failed");

    // Rapid double submit while saving must only call onSave once
    const submit1 = getForm(tree).props.onSubmit({ preventDefault: vi.fn() });
    const submit2 = getForm(tree).props.onSubmit({ preventDefault: vi.fn() });
    expect(onSave).toHaveBeenCalledTimes(2); // 1 failed + 1 in-flight

    resolveSave({ ok: true, task: { _id: "t-new" } });
    await Promise.all([submit1, submit2]);

    expect(onOpenChange).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("usePlannerData.handleSaveTask returns explicit { ok: true } on success and rethrows on failure", async () => {
    mockPlannerService.getPlanner.mockResolvedValue({ tasks: [], goals: [], notes: [] });
    mockSessionService.getActiveSession.mockResolvedValue(null);
    mockRoutineService.getRoutines.mockResolvedValue([]);
    mockTaskService.createTask
      .mockResolvedValueOnce({ _id: "t1", title: "Saved task" })
      .mockRejectedValueOnce(new Error("Task creation failed"));

    const RenderPlannerHook = () => {
      testHarness.beginRender();
      const h = usePlannerData();
      testHarness.flushEffects();
      return h;
    };

    let hook = RenderPlannerHook();
    await Promise.resolve();
    await Promise.resolve();
    hook = RenderPlannerHook();

    const okRes = await hook.actions.saveTask({ title: "Saved task" });
    expect(okRes).toEqual({ ok: true, task: { _id: "t1", title: "Saved task" } });

    await expect(hook.actions.saveTask({ title: "Bad task" })).rejects.toThrow("Task creation failed");
    expect(mockToast.error).toHaveBeenCalledWith("Task creation failed");
  });
});
