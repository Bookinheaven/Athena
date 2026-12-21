import React from "react";

export function DayCell({ dayObj, stats, isSelected, isToday, onClick }) {
  const { day, isCurrentMonth, productDate } = dayObj;

  const rawState = stats?.state || "neutral";
  const state =
    rawState === "green"
      ? "successful"
      : rawState === "yellow"
        ? "partial"
        : rawState === "red"
          ? "failed"
          : rawState;

  const plannedCount =
    stats?.tasksPlanned ?? stats?.commitmentsPlanned ?? stats?.totalPlanned ?? 0;
  const tasksCompleted = stats?.tasksCompleted || 0;
  const tasksPartiallyCompleted = stats?.tasksPartiallyCompleted || 0;
  const effectivePlanned =
    stats?.effectivePlanned ??
    (plannedCount - (stats?.tasksRescheduled || 0) - (stats?.tasksCancelled || 0));

  const completedDisplay =
    stats?.commitmentsCompleted ??
    (tasksCompleted + (stats?.routinesCompleted || 0));

  const completionPct =
    effectivePlanned > 0
      ? Math.min(
        100,
        Math.round(
          stats?.completionRate !== undefined
            ? Number(stats.completionRate) * 100
            : ((tasksCompleted + tasksPartiallyCompleted * 0.5) / effectivePlanned) * 100
        )
      )
      : 0;

  const stateStyles = {
    successful: {
      bg: "bg-success/10 border-success/30",
      selectedBg: "bg-success/20",
      bar: "bg-success",
      ring: "ring-success/40",
      text: "text-success",
      label: "Successful",
    },
    partial: {
      bg: "bg-warning/10 border-dashed border-warning/40",
      selectedBg: "bg-warning/20 border-dashed",
      bar: "bg-warning",
      ring: "ring-warning/40",
      text: "text-warning",
      label: "Partial",
    },
    failed: {
      bg: "bg-destructive/10 border-dotted border-destructive/40",
      selectedBg: "bg-destructive/20 border-dotted",
      bar: "bg-destructive",
      ring: "ring-destructive/40",
      text: "text-destructive",
      label: "Missed",
    },
    neutral: {
      bg: "bg-transparent",
      selectedBg: "bg-primary/10",
      bar: "bg-muted-foreground/30",
      ring: "ring-primary/30",
      text: "text-muted-foreground/70",
      label: "Neutral",
    },
  };

  const s = stateStyles[state] || stateStyles.neutral;
  const hasStats = stats && (effectivePlanned > 0 || state !== "neutral");

  return (
    <button
      type="button"
      onClick={() => onClick(productDate)}
      data-testid={`day-cell-${productDate}`}
      data-state={state}
      aria-pressed={Boolean(isSelected)}
      aria-current={isToday ? "date" : undefined}
      aria-label={`${productDate}, ${s.label}${isToday ? ", Today" : ""}`}
      className={[
        "group relative flex flex-col justify-between p-1.5 md:p-2 rounded-xl border text-left motion-safe:transition-all motion-safe:duration-150",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
        "h-[64px] md:h-[72px]",
        !isCurrentMonth ? "opacity-45" : "",
        isSelected
          ? `${s.selectedBg} border-primary/60 ring-1 ring-primary/40 shadow-md`
          : hasStats
            ? `${s.bg} hover:border-border/70 hover:shadow-sm`
            : "bg-transparent border-border/20 hover:bg-muted/20 hover:border-border/40",
        isToday && !isSelected
          ? "ring-2 ring-primary/50 border-primary/40"
          : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Day number */}
      <span
        className={[
          "text-[11px] md:text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center leading-none tabular-nums",
          isToday
            ? "bg-primary text-primary-foreground"
            : isSelected
              ? `${s.text} font-black`
              : isCurrentMonth
                ? "text-foreground/90"
                : "text-muted-foreground/60",
        ].join(" ")}
      >
        {day}
      </span>

      {/* Bottom section */}
      <div className="w-full space-y-[3px]">
        {hasStats ? (
          <>
            {/* Thin progress bar */}
            <div className="w-full h-[3px] rounded-full bg-muted/40 overflow-hidden">
              <div
                className={`h-full rounded-full motion-safe:transition-all ${s.bar}`}
                style={{ width: `${completionPct}%` }}
              />
            </div>
            {/* Count text */}
            <span className={`text-[9px] font-semibold leading-none ${s.text}`}>
              {`${completedDisplay}/${effectivePlanned}`}
            </span>
          </>
        ) : stats?.totalFocusMinutes > 0 ? (
          <span className="text-[9px] text-muted-foreground/50 font-mono leading-none">
            {`${stats.totalFocusMinutes}m`}
          </span>
        ) : (
          <span className="text-[9px] text-muted-foreground/20 leading-none select-none">
            ·
          </span>
        )}
      </div>
    </button>
  );
}
