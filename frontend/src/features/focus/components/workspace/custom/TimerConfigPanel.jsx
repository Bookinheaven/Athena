import React from "react";
import { ChevronDown, ChevronUp, Check, Clock } from "lucide-react";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import {
  CLOCK_THEME_OPTIONS,
  ClockFace,
  resolveClockTheme,
} from "../timerClockThemes.jsx";
import { ClockThemePicker } from "./ClockThemePicker.jsx";

const DIAL_SIZE_OPTIONS = [
  { value: "compact", label: "Compact" },
  { value: "standard", label: "Standard" },
  { value: "large", label: "Large" },
];

const RING_BEHAVIOR_OPTIONS = [
  {
    value: "countdown",
    label: "Countdown",
    description: "Drains from full",
    ratio: 0.72,
  },
  {
    value: "fill",
    label: "Fill",
    description: "Builds forward",
    ratio: 0.28,
  },
];

const RING_THICKNESS_STEPS = [
  { value: "thin", label: "Thin", display: "2.5px" },
  { value: "standard", label: "Standard", display: "4px" },
  { value: "bold", label: "Bold", display: "6px" },
];

const GLOW_INTENSITY_STEPS = [
  { value: "subtle", label: "Subtle" },
  { value: "standard", label: "Standard" },
  { value: "vivid", label: "Vivid" },
];

const GLOW_SPREAD_STEPS = [
  { value: "tight", label: "Tight" },
  { value: "standard", label: "Standard" },
  { value: "wide", label: "Wide" },
];

const PREVIEW_STATE_OPTIONS = [
  { value: "focus", label: "Focus" },
  { value: "paused", label: "Paused" },
  { value: "break", label: "Break" },
  { value: "completed", label: "Done" },
];

const FRAME_FIELD_KEYS = ["surfaceStyle", "borderStyle", "cornerRadius", "contentPadding"];

function renderSwitchRow({ id, label, description, checked, onToggle }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <div className="space-y-0.5 min-w-0 flex-1">
        <label
          htmlFor={id}
          className="text-xs font-semibold text-foreground block cursor-pointer"
        >
          {label}
        </label>
        {description && (
          <p className="text-[11px] text-muted-foreground leading-snug">
            {description}
          </p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onToggle}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          checked ? "bg-primary border-primary" : "bg-secondary border-border"
        }`}
      >
        <span
          className={`pointer-events-none block h-3.5 w-3.5 rounded-full bg-background shadow-xs transition-transform ${
            checked ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

function renderSegmentedChoice({ idPrefix, label, value, options, onChange }) {
  const handleKeyDown = (e, idx) => {
    const last = options.length - 1;
    let nextIdx = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      nextIdx = idx >= last ? 0 : idx + 1;
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      nextIdx = idx <= 0 ? last : idx - 1;
    } else if (e.key === "Home") {
      nextIdx = 0;
    } else if (e.key === "End") {
      nextIdx = last;
    }
    if (nextIdx !== null) {
      e.preventDefault();
      onChange(options[nextIdx].value);
    }
  };

  return (
    <div className="space-y-1.5">
      {label && (
        <span id={`${idPrefix}-label`} className="text-xs font-semibold text-foreground block">
          {label}
        </span>
      )}
      <div
        role="radiogroup"
        aria-labelledby={label ? `${idPrefix}-label` : undefined}
        className="grid gap-1 rounded-xl bg-secondary/45 p-1 border border-border/50"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((opt, idx) => {
          const isSelected = opt.value === value;
          return (
            <button
              key={opt.value}
              id={`${idPrefix}-${opt.value}`}
              type="button"
              role="radio"
              aria-checked={isSelected}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onChange(opt.value)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`h-8 px-2 rounded-lg text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer ${
                isSelected
                  ? "bg-background text-foreground shadow-xs border border-border/70"
                  : "text-muted-foreground hover:text-foreground border border-transparent"
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function renderStepSlider({ id, label, value, steps, onChange }) {
  const activeIdx = Math.max(
    0,
    steps.findIndex((s) => s.value === value)
  );
  const current = steps[activeIdx] || steps[0];

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-semibold text-foreground">
          {label}
        </label>
        <span className="text-[11px] font-semibold tabular-nums px-2 py-0.5 rounded-md bg-secondary/60 text-foreground border border-border/40">
          {current.display ? `${current.label} · ${current.display}` : current.label}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={steps.length - 1}
        step={1}
        value={activeIdx}
        aria-valuetext={current.display ? `${current.label} (${current.display})` : current.label}
        onChange={(e) => {
          const next = steps[Number(e.target.value)];
          if (next) onChange(next.value);
        }}
        className="w-full h-1.5 rounded-full appearance-none bg-secondary accent-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex items-center justify-between text-[10px] text-muted-foreground px-0.5">
        {steps.map((step) => (
          <span
            key={step.value}
            className={step.value === current.value ? "text-foreground font-semibold" : undefined}
          >
            {step.label}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Pure render helper for the visual-first Timer Countdown customization layout.
 * Zero React hooks inside so WidgetConfigDialog owns all state and keeps
 * direct-tree inspection straightforward in tests.
 */
export function renderTimerConfigPanel({
  instanceId,
  draftConfig,
  allFields,
  portalContainer,
  previewState,
  onPreviewStateChange,
  showFrameOptions,
  onToggleFrameOptions,
  onUpdateField,
}) {
  const clockTheme = resolveClockTheme(draftConfig.clockTheme);
  const dialSize = draftConfig.dialSize || "standard";
  const showRing = draftConfig.showRing !== false;
  const ringBehavior = draftConfig.ringBehavior === "fill" ? "fill" : "countdown";
  const ringThickness = draftConfig.ringThickness || "standard";
  const showRingGlow = draftConfig.showRingGlow !== false;
  const showAmbientGlow = draftConfig.showAmbientGlow !== false;
  const glowIntensity = draftConfig.glowIntensity || "standard";
  const glowSpread = draftConfig.glowSpread || "standard";
  const showPhaseBadge = draftConfig.showPhaseBadge !== false;
  const showDurationPresets = draftConfig.showDurationPresets !== false;
  const showSegmentCounters = draftConfig.showSegmentCounters !== false;

  const supportsRingStyle = clockTheme === "classic" || clockTheme === "segmented";
  const supportsAmbientGlow = clockTheme !== "minimal";
  const themeLabel =
    CLOCK_THEME_OPTIONS.find((t) => t.value === clockTheme)?.label || "Classic";
  const dialLabel =
    DIAL_SIZE_OPTIONS.find((d) => d.value === dialSize)?.label || "Standard";

  const frameFields = allFields.filter((f) => FRAME_FIELD_KEYS.includes(f.key));

  return (
    <div className="grid grid-cols-1 md:grid-cols-[minmax(280px,336px)_1fr] md:min-h-0 flex-1 overflow-y-auto md:overflow-hidden">
      {/* ── Left: Hero Live Preview Stage (static 24:35, zero live hooks) ───── */}
      <aside className="flex flex-col justify-between gap-4 bg-secondary/20 border-b md:border-b-0 md:border-r border-border/60 p-4 sm:p-5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Live Preview
          </span>
          <span className="text-[11px] font-medium text-muted-foreground tabular-nums">
            {themeLabel} · {dialLabel}
          </span>
        </div>

        <div
          data-timer-hero-preview="true"
          className="relative flex flex-col items-center justify-center rounded-2xl border border-border/60 bg-background/80 min-h-[220px] md:min-h-[300px] p-4 overflow-hidden"
        >
          <ClockFace
            previewMode={true}
            previewVariant="hero"
            previewState={previewState}
            clockTheme={clockTheme}
            dialSize={dialSize}
            showRing={showRing}
            ringBehavior={ringBehavior}
            ringThickness={ringThickness}
            showRingGlow={showRingGlow}
            showAmbientGlow={showAmbientGlow}
            glowIntensity={glowIntensity}
            glowSpread={glowSpread}
            showPhaseBadge={showPhaseBadge}
            showSegmentCounters={showSegmentCounters}
          />

          {showDurationPresets && (
            <div
              aria-hidden="true"
              className="relative z-10 mt-3 flex items-center justify-center gap-1.5 opacity-85"
            >
              <span className="px-2 py-0.5 rounded-lg bg-secondary/70 border border-border/50 text-[10px] font-bold text-muted-foreground">
                15m
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-primary text-primary-foreground text-[10px] font-bold">
                25m
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-secondary/70 border border-border/50 text-[10px] font-bold text-muted-foreground">
                45m
              </span>
              <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-lg bg-secondary/70 border border-border/50 text-[10px] font-bold text-muted-foreground">
                <Clock size={9} />
                Custom
              </span>
            </div>
          )}
        </div>

        {/* Quiet local state preview switcher (never touches live session runtime) */}
        <div className="space-y-2">
          <div
            role="radiogroup"
            aria-label="Preview session state"
            className="grid grid-cols-4 gap-1 rounded-xl bg-background/70 p-1 border border-border/50"
          >
            {PREVIEW_STATE_OPTIONS.map((opt) => {
              const active = previewState === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => onPreviewStateChange(opt.value)}
                  className={`h-7 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    active
                      ? "bg-secondary text-foreground shadow-2xs border border-border/60"
                      : "text-muted-foreground hover:text-foreground border border-transparent"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <p className="text-[10px] text-center text-muted-foreground">
            Sample snapshot ({previewState === "completed" ? "Done" : "24:35"}) · Does not affect the running timer
          </p>
        </div>
      </aside>

      {/* ── Right: Grouped Visual Controls ──────────────────────────────────── */}
      <div className="md:overflow-y-auto custom-scrollbar px-5 py-4 space-y-5 min-w-0">
        {/* 1. Clock Appearance */}
        <section className="space-y-3.5">
          <div className="pb-1 border-b border-border/40">
            <h4 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
              Clock Appearance
            </h4>
          </div>

          <ClockThemePicker
            idPrefix={`widget-cfg-${instanceId}-clockTheme`}
            label="Clock theme"
            description="Pick a clock-face design for this timer instance."
            value={clockTheme}
            options={CLOCK_THEME_OPTIONS}
            previewConfig={draftConfig}
            onChange={(nextTheme) => onUpdateField("clockTheme", nextTheme)}
          />

          {renderSegmentedChoice({
            idPrefix: `widget-cfg-${instanceId}-dialSize`,
            label: "Dial size",
            value: dialSize,
            options: DIAL_SIZE_OPTIONS,
            onChange: (nextSize) => onUpdateField("dialSize", nextSize),
          })}
        </section>

        {/* 2. Progress Indicator */}
        <section className="space-y-3.5">
          <div className="pb-1 border-b border-border/40">
            <h4 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
              Progress Indicator
            </h4>
          </div>

          {renderSwitchRow({
            id: `widget-cfg-${instanceId}-showRing`,
            label: supportsRingStyle ? "Show progress ring" : "Show progress track",
            description: supportsRingStyle
              ? "Display the circular progress indicator around the countdown."
              : "Display the linear progress track beneath the time.",
            checked: showRing,
            onToggle: () => onUpdateField("showRing", !showRing),
          })}

          {showRing && (
            <div className="space-y-3.5 pt-0.5">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-foreground block">
                  Progress behavior
                </span>
                <div
                  role="radiogroup"
                  aria-label="Progress behavior"
                  className="grid grid-cols-2 gap-2"
                >
                  {RING_BEHAVIOR_OPTIONS.map((opt) => {
                    const isSelected = ringBehavior === opt.value;
                    return (
                      <button
                        key={opt.value}
                        id={`widget-cfg-${instanceId}-ringBehavior-${opt.value}`}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        onClick={() => onUpdateField("ringBehavior", opt.value)}
                        className={`flex flex-col gap-2 rounded-xl border p-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                          isSelected
                            ? "border-2 border-primary bg-primary/8"
                            : "border-border/70 bg-secondary/20 hover:bg-secondary/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-foreground">
                            {opt.label}
                          </span>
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
                        <div className="h-1.5 w-full rounded-full bg-border/55 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-primary"
                            style={{ width: `${Math.round(opt.ratio * 100)}%` }}
                          />
                        </div>
                        <span className="text-[10px] text-muted-foreground leading-tight">
                          {opt.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {supportsRingStyle &&
                renderStepSlider({
                  id: `widget-cfg-${instanceId}-ringThickness`,
                  label: "Ring thickness",
                  value: ringThickness,
                  steps: RING_THICKNESS_STEPS,
                  onChange: (nextThickness) => onUpdateField("ringThickness", nextThickness),
                })}
            </div>
          )}
        </section>

        {/* 3. Visual Effects (hidden on Minimal to stay clean and honest) */}
        {(supportsRingStyle || supportsAmbientGlow) && (
          <section className="space-y-3.5">
            <div className="pb-1 border-b border-border/40">
              <h4 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Visual Effects
              </h4>
            </div>

            {supportsRingStyle &&
              showRing &&
              renderSwitchRow({
                id: `widget-cfg-${instanceId}-showRingGlow`,
                label: "Ring glow",
                description: "Add a subtle outer glow along the active ring or ticks.",
                checked: showRingGlow,
                onToggle: () => onUpdateField("showRingGlow", !showRingGlow),
              })}

            {supportsAmbientGlow &&
              renderSwitchRow({
                id: `widget-cfg-${instanceId}-showAmbientGlow`,
                label: "Ambient glow",
                description: "Display a soft radial halo behind the clock face.",
                checked: showAmbientGlow,
                onToggle: () => onUpdateField("showAmbientGlow", !showAmbientGlow),
              })}

            {supportsAmbientGlow && showAmbientGlow && (
              <div className="space-y-3 pl-3 border-l-2 border-border/60">
                {renderStepSlider({
                  id: `widget-cfg-${instanceId}-glowIntensity`,
                  label: "Glow intensity",
                  value: glowIntensity,
                  steps: GLOW_INTENSITY_STEPS,
                  onChange: (next) => onUpdateField("glowIntensity", next),
                })}
                {renderStepSlider({
                  id: `widget-cfg-${instanceId}-glowSpread`,
                  label: "Glow spread",
                  value: glowSpread,
                  steps: GLOW_SPREAD_STEPS,
                  onChange: (next) => onUpdateField("glowSpread", next),
                })}
              </div>
            )}
          </section>
        )}

        {/* 4. Additional Information */}
        <section className="space-y-3">
          <div className="pb-1 border-b border-border/40">
            <h4 className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
              Additional Information
            </h4>
          </div>

          {renderSwitchRow({
            id: `widget-cfg-${instanceId}-showPhaseBadge`,
            label: "Phase badge",
            description: "Show Deep Focus, Break, Paused, or Completed status label.",
            checked: showPhaseBadge,
            onToggle: () => onUpdateField("showPhaseBadge", !showPhaseBadge),
          })}

          {renderSwitchRow({
            id: `widget-cfg-${instanceId}-showDurationPresets`,
            label: "Duration presets",
            description: "Display quick 15m, 25m, 45m, and custom controls before start.",
            checked: showDurationPresets,
            onToggle: () => onUpdateField("showDurationPresets", !showDurationPresets),
          })}

          {renderSwitchRow({
            id: `widget-cfg-${instanceId}-showSegmentCounters`,
            label: "Segment counters",
            description: "Show completed focus and break segment totals below the time.",
            checked: showSegmentCounters,
            onToggle: () => onUpdateField("showSegmentCounters", !showSegmentCounters),
          })}
        </section>

        {/* 5. Widget Frame (progressive disclosure for container-level settings) */}
        {frameFields.length > 0 && (
          <section className="border-t border-border/50 pt-3">
            <button
              type="button"
              aria-expanded={showFrameOptions}
              onClick={onToggleFrameOptions}
              className="flex w-full items-center justify-between py-1 text-left cursor-pointer rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="text-[10px] font-black uppercase tracking-wider text-muted-foreground">
                Widget Frame &amp; Spacing
              </span>
              {showFrameOptions ? (
                <ChevronUp size={14} className="text-muted-foreground" />
              ) : (
                <ChevronDown size={14} className="text-muted-foreground" />
              )}
            </button>

            {showFrameOptions && (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                {frameFields.map((field) => {
                  const fieldId = `widget-cfg-${instanceId}-${field.key}`;
                  const value = draftConfig[field.key];
                  const selectedOption = (field.options || []).find(
                    (opt) => opt.value === String(value ?? "")
                  );
                  return (
                    <div key={field.key} className="space-y-1">
                      <label
                        htmlFor={fieldId}
                        className="text-[11px] font-semibold text-foreground block"
                      >
                        {field.label}
                      </label>
                      <Select
                        value={String(value ?? "")}
                        items={field.options}
                        onValueChange={(nextVal) => onUpdateField(field.key, nextVal)}
                      >
                        <SelectTrigger id={fieldId} className="w-full h-8 text-xs">
                          <SelectValue>
                            {selectedOption?.label ?? String(value ?? "")}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectContent container={portalContainer}>
                          {(field.options || []).map((opt) => (
                            <SelectItem key={opt.value} value={opt.value} className="text-xs">
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
