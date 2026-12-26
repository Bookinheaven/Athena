import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, "../..");

const portalCalls = vi.hoisted(() => []);
const fullscreenHarness = vi.hoisted(() => ({ current: null }));

function createFsHarness() {
  const states = [];
  const effects = [];
  let stateIdx = 0;
  let effectIdx = 0;

  return {
    reset() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") eff.cleanup();
      }
      states.length = 0;
      effects.length = 0;
      stateIdx = 0;
      effectIdx = 0;
    },
    beginRender() {
      stateIdx = 0;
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
    useEffect(fn) {
      const idx = effectIdx++;
      const prev = effects[idx];
      if (!prev) {
        effects[idx] = { fn, cleanup: fn() };
      }
    },
    cleanup() {
      for (const eff of effects) {
        if (typeof eff?.cleanup === "function") {
          eff.cleanup();
          eff.cleanup = null;
        }
      }
    },
  };
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    default: {
      ...actual,
      useState: (i) => (fullscreenHarness.current ? fullscreenHarness.current.useState(i) : actual.useState(i)),
      useEffect: (f, d) => (fullscreenHarness.current ? fullscreenHarness.current.useEffect(f, d) : actual.useEffect(f, d)),
    },
    useState: (i) => (fullscreenHarness.current ? fullscreenHarness.current.useState(i) : actual.useState(i)),
    useEffect: (f, d) => (fullscreenHarness.current ? fullscreenHarness.current.useEffect(f, d) : actual.useEffect(f, d)),
  };
});

vi.mock("@base-ui/react/select", () => ({
  Select: {
    Root: ({ children }) => children,
    Group: ({ children }) => children,
    Value: ({ children }) => children,
    Trigger: ({ children }) => children,
    Icon: () => null,
    Portal: (props) => {
      portalCalls.push(props);
      return props;
    },
    Positioner: ({ children }) => children,
    Popup: ({ children }) => children,
    List: ({ children }) => children,
    GroupLabel: ({ children }) => children,
    Item: ({ children }) => children,
    ItemText: ({ children }) => children,
    ItemIndicator: () => null,
    Separator: () => null,
    ScrollUpArrow: () => null,
    ScrollDownArrow: () => null,
  },
}));

import {
  SelectContent,
  resolveSelectPortalContainer,
} from "../components/ui/select.jsx";
import LoadingSpinner from "../components/LoadingSpinner/LoadingSpinner.jsx";

describe("Batch 1.4B — Reduced motion & Fullscreen Select support", () => {
  const originalDocument = globalThis.document;

  beforeEach(() => {
    portalCalls.length = 0;
    fullscreenHarness.current = null;
  });

  afterEach(() => {
    fullscreenHarness.current?.cleanup();
    globalThis.document = originalDocument;
  });

  it("base.css configures prefers-reduced-motion: reduce while preserving essential loading spinners & focus outlines", () => {
    const baseCss = fs.readFileSync(
      path.join(FRONTEND_DIR, "src/styles/base.css"),
      "utf8"
    );
    expect(baseCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(baseCss).toContain("scroll-behavior: auto !important;");
    expect(baseCss).toContain(".animate-ping");
    expect(baseCss).toContain(".animate-pulse");
    expect(baseCss).toContain('[role="status"] .animate-spin');
    expect(baseCss).toContain("animation-duration: 1.8s !important;");
    expect(baseCss).toContain(":focus-visible");
  });

  it("App.jsx wraps application with MotionConfig reducedMotion='user'", () => {
    const appSrc = fs.readFileSync(
      path.join(FRONTEND_DIR, "src/App.jsx"),
      "utf8"
    );
    expect(appSrc).toContain('import { MotionConfig } from "framer-motion";');
    expect(appSrc).toContain('<MotionConfig reducedMotion="user">');
  });

  it("LoadingSpinner remains identifiable with status role, aria-live, and descriptive text", () => {
    const html = renderToStaticMarkup(<LoadingSpinner text="Loading focus analytics..." />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Loading focus analytics...");
    expect(html).toContain("animate-spin");
  });

  it("SelectContent resolves fullscreenElement container on render and fullscreenchange events", () => {
    const fsElement = { id: "focus-fullscreen-root" };
    const listeners = new Map();

    globalThis.document = {
      fullscreenElement: null,
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
      },
      removeEventListener: (ev, fn) => {
        listeners.get(ev)?.delete(fn);
      },
    };

    expect(resolveSelectPortalContainer()).toBeUndefined();
    expect(resolveSelectPortalContainer({ id: "explicit" })).toEqual({ id: "explicit" });

    fullscreenHarness.current = createFsHarness();

    const renderSelectContent = (props = {}) => {
      fullscreenHarness.current.beginRender();
      return SelectContent({ children: "Options", ...props });
    };

    // 1. Normal mode: portal container is undefined (defaults to document.body)
    let tree = renderSelectContent();
    expect(tree.props.container).toBeUndefined();

    // 2. Enter fullscreen Focus mode & trigger fullscreenchange
    globalThis.document.fullscreenElement = fsElement;
    expect(resolveSelectPortalContainer()).toBe(fsElement);
    for (const fn of listeners.get("fullscreenchange") || []) fn();

    tree = renderSelectContent();
    expect(tree.props.container).toBe(fsElement);

    // 3. Exit fullscreen & trigger fullscreenchange -> restores default container
    globalThis.document.fullscreenElement = null;
    for (const fn of listeners.get("fullscreenchange") || []) fn();

    tree = renderSelectContent();
    expect(tree.props.container).toBeUndefined();

    // 4. Unmount cleans up fullscreenchange listener
    fullscreenHarness.current.cleanup();
    expect(listeners.get("fullscreenchange")?.size || 0).toBe(0);
  });
});
