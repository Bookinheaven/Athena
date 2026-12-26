import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resolveToggledTheme } from "../../contexts/ThemeContext.jsx";
import { resolveFocusWorkspaceShortcutAction } from "../features/focus/components/workspace/FocusWorkspace.jsx";
import { filterCommands } from "../components/CommandPalette.jsx";

describe("Batch 1.1 — Theme toggle resolution & keyboard shortcut safety", () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    globalThis.window = globalThis.window || {};
  });

  afterEach(() => {
    globalThis.window = originalWindow;
  });

  it("resolves toggled theme to explicit theme ID strings", () => {
    expect(resolveToggledTheme("light", false)).toBe("dark");
    expect(resolveToggledTheme("dark", false)).toBe("light");
    expect(resolveToggledTheme("coffee", true)).toBe("light");
    expect(resolveToggledTheme("system", true)).toBe("light");
    expect(resolveToggledTheme("system", false)).toBe("dark");
  });

  it("protects browser shortcuts (Cmd/Ctrl+R, Cmd/Ctrl+Z) and typing contexts in FocusWorkspace", () => {
    const baseTarget = { tagName: "DIV", isContentEditable: false, closest: () => null };

    // Must NOT hijack browser reload or undo
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "r", code: "KeyR", ctrlKey: true, target: baseTarget },
        { isIdle: false }
      )
    ).toBeNull();
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "r", code: "KeyR", metaKey: true, target: baseTarget },
        { isIdle: false }
      )
    ).toBeNull();
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "z", code: "KeyZ", ctrlKey: true, target: baseTarget },
        { isIdle: false }
      )
    ).toBeNull();
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "z", code: "KeyZ", metaKey: true, target: baseTarget },
        { isIdle: false }
      )
    ).toBeNull();

    // Must NOT trigger R when idle or Z/Space during SessionReview
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "r", code: "KeyR", target: baseTarget },
        { isIdle: true }
      )
    ).toBeNull();
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "z", code: "KeyZ", target: baseTarget },
        { isCompleted: true }
      )
    ).toBeNull();
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: " ", code: "Space", target: baseTarget },
        { isCompleting: true }
      )
    ).toBeNull();

    // Must ignore Space when focus is on a button or ProseMirror editor
    expect(
      resolveFocusWorkspaceShortcutAction(
        {
          key: " ",
          code: "Space",
          target: { tagName: "BUTTON", closest: (sel) => (sel.includes("button") ? {} : null) },
        },
        { isIdle: true }
      )
    ).toBeNull();
    expect(
      resolveFocusWorkspaceShortcutAction(
        {
          key: "r",
          code: "KeyR",
          target: { tagName: "DIV", closest: (sel) => (sel === ".ProseMirror" ? {} : null) },
        },
        { isIdle: false }
      )
    ).toBeNull();

    // Valid plain shortcuts work
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: " ", code: "Space", target: baseTarget },
        { isIdle: true }
      )
    ).toBe("toggle_play_pause");
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "r", code: "KeyR", target: baseTarget },
        { isIdle: false }
      )
    ).toBe("reset");
    expect(
      resolveFocusWorkspaceShortcutAction(
        { key: "z", code: "KeyZ", target: baseTarget },
        { isIdle: true }
      )
    ).toBe("toggle_zen");
  });

  it("filters CommandPalette commands accurately", () => {
    const sample = [
      { id: "1", title: "Go to Today", subtitle: "Overview", category: "Navigation" },
      { id: "2", title: "Go to Settings", subtitle: "Preferences", category: "Navigation" },
      { id: "3", title: "Sign Out", subtitle: "Logout", category: "System" },
    ];
    expect(filterCommands(sample, "settings").map((c) => c.id)).toEqual(["2"]);
    expect(filterCommands(sample, "   ").length).toBe(3);
  });
});
