import THEME_TOKENS from "virtual:theme-tokens";

/**
 * Extracts CSS custom property values from a single theme stylesheet.
 * Used by theme verification tests to validate the CSS source of truth.
 */
export function parseCssThemeTokens(cssText) {
  const tokens = {};
  for (const match of cssText.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

function buildCssThemeEntry({ id, name, description, isPremium }) {
  const tokens = THEME_TOKENS[id];
  return {
    id,
    name,
    description,
    color: tokens.background,
    accent: tokens.primary,
    accentForeground: tokens["primary-foreground"],
    cardColor: tokens.card,
    isDark: id !== "light",
    isPremium,
  };
}

export const AVAILABLE_THEMES = [
  {
    id: "system",
    name: "System Default",
    description: "Follow your operating system light or dark preference automatically",
    color: THEME_TOKENS.light["muted-foreground"],
    accent: THEME_TOKENS.dark.primary,
    accentForeground: THEME_TOKENS.dark["primary-foreground"],
    cardColor: THEME_TOKENS.dark.card,
    isDark: null,
    isPremium: false,
  },
  buildCssThemeEntry({
    id: "light",
    name: "Light Mode",
    description: "Clean paper white with neutral charcoal contrast",
    isPremium: false,
  }),
  buildCssThemeEntry({
    id: "vercel",
    name: "Vercel Monochrome",
    description: "Sharp high-contrast developer monochrome",
    isPremium: false,
  }),
  buildCssThemeEntry({
    id: "dark",
    name: "Obsidian Dark",
    description: "Neutral obsidian surfaces with restrained violet accents",
    isPremium: false,
  }),
  buildCssThemeEntry({
    id: "midnight",
    name: "Midnight Cyber",
    description: "Deep ocean navy paired with crisp cyan highlights",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "cyberpunk",
    name: "Cyberpunk Neon",
    description: "Deep twilight violet with expressive magenta synthwave accents",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "nord",
    name: "Nordic Frost",
    description: "Calm Scandinavian slate with frost blue accents",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "forest",
    name: "Emerald Forest",
    description: "Deep woodland canopy with natural sage and leaf green accents",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "sunset",
    name: "Sunset Rose",
    description: "Warm burgundy plum paired with soft rose accents",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "solarized",
    name: "Solarized Amber",
    description: "Warm charcoal slate with balanced amber gold highlights",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "dracula",
    name: "Dracula Velvet",
    description: "Classic twilight indigo with soft lavender accents",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "monokai",
    name: "Monokai Matrix",
    description: "Warm graphite charcoal with crisp lime accents",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "amethyst",
    name: "Galactic Amethyst",
    description: "Deep plum indigo with rich violet highlights",
    isPremium: true,
  }),
  buildCssThemeEntry({
    id: "coffee",
    name: "Mocha Espresso",
    description: "Roasted espresso brown with warm parchment and caramel tones",
    isPremium: true,
  }),
];
