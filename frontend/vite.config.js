import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import path from "path"
import fs from "fs"
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const THEME_IDS = [
  "light",
  "vercel",
  "dark",
  "midnight",
  "cyberpunk",
  "nord",
  "forest",
  "sunset",
  "solarized",
  "dracula",
  "monokai",
  "amethyst",
  "coffee",
];

const PREVIEW_TOKEN_KEYS = new Set([
  "background",
  "primary",
  "primary-foreground",
  "card",
  "muted-foreground",
]);

function extractPreviewTokens(cssText) {
  const tokens = {};
  for (const match of cssText.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    const key = match[1];
    if (PREVIEW_TOKEN_KEYS.has(key)) {
      tokens[key] = match[2].trim();
    }
  }
  return tokens;
}

// Build-time CSS theme preview extractor: keeps catalog metadata synced to the
// 13 CSS stylesheets without bundling raw CSS text into client JavaScript.
const virtualThemeTokensPlugin = {
  name: "virtual-theme-tokens",
  enforce: "pre",
  resolveId(source) {
    if (source === "virtual:theme-tokens") {
      return "\0virtual:theme-tokens";
    }
  },
  load(id) {
    if (id !== "\0virtual:theme-tokens") return undefined;
    const themesDir = path.resolve(__dirname, "./src/styles/themes");
    const tokenMap = {};
    for (const themeId of THEME_IDS) {
      const cssPath = path.join(themesDir, `${themeId}.css`);
      this.addWatchFile?.(cssPath);
      const cssText = fs.readFileSync(cssPath, "utf8");
      const extracted = extractPreviewTokens(cssText);
      tokenMap[themeId] = {
        background: extracted.background,
        primary: extracted.primary,
        "primary-foreground": extracted["primary-foreground"],
        card: extracted.card,
        ...(themeId === "light" ? { "muted-foreground": extracted["muted-foreground"] } : {}),
      };
    }
    return `export default ${JSON.stringify(tokenMap)};`;
  },
};

// https://vite.dev/config/
export default defineConfig({
  base: process.env.ELECTRON_BUILD === "true" ? "./" : (process.env.VITE_BASE_PATH || "/"),
  plugins: [react(), tailwindcss(), virtualThemeTokensPlugin],
  server: {
    proxy: {
      "/api": {
        target: process.env.VITE_DEV_API_PROXY || "http://localhost:5000",
        changeOrigin: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@services": path.resolve(__dirname, "./services"),
      "@contexts": path.resolve(__dirname, "./contexts"),
    },
  },
})
