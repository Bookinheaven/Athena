import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const hookHarness = vi.hoisted(() => ({ current: null }));

function createTreeProfiler() {
  const nodes = new Map();
  let activeId = null;

  const depsChanged = (prev, next) =>
    !prev || !next || prev.length !== next.length || next.some((d, i) => !Object.is(d, prev[i]));

  const shallowEqual = (a, b) => {
    if (Object.is(a, b)) return true;
    if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.is(a[k], b[k]));
  };

  const ensure = (id) => {
    if (!nodes.has(id)) {
      nodes.set(id, {
        states: [],
        refs: [],
        memos: [],
        callbacks: [],
        effects: [],
        stateIdx: 0,
        refIdx: 0,
        memoIdx: 0,
        callbackIdx: 0,
        effectIdx: 0,
        renders: 0,
        lastProps: null,
        hasRendered: false,
      });
    }
    return nodes.get(id);
  };

  return {
    getRenders(id) {
      return nodes.get(id)?.renders || 0;
    },
    render(id, Comp, props = {}) {
      const target = Comp?.$$typeof === Symbol.for("react.memo") ? Comp.type : Comp;
      const isMemo = Comp?.$$typeof === Symbol.for("react.memo");
      const n = ensure(id);
      if (isMemo && n.hasRendered && shallowEqual(n.lastProps, props)) return null;
      n.lastProps = props;
      n.hasRendered = true;
      n.stateIdx = 0;
      n.refIdx = 0;
      n.memoIdx = 0;
      n.callbackIdx = 0;
      n.effectIdx = 0;
      n.renders += 1;
      const prev = activeId;
      activeId = id;
      try {
        return target(props);
      } finally {
        activeId = prev;
      }
    },
    flushEffects() {
      for (const [id, n] of nodes) {
        const prev = activeId;
        activeId = id;
        try {
          for (const eff of n.effects) {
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
    cleanup() {
      for (const n of nodes.values()) {
        for (const eff of n.effects) {
          if (typeof eff?.cleanup === "function") {
            eff.cleanup();
            eff.cleanup = null;
          }
        }
      }
      nodes.clear();
    },
    useState(init) {
      const n = ensure(activeId);
      const idx = n.stateIdx++;
      if (!(idx in n.states)) {
        n.states[idx] = typeof init === "function" ? init() : init;
      }
      const setState = (val) => {
        n.states[idx] = typeof val === "function" ? val(n.states[idx]) : val;
      };
      return [n.states[idx], setState];
    },
    useRef(init) {
      const n = ensure(activeId);
      const idx = n.refIdx++;
      if (!(idx in n.refs)) n.refs[idx] = { current: init };
      return n.refs[idx];
    },
    useMemo(fn, deps) {
      const n = ensure(activeId);
      const idx = n.memoIdx++;
      const prev = n.memos[idx];
      if (!prev || !deps || depsChanged(prev.deps, deps)) {
        n.memos[idx] = { value: fn(), deps };
      }
      return n.memos[idx].value;
    },
    useCallback(fn, deps) {
      const n = ensure(activeId);
      const idx = n.callbackIdx++;
      const prev = n.callbacks[idx];
      if (!prev || !deps || depsChanged(prev.deps, deps)) {
        n.callbacks[idx] = { fn, deps };
      }
      return n.callbacks[idx].fn;
    },
    useEffect(fn, deps) {
      const n = ensure(activeId);
      const idx = n.effectIdx++;
      const prev = n.effects[idx];
      const changed = !prev || !deps || depsChanged(prev.deps, deps);
      n.effects[idx] = { fn, deps, cleanup: prev?.cleanup, pending: changed };
    },
  };
}

function findElements(node, pred, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const c of node) findElements(c, pred, out);
    return out;
  }
  if (pred(node)) out.push(node);
  if (node.props?.children) findElements(node.props.children, pred, out);
  return out;
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  const pick = (name, orig) => (...args) =>
    hookHarness.current ? hookHarness.current[name](...args) : orig(...args);
  return {
    ...actual,
    default: {
      ...actual,
      useState: pick("useState", actual.useState),
      useRef: pick("useRef", actual.useRef),
      useMemo: pick("useMemo", actual.useMemo),
      useCallback: pick("useCallback", actual.useCallback),
      useEffect: pick("useEffect", actual.useEffect),
    },
    useState: pick("useState", actual.useState),
    useRef: pick("useRef", actual.useRef),
    useMemo: pick("useMemo", actual.useMemo),
    useCallback: pick("useCallback", actual.useCallback),
    useEffect: pick("useEffect", actual.useEffect),
  };
});

vi.mock("sonner", () => ({ toast: toastMock }));

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }) => (open ? <div>{children}</div> : null),
  DialogContent: ({ children, container }) => (
    <div data-dialog-content="true" container={container}>
      {children}
    </div>
  ),
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h3>{children}</h3>,
  DialogDescription: ({ children }) => <p>{children}</p>,
  DialogFooter: ({ children }) => <div>{children}</div>,
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ value, onValueChange, children }) => (
    <div data-select-value={value} onValueChange={onValueChange}>
      {children}
    </div>
  ),
  SelectTrigger: ({ id, children }) => <button id={id} type="button">{children}</button>,
  SelectValue: ({ children }) => <span>{children}</span>,
  SelectContent: ({ children, container }) => <div container={container}>{children}</div>,
  SelectItem: ({ value, children }) => <div data-select-item={value}>{children}</div>,
}));

vi.mock("@/components/ui/input", () => ({
  Input: (props) => <input {...props} />,
}));

vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...props }) => <button {...props}>{children}</button>,
}));

vi.mock("../components/task/FocusTaskCard.jsx", () => ({ FocusTaskCard: () => null }));
vi.mock("../components/workspace/FocusControls.jsx", () => ({ FocusControls: () => null }));
vi.mock("../components/task/TodoList.jsx", () => ({ TodoList: () => null }));
vi.mock("../components/notes/Notes.jsx", () => ({ Notes: () => null }));
vi.mock("../components/progress/CurrentProgress.jsx", () => ({ CurrentProgress: () => null }));
vi.mock("../components/shared/MotivationalBanner.jsx", () => ({ MotivationalBanner: () => null }));

import {
  CLOCK_THEMES,
  ClockFace,
  DEFAULT_CLOCK_THEME,
  PREVIEW_SAMPLE_TIMER,
  resolveClockTheme,
} from "../components/workspace/timerClockThemes.jsx";
import { ClockThemePicker } from "../components/workspace/custom/ClockThemePicker.jsx";
import { FocusTimerDisplay } from "../components/workspace/FocusTimerDisplay.jsx";
import { WidgetConfigDialog } from "../components/workspace/custom/WidgetConfigDialog.jsx";
import { CustomWorkspace } from "../components/workspace/custom/CustomWorkspace.jsx";
import { WorkspaceWidget } from "../components/workspace/custom/WorkspaceWidget.jsx";
import {
  createComponentInstance,
  migrateLegacyV3Layout,
  normalizeInstanceConfig,
  sanitizeWorkspace,
} from "../components/workspace/custom/workspaceSchema.js";
import { WallClockTimer } from "../runtime/timerClock.js";
import { PHASES } from "../runtime/constants.js";

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: vi.fn((k) => (map.has(k) ? map.get(k) : null)),
    setItem: vi.fn((k, v) => map.set(k, String(v))),
    removeItem: vi.fn((k) => map.delete(k)),
    clear: vi.fn(() => map.clear()),
  };
}

function makeRuntime(overrides = {}) {
  return {
    state: {
      phase: PHASES.RUNNING,
      plannedDuration: 1500,
      segmentIndex: 0,
      segments: [{ type: "focus", totalDuration: 1500, elapsedAtPause: 0, duration: 0 }],
      taskIds: [],
      sessionTitle: "Theme Test Session",
      pauseEvents: [],
      ...(overrides.state || {}),
    },
    sessionId: "sess-theme",
    sessionTitle: "Theme Test Session",
    segments: overrides.segments || [{ type: "focus", totalDuration: 1500 }],
    segmentIndex: 0,
    currentSegment: overrides.currentSegment || { type: "focus", totalDuration: 1500 },
    todos: [],
    saveStatus: "saved",
    sessionStats: { pauseCount: 0 },
    isRunning: overrides.isRunning ?? true,
    isPaused: overrides.isPaused ?? false,
    isIdle: overrides.isIdle ?? false,
    isCompleted: overrides.isCompleted ?? false,
    isCompleting: false,
    timerRef: overrides.timerRef || { current: null },
    commands: {
      start: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      reset: vi.fn(),
      discard: vi.fn(),
      skipBreak: vi.fn(),
      setTitle: vi.fn(),
      setPauseReason: vi.fn(),
      ...(overrides.commands || {}),
    },
  };
}

describe("Focus Timer — Clock Themes & Visual Theme Picker", () => {
  const prevStorage = globalThis.localStorage;
  const prevWindow = globalThis.window;

  beforeEach(() => {
    toastMock.success.mockClear();
    toastMock.error.mockClear();
    globalThis.localStorage = createMemoryStorage();
    globalThis.window = {
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };
  });

  afterEach(() => {
    hookHarness.current?.cleanup?.();
    hookHarness.current = null;
    globalThis.localStorage = prevStorage;
    globalThis.window = prevWindow;
    vi.restoreAllMocks();
  });

  it("1. Renders all four clock themes with distinct visual structure and accurate countdown", () => {
    const commonProps = {
      runtime: makeRuntime(),
      timeLeft: 1320,
      elapsed: 180,
      currentSegment: { type: "focus", totalDuration: 1500 },
      isIdle: false,
      isRunning: true,
      plannedDuration: 1500,
      onSelectDuration: vi.fn(),
      totalFocusSegments: 2,
      completedFocusSegments: 1,
      totalBreakSegments: 1,
      completedBreakSegments: 0,
    };

    const classicHtml = renderToStaticMarkup(
      <FocusTimerDisplay {...commonProps} config={{ clockTheme: "classic" }} />
    );
    const digitalHtml = renderToStaticMarkup(
      <FocusTimerDisplay {...commonProps} config={{ clockTheme: "digital" }} />
    );
    const minimalHtml = renderToStaticMarkup(
      <FocusTimerDisplay {...commonProps} config={{ clockTheme: "minimal" }} />
    );
    const segmentedHtml = renderToStaticMarkup(
      <FocusTimerDisplay {...commonProps} config={{ clockTheme: "segmented" }} />
    );

    // Classic: circular SVG ring
    expect(classicHtml).toContain('data-clock-theme="classic"');
    expect(classicHtml).toContain("<circle");
    expect(classicHtml).toContain("22:00");

    // Digital: monospace structured digits with unit labels & linear progressbar
    expect(digitalHtml).toContain('data-clock-theme="digital"');
    expect(digitalHtml).toContain("MIN");
    expect(digitalHtml).toContain("SEC");
    expect(digitalHtml).toContain("22");
    expect(digitalHtml).toContain("00");
    expect(digitalHtml).toContain('role="progressbar"');
    expect(digitalHtml).not.toContain('viewBox="0 0 100 100"');

    // Minimal: clean editorial readout & hairline progressbar (no ring, no corner frame, no ambient glow)
    expect(minimalHtml).toContain('data-clock-theme="minimal"');
    expect(minimalHtml).toContain("22:00");
    expect(minimalHtml).toContain('role="progressbar"');
    expect(minimalHtml).toContain("h-[2px]");
    expect(minimalHtml).not.toContain('viewBox="0 0 100 100"');
    expect(minimalHtml).not.toContain("blur-[72px]");

    // Segmented: 24 radial SVG line ticks
    expect(segmentedHtml).toContain('data-clock-theme="segmented"');
    expect(segmentedHtml).toContain("22:00");
    expect(segmentedHtml.match(/<line /g)?.length).toBe(24);
  });

  it("2 & 3. Two timer instances use independent clock themes and editing one does not touch or re-render siblings", () => {
    const t1 = createComponentInstance("timer", {
      existingInstances: [],
      id: "timer-classic",
      config: { clockTheme: "classic", dialSize: "standard" },
    });
    const t2 = createComponentInstance("timer", {
      existingInstances: [t1],
      id: "timer-digital",
      config: { clockTheme: "digital", dialSize: "compact" },
    });
    const chk = createComponentInstance("checklist", {
      existingInstances: [t1, t2],
      id: "chk-keep",
    });

    globalThis.localStorage.setItem(
      "focus_custom_workspace_v4_user-themes",
      JSON.stringify({ schemaVersion: 1, instances: [t1, t2, chk] })
    );

    const htmlClassic = renderToStaticMarkup(
      <FocusTimerDisplay
        runtime={makeRuntime()}
        timeLeft={1400}
        elapsed={100}
        currentSegment={{ type: "focus", totalDuration: 1500 }}
        isIdle={false}
        isRunning={true}
        plannedDuration={1500}
        onSelectDuration={vi.fn()}
        totalFocusSegments={1}
        completedFocusSegments={0}
        totalBreakSegments={0}
        completedBreakSegments={0}
        config={t1.config}
      />
    );
    const htmlDigital = renderToStaticMarkup(
      <FocusTimerDisplay
        runtime={makeRuntime()}
        timeLeft={1400}
        elapsed={100}
        currentSegment={{ type: "focus", totalDuration: 1500 }}
        isIdle={false}
        isRunning={true}
        plannedDuration={1500}
        onSelectDuration={vi.fn()}
        totalFocusSegments={1}
        completedFocusSegments={0}
        totalBreakSegments={0}
        completedBreakSegments={0}
        config={t2.config}
      />
    );
    expect(htmlClassic).toContain('data-clock-theme="classic"');
    expect(htmlDigital).toContain('data-clock-theme="digital"');
    expect(htmlClassic).toContain("23:20");
    expect(htmlDigital).toContain("23");
    expect(htmlDigital).toContain("20");

    const profiler = createTreeProfiler();
    hookHarness.current = profiler;
    const sharedProps = {
      userId: "user-themes",
      runtime: makeRuntime(),
      settings: {},
      notesProps: { notes: [], tasks: [] },
      todos: [],
      onAddTodo: vi.fn(),
      onUpdateTodoStatus: vi.fn(),
      onDeleteTodo: vi.fn(),
      onUpdateTodoTitle: vi.fn(),
      sessionReview: {},
      onDistractionToggle: vi.fn(),
      navContext: null,
      handleStart: vi.fn(),
      handleStop: vi.fn(),
      handleReset: vi.fn(),
      selectedDuration: 1500,
      setSelectedDuration: vi.fn(),
    };

    const renderWs = () => {
      const tree = profiler.render("CW-Themes", CustomWorkspace, sharedProps);
      profiler.flushEffects();
      const widgets = findElements(tree, (n) => n.type === WorkspaceWidget);
      const byId = {};
      for (const w of widgets) {
        byId[w.props.widget.id] = w;
        profiler.render(`WW-${w.props.widget.id}`, WorkspaceWidget, w.props);
      }
      return { tree, byId };
    };

    const first = renderWs();
    expect(profiler.getRenders("WW-timer-classic")).toBe(1);
    expect(profiler.getRenders("WW-timer-digital")).toBe(1);
    expect(profiler.getRenders("WW-chk-keep")).toBe(1);

    const dlg = findElements(
      first.tree,
      (n) => n.type === WidgetConfigDialog
    )[0];
    dlg.props.onSave("timer-classic", { clockTheme: "segmented" });

    const second = renderWs();
    expect(profiler.getRenders("WW-timer-classic")).toBe(2);
    expect(profiler.getRenders("WW-timer-digital")).toBe(1);
    expect(profiler.getRenders("WW-chk-keep")).toBe(1);

    const storedRaw = JSON.parse(
      globalThis.localStorage.getItem("focus_custom_workspace_v4_user-themes")
    );
    const stored = storedRaw.workspace ?? storedRaw;
    expect(stored.instances.find((i) => i.id === "timer-classic").config.clockTheme).toBe(
      "segmented"
    );
    expect(stored.instances.find((i) => i.id === "timer-digital").config.clockTheme).toBe(
      "digital"
    );
    expect(second.byId["timer-classic"]).toBeTruthy();
  });

  it("4. Cancel restores saved theme without mutation and Reset restores default 'classic'", () => {
    const profiler = createTreeProfiler();
    hookHarness.current = profiler;
    const onSave = vi.fn();
    const onClose = vi.fn();
    const onPreviewChange = vi.fn();
    const instance = {
      id: "timer-cfg",
      type: "timer",
      config: { clockTheme: "segmented", dialSize: "large", showAmbientGlow: true },
    };

    const renderDlg = () =>
      profiler.render("CfgDlg", WidgetConfigDialog, {
        open: true,
        instance,
        onPreviewChange,
        onSave,
        onClose,
      });

    let tree = renderDlg();
    profiler.flushEffects();

    // Picker is rendered with current saved theme and hides glow options only on minimal
    let picker = findElements(tree, (n) => n.type === ClockThemePicker)[0];
    expect(picker).toBeTruthy();
    expect(picker.props.value).toBe("segmented");

    // Select 'minimal' -> triggers preview, hides ringThickness & showRingGlow & glow options
    picker.props.onChange("minimal");
    expect(onPreviewChange).toHaveBeenLastCalledWith(
      "timer-cfg",
      expect.objectContaining({ clockTheme: "minimal" })
    );
    tree = renderDlg();
    expect(findElements(tree, (n) => n.props?.id === "widget-cfg-timer-cfg-ringThickness")).toHaveLength(0);
    expect(findElements(tree, (n) => n.props?.id === "widget-cfg-timer-cfg-showRingGlow")).toHaveLength(0);
    expect(findElements(tree, (n) => n.props?.id === "widget-cfg-timer-cfg-showAmbientGlow")).toHaveLength(0);

    // Cancel does not call onSave and leaves original instance config untouched
    const cancelBtn = findElements(
      tree,
      (n) => n.props?.children === "Cancel" && typeof n.props?.onClick === "function"
    )[0];
    cancelBtn.props.onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    expect(instance.config.clockTheme).toBe("segmented");

    // Reset to Defaults restores 'classic' and previews default config
    const resetBtn = findElements(
      tree,
      (n) =>
        typeof n.props?.onClick === "function" &&
        findElements(n.props?.children, (c) => c?.props?.children === "Reset to Defaults").length > 0
    )[0];
    resetBtn.props.onClick();
    expect(onPreviewChange).toHaveBeenLastCalledWith(
      "timer-cfg",
      expect.objectContaining({ clockTheme: DEFAULT_CLOCK_THEME })
    );
    tree = renderDlg();
    picker = findElements(tree, (n) => n.type === ClockThemePicker)[0];
    expect(picker.props.value).toBe("classic");
  });

  it("5. Invalid stored/imported themes fall back safely to 'classic' and legacy migrations receive default", () => {
    expect(resolveClockTheme("unknown-face")).toBe("classic");
    expect(resolveClockTheme(null)).toBe("classic");
    expect(resolveClockTheme(42)).toBe("classic");
    expect(resolveClockTheme("digital")).toBe("digital");

    const normalized = normalizeInstanceConfig("timer", { clockTheme: "hologram" });
    expect(normalized.clockTheme).toBe("classic");

    const sanitized = sanitizeWorkspace({
      schemaVersion: 1,
      instances: [
        {
          id: "t-bad",
          type: "timer",
          visible: true,
          layout: { x: 16, y: 16, width: 352, height: 416, zIndex: 1 },
          config: { clockTheme: "neon-invalid", dialSize: "compact" },
        },
      ],
    });
    expect(sanitized.instances[0].config.clockTheme).toBe("classic");
    expect(sanitized.instances[0].config.dialSize).toBe("compact");

    // Legacy v3 migration and older v4 snapshot missing clockTheme
    const migrated = migrateLegacyV3Layout([
      { id: "timer", visible: true, x: 16, y: 208, width: 352, height: 416, zIndex: 2 },
    ]);
    expect(migrated.instances.find((i) => i.type === "timer").config.clockTheme).toBe("classic");

    const oldV4 = sanitizeWorkspace({
      schemaVersion: 1,
      instances: [
        {
          id: "old-timer",
          type: "timer",
          visible: true,
          layout: { x: 16, y: 16, width: 352, height: 416, zIndex: 1 },
          config: { dialSize: "large" },
        },
      ],
    });
    expect(oldV4.instances[0].config.clockTheme).toBe("classic");
    expect(oldV4.instances[0].config.dialSize).toBe("large");
  });

  it("6 & 7. Preview mode displays fixed 24:35, never subscribes to live timer, creates zero timeouts, and leaves runtime untouched", () => {
    vi.useFakeTimers({
      now: new Date(2026, 11, 20, 10, 0, 0, 0).getTime(),
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const prevDoc = globalThis.document;
    const docAdd = vi.fn();
    globalThis.document = { visibilityState: "visible", addEventListener: docAdd, removeEventListener: vi.fn() };

    try {
      const wallTimer = new WallClockTimer(0);
      wallTimer.start(Date.now());
      const liveRuntime = makeRuntime({ timerRef: { current: wallTimer }, isRunning: true });

      const previewHtml = renderToStaticMarkup(
        <ClockThemePicker
          value="classic"
          options={CLOCK_THEMES}
          onChange={vi.fn()}
        />
      );
      expect(previewHtml).toContain('role="radiogroup"');
      expect(previewHtml).toContain('aria-checked="true"');
      expect(previewHtml).toContain("(Selected)");
      expect(previewHtml).toContain('data-preview-mode="true"');
      // All 4 themes preview fixed 24:35 using actual ClockFace renderers
      expect(previewHtml).toContain("24:35");
      expect(previewHtml).toContain("24");
      expect(previewHtml).toContain("35");
      expect(previewHtml).toContain('data-clock-theme="classic"');
      expect(previewHtml).toContain('data-clock-theme="digital"');
      expect(previewHtml).toContain('data-clock-theme="minimal"');
      expect(previewHtml).toContain('data-clock-theme="segmented"');

      // FocusTimerDisplay in previewMode never subscribes to runtime.timerRef
      const profiler = createTreeProfiler();
      hookHarness.current = profiler;
      const previewTree = profiler.render("TimerPreview", FocusTimerDisplay, {
        runtime: liveRuntime,
        previewMode: true,
        isRunning: true,
        isIdle: true,
        plannedDuration: 3600,
        config: { clockTheme: "segmented" },
      });
      profiler.flushEffects();
      expect(previewTree).toBeTruthy();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      expect(docAdd).not.toHaveBeenCalled();
      expect(globalThis.window.addEventListener).not.toHaveBeenCalled();
      expect(PREVIEW_SAMPLE_TIMER.timeLeft).toBe(1475);

      // Runtime commands untouched
      for (const cmd of Object.values(liveRuntime.commands)) {
        expect(cmd).not.toHaveBeenCalled();
      }
      profiler.cleanup();

      // Keyboard navigation works across ClockThemePicker radio buttons
      const onChange = vi.fn();
      const focusSpies = CLOCK_THEMES.map(() => vi.fn());
      const pickerProfiler = createTreeProfiler();
      hookHarness.current = pickerProfiler;
      const pickerTree = pickerProfiler.render("PickerKeys", ClockThemePicker, {
        value: "classic",
        options: CLOCK_THEMES,
        onChange,
      });
      const radioButtons = findElements(pickerTree, (n) => n.props?.role === "radio");
      expect(radioButtons).toHaveLength(4);
      radioButtons.forEach((btn, idx) => btn.props.ref?.({ focus: focusSpies[idx] }));

      radioButtons[0].props.onKeyDown({ key: "ArrowRight", preventDefault: vi.fn() });
      expect(onChange).toHaveBeenLastCalledWith("digital");
      expect(focusSpies[1]).toHaveBeenCalled();

      radioButtons[0].props.onKeyDown({ key: "ArrowLeft", preventDefault: vi.fn() });
      expect(onChange).toHaveBeenLastCalledWith("segmented");
      expect(focusSpies[3]).toHaveBeenCalled();

      radioButtons[2].props.onKeyDown({ key: "Home", preventDefault: vi.fn() });
      expect(onChange).toHaveBeenLastCalledWith("classic");
      expect(focusSpies[0]).toHaveBeenCalled();

      radioButtons[0].props.onKeyDown({ key: "End", preventDefault: vi.fn() });
      expect(onChange).toHaveBeenLastCalledWith("segmented");
      expect(focusSpies[3]).toHaveBeenCalled();
    } finally {
      hookHarness.current = null;
      setTimeoutSpy.mockRestore();
      globalThis.document = prevDoc;
      vi.useRealTimers();
    }
  });

  it("8 & 9. Reflects paused, break, and completed states with semantic tokens and responsive dial sizes across all themes", () => {
    for (const theme of ["classic", "digital", "minimal", "segmented"]) {
      const pausedHtml = renderToStaticMarkup(
        <ClockFace
          clockTheme={theme}
          timeLeft={600}
          elapsed={900}
          total={1500}
          isPaused={true}
          isRunning={false}
          isBreak={false}
          isCompleted={false}
          showPhaseBadge={true}
          dialSize="compact"
        />
      );
      expect(pausedHtml).toContain('data-timer-state="paused"');
      expect(pausedHtml).toContain("Paused");
      expect(pausedHtml).toContain("warning");

      const breakHtml = renderToStaticMarkup(
        <ClockFace
          clockTheme={theme}
          timeLeft={180}
          elapsed={120}
          total={300}
          isPaused={false}
          isRunning={true}
          isBreak={true}
          isCompleted={false}
          showPhaseBadge={true}
          dialSize="standard"
        />
      );
      expect(breakHtml).toContain('data-timer-state="break"');
      expect(breakHtml).toContain("Break Interval");
      expect(breakHtml).toContain("success");

      const completedHtml = renderToStaticMarkup(
        <ClockFace
          clockTheme={theme}
          timeLeft={0}
          elapsed={1500}
          total={1500}
          isPaused={false}
          isRunning={false}
          isBreak={false}
          isCompleted={true}
          showPhaseBadge={true}
          dialSize="large"
        />
      );
      expect(completedHtml).toContain('data-timer-state="completed"');
      expect(completedHtml).toContain("Completed");
      expect(completedHtml).toContain("Done");
      expect(completedHtml).not.toContain("00:00");
      expect(completedHtml).toContain("success");
    }

    // Dial sizing adapts across compact vs. large
    const compactDigital = renderToStaticMarkup(
      <ClockFace clockTheme="digital" timeLeft={900} elapsed={0} total={900} dialSize="compact" />
    );
    const largeDigital = renderToStaticMarkup(
      <ClockFace clockTheme="digital" timeLeft={900} elapsed={0} total={900} dialSize="large" />
    );
    expect(compactDigital).toContain("text-4xl");
    expect(largeDigital).toContain("text-6xl");

    const compactClassic = renderToStaticMarkup(
      <ClockFace clockTheme="classic" timeLeft={900} elapsed={0} total={900} dialSize="compact" />
    );
    const largeClassic = renderToStaticMarkup(
      <ClockFace clockTheme="classic" timeLeft={900} elapsed={0} total={900} dialSize="large" />
    );
    expect(compactClassic).toContain("w-40 h-40");
    expect(largeClassic).toContain("w-60 h-60");
  });

  it("10. Modern TimerConfigPanel shows live hero preview, visual controls, progressive disclosure, preview state switcher, sliders, and fullscreen frame portal forwarding", () => {
    const profiler = createTreeProfiler();
    hookHarness.current = profiler;
    const fsContainer = { nodeType: 1 };
    const onSave = vi.fn();
    const onClose = vi.fn();
    const onPreviewChange = vi.fn();
    const instance = {
      id: "timer-studio",
      type: "timer",
      config: {
        clockTheme: "classic",
        dialSize: "standard",
        showRing: true,
        ringBehavior: "countdown",
        ringThickness: "standard",
        showRingGlow: true,
        showAmbientGlow: true,
        glowIntensity: "standard",
        glowSpread: "standard",
        showPhaseBadge: true,
        showDurationPresets: true,
        showSegmentCounters: true,
      },
    };

    const renderStudio = () =>
      profiler.render("TimerStudio", WidgetConfigDialog, {
        open: true,
        portalContainer: fsContainer,
        instance,
        onPreviewChange,
        onSave,
        onClose,
      });

    let tree = renderStudio();
    profiler.flushEffects();

    // Hero live preview renders static 24:35 with no running timers
    const heroPreviewHtml = renderToStaticMarkup(
      findElements(tree, (n) => n.props?.["data-timer-hero-preview"] === "true")[0]
    );
    expect(heroPreviewHtml).toContain("24:35");
    expect(heroPreviewHtml).toContain('data-clock-theme="classic"');
    expect(heroPreviewHtml).toContain("w-44 h-44");
    expect(heroPreviewHtml).toContain("15m");

    // Dial size segmented control updates hero preview immediately
    const largeBtn = findElements(
      tree,
      (n) => n.props?.id === "widget-cfg-timer-studio-dialSize-large"
    )[0];
    expect(largeBtn.props.role).toBe("radio");
    largeBtn.props.onClick();
    tree = renderStudio();
    const largeHeroHtml = renderToStaticMarkup(
      findElements(tree, (n) => n.props?.["data-timer-hero-preview"] === "true")[0]
    );
    expect(largeHeroHtml).toContain("w-52 h-52");

    // Ring thickness slider displays value and updates config
    const thicknessSlider = findElements(
      tree,
      (n) => n.props?.id === "widget-cfg-timer-studio-ringThickness"
    )[0];
    expect(thicknessSlider.props.type).toBe("range");
    expect(thicknessSlider.props["aria-valuetext"]).toBe("Standard (4px)");
    thicknessSlider.props.onChange({ target: { value: "2" } });
    tree = renderStudio();
    const updatedThickness = findElements(
      tree,
      (n) => n.props?.id === "widget-cfg-timer-studio-ringThickness"
    )[0];
    expect(updatedThickness.props["aria-valuetext"]).toBe("Bold (6px)");

    // Preview state switcher updates hero preview locally without touching config
    const pausedPreviewBtn = findElements(
      tree,
      (n) => n.props?.role === "radio" && n.props?.children === "Paused"
    )[0];
    pausedPreviewBtn.props.onClick();
    tree = renderStudio();
    const pausedHeroHtml = renderToStaticMarkup(
      findElements(tree, (n) => n.props?.["data-timer-hero-preview"] === "true")[0]
    );
    expect(pausedHeroHtml).toContain('data-timer-state="paused"');
    expect(pausedHeroHtml).toContain("Paused");

    // Ambient glow switch hides intensity & spread sliders progressively
    const ambientSwitch = findElements(
      tree,
      (n) => n.props?.id === "widget-cfg-timer-studio-showAmbientGlow"
    )[0];
    expect(
      findElements(tree, (n) => n.props?.id === "widget-cfg-timer-studio-glowIntensity")
    ).toHaveLength(1);
    ambientSwitch.props.onClick();
    tree = renderStudio();
    expect(
      findElements(tree, (n) => n.props?.id === "widget-cfg-timer-studio-glowIntensity")
    ).toHaveLength(0);
    expect(
      findElements(tree, (n) => n.props?.id === "widget-cfg-timer-studio-glowSpread")
    ).toHaveLength(0);

    // Show ring switch hides progress behavior cards & ring thickness slider
    const ringSwitch = findElements(
      tree,
      (n) => n.props?.id === "widget-cfg-timer-studio-showRing"
    )[0];
    ringSwitch.props.onClick();
    tree = renderStudio();
    expect(
      findElements(tree, (n) => n.props?.id === "widget-cfg-timer-studio-ringBehavior-fill")
    ).toHaveLength(0);
    expect(
      findElements(tree, (n) => n.props?.id === "widget-cfg-timer-studio-ringThickness")
    ).toHaveLength(0);

    // Widget Frame starts collapsed, expands cleanly, and forwards portalContainer
    const frameBtn = findElements(
      tree,
      (n) => n.props?.["aria-expanded"] !== undefined && typeof n.props?.onClick === "function"
    )[0];
    expect(frameBtn.props["aria-expanded"]).toBe(false);
    frameBtn.props.onClick();
    tree = renderStudio();
    const portalNodes = findElements(tree, (n) => n.props?.container !== undefined);
    expect(portalNodes.length).toBeGreaterThanOrEqual(2);
    expect(portalNodes.every((n) => n.props.container === fsContainer)).toBe(true);

    // Save commits only the selected timer instance with updated fields
    const saveBtn = findElements(
      tree,
      (n) => n.props?.children === "Save" && typeof n.props?.onClick === "function"
    )[0];
    saveBtn.props.onClick();
    expect(onSave).toHaveBeenCalledWith(
      "timer-studio",
      expect.objectContaining({
        dialSize: "large",
        ringThickness: "bold",
        showAmbientGlow: false,
        showRing: false,
      })
    );
  });
});
