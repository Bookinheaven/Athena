import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "tailwindcss";
import { AVAILABLE_THEMES, parseCssThemeTokens } from "../catalog.js";
import { AVAILABLE_THEMES as CONTEXT_THEMES } from "../../../../contexts/ThemeContext.jsx";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const THEMES_DIR = path.resolve(__dirname, "..");
const SRC_DIR = path.resolve(THEMES_DIR, "../..");
const FRONTEND_DIR = path.resolve(SRC_DIR, "..");

const EXPECTED_THEMES = [
  { id: "system", name: "System Default", isPremium: false },
  { id: "light", name: "Light Mode", isPremium: false },
  { id: "vercel", name: "Vercel Monochrome", isPremium: false },
  { id: "dark", name: "Obsidian Dark", isPremium: false },
  { id: "midnight", name: "Midnight Cyber", isPremium: true },
  { id: "cyberpunk", name: "Cyberpunk Neon", isPremium: true },
  { id: "nord", name: "Nordic Frost", isPremium: true },
  { id: "forest", name: "Emerald Forest", isPremium: true },
  { id: "sunset", name: "Sunset Rose", isPremium: true },
  { id: "solarized", name: "Solarized Amber", isPremium: true },
  { id: "dracula", name: "Dracula Velvet", isPremium: true },
  { id: "monokai", name: "Monokai Matrix", isPremium: true },
  { id: "amethyst", name: "Galactic Amethyst", isPremium: true },
  { id: "coffee", name: "Mocha Espresso", isPremium: true },
];

const REQUIRED_TOKENS = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "destructive-foreground",
  "success",
  "success-foreground",
  "warning",
  "warning-foreground",
  "info",
  "info-foreground",
  "border",
  "input",
  "ring",
  "radius",
  "sidebar",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  "sidebar-ring",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
];

function hexToRgb(hex) {
  let clean = hex.replace("#", "");
  if (clean.length === 3) {
    clean = clean
      .split("")
      .map((ch) => ch + ch)
      .join("");
  }
  const value = parseInt(clean, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

function relativeLuminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function loadThemeTokenMap() {
  const cssThemeIds = EXPECTED_THEMES.filter((t) => t.id !== "system").map((t) => t.id);
  return Object.fromEntries(
    cssThemeIds.map((id) => {
      const cssPath = path.join(THEMES_DIR, `${id}.css`);
      const cssText = fs.readFileSync(cssPath, "utf8");
      return [id, { cssText, tokens: parseCssThemeTokens(cssText) }];
    })
  );
}

describe("Multi-Theme Foundation & WCAG Contrast Validation", () => {
  const themeMap = loadThemeTokenMap();

  it("imports all 13 CSS theme stylesheets in themes/index.css and defines complete token sets", () => {
    const indexCss = fs.readFileSync(path.join(THEMES_DIR, "index.css"), "utf8");

    for (const [id, { cssText, tokens }] of Object.entries(themeMap)) {
      expect(indexCss).toContain(`@import "./${id}.css";`);
      expect(cssText).toMatch(new RegExp(`\\.theme-${id}\\s*\\{`));
      const expectedScheme = id === "light" ? "light" : "dark";
      expect(cssText, `Missing color-scheme: ${expectedScheme} in ${id}.css`).toMatch(
        new RegExp(`color-scheme:\\s*${expectedScheme}\\s*;`)
      );

      for (const token of REQUIRED_TOKENS) {
        expect(tokens[token], `Missing --${token} in ${id}.css`).toBeTruthy();
        if (token === "radius") {
          expect(tokens[token]).toMatch(/^\d+(\.\d+)?rem$/);
        } else {
          expect(tokens[token], `Invalid hex for --${token} in ${id}.css`).toMatch(
            /^#[0-9a-fA-F]{6}$/
          );
        }
      }
    }
  });

  it("meets WCAG 2.1 AA contrast (>= 4.5:1) for all normal text and status pairs across all 13 CSS themes", () => {
    const textPairs = [
      ["foreground", "background"],
      ["card-foreground", "card"],
      ["popover-foreground", "popover"],
      ["muted-foreground", "background"],
      ["muted-foreground", "card"],
      ["muted-foreground", "muted"],
      ["primary-foreground", "primary"],
      ["secondary-foreground", "secondary"],
      ["accent-foreground", "accent"],
      ["destructive-foreground", "destructive"],
      ["success-foreground", "success"],
      ["warning-foreground", "warning"],
      ["info-foreground", "info"],
      ["sidebar-foreground", "sidebar"],
      ["sidebar-primary-foreground", "sidebar-primary"],
      ["sidebar-accent-foreground", "sidebar-accent"],
      ["primary", "card"],
      ["destructive", "card"],
      ["success", "card"],
      ["warning", "card"],
      ["info", "card"],
    ];

    const failures = [];
    for (const [id, { tokens }] of Object.entries(themeMap)) {
      for (const [fgToken, bgToken] of textPairs) {
        const ratio = contrastRatio(tokens[fgToken], tokens[bgToken]);
        if (ratio < 4.5) {
          failures.push(`${id}: --${fgToken} (${tokens[fgToken]}) on --${bgToken} (${tokens[bgToken]}) = ${ratio.toFixed(2)}:1`);
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it("meets >= 3.0:1 non-text contrast for focus rings and input boundaries across all 13 CSS themes", () => {
    const uiBoundaryPairs = [
      ["ring", "background"],
      ["ring", "card"],
      ["sidebar-ring", "sidebar"],
      ["input", "background"],
      ["input", "card"],
    ];

    const failures = [];
    for (const [id, { tokens }] of Object.entries(themeMap)) {
      for (const [tokenA, tokenB] of uiBoundaryPairs) {
        const ratio = contrastRatio(tokens[tokenA], tokens[tokenB]);
        if (ratio < 3.0) {
          failures.push(`${id}: --${tokenA} (${tokens[tokenA]}) vs --${tokenB} (${tokens[tokenB]}) = ${ratio.toFixed(2)}:1`);
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it("preserves all 14 theme identities, names, and synchronized CSS preview metadata without buzzword bloat", () => {
    expect(CONTEXT_THEMES).toEqual(AVAILABLE_THEMES);
    expect(AVAILABLE_THEMES.map(({ id, name, isPremium }) => ({ id, name, isPremium }))).toEqual(
      EXPECTED_THEMES
    );

    const disallowedDescriptionWords = /\b(cyber|futuristic|glow|matrix|electric)\b/i;

    for (const entry of AVAILABLE_THEMES) {
      expect(entry.description.trim().length).toBeGreaterThan(10);
      expect(entry.description).not.toMatch(disallowedDescriptionWords);

      if (entry.id === "system") {
        expect(entry.color).toBe(themeMap.light.tokens["muted-foreground"]);
        expect(entry.accent).toBe(themeMap.dark.tokens.primary);
        continue;
      }

      const cssTokens = themeMap[entry.id].tokens;
      expect(entry.color).toBe(cssTokens.background);
      expect(entry.accent).toBe(cssTokens.primary);
      expect(entry.accentForeground).toBe(cssTokens["primary-foreground"]);
      expect(entry.cardColor).toBe(cssTokens.card);
    }
  });

  it("resolves semantic status tokens in Tailwind v4 @theme inline utilities", async () => {
    const indexCssPath = path.join(SRC_DIR, "index.css");
    const indexCss = fs.readFileSync(indexCssPath, "utf8");

    const compiler = await compile(indexCss, {
      base: SRC_DIR,
      loadStylesheet: async (id, base) => {
        if (id === "tailwindcss") {
          const twCssPath = path.join(FRONTEND_DIR, "node_modules/tailwindcss/index.css");
          return {
            path: twCssPath,
            base: path.dirname(twCssPath),
            content: fs.readFileSync(twCssPath, "utf8"),
          };
        }
        if (id === "tw-animate-css") {
          const animPath = path.join(FRONTEND_DIR, "node_modules/tw-animate-css/dist/tw-animate.css");
          return {
            path: animPath,
            base: path.dirname(animPath),
            content: fs.readFileSync(animPath, "utf8"),
          };
        }
        if (id === "shadcn/tailwind.css") {
          const shadcnPath = path.join(FRONTEND_DIR, "node_modules/shadcn/dist/tailwind.css");
          return {
            path: shadcnPath,
            base: path.dirname(shadcnPath),
            content: fs.readFileSync(shadcnPath, "utf8"),
          };
        }
        if (id === "@fontsource-variable/geist") {
          return { path: id, base, content: "" };
        }
        const resolved = path.resolve(base, id);
        return {
          path: resolved,
          base: path.dirname(resolved),
          content: fs.readFileSync(resolved, "utf8"),
        };
      },
    });

    const utilities = [
      "bg-success",
      "text-success",
      "text-success-foreground",
      "border-success",
      "bg-warning",
      "text-warning",
      "text-warning-foreground",
      "border-warning",
      "bg-info",
      "text-info",
      "text-info-foreground",
      "border-info",
    ];
    const generatedCss = compiler.build(utilities);

    expect(generatedCss).toContain("var(--success)");
    expect(generatedCss).toContain("var(--success-foreground)");
    expect(generatedCss).toContain("var(--warning)");
    expect(generatedCss).toContain("var(--warning-foreground)");
    expect(generatedCss).toContain("var(--info)");
    expect(generatedCss).toContain("var(--info-foreground)");
    expect(generatedCss).toContain(".bg-success");
    expect(generatedCss).toContain(".text-warning-foreground");
    expect(generatedCss).toContain(".border-info");
  });
});
