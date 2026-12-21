import React, { useMemo } from "react";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { getMonthGrid, formatMonthYear, formatDisplayDate } from "../utils/dateUtils.js";
import { Button } from "@/components/ui/button";

const WEEKDAYS = [
  { short: "M", full: "Monday" },
  { short: "T", full: "Tuesday" },
  { short: "W", full: "Wednesday" },
  { short: "T", full: "Thursday" },
  { short: "F", full: "Friday" },
  { short: "S", full: "Saturday" },
  { short: "S", full: "Sunday" },
];

/**
 * Compact monthly calendar — a date NAVIGATOR, not a data viz.
 *
 * Each cell shows:
 *   - the day number
 *   - semantic state-based tint + border + distinct indicator shape (Done, Partial, Missed)
 *
 * Selected day: solid primary fill.
 * Today (unselected): primary ring.
 * Adjacent-month days remain interactive and keyboard-accessible.
 */
export const MonthlyCalendar = React.memo(function MonthlyCalendar({
  year,
  month,
  selectedDate,
  todayDate,
  statsMap,
  isLoading,
  onSelectDate,
  onNavigateMonth,
  onGoToToday,
}) {
  const gridCells = useMemo(() => getMonthGrid(year, month), [year, month]);

  return (
    <div className="rounded-2xl border border-border/60 bg-card shadow-xs overflow-hidden">
      {/* Month navigation row */}
      <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border/50 bg-muted/15">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-sm font-bold tracking-tight text-foreground truncate">
            {formatMonthYear(year, month)}
          </span>
          {isLoading && (
            <Loader2
              className="w-3.5 h-3.5 motion-safe:animate-spin text-primary shrink-0"
              aria-hidden="true"
            />
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={onGoToToday}
            className="text-[11px] font-medium text-muted-foreground hover:text-foreground h-7 px-2.5 rounded-lg border-border/60"
          >
            Today
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => onNavigateMonth(-1)}
            aria-label="Previous month"
            className="size-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60"
          >
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => onNavigateMonth(1)}
            aria-label="Next month"
            className="size-7 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/60"
          >
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
      </div>

      {/* Grid */}
      <div className="p-3">
        {/* Weekday labels */}
        <div className="grid grid-cols-7 mb-2 text-center">
          {WEEKDAYS.map((weekday, i) => (
            <div
              key={i}
              aria-label={weekday.full}
              className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60 py-0.5 select-none"
            >
              {weekday.short}
            </div>
          ))}
        </div>

        {/* Day cells */}
        <div className="grid grid-cols-7 gap-1">
          {gridCells.map((dayObj) => {
            const { day, isCurrentMonth, productDate } = dayObj;
            const stats = statsMap?.get(productDate);
            const rawState = stats?.state ?? "neutral";
            const state =
              rawState === "green" || rawState === "successful"
                ? "successful"
                : rawState === "yellow" || rawState === "partial"
                ? "partial"
                : rawState === "red" || rawState === "failed"
                ? "failed"
                : "neutral";

            const tasksOnlyPlanned = stats?.tasksPlanned ?? null;
            const commitmentsPlanned =
              tasksOnlyPlanned ?? stats?.commitmentsPlanned ?? stats?.totalPlanned ?? 0;
            const tasksCompleted =
              stats?.tasksCompleted ?? stats?.commitmentsCompleted ?? 0;
            const sessions =
              stats?.sessionCount ?? stats?.sessions ?? stats?.totalSessions ?? 0;
            const focusMinutes = stats?.focusMinutes ?? stats?.totalFocusMinutes ?? 0;
            const hasData =
              state !== "neutral" || commitmentsPlanned > 0 || sessions > 0 || focusMinutes > 0;

            const isSelected = selectedDate === productDate;
            const isToday = todayDate === productDate;

            const stateLabel =
              state === "successful"
                ? "Done"
                : state === "partial"
                ? "Partial"
                : state === "failed"
                ? "Missed"
                : null;

            const stateBg = {
              successful:
                "bg-success/10 border border-success/30 text-foreground hover:bg-success/15",
              partial:
                "bg-warning/10 border border-dashed border-warning/40 text-foreground hover:bg-warning/15",
              failed:
                "bg-destructive/10 border border-dotted border-destructive/40 text-foreground hover:bg-destructive/15",
              neutral:
                "text-foreground/80 border border-transparent hover:bg-muted/50",
            }[state] ?? "text-foreground/80 border border-transparent hover:bg-muted/50";

            const displayDate = formatDisplayDate(productDate) || productDate;
            const labelParts = [displayDate];
            if (isToday) labelParts.push("Today");
            if (!isCurrentMonth) labelParts.push("Adjacent month");
            if (stateLabel) labelParts.push(stateLabel);
            if (commitmentsPlanned > 0) {
              labelParts.push(
                tasksOnlyPlanned !== null
                  ? `${tasksCompleted}/${tasksOnlyPlanned} tasks`
                  : `${tasksCompleted}/${commitmentsPlanned} commitments`
              );
            }
            if (sessions > 0) {
              labelParts.push(`${sessions} ${sessions === 1 ? "session" : "sessions"}`);
            }
            if (focusMinutes > 0) labelParts.push(`${focusMinutes}m focused`);

            const accessibleLabel = labelParts.join(", ");

            const indicatorShapeClass =
              state === "successful"
                ? "w-1.5 h-1.5 rounded-full"
                : state === "partial"
                ? "w-2 h-1 rounded-full"
                : state === "failed"
                ? "w-1.5 h-1.5 rotate-45 rounded-[1px]"
                : "w-1 h-1 rounded-full";

            const indicatorColorClass = isSelected
              ? "bg-primary-foreground"
              : state === "successful"
              ? "bg-success"
              : state === "partial"
              ? "bg-warning"
              : state === "failed"
              ? "bg-destructive"
              : "bg-muted-foreground/50";

            return (
              <button
                key={productDate}
                type="button"
                data-testid={`day-cell-${productDate}`}
                data-state={state}
                data-adjacent-month={!isCurrentMonth ? "true" : undefined}
                aria-label={accessibleLabel}
                aria-pressed={isSelected}
                aria-current={isToday ? "date" : undefined}
                title={labelParts.join(" · ")}
                onClick={() => onSelectDate(productDate)}
                className={[
                  "group relative aspect-square w-full rounded-xl flex flex-col items-center justify-center text-xs font-medium motion-safe:transition-all motion-safe:duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background select-none cursor-pointer",
                  isSelected
                    ? "bg-primary text-primary-foreground font-bold shadow-md ring-2 ring-primary/30 motion-safe:scale-[1.05] z-10"
                    : !isCurrentMonth
                    ? isToday
                      ? `${hasData ? `${stateBg} opacity-80 hover:opacity-100` : "border border-transparent hover:bg-primary/10"} ring-1.5 ring-primary/70 text-primary/80`
                      : hasData
                      ? `${stateBg} opacity-65 hover:opacity-100`
                      : "text-muted-foreground/55 border border-transparent hover:bg-muted/40 hover:text-foreground"
                    : isToday
                    ? `${hasData ? stateBg : "border border-transparent hover:bg-primary/10"} ring-1.5 ring-primary font-bold text-primary`
                    : hasData
                    ? `${stateBg}`
                    : "text-muted-foreground/80 border border-transparent hover:bg-muted/40 hover:text-foreground",
                ].join(" ")}
              >
                <span className="leading-none tabular-nums text-[12px]">
                  {day}
                </span>

                {/* Non-color-dependent status indicator */}
                {hasData && (
                  <span
                    aria-hidden="true"
                    className={[
                      "mt-1 shrink-0 motion-safe:transition-transform motion-safe:group-hover:scale-125",
                      indicatorShapeClass,
                      indicatorColorClass,
                      !isCurrentMonth && !isSelected ? "opacity-75" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Legend with distinct shape + semantic color + text labels */}
        <div className="flex flex-wrap items-center justify-center gap-4 mt-3 pt-2.5 border-t border-border/40 text-[11px] text-muted-foreground font-medium">
          <div className="flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-success shrink-0" aria-hidden="true" />
            <span>Done</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-1 rounded-full bg-warning shrink-0" aria-hidden="true" />
            <span>Partial</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rotate-45 rounded-[1px] bg-destructive shrink-0" aria-hidden="true" />
            <span>Missed</span>
          </div>
        </div>
      </div>
    </div>
  );
});
