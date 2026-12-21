import React, { useState } from "react";
import { RotateCcw, Clock, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CLOCK_THEME_OPTIONS,
  ClockFace,
  resolveClockTheme,
} from "../workspace/timerClockThemes.jsx";
import { ClockThemePicker } from "../workspace/custom/ClockThemePicker.jsx";
import {
  DEFAULT_CLOCK_APPEARANCE,
  isClockAppearanceDefault,
} from "../../hooks/useClockAppearance.js";

const DIAL_SIZE_OPTIONS = [
  { value: "compact", label: "Compact" },
  { value: "standard", label: "Standard" },
  { value: "large", label: "Large" },
];

const RING_BEHAVIOR_OPTIONS = [
  { value: "fill", label: "Fill", description: "Builds forward", ratio: 0.28 },
  { value: "countdown", label: "Countdown", description: "Drains from full", ratio: 0.72 },
];

const RING_THICKNESS_STEPS = [
  { value: "thin", label: "Thin" },
  { value: "standard", label: "Standard" },
  { value: "bold", label: "Bold" },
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

const PREVIEW_STATES = [
  { value: "focus", label: "Focus" },
  { value: "paused", label: "Paused" },
  { value: "break", label: "Break" },
  { value: "completed", label: "Done" },
];

function SwitchRow({ id, label, description, checked, onToggle }) {
  return (
    <div className="flex items-start justify-between gap-3 py-1">
      <div className="space-y-0.5 min-w-0 flex-1">
        <label htmlFor={id} className="text-xs font-medium text-foreground block cursor-pointer">
          {label}
        </label>
        {description && (
          <p className="text-[11px] text-muted-foreground leading-snug">{description}</p>
        )}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onToggle}
        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
          checked ? "bg-primary border-primary" : "bg-secondary border-border"
        }`}
      >
        <span
          className={`pointer-events-none block h-3.5 w-3.5 rounded-full bg-background shadow-xs motion-safe:transition-transform ${
            checked ? "translate-x-4" : "translate-x-0.5"
          }`}
        />
      </button>
    </div>
  );
}

function SegmentedGroup({ idPrefix, label, value, options, onChange }) {
  return (
    <div className="space-y-1.5">
      {label && (
        <span id={`${idPrefix}-label`} className="text-xs font-medium text-foreground block">
          {label}
        </span>
      )}
      <div
        role="radiogroup"
        aria-labelledby={label ? `${idPrefix}-label` : undefined}
        className="grid gap-1 rounded-xl bg-secondary/45 p-1 border border-border/50"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      >
        {options.map((opt) => {
          const isSelected = opt.value === value;
          return (
            <button
              key={opt.value}
              id={`${idPrefix}-${opt.value}`}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => onChange(opt.value)}
              className={`h-8 px-2 rounded-lg text-xs font-semibold motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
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

/**
 * Shared clock appearance controls for Focus Settings page (studio layout with live preview)
 * and the in-session Focus Settings drawer (compact layout).
 * Changes apply immediately to Standard and Zen modes.
 */
export function ClockAppearanceSettings({
  value = DEFAULT_CLOCK_APPEARANCE,
  onChange,
  onReset,
  compact = false,
  idPrefix = "focus-clock",
}) {
  const [previewState, setPreviewState] = useState("focus");

  const config = { ...DEFAULT_CLOCK_APPEARANCE, ...(value || {}) };
  const clockTheme = resolveClockTheme(config.clockTheme);
  const isDefault = isClockAppearanceDefault(config);
  const supportsRingStyle = clockTheme === "classic" || clockTheme === "segmented";
  const supportsAmbientGlow = clockTheme !== "minimal";

  const update = (key, nextVal) => onChange?.({ [key]: nextVal });

  const controls = (
    <div className="space-y-4">
      <ClockThemePicker
        idPrefix={`${idPrefix}-theme`}
        label="Clock theme"
        description="Applies to Standard and Zen focus modes."
        value={clockTheme}
        options={CLOCK_THEME_OPTIONS}
        previewConfig={config}
        onChange={(nextTheme) => update("clockTheme", nextTheme)}
      />

      <SegmentedGroup
        idPrefix={`${idPrefix}-dialSize`}
        label="Dial size"
        value={config.dialSize}
        options={DIAL_SIZE_OPTIONS}
        onChange={(nextSize) => update("dialSize", nextSize)}
      />

      {/* Progress indicator */}
      <div className="space-y-3 pt-2 border-t border-border/45">
        <SwitchRow
          id={`${idPrefix}-showRing`}
          label={supportsRingStyle ? "Show progress ring" : "Show progress track"}
          description={
            supportsRingStyle
              ? "Display the circular progress indicator around the countdown."
              : "Display the linear progress track beneath the time."
          }
          checked={config.showRing}
          onToggle={() => update("showRing", !config.showRing)}
        />

        {config.showRing && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Progress behavior">
              {RING_BEHAVIOR_OPTIONS.map((opt) => {
                const isSelected = config.ringBehavior === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => update("ringBehavior", opt.value)}
                    className={`flex flex-col gap-1.5 rounded-xl border p-2.5 text-left motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      isSelected
                        ? "border-primary bg-primary/8"
                        : "border-border/70 bg-secondary/20 hover:bg-secondary/40"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">{opt.label}</span>
                      <span
                        aria-hidden="true"
                        className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${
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
                    <span className="text-[10px] text-muted-foreground">{opt.description}</span>
                  </button>
                );
              })}
            </div>

            {supportsRingStyle && (
              <SegmentedGroup
                idPrefix={`${idPrefix}-ringThickness`}
                label="Ring thickness"
                value={config.ringThickness}
                options={RING_THICKNESS_STEPS}
                onChange={(next) => update("ringThickness", next)}
              />
            )}
          </div>
        )}
      </div>

      {/* Visual effects */}
      {(supportsRingStyle || supportsAmbientGlow) && (
        <div className="space-y-3 pt-2 border-t border-border/45">
          {supportsRingStyle && config.showRing && (
            <SwitchRow
              id={`${idPrefix}-showRingGlow`}
              label="Ring glow"
              description="Add a subtle outer glow along the active ring or ticks."
              checked={config.showRingGlow}
              onToggle={() => update("showRingGlow", !config.showRingGlow)}
            />
          )}

          {supportsAmbientGlow && (
            <SwitchRow
              id={`${idPrefix}-showAmbientGlow`}
              label="Ambient glow"
              description="Display a soft radial halo behind the clock face."
              checked={config.showAmbientGlow}
              onToggle={() => update("showAmbientGlow", !config.showAmbientGlow)}
            />
          )}

          {supportsAmbientGlow && config.showAmbientGlow && (
            <div className="space-y-3 pl-3 border-l-2 border-border/60">
              <SegmentedGroup
                idPrefix={`${idPrefix}-glowIntensity`}
                label="Glow intensity"
                value={config.glowIntensity}
                options={GLOW_INTENSITY_STEPS}
                onChange={(next) => update("glowIntensity", next)}
              />
              <SegmentedGroup
                idPrefix={`${idPrefix}-glowSpread`}
                label="Glow spread"
                value={config.glowSpread}
                options={GLOW_SPREAD_STEPS}
                onChange={(next) => update("glowSpread", next)}
              />
            </div>
          )}
        </div>
      )}

      {/* Additional display elements */}
      <div className="space-y-2 pt-2 border-t border-border/45">
        <SwitchRow
          id={`${idPrefix}-showPhaseBadge`}
          label="Phase badge"
          description="Show Deep Focus, Break, Paused, or Done status label."
          checked={config.showPhaseBadge}
          onToggle={() => update("showPhaseBadge", !config.showPhaseBadge)}
        />
        <SwitchRow
          id={`${idPrefix}-showDurationPresets`}
          label="Duration presets"
          description="Show quick 15m, 25m, 45m, and custom controls before start."
          checked={config.showDurationPresets}
          onToggle={() => update("showDurationPresets", !config.showDurationPresets)}
        />
        <SwitchRow
          id={`${idPrefix}-showSegmentCounters`}
          label="Segment counters"
          description="Show completed focus and break segment totals below the time."
          checked={config.showSegmentCounters}
          onToggle={() => update("showSegmentCounters", !config.showSegmentCounters)}
        />
      </div>

      {/* Reset action */}
      {onReset && (
        <div className="pt-2 border-t border-border/45 flex items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">
            {isDefault ? "Using default clock style." : "Custom clock style active."}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isDefault}
            onClick={onReset}
            className="h-7 gap-1.5 px-2.5 text-xs"
          >
            <RotateCcw className="size-3" />
            Reset Clock
          </Button>
        </div>
      )}
    </div>
  );

  if (compact) {
    return controls;
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(260px,310px)_1fr] gap-5 items-start">
      {/* Live preview stage */}
      <div className="space-y-2.5 lg:sticky lg:top-4">
        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
          <span className="font-semibold uppercase tracking-wider text-[10px]">Live Preview</span>
          <span className="capitalize">{clockTheme} · {config.dialSize}</span>
        </div>

        <div className="relative flex flex-col items-center justify-center rounded-2xl border border-border/60 bg-background/80 min-h-[260px] p-4 overflow-hidden">
          <ClockFace
            previewMode={true}
            previewVariant="hero"
            previewState={previewState}
            clockTheme={clockTheme}
            dialSize={config.dialSize}
            showRing={config.showRing}
            ringBehavior={config.ringBehavior}
            ringThickness={config.ringThickness}
            showRingGlow={config.showRingGlow}
            showAmbientGlow={config.showAmbientGlow}
            glowIntensity={config.glowIntensity}
            glowSpread={config.glowSpread}
            showPhaseBadge={config.showPhaseBadge}
            showSegmentCounters={config.showSegmentCounters}
          />

          {config.showDurationPresets && (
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

        <div
          role="radiogroup"
          aria-label="Preview clock state"
          className="grid grid-cols-4 gap-1 rounded-xl bg-secondary/45 p-1 border border-border/50"
        >
          {PREVIEW_STATES.map((opt) => {
            const active = previewState === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setPreviewState(opt.value)}
                className={`h-7 rounded-lg text-[11px] font-semibold motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  active
                    ? "bg-background text-foreground shadow-2xs border border-border/60"
                    : "text-muted-foreground hover:text-foreground border border-transparent"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Controls */}
      <div className="min-w-0">{controls}</div>
    </div>
  );
}

export default ClockAppearanceSettings;
