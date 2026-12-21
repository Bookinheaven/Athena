import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Check,
  Search,
  Sun,
  Moon,
  Monitor,
  CheckCircle2,
  Clock,
  Sparkles,
  BookOpen,
  LayoutDashboard,
} from "lucide-react";
import { useTheme } from "@contexts/ThemeContext";

const QUIET_THEME_IDS = new Set(["vercel", "dark", "nord", "solarized", "coffee"]);

const TONE_FILTERS = [
  { id: "all", label: "All" },
  { id: "light", label: "Daylight" },
  { id: "quiet", label: "Quiet" },
  { id: "vivid", label: "Vivid" },
];

const STAGE_CONTEXTS = [
  { id: "today", label: "Today", icon: LayoutDashboard },
  { id: "focus", label: "Focus", icon: Clock },
  { id: "notes", label: "Notes", icon: BookOpen },
];

function matchesToneFilter(item, filterId) {
  if (filterId === "all") return true;
  if (filterId === "light") return item.id === "light" || item.id === "system";
  if (filterId === "quiet") return QUIET_THEME_IDS.has(item.id);
  if (filterId === "vivid") {
    return item.id !== "light" && item.id !== "system" && !QUIET_THEME_IDS.has(item.id);
  }
  return true;
}

function getHexContrast(hexA, hexB) {
  const parse = (hex) => {
    if (typeof hex !== "string") return null;
    const clean = hex.trim().replace("#", "");
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
    const n = parseInt(clean, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    });
  };
  const a = parse(hexA);
  const b = parse(hexB);
  if (!a || !b) return null;
  const lum = ([r, g, bl]) => 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  const l1 = lum(a);
  const l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export const ThemeCard = ({
  item,
  isSelected,
  isPreviewing = false,
  onSelect,
  onPreview,
}) => {
  const isLight = item.isDark === false || item.id === "light";
  const isSystem = item.id === "system";
  const accentForeground = item.accentForeground || "var(--primary-foreground)";
  const chipBorder = isLight ? "rgba(15, 23, 42, 0.16)" : "rgba(255, 255, 255, 0.16)";

  return (
    <button
      type="button"
      onClick={() => onSelect(item.id)}
      onMouseEnter={() => onPreview?.(item.id)}
      onFocus={() => onPreview?.(item.id)}
      aria-pressed={isSelected}
      aria-label={`Select theme ${item.name}`}
      className={`group relative w-full text-left px-2.5 py-2 rounded-lg flex items-center gap-2.5 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring ${
        isSelected
          ? "bg-sidebar-accent text-sidebar-accent-foreground"
          : isPreviewing
          ? "bg-sidebar-accent/70 text-sidebar-foreground"
          : "text-sidebar-foreground hover:bg-sidebar-accent/55"
      }`}
    >
      {/* Active or staged vertical spine indicator */}
      <span
        aria-hidden="true"
        className={`w-0.5 h-6 rounded-full shrink-0 transition-opacity ${
          isSelected ? "opacity-100" : isPreviewing ? "opacity-65" : "opacity-0 group-hover:opacity-45"
        }`}
        style={{ background: item.accent }}
      />

      {/* Compact 3-tone studio swatch */}
      <span
        aria-hidden="true"
        className="relative w-7 h-7 rounded-md shrink-0 overflow-hidden border flex items-end justify-end p-1"
        style={{
          background: isSystem
            ? "linear-gradient(135deg, #0b0c10 50%, #f8fafc 50%)"
            : item.color,
          borderColor: isSelected ? item.accent : chipBorder,
        }}
      >
        {!isSystem && (
          <span
            className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
            style={{ background: item.accent }}
          />
        )}
      </span>

      {/* Title + description */}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="text-[13px] font-medium leading-tight truncate text-foreground">
            {item.name}
          </span>
        </span>
        {item.description && (
          <span className="block text-[11px] text-muted-foreground leading-snug truncate mt-0.5">
            {item.description}
          </span>
        )}
      </span>

      {/* Active checkmark pill */}
      {isSelected ? (
        <span
          className="w-4.5 h-4.5 rounded-full flex items-center justify-center shrink-0"
          style={{ background: item.accent }}
        >
          <Check size={11} strokeWidth={2.75} style={{ color: accentForeground }} />
        </span>
      ) : (
        <span
          aria-hidden="true"
          className={`text-[10px] font-mono shrink-0 transition-opacity ${
            isPreviewing ? "opacity-75 text-muted-foreground" : "opacity-0"
          }`}
        >
          ↵
        </span>
      )}
    </button>
  );
};

function StageWorkspacePreview({ stageTheme, context, systemMode }) {
  const effectiveId =
    stageTheme.id === "system" ? (systemMode === "dark" ? "dark" : "light") : stageTheme.id;
  const stageClass = `theme-${effectiveId}`;

  return (
    <div
      className={`${stageClass} rounded-xl border border-border bg-background text-foreground shadow-lg overflow-hidden transition-colors duration-200 flex flex-col`}
    >
      {/* Window bar inside the staged workspace */}
      <div className="px-3.5 py-2 border-b border-border/80 bg-card flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-primary shrink-0" />
          <span className="text-[11px] font-semibold text-card-foreground truncate">
            Athena · {stageTheme.name}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground">
            {context === "today" ? "Today" : context === "focus" ? "Focus" : "Notes"}
          </span>
          <span className="text-[10px] font-medium px-2 py-0.5 rounded-md bg-primary text-primary-foreground">
            Live
          </span>
        </div>
      </div>

      {/* Interactive body per chosen context */}
      <div className="grid grid-cols-[104px_1fr] min-h-[250px] sm:min-h-[270px]">
        {/* Miniature Athena sidebar */}
        <div className="bg-sidebar text-sidebar-foreground border-r border-sidebar-border p-2.5 flex flex-col justify-between">
          <div className="space-y-1">
            <div
              className={`px-2 py-1.5 rounded-md text-[11px] font-medium ${
                context === "today"
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Today
            </div>
            <div
              className={`px-2 py-1.5 rounded-md text-[11px] font-medium ${
                context === "focus"
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Focus
            </div>
            <div
              className={`px-2 py-1.5 rounded-md text-[11px] font-medium ${
                context === "notes"
                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-muted-foreground"
              }`}
            >
              Planner
            </div>
          </div>

          <div className="pt-2 border-t border-sidebar-border space-y-1">
            <div className="flex items-center justify-between text-[10px] text-muted-foreground">
              <span>Daily goal</span>
              <span className="font-mono text-sidebar-foreground">75%</span>
            </div>
            <div className="h-1.5 rounded-full bg-secondary overflow-hidden">
              <div className="h-full w-3/4 rounded-full bg-primary" />
            </div>
          </div>
        </div>

        {/* Main stage content */}
        <div className="p-4 flex flex-col justify-between gap-3 bg-background">
          {context === "today" && (
            <>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">
                    Good Evening
                  </p>
                  <h3 className="text-sm font-semibold text-foreground mt-0.5">
                    Today’s Focus Plan
                  </h3>
                </div>
                <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-success/15 text-success">
                  2 of 3 done
                </span>
              </div>

              <div className="space-y-2">
                <div className="rounded-lg border border-border bg-card text-card-foreground p-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <CheckCircle2 size={14} className="text-success shrink-0" />
                    <span className="text-xs line-through text-muted-foreground truncate">
                      Review architecture notes
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                    25m
                  </span>
                </div>

                <div className="rounded-lg border border-primary/40 bg-card text-card-foreground p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-card-foreground truncate">
                      Ship appearance atelier modal
                    </span>
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-warning/15 text-warning shrink-0">
                      High
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-muted-foreground">
                      Deep Work · 45 min block
                    </span>
                    <span className="text-[11px] font-medium px-2.5 py-1 rounded-md bg-primary text-primary-foreground">
                      Start Focus
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1 border-t border-border/60">
                <span>Evening review ready</span>
                <span className="text-info font-medium">3-day streak</span>
              </div>
            </>
          )}

          {context === "focus" && (
            <>
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span className="w-2 h-2 rounded-full bg-success" />
                  Session 2 of 4
                </span>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-secondary text-secondary-foreground">
                  Deep Work
                </span>
              </div>

              <div className="rounded-xl border border-border bg-card text-card-foreground p-4 text-center space-y-3 my-auto">
                <p className="text-[11px] text-muted-foreground truncate">
                  Ship appearance atelier modal
                </p>
                <div className="text-3xl font-semibold tracking-tight font-mono tabular-nums text-foreground">
                  24:38
                </div>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <span className="text-[11px] font-medium px-3 py-1 rounded-md bg-secondary text-secondary-foreground">
                    Pause
                  </span>
                  <span className="text-[11px] font-medium px-3 py-1 rounded-md bg-primary text-primary-foreground">
                    Complete
                  </span>
                </div>
              </div>

              <div className="rounded-md bg-muted/60 px-2.5 py-1.5 text-[11px] text-muted-foreground truncate">
                Quick note: verify readability on card & sidebar boundaries
              </div>
            </>
          )}

          {context === "notes" && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Design Scratchpad
                </span>
                <span className="text-[10px] px-2 py-0.5 rounded bg-info/15 text-info font-medium">
                  Synced
                </span>
              </div>

              <div className="rounded-xl border border-border bg-card text-card-foreground p-3.5 space-y-2.5 my-auto">
                <h4 className="text-sm font-semibold text-foreground">
                  Typography & Contrast Check
                </h4>
                <p className="text-xs leading-relaxed text-card-foreground/90">
                  Calm contrast reduces fatigue across long planning and writing
                  sessions. Surface hierarchy stays legible without harsh glare.
                </p>
                <div className="border-l-2 border-primary bg-muted/50 px-2.5 py-1.5 rounded-r text-[11px] text-muted-foreground">
                  “Good tools disappear until you need to think clearly.”
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Linked: Product Craft</span>
                <span className="text-primary font-medium">Open in Planner →</span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ThemeSelectorModal() {
  const { theme, setTheme, showThemeModal, setShowThemeModal, availableThemes } = useTheme();

  const validThemes = useMemo(
    () => (availableThemes || []).filter((t) => t && t.id && t.name),
    [availableThemes]
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [toneFilter, setToneFilter] = useState("all");
  const [previewThemeId, setPreviewThemeId] = useState(theme);
  const [stageContext, setStageContext] = useState("today");
  const [systemMode, setSystemMode] = useState(() => {
    if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    }
    return "dark";
  });

  const searchInputRef = useRef(null);

  // Reset transient search and preview when opening the studio
  useEffect(() => {
    if (!showThemeModal) return;
    setPreviewThemeId(theme);
    setSearchQuery("");
    setToneFilter("all");
  }, [showThemeModal, theme]);

  const filteredThemes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return validThemes.filter((item) => {
      if (!matchesToneFilter(item, toneFilter)) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.description || "").toLowerCase().includes(q)
      );
    });
  }, [validThemes, toneFilter, searchQuery]);

  const stageTheme =
    validThemes.find((t) => t.id === previewThemeId) ||
    validThemes.find((t) => t.id === theme) ||
    validThemes[0];

  const hasPendingPreview = Boolean(stageTheme && stageTheme.id !== theme);
  const contrastRatio = stageTheme
    ? getHexContrast(stageTheme.accent, stageTheme.accentForeground)
    : null;

  // Keyboard navigation inside the Appearance Studio
  useEffect(() => {
    if (!showThemeModal) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") {
        if (searchQuery) {
          event.preventDefault();
          setSearchQuery("");
          return;
        }
        setShowThemeModal(false);
        return;
      }

      if (event.key === "/" && document.activeElement !== searchInputRef.current) {
        event.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (filteredThemes.length === 0) return;

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const currentIdx = filteredThemes.findIndex((t) => t.id === previewThemeId);
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIdx =
          currentIdx === -1
            ? 0
            : (currentIdx + delta + filteredThemes.length) % filteredThemes.length;
        setPreviewThemeId(filteredThemes[nextIdx].id);
        return;
      }

      if (
        event.key === "Enter" &&
        document.activeElement === searchInputRef.current &&
        stageTheme
      ) {
        event.preventDefault();
        setTheme(stageTheme.id);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    showThemeModal,
    searchQuery,
    filteredThemes,
    previewThemeId,
    stageTheme,
    setTheme,
    setShowThemeModal,
  ]);

  const handleSelectTheme = (themeId) => {
    setPreviewThemeId(themeId);
    setTheme(themeId);
  };

  return (
    <AnimatePresence>
      {showThemeModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5">
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => setShowThemeModal(false)}
            className="absolute inset-0 bg-black/60 backdrop-blur-xs"
          />

          {/* Split-Stage Appearance Atelier */}
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="theme-selector-title"
            initial={{ scale: 0.985, opacity: 0, y: 8 }}
            animate={{ scale: 1, opacity: 1, y: 0 }}
            exit={{ scale: 0.985, opacity: 0, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="relative w-full max-w-[920px] h-[min(640px,88vh)] rounded-2xl border border-border bg-card shadow-2xl overflow-hidden flex flex-col md:flex-row select-none"
          >
            {/* Left Rail: Command Filter + Theme Index */}
            <aside className="w-full md:w-[320px] shrink-0 bg-sidebar text-sidebar-foreground border-b md:border-b-0 md:border-r border-border flex flex-col max-h-[250px] md:max-h-none min-h-0">
              {/* Command search input */}
              <div className="px-3 py-2.5 border-b border-border/70 flex items-center gap-2 shrink-0">
                <Search size={14} className="text-muted-foreground shrink-0" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Jump to theme…"
                  aria-label="Filter workspace themes"
                  className="w-full bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label="Clear search"
                    className="p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                ) : (
                  <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded border border-border/80 text-[10px] font-mono text-muted-foreground">
                    /
                  </kbd>
                )}
              </div>

              {/* Mood / lighting filter row */}
              <div
                className="px-3 py-2 border-b border-border/60 flex items-center gap-1 shrink-0 overflow-x-auto"
                role="group"
                aria-label="Filter themes by tone"
              >
                {TONE_FILTERS.map((filter) => {
                  const active = toneFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      onClick={() => setToneFilter(filter.id)}
                      aria-pressed={active}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer shrink-0 ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/60"
                      }`}
                    >
                      {filter.label}
                    </button>
                  );
                })}
              </div>

              {/* Vertical Theme Index */}
              <div
                role="listbox"
                aria-label="Available workspace themes"
                className="flex-1 overflow-y-auto custom-scrollbar p-2 space-y-0.5"
              >
                {filteredThemes.length > 0 ? (
                  filteredThemes.map((item) => (
                    <ThemeCard
                      key={item.id}
                      item={item}
                      isSelected={theme === item.id}
                      isPreviewing={stageTheme?.id === item.id}
                      onSelect={handleSelectTheme}
                      onPreview={setPreviewThemeId}
                    />
                  ))
                ) : (
                  <div className="px-3 py-8 text-center space-y-2">
                    <p className="text-xs text-muted-foreground">
                      No themes match “{searchQuery}”
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        setToneFilter("all");
                      }}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      Reset filters
                    </button>
                  </div>
                )}
              </div>

              {/* Keyboard hint footer */}
              <div className="hidden md:flex items-center justify-between px-3 py-2 border-t border-border/60 text-[10px] text-muted-foreground shrink-0">
                <span>↑↓ Preview on stage</span>
                <span>Click or ↵ Apply</span>
              </div>
            </aside>

            {/* Right Stage: Live Interactive Athena Preview */}
            <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-background/60">
              {/* Stage top bar */}
              <div className="px-4 py-2.5 border-b border-border/70 bg-card/85 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles size={13} className="text-primary shrink-0 hidden sm:block" />
                  <h2
                    id="theme-selector-title"
                    className="text-xs font-semibold text-foreground tracking-tight truncate"
                  >
                    Appearance Studio
                  </h2>
                </div>

                {/* Stage workspace context switcher */}
                <div className="flex items-center gap-1.5">
                  <div
                    className="inline-flex items-center rounded-lg bg-secondary/70 p-0.5 border border-border/60"
                    role="group"
                    aria-label="Preview view"
                  >
                    {STAGE_CONTEXTS.map((ctx) => {
                      const Icon = ctx.icon;
                      const isActive = stageContext === ctx.id;
                      return (
                        <button
                          key={ctx.id}
                          type="button"
                          onClick={() => setStageContext(ctx.id)}
                          aria-pressed={isActive}
                          className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                            isActive
                              ? "bg-card text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          <Icon size={11} />
                          <span>{ctx.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {stageTheme?.id === "system" && (
                    <button
                      type="button"
                      onClick={() =>
                        setSystemMode((m) => (m === "dark" ? "light" : "dark"))
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border bg-secondary/60 text-[11px] font-medium text-foreground hover:bg-secondary cursor-pointer"
                      title="Toggle simulated OS daylight/night preview"
                    >
                      {systemMode === "dark" ? <Moon size={11} /> : <Sun size={11} />}
                      <span className="hidden sm:inline">
                        {systemMode === "dark" ? "Night" : "Day"}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowThemeModal(false)}
                    className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    aria-label="Close theme selector"
                    title="Close (Esc)"
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>

              {/* Live Theme Canvas */}
              <div className="flex-1 min-h-0 p-4 sm:p-5 flex flex-col justify-center overflow-y-auto custom-scrollbar">
                {stageTheme && (
                  <StageWorkspacePreview
                    stageTheme={stageTheme}
                    context={stageContext}
                    systemMode={systemMode}
                  />
                )}
              </div>

              {/* Bottom Token & Action Bar */}
              {stageTheme && (
                <div className="px-4 py-3 border-t border-border/70 bg-card/90 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-3 min-w-0">
                    {/* 4-token color fingerprint */}
                    <div
                      className="flex items-center -space-x-1 shrink-0"
                      aria-label="Theme color tokens"
                    >
                      {[
                        { label: "Canvas", color: stageTheme.color },
                        { label: "Surface", color: stageTheme.cardColor || stageTheme.color },
                        { label: "Primary", color: stageTheme.accent },
                        { label: "On Primary", color: stageTheme.accentForeground },
                      ].map((swatch) => (
                        <span
                          key={swatch.label}
                          title={`${swatch.label}: ${swatch.color}`}
                          className="w-4.5 h-4.5 rounded-full border border-border shadow-xs"
                          style={{ background: swatch.color }}
                        />
                      ))}
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-foreground truncate">
                          {stageTheme.name}
                        </span>
                        {contrastRatio && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-secondary text-muted-foreground shrink-0">
                            {contrastRatio.toFixed(1)}:1 {contrastRatio >= 7 ? "AAA" : "AA"}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {stageTheme.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-auto">
                    {hasPendingPreview ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setPreviewThemeId(theme)}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-secondary/80 transition-colors cursor-pointer"
                        >
                          Revert
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectTheme(stageTheme.id)}
                          className="px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer shadow-xs"
                        >
                          Apply {stageTheme.name}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowThemeModal(false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer shadow-xs"
                      >
                        <Monitor size={12} className="opacity-80" />
                        <span>Done</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </section>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
