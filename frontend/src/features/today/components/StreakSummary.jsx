import { Flame, AlertCircle, RefreshCw } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import { Button } from "@/components/ui/button.jsx";
import { formatMinutes } from "../hooks/useTodayData.js";

export default function StreakSummary({
  streakDays = 0,
  focusMinutes = 0,
  targetMinutes = 25,
  isUnavailable = false,
  refreshError = null,
  onRetry = null,
}) {
  if (isUnavailable) {
    return (
      <Card className="md:col-span-5 lg:col-span-4 border-border bg-card shadow-xs rounded-2xl">
        <CardContent className="p-5 sm:p-6 flex flex-col justify-between h-full gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Streak
            </span>
            <span className="text-xs font-medium text-warning">Unavailable</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <AlertCircle className="w-4 h-4 text-warning shrink-0" />
              <span>Could not load streak right now.</span>
            </div>
            {onRetry && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetry}
                className="h-7 px-2.5 text-xs rounded-lg gap-1 shrink-0"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="md:col-span-5 lg:col-span-4 border-border bg-card shadow-xs rounded-2xl">
      <CardContent className="p-5 sm:p-6 flex flex-col justify-between h-full space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Streak
          </span>
          <Badge
            variant="secondary"
            className="text-[11px] font-medium px-2 py-0.5 rounded-md tabular-nums"
          >
            {focusMinutes >= targetMinutes
              ? "Streak earned"
              : `${formatMinutes(Math.max(0, targetMinutes - focusMinutes))} left`}
          </Badge>
        </div>

        <div className="flex items-baseline gap-3">
          <div className="flex items-center gap-2">
            <Flame className="w-6 h-6 text-warning fill-warning/20 shrink-0" />
            <span className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground tabular-nums">
              {streakDays} {streakDays === 1 ? "day" : "days"}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground font-medium tabular-nums">
          <span>
            {focusMinutes >= targetMinutes
              ? "Today's streak target completed"
              : `${formatMinutes(focusMinutes)} focused today`}
          </span>
          {refreshError && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="text-warning hover:underline shrink-0 cursor-pointer"
            >
              Retry
            </button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
