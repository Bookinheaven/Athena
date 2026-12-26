import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { START_HOUR, END_HOUR, TOTAL_MINUTES } from "../hooks/useTimelineData.js";

function createTestHarness() {
  const states = [];
  const refs = [];
  const memos = [];
  const effects = [];
  let stateIdx = 0;
  let refIdx = 0;
  let memoIdx = 0;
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
      effects.length = 0;
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
      effectIdx = 0;
    },
    beginRender() {
      stateIdx = 0;
      refIdx = 0;
      memoIdx = 0;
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
      if (!(idx in refs)) {
        refs[idx] = { current: initial };
      }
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
    cleanupAll() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
    },
  };
}

function createWindowBus() {
  const listeners = new Map();
  return {
    listeners,
    reset() {
      listeners.clear();
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, payload = {}) {
      const set = listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) {
        fn(payload);
      }
    },
  };
}

const harness = vi.hoisted(() => ({ current: null }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => harness.current.useState(i),
      useRef: (i) => harness.current.useRef(i),
      useMemo: (f, d) => harness.current.useMemo(f, d),
      useEffect: (f, d) => harness.current.useEffect(f, d),
    },
    useState: (i) => harness.current.useState(i),
    useRef: (i) => harness.current.useRef(i),
    useMemo: (f, d) => harness.current.useMemo(f, d),
    useEffect: (f, d) => harness.current.useEffect(f, d),
  };
});
vi.mock("@/components/ui/button.jsx", () => ({
  Button: (props) => ({ type: "mock-button", props }),
}));

import ScheduleBlockItem, {
  computeResizedBlockRange,
  MIN_BLOCK_DURATION_MINUTES,
  MAX_BLOCK_DURATION_MINUTES,
} from "../components/ScheduleBlockItem.jsx";

function findEl(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findEl(child, predicate);
      if (hit) return hit;
    }
    return null;
  }
  if (predicate(node)) return node;
  if (node.props?.children) return findEl(node.props.children, predicate);
  return null;
}

describe("Batch 1.3 — ScheduleBlockItem resize & pointer reliability", () => {
  let windowBus;

  const makeTime = (hour, minute = 0) => {
    const d = new Date(2026, 11, 16, hour, minute, 0, 0);
    return d;
  };

  const makeBlock = (startHour = 10, startMin = 0, durationMinutes = 60) => {
    const startTime = makeTime(startHour, startMin);
    const endTime = new Date(startTime.getTime() + durationMinutes * 60000);
    return {
      _id: "blk-1",
      status: "scheduled",
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      durationMinutes,
      taskId: { _id: "t-1", title: "Deep Architecture" },
    };
  };

  beforeEach(() => {
    harness.current = createTestHarness();
    windowBus = createWindowBus();
    globalThis.window = {
      addEventListener: windowBus.addEventListener,
      removeEventListener: windowBus.removeEventListener,
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(() => {
    harness.current?.cleanupAll();
    windowBus?.reset();
  });

  const renderBlock = (props) => {
    harness.current.beginRender();
    const Target =
      ScheduleBlockItem?.$$typeof === Symbol.for("react.memo")
        ? ScheduleBlockItem.type
        : ScheduleBlockItem;
    const tree = Target(props);
    harness.current.flushEffects();
    return tree;
  };

  const startHandlePointerDown = (handleEl, { clientY, gridTop = 0, gridHeight = TOTAL_MINUTES, pointerId = 1 }) => {
    const gridContainer = {
      getBoundingClientRect: () => ({ top: gridTop, height: gridHeight }),
    };
    handleEl.props.onPointerDown({
      pointerId,
      pointerType: "mouse",
      button: 0,
      clientY,
      stopPropagation: vi.fn(),
      preventDefault: vi.fn(),
      currentTarget: {
        closest: (selector) => (selector === ".timeline-grid-container" ? gridContainer : null),
      },
    });
  };

  it("1 & 2. produces zero intermediate API requests during pointer moves and commits once on pointerup", async () => {
    let block = makeBlock(10, 0, 60); // 10:00 -> 11:00 (offset 240m -> 300m in 1080m grid)
    const onUpdateBlock = vi.fn().mockImplementation(async (_id, updates) => {
      block = {
        ...block,
        ...(updates.startTime ? { startTime: updates.startTime.toISOString() } : {}),
        ...(updates.endTime ? { endTime: updates.endTime.toISOString() } : {}),
        durationMinutes: updates.durationMinutes,
      };
      return { ok: true, block };
    });

    let tree = renderBlock({
      block,
      onStartFocus: vi.fn(),
      onUpdateBlock,
      onDeleteBlock: vi.fn(),
    });

    const bottomHandle = findEl(
      tree,
      (el) => el.props?.title === "Resize end time" && typeof el.props?.onPointerDown === "function"
    );
    expect(bottomHandle).toBeTruthy();

    startHandlePointerDown(bottomHandle, { clientY: 300, gridHeight: TOTAL_MINUTES });

    // Multiple pointer movements from 11:15 -> 11:30 -> 12:00 (ratio = y / 1080)
    windowBus.dispatch("pointermove", { pointerId: 1, clientY: 315 });
    windowBus.dispatch("pointermove", { pointerId: 1, clientY: 330 });
    windowBus.dispatch("pointermove", { pointerId: 1, clientY: 360 });

    // Zero API commits during drag movement!
    expect(onUpdateBlock).not.toHaveBeenCalled();

    // Local preview reflects 120m height before pointerup
    tree = renderBlock({
      block,
      onStartFocus: vi.fn(),
      onUpdateBlock,
      onDeleteBlock: vi.fn(),
    });
    expect(tree.props.style.height).toBe(`${(120 / TOTAL_MINUTES) * 100}%`);

    // Single commit on pointerup
    windowBus.dispatch("pointerup", { pointerId: 1 });
    await Promise.resolve();
    await Promise.resolve();

    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
    expect(onUpdateBlock).toHaveBeenCalledWith("blk-1", {
      endTime: makeTime(12, 0),
      durationMinutes: 120,
    });
  });

  it("3. restores previous persisted position when API update fails", async () => {
    const block = makeBlock(10, 0, 60);
    const onUpdateBlock = vi.fn().mockRejectedValueOnce(new Error("Overlap conflict"));

    let tree = renderBlock({
      block,
      onStartFocus: vi.fn(),
      onUpdateBlock,
      onDeleteBlock: vi.fn(),
    });
    const originalHeight = tree.props.style.height;

    const bottomHandle = findEl(
      tree,
      (el) => el.props?.title === "Resize end time"
    );
    startHandlePointerDown(bottomHandle, { clientY: 300, gridHeight: TOTAL_MINUTES });
    windowBus.dispatch("pointermove", { pointerId: 1, clientY: 420 }); // preview -> 180m
    tree = renderBlock({ block, onStartFocus: vi.fn(), onUpdateBlock, onDeleteBlock: vi.fn() });
    expect(tree.props.style.height).not.toBe(originalHeight);

    windowBus.dispatch("pointerup", { pointerId: 1 });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
    tree = renderBlock({ block, onStartFocus: vi.fn(), onUpdateBlock, onDeleteBlock: vi.fn() });
    expect(tree.props.style.height).toBe(originalHeight);
  });

  it("4. does not commit on pointercancel, Escape, or unmount cleanup", async () => {
    const block = makeBlock(10, 0, 60);
    const onUpdateBlock = vi.fn().mockResolvedValue({ ok: true });

    let tree = renderBlock({
      block,
      onStartFocus: vi.fn(),
      onUpdateBlock,
      onDeleteBlock: vi.fn(),
    });
    const originalHeight = tree.props.style.height;

    // A. pointercancel restores original preview and ignores late pointerup
    const bottomHandle = findEl(tree, (el) => el.props?.title === "Resize end time");
    startHandlePointerDown(bottomHandle, { clientY: 300, gridHeight: TOTAL_MINUTES });
    windowBus.dispatch("pointermove", { pointerId: 1, clientY: 390 });
    windowBus.dispatch("pointercancel", { pointerId: 1 });
    windowBus.dispatch("pointerup", { pointerId: 1 });
    await Promise.resolve();

    expect(onUpdateBlock).not.toHaveBeenCalled();
    tree = renderBlock({ block, onStartFocus: vi.fn(), onUpdateBlock, onDeleteBlock: vi.fn() });
    expect(tree.props.style.height).toBe(originalHeight);

    // B. Escape key cancels resize cleanly without committing
    const topHandle = findEl(tree, (el) => el.props?.title === "Resize start time");
    startHandlePointerDown(topHandle, { clientY: 240, gridHeight: TOTAL_MINUTES, pointerId: 2 });
    windowBus.dispatch("pointermove", { pointerId: 2, clientY: 180 });
    windowBus.dispatch("keydown", { key: "Escape" });
    windowBus.dispatch("pointerup", { pointerId: 2 });
    await Promise.resolve();
    expect(onUpdateBlock).not.toHaveBeenCalled();

    // C. Unmount during active resize removes window listeners cleanly
    startHandlePointerDown(bottomHandle, { clientY: 300, gridHeight: TOTAL_MINUTES, pointerId: 3 });
    harness.current.cleanupAll();
    expect(windowBus.listeners.get("pointermove")?.size || 0).toBe(0);
    expect(windowBus.listeners.get("pointerup")?.size || 0).toBe(0);
    windowBus.dispatch("pointerup", { pointerId: 3 });
    await Promise.resolve();
    expect(onUpdateBlock).not.toHaveBeenCalled();
  });

  it("5. enforces minimum duration, maximum duration, and timeline boundaries (including midnight endTime)", () => {
    const block = makeBlock(10, 0, 60); // 10:00 -> 11:00 (240m..300m on 6AM-12AM grid)

    // Bottom drag above startTime clamps at min duration (15m -> 10:15)
    const tooShortBottom = computeResizedBlockRange({
      startTime: block.startTime,
      endTime: block.endTime,
      direction: "bottom",
      clientY: 60, // 7:00 AM
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
    });
    expect(tooShortBottom.durationMinutes).toBe(MIN_BLOCK_DURATION_MINUTES);
    expect(tooShortBottom.endTime).toEqual(makeTime(10, 15));

    // Bottom drag past timeline end (below gridHeight) clamps at END_HOUR (24:00 midnight)
    const pastMidnightBottom = computeResizedBlockRange({
      startTime: block.startTime,
      endTime: block.endTime,
      direction: "bottom",
      clientY: 1500,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
    });
    expect(pastMidnightBottom.endTime).toEqual(makeTime(END_HOUR, 0));

    // Top drag before START_HOUR (6 AM) clamps at 6:00 AM
    const beforeGridStartTop = computeResizedBlockRange({
      startTime: block.startTime,
      endTime: block.endTime,
      direction: "top",
      clientY: -100,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
    });
    expect(beforeGridStartTop.startTime).toEqual(makeTime(START_HOUR, 0));

    // Top drag with midnight endTime keeps same day instead of jumping to next day!
    const midnightBlock = makeBlock(22, 0, 120); // 22:00 -> 24:00 next day
    const topWithMidnightEnd = computeResizedBlockRange({
      startTime: midnightBlock.startTime,
      endTime: midnightBlock.endTime,
      direction: "top",
      clientY: (21 - START_HOUR) * 60, // 9:00 PM
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
    });
    expect(topWithMidnightEnd.startTime).toEqual(makeTime(21, 0));
    expect(topWithMidnightEnd.durationMinutes).toBe(180);

    // Explicit max duration limit respected
    const maxCapped = computeResizedBlockRange({
      startTime: block.startTime,
      endTime: block.endTime,
      direction: "bottom",
      clientY: TOTAL_MINUTES,
      gridTop: 0,
      gridHeight: TOTAL_MINUTES,
      maxDurationMinutes: 180,
    });
    expect(maxCapped.durationMinutes).toBe(Math.min(180, MAX_BLOCK_DURATION_MINUTES));
  });

  it("6. prevents duplicate commits on double pointerup or while commit is in flight", async () => {
    const block = makeBlock(10, 0, 60);
    let resolveUpdate;
    const onUpdateBlock = vi.fn().mockImplementation(
      () => new Promise((resolve) => { resolveUpdate = resolve; })
    );

    const tree = renderBlock({
      block,
      onStartFocus: vi.fn(),
      onUpdateBlock,
      onDeleteBlock: vi.fn(),
    });
    const bottomHandle = findEl(tree, (el) => el.props?.title === "Resize end time");

    startHandlePointerDown(bottomHandle, { clientY: 300, gridHeight: TOTAL_MINUTES, pointerId: 1 });
    windowBus.dispatch("pointermove", { pointerId: 1, clientY: 360 });
    windowBus.dispatch("pointerup", { pointerId: 1 });
    windowBus.dispatch("pointerup", { pointerId: 1 });

    // Starting another resize while first commit is in flight is blocked
    startHandlePointerDown(bottomHandle, { clientY: 360, gridHeight: TOTAL_MINUTES, pointerId: 2 });
    windowBus.dispatch("pointermove", { pointerId: 2, clientY: 420 });
    windowBus.dispatch("pointerup", { pointerId: 2 });

    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
    resolveUpdate({ ok: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(onUpdateBlock).toHaveBeenCalledTimes(1);
  });
});
