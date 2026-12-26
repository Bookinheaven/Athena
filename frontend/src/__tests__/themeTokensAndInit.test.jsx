import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, "../..");

const mockToggleTheme = vi.fn();

vi.mock("framer-motion", () => ({
  motion: new Proxy(
    {},
    {
      get: (_target, prop) => {
        const Tag = typeof prop === "string" ? prop : "div";
        return ({ children, whileHover: _wh, whileTap: _wt, initial: _i, animate: _a, exit: _e, transition: _tr, ...rest }) =>
          React.createElement(Tag, rest, children);
      },
    }
  ),
  AnimatePresence: ({ children }) => <>{children}</>,
}));

vi.mock("../../contexts/ThemeContext.jsx", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useTheme: () => ({
      theme: "light",
      toggleTheme: mockToggleTheme,
      setTheme: vi.fn(),
      showThemeModal: true,
      setShowThemeModal: vi.fn(),
      availableThemes: actual.AVAILABLE_THEMES,
    }),
  };
});
vi.mock("@contexts/ThemeContext", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useTheme: () => ({
      theme: "light",
      toggleTheme: mockToggleTheme,
      setTheme: vi.fn(),
      showThemeModal: true,
      setShowThemeModal: vi.fn(),
      availableThemes: actual.AVAILABLE_THEMES,
    }),
  };
});

import LoadingSpinner from "../components/LoadingSpinner/LoadingSpinner.jsx";
import ThemeToggle from "../components/ThemeToggle/ThemeToggle.jsx";
import CurrentProgress from "../features/focus/components/progress/CurrentProgress.jsx";
import { ConfirmModal } from "../components/ConfirmModal.jsx";
import { ThemeCard } from "../components/customs/ThemeSelectorModal.jsx";
import { AVAILABLE_THEMES } from "../styles/themes/catalog.js";
import {
  DEFAULT_THEME,
  resolveInitialTheme,
  applyThemeClasses,
} from "../../contexts/ThemeContext.jsx";

describe("Batch 1.4A — Theme token correctness & pre-paint initialization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("LoadingSpinner uses semantic tokens without legacy --color-* variables", () => {
    const html = renderToStaticMarkup(<LoadingSpinner size="medium" text="Syncing workspace..." />);
    expect(html).toContain('role="status"');
    expect(html).toContain("border-border");
    expect(html).toContain("border-t-primary");
    expect(html).toContain("text-muted-foreground");
    expect(html).not.toContain("--color-");
  });

  it("ThemeToggle replaces legacy variables and invalid inline focusRingColor while toggling", () => {
    const html = renderToStaticMarkup(<ThemeToggle />);
    expect(html).toContain("bg-card");
    expect(html).toContain("border-border");
    expect(html).toContain("text-foreground");
    expect(html).not.toContain("--color-");
    expect(html).not.toContain("focusRingColor");

    const el = ThemeToggle({});
    el.props.onClick();
    expect(mockToggleTheme).toHaveBeenCalledTimes(1);
  });

  it("CurrentProgress uses semantic tokens instead of undefined legacy classes", () => {
    const html = renderToStaticMarkup(
      <CurrentProgress
        todos={[{ id: "1", title: "Audit theme contrast", status: "In Progress" }]}
        show={true}
        onClose={vi.fn()}
      />
    );
    expect(html).toContain("border-border");
    expect(html).toContain("text-foreground");
    expect(html).toContain("text-primary");
    expect(html).not.toContain("border-border-secondary");
    expect(html).not.toContain("text-text-primary");
    expect(html).not.toContain("bg-background-secondary");
    expect(html).not.toContain("text-button-primary");
    expect(html).not.toContain("text-text-muted");
  });

  it("Focus Notes.jsx uses dark:prose-invert rather than unconditional prose-invert", () => {
    const notesSrc = fs.readFileSync(
      path.join(FRONTEND_DIR, "src/features/focus/components/notes/Notes.jsx"),
      "utf8"
    );
    expect(notesSrc).toContain("prose dark:prose-invert");
    expect(notesSrc).not.toMatch(/["'\s]prose prose-invert["'\s]/);
  });

  it("ConfirmModal uses destructive-foreground and warning-foreground tokens", () => {
    const deleteHtml = renderToStaticMarkup(
      <ConfirmModal
        isOpen={true}
        type="delete"
        title="Delete task"
        message="This cannot be undone"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(deleteHtml).toContain("text-destructive-foreground");
    expect(deleteHtml).not.toContain("text-white");

    const warnHtml = renderToStaticMarkup(
      <ConfirmModal
        isOpen={true}
        type="warning"
        title="Proceed carefully"
        message="Check selection"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(warnHtml).toContain("bg-warning");
    expect(warnHtml).toContain("text-warning-foreground");
    expect(warnHtml).not.toContain("text-white");
  });

  it("ThemeSelectorModal uses accentForeground for previews & checks across all themes and avoids invalid hsl(var(--primary))80", () => {
    const modalSrc = fs.readFileSync(
      path.join(FRONTEND_DIR, "src/components/customs/ThemeSelectorModal.jsx"),
      "utf8"
    );
    expect(modalSrc).not.toContain("hsl(var(--primary))80");

    for (const item of AVAILABLE_THEMES) {
      const html = renderToStaticMarkup(
        <ThemeCard item={item} isSelected={true} onSelect={vi.fn()} />
      );
      expect(html).toContain(item.name);
      if (item.description) {
        expect(html).toContain(item.description);
      }
      expect(html).toContain('aria-pressed="true"');
      if (item.id !== "system") {
        // React serializes style={{ color: "#..." }} cleanly into hex or rgb
        expect(item.accentForeground).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(html).toMatch(/color:#|color:rgb/);
      }
    }

    const unselectedHtml = renderToStaticMarkup(
      <ThemeCard item={AVAILABLE_THEMES.find((t) => t.isPremium)} isSelected={false} onSelect={vi.fn()} />
    );
    expect(unselectedHtml).toContain('aria-pressed="false"');
    expect(unselectedHtml).not.toContain(">PRO<");
  });

  it("ThemeSelectorModal provides split-stage Appearance Studio with live context views, search, filters, dialog semantics, and Escape dismissal", () => {
    const modalSrc = fs.readFileSync(
      path.join(FRONTEND_DIR, "src/components/customs/ThemeSelectorModal.jsx"),
      "utf8"
    );
    expect(modalSrc).toContain("StageWorkspacePreview");
    expect(modalSrc).toContain("Filter workspace themes");
    expect(modalSrc).toContain("TONE_FILTERS");
    expect(modalSrc).toContain("STAGE_CONTEXTS");
    expect(modalSrc).not.toContain("lg:grid-cols-3");
    expect(modalSrc).not.toContain("border-white/10");
    expect(modalSrc).toContain('role="dialog"');
    expect(modalSrc).toContain('aria-modal="true"');
    expect(modalSrc).toContain('"Escape"');
  });

  it("Theme initialization falls back to light for new users, respects saved themes, sets colorScheme, and pre-paints in index.html", () => {
    const makeStorage = (entries = {}) => ({
      getItem: (k) => (k in entries ? entries[k] : null),
    });

    expect(DEFAULT_THEME).toBe("light");
    expect(resolveInitialTheme({ storage: makeStorage() })).toBe("light");
    expect(resolveInitialTheme({ storage: makeStorage({ "app-theme": "invalid-theme" }) })).toBe("light");
    expect(resolveInitialTheme({ storage: makeStorage({ "app-theme": "dracula" }) })).toBe("dracula");
    expect(
      resolveInitialTheme({
        userId: "u1",
        backendTheme: "nord",
        storage: makeStorage({ "app-theme": "light" }),
      })
    ).toBe("nord");
    expect(
      resolveInitialTheme({
        userId: "u1",
        backendTheme: "nord",
        storage: makeStorage({ "app-theme_u1": "cyberpunk" }),
      })
    ).toBe("cyberpunk");

    const classSet = new Set();
    const mockRoot = {
      style: {},
      classList: {
        add: (...cls) => cls.forEach((c) => classSet.add(c)),
        remove: (...cls) => cls.forEach((c) => classSet.delete(c)),
      },
    };

    applyThemeClasses(mockRoot, "light", false);
    expect(classSet.has("theme-light")).toBe(true);
    expect(classSet.has("dark")).toBe(false);
    expect(mockRoot.style.colorScheme).toBe("light");

    applyThemeClasses(mockRoot, "midnight", false);
    expect(classSet.has("theme-midnight")).toBe(true);
    expect(classSet.has("dark")).toBe(true);
    expect(classSet.has("theme-light")).toBe(false);
    expect(mockRoot.style.colorScheme).toBe("dark");

    applyThemeClasses(mockRoot, "system", true);
    expect(classSet.has("theme-dark")).toBe(true);
    expect(classSet.has("dark")).toBe(true);
    expect(mockRoot.style.colorScheme).toBe("dark");

    const indexHtml = fs.readFileSync(path.join(FRONTEND_DIR, "index.html"), "utf8");
    expect(indexHtml).toContain('localStorage.getItem("app-theme")');
    expect(indexHtml).toContain("colorScheme");
    expect(indexHtml).toContain("coffee");
  });
});
