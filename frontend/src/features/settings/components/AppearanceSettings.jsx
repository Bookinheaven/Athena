import React, { useState, useRef, useEffect } from "react";
import { Check } from "lucide-react";
import { useTheme } from "@contexts/ThemeContext";

export const AppearanceSettings = () => {
  const { theme, setTheme, availableThemes } = useTheme();
  const [saveNotice, setSaveNotice] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleSelectTheme = (themeId) => {
    if (themeId === theme) return;
    setTheme(themeId);
    setSaveNotice(true);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setSaveNotice(false);
    }, 1800);
  };

  const activeThemeObj = availableThemes?.find((t) => t.id === theme) || availableThemes?.[0];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground tracking-tight">
            Appearance
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Choose a color palette for your workspace. Changes apply immediately and sync to your account.
          </p>
        </div>

        {saveNotice && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-success/10 text-success text-xs font-medium border border-success/25 motion-safe:animate-in motion-safe:fade-in"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Saved</span>
          </span>
        )}
      </div>

      {/* Active Theme Summary */}
      <div className="rounded-2xl border border-border/70 bg-card p-4 sm:p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div
            aria-hidden="true"
            className="w-10 h-10 rounded-xl border border-border/80 shrink-0 relative overflow-hidden"
            style={{ backgroundColor: activeThemeObj?.color }}
          >
            <div
              className="absolute bottom-0 right-0 w-5 h-5 rounded-tl-full"
              style={{ backgroundColor: activeThemeObj?.accent }}
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">Active theme</span>
              <span className="text-xs font-semibold text-foreground truncate">
                {activeThemeObj?.name}
              </span>
            </div>
            {activeThemeObj?.description && (
              <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                {activeThemeObj.description}
              </p>
            )}
          </div>
        </div>

        <span className="text-[11px] font-medium text-muted-foreground shrink-0 tabular-nums">
          {availableThemes?.length || 0} themes
        </span>
      </div>

      {/* Theme Grid */}
      <div
        role="group"
        aria-label="Workspace themes"
        className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
      >
        {availableThemes?.map((item) => {
          const isSelected = theme === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => handleSelectTheme(item.id)}
              className={`group relative p-3.5 rounded-xl border text-left motion-safe:transition-colors cursor-pointer flex flex-col justify-between gap-3 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                isSelected
                  ? "bg-secondary/50 border-primary ring-1 ring-primary/40"
                  : "bg-card border-border/70 hover:border-border hover:bg-secondary/25"
              }`}
            >
              <div className="flex items-start justify-between gap-2.5 w-full">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    aria-hidden="true"
                    className="w-7 h-7 rounded-lg border border-border/80 shrink-0 relative overflow-hidden"
                    style={{ backgroundColor: item.color }}
                  >
                    <div
                      className="absolute bottom-0 right-0 w-3.5 h-3.5 rounded-tl-full"
                      style={{ backgroundColor: item.accent }}
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-foreground leading-tight truncate">
                      {item.name}
                    </h3>
                    {item.description && (
                      <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug line-clamp-1">
                        {item.description}
                      </p>
                    )}
                  </div>
                </div>

                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 mt-0.5 motion-safe:transition-colors ${
                    isSelected
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-border group-hover:border-foreground/40"
                  }`}
                >
                  {isSelected && <Check size={10} strokeWidth={3} />}
                </span>
              </div>

              {/* Clean Swatch Preview Bar */}
              <div
                aria-hidden="true"
                className="h-4 w-full rounded-md border border-border/50 flex items-center px-1.5 gap-1.5 overflow-hidden"
                style={{ backgroundColor: item.color }}
              >
                <span className="h-1.5 w-6 rounded-full" style={{ backgroundColor: item.accent }} />
                <span className="h-1.5 w-10 rounded-full opacity-25 bg-current" />
                <span className="h-1.5 w-4 rounded-full opacity-15 bg-current ml-auto" />
              </div>
              {isSelected && <span className="sr-only">(Active theme)</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default AppearanceSettings;
