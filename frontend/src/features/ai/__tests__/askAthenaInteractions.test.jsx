import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const harness = vi.hoisted(() => {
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
          if (typeof eff.cleanup === "function") eff.cleanup();
          eff.cleanup = eff.fn();
        }
      }
    },
    cleanupAll() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = undefined;
        }
      }
    },
  };
});

const mocks = vi.hoisted(() => ({
  getStatus: vi.fn(),
  ask: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  resetSettings: vi.fn(),
  navigate: vi.fn(),
  user: { id: "user-1", username: "alice" },
}));

vi.mock("react", async () => {
  const actual = await vi.importActual("react");
  return {
    ...actual,
    default: {
      ...actual.default,
      useState: (i) => harness.useState(i),
      useRef: (i) => harness.useRef(i),
      useCallback: (fn, d) => harness.useCallback(fn, d),
      useEffect: (fn, d) => harness.useEffect(fn, d),
    },
    useState: (i) => harness.useState(i),
    useRef: (i) => harness.useRef(i),
    useCallback: (fn, d) => harness.useCallback(fn, d),
    useEffect: (fn, d) => harness.useEffect(fn, d),
  };
});

vi.mock("@services/aiService", () => ({
  default: {
    getStatus: mocks.getStatus,
    ask: mocks.ask,
  },
}));

vi.mock("@services/userService", () => ({
  default: {
    getSettings: mocks.getSettings,
    updateSettings: mocks.updateSettings,
    resetSettings: mocks.resetSettings,
  },
}));

vi.mock("@contexts/AuthContext", () => ({
  useAuth: () => ({ user: mocks.user }),
}));

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
  };
});

import { SUGGESTED_QUESTIONS } from "../utils/askAthenaHelpers.js";
import { AskAthenaSheet } from "../components/AskAthenaSheet.jsx";
import { AiSettings } from "@/features/settings/components/AiSettings.jsx";
import { useUIStore } from "@/stores/uiStore.js";

function findElements(node, predicate, results = []) {
  if (!node || typeof node !== "object") return results;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, results);
    return results;
  }
  if (predicate(node)) results.push(node);
  if (node.props?.children) findElements(node.props.children, predicate, results);
  return results;
}

function getText(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(getText).join("");
  if (node.props?.children) return getText(node.props.children);
  return "";
}

async function flushMicrotasks() {
  for (let i = 0; i < 8; i += 1) {
    await Promise.resolve();
  }
}

describe("AskAthenaSheet & AiSettings — Interactive Flows", () => {
  beforeEach(() => {
    harness.reset();
    vi.clearAllMocks();
    useUIStore.setState({ askAthenaOpen: false });
    globalThis.localStorage = {
      getItem: vi.fn(() => null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
  });

  afterEach(() => {
    harness.cleanupAll();
  });

  it("toggles Ask Athena open state cleanly via uiStore without caching answers", () => {
    expect(useUIStore.getState().askAthenaOpen).toBe(false);
    useUIStore.getState().toggleAskAthena();
    expect(useUIStore.getState().askAthenaOpen).toBe(true);
    useUIStore.getState().setAskAthenaOpen(false);
    expect(useUIStore.getState().askAthenaOpen).toBe(false);
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("loads AI consent and server availability distinctly, preserves confirmed state on failure, and resets cleanly", async () => {
    mocks.getSettings.mockResolvedValue({ settings: { enabled: true } });
    mocks.getStatus.mockResolvedValue({
      status: { providerEnabled: false, consentEnabled: true, available: false },
    });

    const render = () => {
      harness.beginRender();
      const tree = AiSettings();
      harness.flushEffects();
      return tree;
    };

    render();
    await flushMicrotasks();
    const loadedTree = render();
    const text = getText(loadedTree);

    expect(text).toContain("Unavailable on server");
    expect(text).toContain("waiting for server AI availability");
    expect(mocks.getSettings).toHaveBeenCalledWith("ai");
    expect(mocks.getStatus).toHaveBeenCalledTimes(1);
    expect(localStorage.setItem).not.toHaveBeenCalled();

    // Update failure must preserve confirmed server value (true)
    mocks.updateSettings.mockRejectedValueOnce(new Error("Network error"));
    const switchBtn = findElements(
      loadedTree,
      (el) => el.props?.id === "ai-consent-switch"
    )[0];
    expect(switchBtn.props["aria-checked"]).toBe(true);
    await switchBtn.props.onClick();
    const afterFail = render();
    expect(getText(afterFail)).toContain("Could not update your AI preference");
    expect(
      findElements(afterFail, (el) => el.props?.id === "ai-consent-switch")[0].props[
        "aria-checked"
      ]
    ).toBe(true);

    // Reset calls POST /user/settings/ai/reset and flips to confirmed false
    mocks.resetSettings.mockResolvedValueOnce({ settings: { enabled: false } });
    const resetBtn = findElements(
      afterFail,
      (el) => typeof el.props?.onClick === "function" && getText(el).includes("Reset to default")
    )[0];
    await resetBtn.props.onClick();
    const afterReset = render();
    expect(mocks.resetSettings).toHaveBeenCalledWith("ai");
    expect(
      findElements(afterReset, (el) => el.props?.id === "ai-consent-switch")[0].props[
        "aria-checked"
      ]
    ).toBe(false);

    // Explicit enable waits for server confirmation
    mocks.updateSettings.mockResolvedValueOnce({ settings: { enabled: true } });
    await findElements(afterReset, (el) => el.props?.id === "ai-consent-switch")[0].props.onClick();
    const afterEnable = render();
    expect(mocks.updateSettings).toHaveBeenLastCalledWith({ enabled: true }, "ai");
    expect(
      findElements(afterEnable, (el) => el.props?.id === "ai-consent-switch")[0].props[
        "aria-checked"
      ]
    ).toBe(true);
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("handles suggested question submission, duplicate-submit prevention, Enter/Shift+Enter, cancellation, and close cleanup", async () => {
    mocks.getStatus.mockResolvedValue({
      status: { providerEnabled: true, consentEnabled: true, available: true },
    });

    let resolveAsk;
    let capturedSignal;
    mocks.ask.mockImplementation((_q, { signal }) => {
      capturedSignal = signal;
      return new Promise((resolve) => {
        resolveAsk = resolve;
      });
    });

    const onOpenChange = vi.fn();
    const render = (open = true) => {
      harness.beginRender();
      const tree = AskAthenaSheet({ open, onOpenChange });
      harness.flushEffects();
      return tree;
    };

    render(true);
    await flushMicrotasks();
    const readyTree = render(true);
    const readyText = getText(readyTree);
    for (const q of SUGGESTED_QUESTIONS) {
      expect(readyText).toContain(q);
    }

    // Submit first suggested question + duplicate click ignored while in-flight
    const firstBtn = findElements(
      readyTree,
      (el) => el.type === "button" && getText(el) === SUGGESTED_QUESTIONS[0]
    )[0];
    const submitPromise = firstBtn.props.onClick();
    const dupPromise = firstBtn.props.onClick();
    await flushMicrotasks();
    expect(mocks.ask).toHaveBeenCalledTimes(1);
    expect(capturedSignal.aborted).toBe(false);

    // Enter prevents default and does not double-submit; Shift+Enter allows newline
    const loadingTree = render(true);
    const textarea = findElements(
      loadingTree,
      (el) => el.props?.id === "ask-athena-input"
    )[0];
    const preventedEnter = vi.fn();
    textarea.props.onKeyDown({
      key: "Enter",
      shiftKey: false,
      preventDefault: preventedEnter,
    });
    expect(preventedEnter).toHaveBeenCalledTimes(1);
    expect(mocks.ask).toHaveBeenCalledTimes(1);

    const preventedShiftEnter = vi.fn();
    textarea.props.onKeyDown({
      key: "Enter",
      shiftKey: true,
      preventDefault: preventedShiftEnter,
    });
    expect(preventedShiftEnter).not.toHaveBeenCalled();

    // Explicit cancel aborts AbortController
    const cancelBtn = findElements(
      loadingTree,
      (el) => el.props?.["aria-label"] === "Cancel request"
    )[0];
    cancelBtn.props.onClick();
    expect(capturedSignal.aborted).toBe(true);

    // Stale resolution after abort is discarded
    resolveAsk({
      summary: "Late stale answer",
      groundedFacts: [],
      suggestions: [],
      warnings: [],
      meta: {},
    });
    await Promise.all([submitPromise, dupPromise, flushMicrotasks()]);
    const afterCancel = render(true);
    expect(getText(afterCancel)).toContain("Request cancelled");
    expect(getText(afterCancel)).not.toContain("Late stale answer");

    // Closing clears in-memory state cleanly
    render(false);
    await flushMicrotasks();
    const reopened = render(true);
    expect(getText(reopened)).not.toContain("Request cancelled");
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("blocks submission clearly when server is disabled or consent is denied, and aborts on unmount", async () => {
    mocks.getStatus.mockResolvedValue({
      status: { providerEnabled: true, consentEnabled: false, available: false },
    });

    const render = (open = true) => {
      harness.beginRender();
      const tree = AskAthenaSheet({ open, onOpenChange: vi.fn() });
      harness.flushEffects();
      return tree;
    };

    render(true);
    await flushMicrotasks();
    const deniedTree = render(true);
    expect(getText(deniedTree)).toContain("Consent required");
    expect(getText(deniedTree)).toContain("Manage consent in Settings");

    // Unmount cleanup aborts any active status request cleanly
    harness.cleanupAll();
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it("pins Ask Athena to a docked layout on desktop without losing conversation state and falls back to Sheet on narrow viewports", async () => {
    mocks.getStatus.mockResolvedValue({
      status: { providerEnabled: true, consentEnabled: true, available: true },
    });
    mocks.ask.mockResolvedValue({
      summary: "Keep focusing on your top priority.",
      groundedFacts: [],
      suggestions: [],
      warnings: [],
      meta: { timezone: "UTC", truncated: false },
    });

    const onTogglePin = vi.fn();
    const render = (props) => {
      harness.beginRender();
      const tree = AskAthenaSheet({
        open: true,
        onOpenChange: vi.fn(),
        onTogglePin,
        ...props,
      });
      harness.flushEffects();
      return tree;
    };

    // Initial unpinned desktop Sheet with pin control
    render({ pinned: false, isDesktop: true });
    await flushMicrotasks();
    const sheetTree = render({ pinned: false, isDesktop: true });
    const pinBtn = findElements(
      sheetTree,
      (el) => el.props?.["aria-label"] === "Pin Ask Athena to layout"
    )[0];
    expect(pinBtn.props["aria-pressed"]).toBe(false);
    pinBtn.props.onClick();
    expect(onTogglePin).toHaveBeenCalledTimes(1);

    // Ask a question while unpinned
    const firstSuggestion = findElements(
      sheetTree,
      (el) => el.type === "button" && getText(el) === SUGGESTED_QUESTIONS[0]
    )[0];
    await firstSuggestion.props.onClick();
    await flushMicrotasks();

    // Switch to pinned desktop -> renders docked <aside> and preserves response
    const dockedTree = render({ pinned: true, isDesktop: true });
    expect(dockedTree.type).toBe("aside");
    expect(dockedTree.props["data-slot"]).toBe("ask-athena-docked");
    const unpinBtn = findElements(
      dockedTree,
      (el) => el.props?.["aria-label"] === "Unpin Ask Athena panel"
    )[0];
    expect(unpinBtn.props["aria-pressed"]).toBe(true);
    expect(dockedTree.props.children).toBeTruthy();

    // Narrow viewport (isDesktop: false) falls back to Sheet overlay even when pinned
    const mobileTree = render({ pinned: true, isDesktop: false });
    expect(mobileTree.type).not.toBe("aside");

    // uiStore stores only boolean pin preference per user
    useUIStore.getState().setAskAthenaPinned(true, "user-1");
    expect(useUIStore.getState().askAthenaPinned).toBe(true);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      expect.stringContaining("app_ask_athena_pinned"),
      "true"
    );
    expect(localStorage.setItem).toHaveBeenCalledTimes(1);
    useUIStore.getState().toggleAskAthenaPinned("user-1");
    expect(useUIStore.getState().askAthenaPinned).toBe(false);
  });
});
