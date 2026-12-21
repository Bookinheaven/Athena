import React, { useRef } from "react";
import { Check } from "lucide-react";
import {
  CLOCK_THEMES,
  ClockFace,
  resolveClockTheme,
} from "../timerClockThemes.jsx";

/**
 * Compact visual clock-theme picker. Reuses the actual ClockFace renderer in
 * static previewMode (fixed 24:35 sample, zero timer hooks or running animations).
 */
export const ClockThemePicker = ({
  idPrefix = "clock-theme",
  label = "Clock theme",
  description = "Choose a clock-face design for this timer widget.",
  value,
  options = CLOCK_THEMES,
  previewConfig = {},
  onChange,
}) => {
  const buttonRefs = useRef([]);
  const selectedValue = resolveClockTheme(value);
  const items = Array.isArray(options) && options.length > 0 ? options : CLOCK_THEMES;

  const selectAtIndex = (index, shouldFocus = false) => {
    const target = items[index];
    if (!target) return;
    onChange?.(target.value);
    if (shouldFocus) {
      buttonRefs.current[index]?.focus?.();
    }
  };

  const handleKeyDown = (e, currentIndex) => {
    const last = items.length - 1;
    let nextIndex = null;

    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIndex = currentIndex >= last ? 0 : currentIndex + 1;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIndex = currentIndex <= 0 ? last : currentIndex - 1;
    } else if (e.key === "Home") {
      nextIndex = 0;
    } else if (e.key === "End") {
      nextIndex = last;
    } else if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      selectAtIndex(currentIndex, false);
      return;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      selectAtIndex(nextIndex, true);
    }
  };

  return (
    <div className="space-y-2">
      <div>
        <span id={`${idPrefix}-label`} className="text-xs font-semibold text-foreground block">
          {label}
        </span>
        {description && (
          <p className="text-[11px] text-muted-foreground leading-snug">
            {description}
          </p>
        )}
      </div>

      <div
        role="radiogroup"
        aria-labelledby={`${idPrefix}-label`}
        className="grid grid-cols-2 gap-2.5"
      >
        {items.map((option, index) => {
          const isSelected = option.value === selectedValue;
          return (
            <button
              key={option.value}
              ref={(el) => {
                buttonRefs.current[index] = el;
              }}
              id={`${idPrefix}-${option.value}`}
              type="button"
              role="radio"
              aria-checked={isSelected}
              tabIndex={isSelected ? 0 : -1}
              data-clock-theme-option={option.value}
              onClick={() => selectAtIndex(index, false)}
              onKeyDown={(e) => handleKeyDown(e, index)}
              className={`group relative flex flex-col rounded-xl border p-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer ${
                isSelected
                  ? "border-2 border-primary bg-primary/8 shadow-xs"
                  : "border-border/70 bg-secondary/20 hover:bg-secondary/40 hover:border-border"
              }`}
            >
              {/* Miniature actual ClockFace preview (static 24:35, zero live hooks) */}
              <div
                aria-hidden="true"
                className="flex h-[78px] w-full items-center justify-center rounded-lg bg-background/70 border border-border/40 overflow-hidden"
              >
                <ClockFace
                  previewMode={true}
                  clockTheme={option.value}
                  showRing={previewConfig.showRing !== false}
                  ringBehavior={previewConfig.ringBehavior || "countdown"}
                  ringThickness={previewConfig.ringThickness || "standard"}
                />
              </div>

              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-foreground leading-tight truncate">
                    {option.label}
                  </div>
                  {option.description && (
                    <div className="text-[10px] text-muted-foreground leading-tight truncate mt-0.5">
                      {option.description}
                    </div>
                  )}
                </div>

                {/* Non-color selection indicator (check icon + ring) */}
                <span
                  aria-hidden="true"
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                    isSelected
                      ? "bg-primary border-primary text-primary-foreground"
                      : "border-border bg-background/60"
                  }`}
                >
                  {isSelected ? <Check size={10} strokeWidth={3} /> : null}
                </span>
              </div>
              {isSelected && <span className="sr-only">(Selected)</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default ClockThemePicker;
