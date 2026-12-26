import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const portalCalls = [];
vi.mock("react-dom", async () => {
  const actual = await vi.importActual("react-dom");
  return {
    ...actual,
    createPortal: (node, container) => {
      portalCalls.push({ node, container });
      return node;
    },
  };
});

vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...rest }) => {
      const { initial, animate, exit, transition, ...domProps } = rest;
      void initial;
      void animate;
      void exit;
      void transition;
      return React.createElement("div", domProps, children);
    },
  },
  AnimatePresence: ({ children }) => children,
}));

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readSrc(relPath) {
  return fs.readFileSync(path.join(SRC_ROOT, relPath), "utf8");
}

function createMemoryStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key: (i) => Array.from(store.keys())[i] ?? null,
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
}

describe("Slice 1 — ConfirmModal portal, semantics, focus & error handling", () => {
  const origDoc = globalThis.document;
  const origWin = globalThis.window;

  beforeEach(() => {
    portalCalls.length = 0;
    const bodyNode = { nodeType: 1, tagName: "BODY" };
    globalThis.document = {
      body: bodyNode,
      fullscreenElement: null,
      activeElement: bodyNode,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    globalThis.window = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(() => {
    globalThis.document = origDoc;
    globalThis.window = origWin;
  });

  it("portals into document.body by default (outside Topbar/Sidebar containing blocks)", async () => {
    const { ConfirmModal } = await import("@/components/ConfirmModal.jsx");
    const html = renderToStaticMarkup(
      <ConfirmModal
        isOpen={true}
        title="Sign out of Athena"
        message="Are you sure?"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(portalCalls.length).toBeGreaterThanOrEqual(1);
    expect(portalCalls[portalCalls.length - 1].container).toBe(globalThis.document.body);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toMatch(/aria-labelledby="confirm-modal-title-[^"]+"/);
    expect(html).toMatch(/aria-describedby="confirm-modal-desc-[^"]+"/);
    expect(html).toContain("Sign out");
  });

  it("portals into document.fullscreenElement when fullscreen is active", async () => {
    const fsEl = { nodeType: 1, tagName: "DIV", appendChild: vi.fn() };
    globalThis.document.fullscreenElement = fsEl;
    const { ConfirmModal } = await import("@/components/ConfirmModal.jsx");
    renderToStaticMarkup(
      <ConfirmModal
        isOpen={true}
        title="Confirm action"
        message="Proceed?"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(portalCalls[portalCalls.length - 1].container).toBe(fsEl);
  });

  it("renders unique ARIA IDs when two ConfirmModals mount simultaneously", async () => {
    const { ConfirmModal } = await import("@/components/ConfirmModal.jsx");
    const html = renderToStaticMarkup(
      <>
        <ConfirmModal isOpen={true} title="One" message="First" onConfirm={vi.fn()} onCancel={vi.fn()} />
        <ConfirmModal isOpen={true} title="Two" message="Second" onConfirm={vi.fn()} onCancel={vi.fn()} />
      </>
    );

    const ids = [...html.matchAll(/aria-labelledby="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("renders loading disabled state and visible role=alert error without auto-dismissing", async () => {
    const { ConfirmModal } = await import("@/components/ConfirmModal.jsx");
    const html = renderToStaticMarkup(
      <ConfirmModal
        isOpen={true}
        title="Sign out of Athena"
        message="Are you sure?"
        confirmLabel="Sign out"
        isLoading={true}
        error="Could not sign out right now. Please try again."
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(html).toContain("Processing...");
    expect(html).toContain('disabled=""');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Could not sign out right now. Please try again.");
  });

  it("wires document capture Escape handler, Tab/Shift+Tab trapping, initial focus, and focus restoration", () => {
    const src = readSrc("components/ConfirmModal.jsx");
    expect(src).toContain('document.addEventListener("keydown", handleKeyDown, true)');
    expect(src).toContain('event.key === "Escape"');
    expect(src).toContain("!isLoadingRef.current");
    expect(src).toContain('event.key !== "Tab"');
    expect(src).toContain("event.shiftKey");
    expect(src).toContain("last.focus()");
    expect(src).toContain("first.focus()");
    expect(src).toContain("returnFocusRef?.current || previousFocusRef.current");
    expect(src).toContain("target.isConnected");
  });
});

describe("Slice 1 — Centralized authService & AuthContext sign-out semantics", () => {
  const origFetch = globalThis.fetch;
  const origWindow = globalThis.window;
  const origBroadcast = globalThis.BroadcastChannel;

  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    globalThis.sessionStorage = createMemoryStorage();
    globalThis.window = {
      localStorage: globalThis.localStorage,
      sessionStorage: globalThis.sessionStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    };
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    globalThis.window = origWindow;
    globalThis.BroadcastChannel = origBroadcast;
  });

  it("authService preserves in-memory CSRF tokens on 503 logout failure and clears on 401 or 200", async () => {
    const {
      setCsrfTokens,
      setActiveAccountId,
      getInMemoryCsrfState,
      clearInMemoryAuthState,
    } = await import("@services/requestService.js");
    const authService = (await import("@services/authService.js")).default;

    clearInMemoryAuthState({ clearGroup: true });
    setActiveAccountId("u-1");
    setCsrfTokens({ csrfToken: "csrf-1", groupCsrfToken: "grp-1" });

    // 503 failure must keep CSRF tokens so user can retry
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 503,
      json: async () => ({ success: false, message: "Service unavailable" }),
    }));
    await expect(authService.logout()).rejects.toThrow();
    expect(getInMemoryCsrfState()).toEqual({
      csrfToken: "csrf-1",
      groupCsrfToken: "grp-1",
      activeAccountId: "u-1",
    });

    // 401 (already expired) clears active session cleanly
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 401,
      json: async () => ({ success: false, message: "Expired" }),
    }));
    await expect(authService.logout()).rejects.toThrow();
    expect(getInMemoryCsrfState().activeAccountId).toBeNull();
    expect(getInMemoryCsrfState().csrfToken).toBeNull();
    expect(getInMemoryCsrfState().groupCsrfToken).toBe("grp-1");

    // 200 logoutAll clears both active and group CSRF tokens
    setActiveAccountId("u-1");
    setCsrfTokens({ csrfToken: "csrf-2", groupCsrfToken: "grp-2" });
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    }));
    await authService.logoutAll();
    expect(getInMemoryCsrfState()).toEqual({
      csrfToken: null,
      groupCsrfToken: null,
      activeAccountId: null,
    });
  });

  it("AuthContext centralizes logout/logoutAll, deduplicates concurrent calls, broadcasts events, and preserves state on non-401 error", () => {
    const src = readSrc("../contexts/AuthContext.jsx");
    expect(src).toContain("logoutInFlightRef.current");
    expect(src).toContain('broadcastAuthEvent("logout")');
    expect(src).toContain('broadcastAuthEvent("logout-all")');
    expect(src).toContain("clearClientSession(false)");
    expect(src).toContain("clearClientSession(true)");
    expect(src).toContain("err?.status === 401");
  });

  it("all 5 sign-out entry points use shared useSignOut + ConfirmModal, consistent labels, and zero direct authService.logoutAll or window.confirm", () => {
    const topbar = readSrc("components/layout/Topbar.jsx");
    const sidebar = readSrc("components/layout/Sidebar.jsx");
    const profile = readSrc("features/profile/components/AccountActionsSection.jsx");
    const adminSidebar = readSrc("features/admin/components/AdminSidebar.jsx");
    const cmdPalette = readSrc("components/CommandPalette.jsx");
    const shortcutsMgr = readSrc("components/GlobalShortcutsManager.jsx");
    const useSignOutSrc = readSrc("hooks/useSignOut.js");

    // Shared hook uses AuthContext and replace navigation + duplicate guard
    expect(useSignOutSrc).toContain("useAuth()");
    expect(useSignOutSrc).toContain("inFlightRef.current");
    expect(useSignOutSrc).toContain('navigate("/login", { replace: true })');
    expect(useSignOutSrc).toContain('"Sign out of all devices"');
    expect(useSignOutSrc).toContain('"Sign out"');
    expect(useSignOutSrc).not.toContain("authService");

    // Topbar
    expect(topbar).toContain("useSignOut");
    expect(topbar).toContain("returnFocusRef={accountMenuTriggerRef}");
    expect(topbar).toContain("<span>Sign out</span>");
    expect(topbar).not.toContain("Log out");

    // Sidebar
    expect(sidebar).toContain("useSignOut");
    expect(sidebar).toContain('aria-label="Sign out"');
    expect(sidebar).not.toContain("Log out");

    // Profile / AccountActionsSection
    expect(profile).toContain("useSignOut");
    expect(profile).toContain('openSignOut("all")');
    expect(profile).toContain("Sign out of all devices");
    expect(profile).not.toContain("authService.logoutAll");
    expect(profile).not.toContain("Sign Out All");

    // AdminSidebar
    expect(adminSidebar).toContain("useSignOut");
    expect(adminSidebar).toContain("<ConfirmModal");
    expect(adminSidebar).not.toContain("window.confirm");

    // CommandPalette + GlobalShortcutsManager
    expect(cmdPalette).toContain("onRequestSignOut");
    expect(cmdPalette).toContain('title: "Sign out"');
    expect(cmdPalette).not.toContain("await logout()");
    expect(shortcutsMgr).toContain("useSignOut");
    expect(shortcutsMgr).toContain("<ConfirmModal {...signOutModalProps} />");
  });
});
