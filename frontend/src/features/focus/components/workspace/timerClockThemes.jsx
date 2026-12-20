import React from "react";
import { Target, Coffee, Pause, CheckCircle2 } from "lucide-react";

const RADIUS = 45;
export const CLASSIC_RING_CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const SEGMENTED_TICK_COUNT = 24;

export const DEFAULT_CLOCK_THEME = "classic";

/**
 * Fixed sample snapshot for static theme previews: displays 24:35 with ~26%
 * elapsed so rings, hairlines, and segmented dials visibly demonstrate progress
 * without attaching any live timer.
 */
export const PREVIEW_SAMPLE_TIMER = Object.freeze({
  timeLeft: 1475,
  elapsed: 525,
  total: 2000,
});

export const CLOCK_THEMES = Object.freeze([
  Object.freeze({
    value: "classic",
    label: "Classic",
    description: "Circular countdown ring",
  }),
  Object.freeze({
    value: "digital",
    label: "Digital",
    description: "Structured numeric readout",
  }),
  Object.freeze({
    value: "minimal",
    label: "Minimal",
    description: "Calm text & fine hairline",
  }),
  Object.freeze({
    value: "segmented",
    label: "Segmented",
    description: "24-tick radial gauge",
  }),
]);

export const CLOCK_THEME_OPTIONS = CLOCK_THEMES.map(({ value, label, description }) => ({
  value,
  label,
  description,
}));

export const VALID_CLOCK_THEMES = new Set(CLOCK_THEMES.map((t) => t.value));

export function resolveClockTheme(value) {
  return typeof value === "string" && VALID_CLOCK_THEMES.has(value)
    ? value
    : DEFAULT_CLOCK_THEME;
}

export function formatClockTime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => n.toString().padStart(2, "0");
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

function getTimeParts(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const pad = (n) => n.toString().padStart(2, "0");
  return h > 0
    ? [
        { value: pad(h), unit: "HR" },
        { value: pad(m), unit: "MIN" },
        { value: pad(sec), unit: "SEC" },
      ]
    : [
        { value: pad(m), unit: "MIN" },
        { value: pad(sec), unit: "SEC" },
      ];
}

function resolveStatusMeta({ isCompleted, isPaused, isBreak }) {
  if (isCompleted) {
    return {
      label: isBreak ? "Break Done" : "Completed",
      toneText: "text-success",
      toneBg: "bg-success/10",
      toneBorder: "border-success/25",
      toneFill: "bg-success",
      toneStroke: "stroke-success",
      dotClass: "bg-success",
      Icon: CheckCircle2,
    };
  }
  if (isPaused) {
    return {
      label: isBreak ? "Break Paused" : "Paused",
      toneText: "text-warning",
      toneBg: "bg-warning/10",
      toneBorder: "border-warning/25",
      toneFill: "bg-warning",
      toneStroke: "stroke-warning",
      dotClass: "bg-warning",
      Icon: Pause,
    };
  }
  if (isBreak) {
    return {
      label: "Break Interval",
      toneText: "text-success",
      toneBg: "bg-success/10",
      toneBorder: "border-success/25",
      toneFill: "bg-success",
      toneStroke: "stroke-success",
      dotClass: "bg-success",
      Icon: Coffee,
    };
  }
  return {
    label: "Deep Focus",
    toneText: "text-primary",
    toneBg: "bg-primary/10",
    toneBorder: "border-primary/20",
    toneFill: "bg-primary",
    toneStroke: "stroke-primary",
    dotClass: "bg-primary",
    Icon: Target,
  };
}

function resolveDialSizing(dialSize, timeLeft, previewMode, previewVariant = "thumb") {
  if (previewMode && previewVariant === "hero") {
    if (dialSize === "compact") {
      return {
        circleBox: "w-36 h-36 sm:w-40 sm:h-40",
        classicTime: "text-2xl sm:text-3xl",
        digitalTime: "text-3xl sm:text-4xl",
        minimalTime: "text-3xl sm:text-4xl",
        segmentedTime: "text-2xl sm:text-3xl",
        digitalFrame: "px-4 py-3",
        segmentedBox: "w-36 h-36 sm:w-40 sm:h-40",
        minimalWrap: "min-w-[164px] py-2",
      };
    }
    if (dialSize === "large") {
      return {
        circleBox: "w-52 h-52 sm:w-56 sm:h-56",
        classicTime: "text-4xl sm:text-5xl",
        digitalTime: "text-5xl sm:text-6xl",
        minimalTime: "text-5xl sm:text-6xl",
        segmentedTime: "text-4xl sm:text-5xl",
        digitalFrame: "px-6 py-4",
        segmentedBox: "w-52 h-52 sm:w-56 sm:h-56",
        minimalWrap: "min-w-[228px] py-4",
      };
    }
    return {
      circleBox: "w-44 h-44 sm:w-48 sm:h-48",
      classicTime: "text-3xl sm:text-4xl",
      digitalTime: "text-4xl sm:text-5xl",
      minimalTime: "text-4xl sm:text-5xl",
      segmentedTime: "text-3xl sm:text-4xl",
      digitalFrame: "px-5 py-3.5",
      segmentedBox: "w-44 h-44 sm:w-48 sm:h-48",
      minimalWrap: "min-w-[196px] py-3",
    };
  }

  if (previewMode) {
    return {
      circleBox: "w-[68px] h-[68px]",
      classicTime: "text-[13px] leading-none",
      digitalTime: "text-[19px] leading-none",
      minimalTime: "text-[22px] leading-none",
      segmentedTime: "text-[12px] leading-none",
      digitalFrame: "px-2.5 py-2",
      segmentedBox: "w-[68px] h-[68px]",
      minimalWrap: "min-w-[96px] py-1.5",
    };
  }

  const isLong = timeLeft >= 3600;
  if (dialSize === "compact") {
    return {
      circleBox: "w-40 h-40 sm:w-48 sm:h-48",
      classicTime: isLong ? "text-2xl sm:text-3xl" : "text-3xl sm:text-4xl",
      digitalTime: isLong ? "text-2xl sm:text-3xl" : "text-4xl sm:text-5xl",
      minimalTime: isLong ? "text-3xl sm:text-4xl" : "text-4xl sm:text-5xl",
      segmentedTime: isLong ? "text-2xl sm:text-3xl" : "text-3xl sm:text-4xl",
      digitalFrame: "px-4 py-3 sm:px-5 sm:py-4",
      segmentedBox: "w-40 h-40 sm:w-48 sm:h-48",
      minimalWrap: "min-w-[180px] sm:min-w-[210px] py-2",
    };
  }

  if (dialSize === "large") {
    return {
      circleBox: "w-60 h-60 sm:w-72 sm:h-72 md:w-80 md:h-80",
      classicTime: isLong
        ? "text-4xl sm:text-5xl md:text-6xl"
        : "text-5xl sm:text-6xl md:text-7xl",
      digitalTime: isLong
        ? "text-4xl sm:text-5xl md:text-6xl"
        : "text-6xl sm:text-7xl md:text-8xl",
      minimalTime: isLong
        ? "text-5xl sm:text-6xl md:text-7xl"
        : "text-6xl sm:text-7xl md:text-8xl",
      segmentedTime: isLong
        ? "text-4xl sm:text-5xl"
        : "text-5xl sm:text-6xl",
      digitalFrame: "px-6 py-5 sm:px-8 sm:py-6",
      segmentedBox: "w-60 h-60 sm:w-72 sm:h-72 md:w-80 md:h-80",
      minimalWrap: "min-w-[260px] sm:min-w-[340px] py-4",
    };
  }

  return {
    circleBox: "w-52 h-52 sm:w-64 sm:h-64 md:w-72 md:h-72",
    classicTime: isLong
      ? "text-3xl sm:text-4xl md:text-5xl"
      : "text-4xl sm:text-5xl md:text-6xl",
    digitalTime: isLong
      ? "text-3xl sm:text-4xl md:text-5xl"
      : "text-5xl sm:text-6xl md:text-7xl",
    minimalTime: isLong
      ? "text-4xl sm:text-5xl md:text-6xl"
      : "text-5xl sm:text-6xl md:text-7xl",
    segmentedTime: isLong
      ? "text-3xl sm:text-4xl"
      : "text-4xl sm:text-5xl",
    digitalFrame: "px-5 py-4 sm:px-7 sm:py-5",
    segmentedBox: "w-52 h-52 sm:w-64 sm:h-64 md:w-72 md:h-72",
    minimalWrap: "min-w-[220px] sm:min-w-[280px] py-3",
  };
}

function resolveSegmentCountersNode({
  previewMode,
  showSegmentCounters,
  isBreak,
  completedFocusSegments,
  totalFocusSegments,
  completedBreakSegments,
  totalBreakSegments,
}) {
  if (previewMode || !showSegmentCounters) return null;
  return (
    <div className="flex items-center justify-center gap-3 mt-2 text-xs font-semibold text-muted-foreground">
      <span className="flex items-center gap-1">
        <Target size={12} className={isBreak ? "text-muted-foreground" : "text-primary"} />
        {completedFocusSegments} / {totalFocusSegments}
      </span>
      {totalBreakSegments > 0 && (
        <span className="flex items-center gap-1">
          <Coffee size={12} className={isBreak ? "text-success" : "text-muted-foreground"} />
          {completedBreakSegments} / {totalBreakSegments}
        </span>
      )}
    </div>
  );
}

function resolveGlowStyles({ glowIntensity, glowSpread }) {
  const opacityClass =
    glowIntensity === "subtle"
      ? "opacity-15"
      : glowIntensity === "vivid"
        ? "opacity-40"
        : "opacity-25";

  const spreadClass =
    glowSpread === "tight"
      ? "inset-1 blur-2xl"
      : glowSpread === "wide"
        ? "-inset-12 blur-[96px]"
        : "-inset-6 blur-[72px]";

  return { opacityClass, spreadClass };
}

function resolveRingDropShadow(showRingGlow, previewMode, isBreak, isPaused) {
  if (!showRingGlow || previewMode) return undefined;
  if (isPaused) {
    return "drop-shadow(0 0 8px color-mix(in srgb, var(--warning, #f59e0b) 34%, transparent))";
  }
  if (isBreak) {
    return "drop-shadow(0 0 10px color-mix(in srgb, var(--success, #10b981) 40%, transparent))";
  }
  return "drop-shadow(0 0 12px color-mix(in srgb, var(--primary) 38%, transparent))";
}

function resolveActiveProgressRatio({ elapsed, total, ringBehavior, isCompleted }) {
  if (total <= 0) return ringBehavior === "countdown" ? 1 : 0;
  if (isCompleted) return ringBehavior === "countdown" ? 0 : 1;
  const remaining = Math.max(0, total - elapsed);
  const remainingRatio = Math.max(0, Math.min(1, remaining / total));
  return ringBehavior === "countdown" ? remainingRatio : 1 - remainingRatio;
}

/**
 * Pure render function (zero React hooks) so FocusTimerDisplay keeps its single
 * isolated useFocusTimer call and tests inspecting direct returned trees see
 * semantic SVG/DOM elements immediately.
 */
export function renderClockFace(rawProps = {}) {
  const previewMode = Boolean(rawProps.previewMode);
  const previewVariant = rawProps.previewVariant === "hero" ? "hero" : "thumb";
  const isHeroPreview = previewMode && previewVariant === "hero";
  const isThumbPreview = previewMode && !isHeroPreview;
  const previewState = isHeroPreview ? (rawProps.previewState || "focus") : "focus";

  const clockTheme = resolveClockTheme(rawProps.clockTheme);
  const timeLeft = previewMode
    ? previewState === "completed"
      ? 0
      : PREVIEW_SAMPLE_TIMER.timeLeft
    : (rawProps.timeLeft ?? 0);
  const elapsed = previewMode
    ? previewState === "completed"
      ? PREVIEW_SAMPLE_TIMER.total
      : PREVIEW_SAMPLE_TIMER.elapsed
    : (rawProps.elapsed ?? 0);
  const total = previewMode ? PREVIEW_SAMPLE_TIMER.total : (rawProps.total ?? 1500);
  const isBreak = isHeroPreview
    ? previewState === "break"
    : isThumbPreview
      ? false
      : Boolean(rawProps.isBreak);
  const isRunning = previewMode ? false : Boolean(rawProps.isRunning);
  const isPaused = isHeroPreview
    ? previewState === "paused"
    : isThumbPreview
      ? false
      : Boolean(rawProps.isPaused);
  const isCompleted = isHeroPreview
    ? previewState === "completed"
    : isThumbPreview
      ? false
      : Boolean(rawProps.isCompleted);
  const showPhaseBadge = isThumbPreview ? false : rawProps.showPhaseBadge !== false;
  const showSegmentCounters = isThumbPreview ? false : rawProps.showSegmentCounters !== false;
  const showRing = rawProps.showRing !== false;
  const ringBehavior = rawProps.ringBehavior === "fill" ? "fill" : "countdown";
  const ringThickness = rawProps.ringThickness || "standard";
  const showRingGlow = isThumbPreview ? false : rawProps.showRingGlow !== false;
  const showAmbientGlow = isThumbPreview ? false : rawProps.showAmbientGlow !== false;
  const glowIntensity = rawProps.glowIntensity || "standard";
  const glowSpread = rawProps.glowSpread || "standard";
  const dialSize = rawProps.dialSize || "standard";

  const status = resolveStatusMeta({ isCompleted, isPaused, isBreak });
  const sizing = resolveDialSizing(dialSize, timeLeft, previewMode, previewVariant);
  const formattedTime = isCompleted ? "Done" : formatClockTime(timeLeft);
  const progressRatio = resolveActiveProgressRatio({ elapsed, total, ringBehavior, isCompleted });
  const strokeOffset = CLASSIC_RING_CIRCUMFERENCE * (1 - progressRatio);
  const ringStrokeWidth =
    ringThickness === "thin" ? 2.5 : ringThickness === "bold" ? 6 : 4;
  const { opacityClass, spreadClass } = resolveGlowStyles({ glowIntensity, glowSpread });
  const countersNode = resolveSegmentCountersNode({
    previewMode: isThumbPreview,
    showSegmentCounters,
    isBreak,
    completedFocusSegments: isHeroPreview ? 1 : (rawProps.completedFocusSegments ?? 0),
    totalFocusSegments: isHeroPreview ? 4 : (rawProps.totalFocusSegments ?? 1),
    completedBreakSegments: isHeroPreview ? 0 : (rawProps.completedBreakSegments ?? 0),
    totalBreakSegments: isHeroPreview ? 3 : (rawProps.totalBreakSegments ?? 0),
  });

  const barTransition =
    isRunning && elapsed > 0 && !previewMode
      ? "width 1s linear, background-color 0.3s ease"
      : "background-color 0.3s ease";

  const phasePillNode = showPhaseBadge ? (
    <span
      className={`inline-flex items-center gap-1.5 font-bold uppercase tracking-widest rounded-full mb-1 border ${
        isHeroPreview ? "text-[10px] px-2.5 py-0.5" : "text-[11px] px-3 py-0.5"
      } ${status.toneBg} ${status.toneText} ${status.toneBorder}`}
    >
      {isPaused || isCompleted ? <status.Icon size={11} aria-hidden="true" /> : null}
      {status.label}
    </span>
  ) : null;

  // ── 2. DIGITAL — structured numeric readout with linear progress track ──────
  if (clockTheme === "digital") {
    const parts = getTimeParts(timeLeft);
    return (
      <div
        data-clock-theme="digital"
        data-preview-mode={previewMode ? "true" : "false"}
        data-timer-state={isCompleted ? "completed" : isPaused ? "paused" : isBreak ? "break" : isRunning ? "running" : "idle"}
        className={`relative flex flex-col items-center justify-center ${
          previewMode ? "my-0" : "my-1 sm:my-2"
        }`}
      >
        {showAmbientGlow && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute rounded-2xl motion-safe:transition-all motion-safe:duration-1000 ${spreadClass} ${opacityClass} ${status.toneFill}`}
          />
        )}

        <div
          className={`relative z-10 flex flex-col items-center rounded-xl border border-border/70 bg-secondary/25 ${sizing.digitalFrame}`}
        >
          {/* Corner registration ticks for an architectural digital-clock feel */}
          <span aria-hidden="true" className="absolute top-1.5 left-1.5 h-2 w-2 border-t border-l border-border/80" />
          <span aria-hidden="true" className="absolute top-1.5 right-1.5 h-2 w-2 border-t border-r border-border/80" />
          <span aria-hidden="true" className="absolute bottom-1.5 left-1.5 h-2 w-2 border-b border-l border-border/80" />
          <span aria-hidden="true" className="absolute bottom-1.5 right-1.5 h-2 w-2 border-b border-r border-border/80" />

          {!isThumbPreview && showPhaseBadge && (
            <div className={`flex items-center gap-1.5 mb-2 font-mono text-[10px] font-semibold uppercase tracking-[0.2em] ${status.toneText}`}>
              <span className={`h-1.5 w-1.5 rounded-xs ${status.dotClass}`} aria-hidden="true" />
              <span>{status.label}</span>
            </div>
          )}

          {isCompleted ? (
            <div
              className={`font-mono font-semibold tracking-tight text-success select-none ${sizing.digitalTime}`}
              aria-label={isThumbPreview ? undefined : "Done"}
            >
              Done
            </div>
          ) : (
            <div
              className={`flex items-baseline justify-center font-mono font-semibold tracking-tight tabular-nums ${
                isBreak ? "text-success" : isPaused ? "text-warning" : "text-foreground"
              }`}
              aria-label={isThumbPreview ? undefined : formattedTime}
            >
              {parts.map((part, idx) => (
                <React.Fragment key={part.unit}>
                  {idx > 0 && (
                    <span
                      aria-hidden="true"
                      className={`${isThumbPreview ? "mx-0.5 text-[15px]" : "mx-1 sm:mx-1.5 text-3xl sm:text-4xl"} opacity-45 select-none`}
                    >
                      :
                    </span>
                  )}
                  <div className="flex flex-col items-center">
                    <span className={sizing.digitalTime}>{part.value}</span>
                    {!isThumbPreview && (
                      <span className="mt-1 font-mono text-[9px] font-semibold tracking-[0.2em] text-muted-foreground/80">
                        {part.unit}
                      </span>
                    )}
                  </div>
                </React.Fragment>
              ))}
            </div>
          )}

          {showRing && (
            <div
              className={`w-full overflow-hidden rounded-full bg-border/50 ${
                isThumbPreview ? "mt-2 h-1" : "mt-3 h-1.5"
              }`}
              role={previewMode ? undefined : "progressbar"}
              aria-valuemin={previewMode ? undefined : 0}
              aria-valuemax={previewMode ? undefined : 100}
              aria-valuenow={previewMode ? undefined : Math.round(progressRatio * 100)}
            >
              <div
                className={`h-full rounded-full ${status.toneFill}`}
                style={{
                  width: `${(progressRatio * 100).toFixed(2)}%`,
                  transition: previewMode ? "none" : barTransition,
                }}
              />
            </div>
          )}

          {countersNode}
        </div>
      </div>
    );
  }

  // ── 3. MINIMAL — understated editorial typography & single fine hairline ────
  if (clockTheme === "minimal") {
    return (
      <div
        data-clock-theme="minimal"
        data-preview-mode={previewMode ? "true" : "false"}
        data-timer-state={isCompleted ? "completed" : isPaused ? "paused" : isBreak ? "break" : isRunning ? "running" : "idle"}
        className={`flex flex-col items-center justify-center text-center ${sizing.minimalWrap}`}
      >
        {!isThumbPreview && showPhaseBadge && (
          <div className="flex items-center gap-2 mb-1.5 text-[11px] font-medium uppercase tracking-[0.22em] text-muted-foreground">
            <span className={`h-1.5 w-1.5 rounded-full ${status.dotClass}`} aria-hidden="true" />
            <span className={isPaused || isCompleted || isBreak ? status.toneText : undefined}>
              {status.label}
            </span>
          </div>
        )}

        <div
          className={`font-light tracking-[-0.03em] tabular-nums select-none ${sizing.minimalTime} ${
            isCompleted || isBreak ? "text-success" : isPaused ? "text-muted-foreground" : "text-foreground"
          }`}
        >
          {formattedTime}
        </div>

        {showRing && (
          <div
            className={`w-full overflow-hidden rounded-full bg-border/45 ${
              isThumbPreview ? "mt-2 h-[2px] max-w-[84px]" : "mt-3.5 h-[2px]"
            }`}
            role={previewMode ? undefined : "progressbar"}
            aria-valuemin={previewMode ? undefined : 0}
            aria-valuemax={previewMode ? undefined : 100}
            aria-valuenow={previewMode ? undefined : Math.round(progressRatio * 100)}
          >
            <div
              className={`h-full rounded-full ${status.toneFill}`}
              style={{
                width: `${(progressRatio * 100).toFixed(2)}%`,
                transition: previewMode ? "none" : barTransition,
              }}
            />
          </div>
        )}

        {countersNode}
      </div>
    );
  }

  // ── 4. SEGMENTED — circular 24-tick radial gauge ────────────────────────────
  if (clockTheme === "segmented") {
    const activeCount = Math.round(progressRatio * SEGMENTED_TICK_COUNT);
    const tickLength = ringThickness === "thin" ? 6 : ringThickness === "bold" ? 10 : 8;
    const tickWidth = ringThickness === "thin" ? 2.2 : ringThickness === "bold" ? 4.2 : 3.2;
    const activeTickClass = isCompleted || isBreak ? "stroke-success" : isPaused ? "stroke-warning" : "stroke-primary";

    return (
      <div
        data-clock-theme="segmented"
        data-preview-mode={previewMode ? "true" : "false"}
        data-timer-state={isCompleted ? "completed" : isPaused ? "paused" : isBreak ? "break" : isRunning ? "running" : "idle"}
        className={`relative ${
          showRing ? sizing.segmentedBox : "py-2 px-4"
        } flex items-center justify-center ${isThumbPreview ? "my-0" : "my-1 sm:my-2"}`}
      >
        {showAmbientGlow && (
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute rounded-full motion-safe:transition-all motion-safe:duration-1000 ${
              showRing ? spreadClass : "-inset-4 blur-[64px]"
            } ${opacityClass} ${status.toneFill}`}
          />
        )}

        {showRing && (
          <svg
            className="absolute inset-0 w-full h-full overflow-visible"
            viewBox="0 0 100 100"
            aria-hidden="true"
          >
            {Array.from({ length: SEGMENTED_TICK_COUNT }).map((_, i) => {
              const angle = (i / SEGMENTED_TICK_COUNT) * 360 - 90;
              const isLit = i < activeCount;
              return (
                <line
                  key={i}
                  x1={50 + 46}
                  y1={50}
                  x2={50 + (46 - tickLength)}
                  y2={50}
                  transform={`rotate(${angle} 50 50)`}
                  strokeWidth={tickWidth}
                  strokeLinecap="round"
                  className={isLit ? activeTickClass : "stroke-border/55"}
                  style={{
                    filter:
                      isLit && showRingGlow && !isThumbPreview
                        ? resolveRingDropShadow(true, false, isBreak, isPaused)
                        : undefined,
                    transition: previewMode ? "none" : "stroke 0.25s ease",
                  }}
                />
              );
            })}
          </svg>
        )}

        <div className="relative z-10 flex flex-col items-center justify-center text-center">
          {phasePillNode}
          <div
            className={`font-bold tracking-tight tabular-nums select-none ${sizing.segmentedTime} ${
              isCompleted || isBreak ? "text-success" : isPaused ? "text-warning" : "text-foreground"
            }`}
          >
            {formattedTime}
          </div>
          {countersNode}
        </div>
      </div>
    );
  }

  // ── 1. CLASSIC (default) — circular SVG countdown ring ──────────────────────
  return (
    <div
      data-clock-theme="classic"
      data-preview-mode={previewMode ? "true" : "false"}
      data-timer-state={isCompleted ? "completed" : isPaused ? "paused" : isBreak ? "break" : isRunning ? "running" : "idle"}
      className={`relative ${
        showRing ? sizing.circleBox : "py-2 px-4"
      } flex items-center justify-center ${isThumbPreview ? "my-0" : "my-1 sm:my-2"}`}
    >
      {showAmbientGlow && (
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute rounded-full motion-safe:transition-all motion-safe:duration-1000 ${
            showRing ? spreadClass : "-inset-4 blur-[64px]"
          } ${opacityClass} ${status.toneFill}`}
        />
      )}

      {showRing && (
        <svg
          className="absolute inset-0 w-full h-full transform -rotate-90 overflow-visible"
          viewBox="0 0 100 100"
          aria-hidden={previewMode ? "true" : undefined}
        >
          <circle
            cx="50"
            cy="50"
            r={RADIUS}
            className="stroke-border/60"
            strokeWidth={ringStrokeWidth}
            fill="none"
          />

          <circle
            cx="50"
            cy="50"
            r={RADIUS}
            className={status.toneStroke}
            strokeWidth={ringStrokeWidth}
            fill="none"
            strokeDasharray={CLASSIC_RING_CIRCUMFERENCE}
            strokeDashoffset={strokeOffset}
            strokeLinecap="round"
            style={{
              filter: resolveRingDropShadow(showRingGlow, isThumbPreview, isBreak, isPaused),
              transition: previewMode
                ? "none"
                : isRunning && elapsed > 0
                  ? "stroke-dashoffset 1s linear, stroke 0.3s ease"
                  : "stroke 0.3s ease",
            }}
          />
        </svg>
      )}

      <div className="relative z-10 flex flex-col items-center justify-center text-center">
        {phasePillNode}
        <div
          className={`font-black tracking-tight tabular-nums select-none ${
            previewMode ? "" : "drop-shadow-sm"
          } ${sizing.classicTime} ${
            isCompleted || isBreak ? "text-success" : isPaused ? "text-warning" : "text-foreground"
          }`}
        >
          {formattedTime}
        </div>
        {countersNode}
      </div>
    </div>
  );
}

/**
 * Pure static clock-face component (zero hooks / zero live timer subscriptions).
 */
export function ClockFace(props) {
  return renderClockFace(props);
}

export default ClockFace;
