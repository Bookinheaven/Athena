import React, { useState, useMemo, useCallback } from "react";
import { HistoryHeader } from "./components/HistoryHeader.jsx";
import { MonthlyCalendar } from "./components/MonthlyCalendar.jsx";
import { SelectedDaySummary } from "./components/SelectedDaySummary.jsx";
import { TaskOccurrenceList } from "./components/TaskOccurrenceList.jsx";
import { RoutineOccurrenceList } from "./components/RoutineOccurrenceList.jsx";
import { SessionHistoryList } from "./components/SessionHistoryList.jsx";
import { HistoryFilters, getOutcomeFilterLabel } from "./components/HistoryFilters.jsx";
import { useMonthlyHistory, useDayHistory } from "./hooks/index.js";
import { EmptyState } from "./components/EmptyState.jsx";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  getTodayProductDate,
  formatProductDate,
  parseProductDate,
  navigateMonth,
} from "./utils/dateUtils.js";
import {
  AlertTriangle,
  RotateCcw,
  Zap,
  Target,
  Repeat,
  Clock,
  CheckCircle2,
  Calendar,
} from "lucide-react";

export function resolveSelectedDateForMonthChange({
  currentYear,
  currentMonth,
  delta,
  todayDate,
}) {
  const { year, month } = navigateMonth(currentYear, currentMonth, delta);
  const parsedToday = parseProductDate(todayDate);
  const nextSelectedDate =
    year === parsedToday.year && month === parsedToday.month
      ? todayDate
      : formatProductDate(year, month, 1);
  return { year, month, selectedDate: nextSelectedDate };
}

/**
 * Computes monthly overview KPIs strictly from authoritative monthly statsMap
 * so metrics never shift when changing selected date, paginating, or filtering day sessions.
 */
export function computeMonthOverview(statsMap) {
  let totalFocusMins = 0;
  let totalCompletedTasks = 0;
  let totalSessions = 0;
  let activeDaysCount = 0;

  if (statsMap && typeof statsMap.entries === "function") {
    for (const [, stat] of statsMap.entries()) {
      if (!stat) continue;
      const focus = Number(stat.focusMinutes ?? stat.totalFocusMinutes ?? 0);
      const completed = Number(stat.tasksCompleted ?? 0);
      const sess = Number(stat.sessions ?? stat.sessionCount ?? stat.totalSessions ?? 0);

      totalFocusMins += focus;
      totalCompletedTasks += completed;
      totalSessions += sess;
      if (focus > 0 || completed > 0 || sess > 0) {
        activeDaysCount++;
      }
    }
  }

  const hours = Math.floor(totalFocusMins / 60);
  const mins = totalFocusMins % 60;
  const focusStr = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;

  return {
    focusStr,
    totalCompletedTasks,
    totalSessions,
    activeDaysCount,
  };
}

// ─── Main HistoryView ─────────────────────────────────────────────────────────
export function HistoryView() {
  const todayDate = useMemo(() => getTodayProductDate(), []);
  const { year: initYear, month: initMonth } = useMemo(
    () => parseProductDate(todayDate),
    [todayDate]
  );

  const [currentYear, setCurrentYear] = useState(initYear);
  const [currentMonth, setCurrentMonth] = useState(initMonth);
  const [selectedDate, setSelectedDate] = useState(todayDate);
  const [sessionPage, setSessionPage] = useState(1);
  const [sessionFilters, setSessionFilters] = useState({
    completionType: "all",
  });

  const {
    statsMap,
    hasLoaded: hasLoadedMonthly,
    isLoading: isLoadingMonthly,
    isRefreshing: isRefreshingMonthly,
    isError: isMonthlyError,
    error: monthlyError,
    refreshError: monthlyRefreshError,
    refetch: refetchMonthly,
  } = useMonthlyHistory(currentYear, currentMonth);

  const {
    occurrences,
    routineOccurrences,
    sessions,
    pagination,
    isLoadingOccurrences,
    isLoadingRoutines,
    isLoadingSessions,
    isRefreshingOccurrences,
    isRefreshingRoutines,
    isRefreshingSessions,
    errorOccurrences,
    errorRoutines,
    errorSessions,
    occurrencesRefreshError,
    routinesRefreshError,
    sessionsRefreshError,
    isOccurrencesError,
    isRoutinesError,
    isSessionsError,
    refetchOccurrences,
    refetchRoutines,
    refetchSessions,
    refetchAll: refetchDay,
  } = useDayHistory(selectedDate, sessionPage, sessionFilters);

  const handleNavigateMonth = useCallback(
    (delta) => {
      const next = resolveSelectedDateForMonthChange({
        currentYear,
        currentMonth,
        delta,
        todayDate,
      });
      setCurrentYear(next.year);
      setCurrentMonth(next.month);
      setSelectedDate(next.selectedDate);
      setSessionPage(1);
    },
    [currentYear, currentMonth, todayDate]
  );

  const handleGoToToday = useCallback(() => {
    const { year, month } = parseProductDate(todayDate);
    setCurrentYear(year);
    setCurrentMonth(month);
    setSelectedDate(todayDate);
    setSessionPage(1);
  }, [todayDate]);

  // Changing day resets the session page and syncs calendar month when picking adjacent-month cells.
  const handleSelectDate = useCallback(
    (date) => {
      setSelectedDate(date);
      setSessionPage(1);
      if (date) {
        const parsed = parseProductDate(date);
        if (parsed.year !== currentYear || parsed.month !== currentMonth) {
          setCurrentYear(parsed.year);
          setCurrentMonth(parsed.month);
        }
      }
    },
    [currentYear, currentMonth]
  );

  const handleResetFilters = useCallback(() => {
    setSessionFilters({ completionType: "all" });
    setSessionPage(1);
  }, []);

  const handleCompletionTypeChange = useCallback((val) => {
    setSessionFilters((p) => ({
      ...p,
      completionType: val,
    }));
    setSessionPage(1);
  }, []);

  const handleRefresh = useCallback(() => {
    refetchMonthly();
    refetchDay();
  }, [refetchMonthly, refetchDay]);

  const selectedDayStats = statsMap.get(selectedDate);
  const hasSessions = sessions?.length > 0;
  const sessionTotal = pagination.total ?? sessions.length;
  const hasActiveFilter =
    sessionFilters.completionType !== "all" || Boolean(sessionFilters.taskId);
  const statsSessionCount = Number(
    selectedDayStats?.sessions ?? selectedDayStats?.sessionCount ?? 0
  );
  const isInitialMonthlyLoading =
    isLoadingMonthly && !hasLoadedMonthly && statsMap.size === 0;
  const showMonthlyUnavailable =
    isMonthlyError && !hasLoadedMonthly && statsMap.size === 0;

  const daySummarySessionCount = selectedDayStats
    ? Math.max(statsSessionCount, !hasActiveFilter ? sessionTotal : 0)
    : hasActiveFilter || isSessionsError
    ? null
    : sessionTotal;

  const showSessionFilters =
    hasSessions ||
    hasActiveFilter ||
    statsSessionCount > 0 ||
    isSessionsError ||
    Boolean(sessionsRefreshError);

  const routineCompletedFromList = useMemo(
    () =>
      (routineOccurrences || []).filter(
        (r) => typeof r?.status === "string" && r.status.toLowerCase() === "completed"
      ).length,
    [routineOccurrences]
  );

  const authoritativeDayStats = useMemo(() => {
    if (!selectedDayStats) return null;
    const mergedRoutinesPlanned =
      !isRoutinesError && routineOccurrences.length > 0
        ? Math.max(Number(selectedDayStats.routinesPlanned ?? 0), routineOccurrences.length)
        : selectedDayStats.routinesPlanned;
    const mergedRoutinesCompleted =
      !isRoutinesError && routineCompletedFromList > 0
        ? Math.max(Number(selectedDayStats.routinesCompleted ?? 0), routineCompletedFromList)
        : selectedDayStats.routinesCompleted;
    const authoritativeFocus = Number(
      selectedDayStats.totalFocusMinutes ?? selectedDayStats.focusMinutes ?? 0
    );
    return {
      ...selectedDayStats,
      ...(mergedRoutinesPlanned !== undefined ? { routinesPlanned: mergedRoutinesPlanned } : {}),
      ...(mergedRoutinesCompleted !== undefined
        ? { routinesCompleted: mergedRoutinesCompleted }
        : {}),
      totalFocusMinutes: authoritativeFocus,
      focusUnavailable: false,
    };
  }, [selectedDayStats, isRoutinesError, routineOccurrences.length, routineCompletedFromList]);

  const fallbackDayStats = useMemo(() => {
    if (selectedDayStats) return null;
    const base = {
      ...(!isRoutinesError && routineOccurrences.length > 0
        ? { routinesPlanned: routineOccurrences.length }
        : {}),
      ...(!isRoutinesError && routineCompletedFromList > 0
        ? { routinesCompleted: routineCompletedFromList }
        : {}),
    };

    const isCompleteUnfilteredDaySessions =
      !isLoadingMonthly &&
      !isMonthlyError &&
      !hasActiveFilter &&
      !isSessionsError &&
      !isLoadingSessions &&
      (pagination?.totalPages || 1) <= 1 &&
      !pagination?.hasNextPage;

    if (isCompleteUnfilteredDaySessions) {
      const liveFocusMinutes = (sessions || []).reduce((acc, s) => {
        const mins = s.totalFocusMinutes ?? Math.round((s.duration || 0) / 60);
        return acc + mins;
      }, 0);
      return {
        ...base,
        totalFocusMinutes: liveFocusMinutes,
        focusUnavailable: false,
      };
    }

    if (isLoadingMonthly) {
      return {
        ...base,
        totalFocusMinutes: null,
        focusUnavailable: false,
        planUnavailable: false,
      };
    }

    return {
      ...base,
      totalFocusMinutes: null,
      focusUnavailable: true,
      planUnavailable: showMonthlyUnavailable,
    };
  }, [
    selectedDayStats,
    isRoutinesError,
    routineOccurrences.length,
    routineCompletedFromList,
    isLoadingMonthly,
    isMonthlyError,
    showMonthlyUnavailable,
    hasActiveFilter,
    isSessionsError,
    isLoadingSessions,
    pagination,
    sessions,
  ]);

  const computedStats = authoritativeDayStats || fallbackDayStats;

  // Monthly Overview aggregate metrics strictly from statsMap (never contaminated by day pagination/filters)
  const monthOverview = useMemo(() => computeMonthOverview(statsMap), [statsMap]);

  const routinesPlannedCount = Math.max(
    Number(selectedDayStats?.routinesPlanned ?? 0),
    routineOccurrences.length
  );
  const routinesCompletedCount = Math.max(
    Number(selectedDayStats?.routinesCompleted ?? 0),
    routineCompletedFromList
  );
  const hasRoutineActivity = routinesPlannedCount > 0 || routinesCompletedCount > 0;
  const hasPlannedWork = occurrences.length > 0 || hasRoutineActivity;
  const isFutureDate = Boolean(selectedDate && todayDate && selectedDate > todayDate);
  const isMonthlyAuthoritative =
    !isLoadingMonthly && !isMonthlyError && hasLoadedMonthly;

  const isDayBaselineEmpty =
    !isLoadingOccurrences &&
    !isLoadingRoutines &&
    !isLoadingSessions &&
    !isOccurrencesError &&
    !isRoutinesError &&
    !isSessionsError &&
    occurrences.length === 0 &&
    routineOccurrences.length === 0 &&
    (!sessions || sessions.length === 0) &&
    !hasActiveFilter;

  const isDayEmpty =
    isDayBaselineEmpty && isMonthlyAuthoritative && !hasRoutineActivity;
  const showDayStatusUnavailable =
    isDayBaselineEmpty && showMonthlyUnavailable;
  const showRoutinesSection =
    isLoadingRoutines ||
    isRoutinesError ||
    Boolean(routinesRefreshError) ||
    routineOccurrences.length > 0;

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Page container */}
      <div className="w-full max-w-[1440px] mx-auto px-5 sm:px-7 md:px-10 2xl:px-14 py-6 space-y-6">

        {/* ── Header ── */}
        <HistoryHeader
          onRefresh={handleRefresh}
          isRefreshing={
            isLoadingMonthly ||
            isRefreshingMonthly ||
            isLoadingOccurrences ||
            isRefreshingOccurrences ||
            isLoadingRoutines ||
            isRefreshingRoutines
          }
        />

        {/* ── Monthly Overview KPI Banner ── */}
        {isInitialMonthlyLoading ? (
          <div data-testid="monthly-kpi-skeleton" className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((i) => (
              <Card key={i} className="py-3 px-3.5 bg-card/60 border-border/60 shadow-xs space-y-2">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-5 w-16" />
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="py-3 px-3.5 bg-card/80 border-border/60 shadow-xs">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-primary" /> Month Focus
              </span>
              <p className="text-base font-bold font-mono tabular-nums text-foreground mt-1">
                {showMonthlyUnavailable ? "—" : monthOverview.focusStr}
              </p>
            </Card>
            <Card className="py-3 px-3.5 bg-card/80 border-border/60 shadow-xs">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-success" /> Tasks Done
              </span>
              <p className="text-base font-bold font-mono tabular-nums text-success mt-1">
                {showMonthlyUnavailable ? "—" : monthOverview.totalCompletedTasks}
              </p>
            </Card>
            <Card className="py-3 px-3.5 bg-card/80 border-border/60 shadow-xs">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-warning" /> Sessions
              </span>
              <p className="text-base font-bold font-mono tabular-nums text-foreground mt-1">
                {showMonthlyUnavailable ? "—" : monthOverview.totalSessions}
              </p>
            </Card>
            <Card className="py-3 px-3.5 bg-card/80 border-border/60 shadow-xs">
              <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-info" /> Active Days
              </span>
              <p className="text-base font-bold font-mono tabular-nums text-info mt-1">
                {showMonthlyUnavailable ? "—" : `${monthOverview.activeDaysCount} days`}
              </p>
            </Card>
          </div>
        )}

        {/* ── Monthly Error / Refresh Warning ── */}
        {showMonthlyUnavailable && (
          <div
            role="alert"
            data-testid="monthly-error-banner"
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-destructive/30 bg-destructive/5 text-xs text-foreground"
          >
            <span className="flex items-center gap-2 text-destructive font-medium">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {monthlyError || "Couldn't load monthly history."}
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={refetchMonthly}
              className="rounded-lg gap-1 shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Retry
            </Button>
          </div>
        )}

        {!showMonthlyUnavailable && monthlyRefreshError && (
          <div
            role="status"
            data-testid="monthly-refresh-error"
            className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 rounded-xl border border-warning/30 bg-warning/10 text-xs text-foreground"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-warning shrink-0" />
              Couldn't refresh monthly summary — showing cached stats ({monthlyRefreshError}).
            </span>
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={refetchMonthly}
              className="rounded-lg gap-1 shrink-0"
            >
              <RotateCcw className="w-3 h-3" />
              Retry
            </Button>
          </div>
        )}

        {/* ── Main: two-column on desktop ── */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(260px,280px)_minmax(0,1fr)] gap-6 lg:gap-10 items-start">

          {/* ── Left: Calendar ── */}
          <div className="min-w-0 lg:sticky lg:top-6">
            <MonthlyCalendar
              year={currentYear}
              month={currentMonth}
              selectedDate={selectedDate}
              todayDate={todayDate}
              statsMap={statsMap}
              isLoading={isLoadingMonthly}
              onSelectDate={handleSelectDate}
              onNavigateMonth={handleNavigateMonth}
              onGoToToday={handleGoToToday}
            />
          </div>

          {/* ── Right: Journal content ── */}
          <div className="space-y-6 min-w-0">

            {/* Day summary */}
            <SelectedDaySummary
              productDate={selectedDate}
              stats={computedStats}
              occurrenceCount={occurrences.length}
              sessionCount={daySummarySessionCount}
            />

            {isDayEmpty ? (
              <EmptyState type={isFutureDate ? "future_unplanned" : "no_plan"} />
            ) : (
              <>
                {showDayStatusUnavailable && (
                  <div
                    role="alert"
                    data-testid="day-status-unavailable"
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-destructive/30 bg-destructive/5 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-semibold text-foreground">
                          Day status unavailable
                        </p>
                        <p className="text-muted-foreground">
                          No planned tasks or sessions were found, but routine commitments could not be verified because monthly history failed to load.
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={refetchMonthly}
                      className="rounded-lg text-xs gap-1.5 shrink-0"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Retry
                    </Button>
                  </div>
                )}

                {/* ── Planned Tasks ── */}
                <section className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                    <Target className="w-3 h-3" />
                    Planned Tasks
                    {occurrences.length > 0 && (
                      <span className="font-normal text-muted-foreground/60">
                        ({occurrences.length})
                      </span>
                    )}
                  </h2>
                  <TaskOccurrenceList
                    occurrences={occurrences}
                    isLoading={isLoadingOccurrences}
                    error={errorOccurrences}
                    refreshError={occurrencesRefreshError}
                    onRetry={refetchOccurrences}
                  />
                </section>

                {/* ── Routine Outcomes ── */}
                {showRoutinesSection && (
                  <section data-testid="routine-outcomes-section" className="space-y-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Repeat className="w-3 h-3" />
                      Routine Outcomes
                      {routineOccurrences.length > 0 && (
                        <span className="font-normal text-muted-foreground/60">
                          ({routineOccurrences.length})
                        </span>
                      )}
                    </h2>
                    <RoutineOccurrenceList
                      routineOccurrences={routineOccurrences}
                      isLoading={isLoadingRoutines}
                      error={errorRoutines}
                      refreshError={routinesRefreshError}
                      onRetry={refetchRoutines}
                    />
                  </section>
                )}

                {/* ── Focus Sessions ── */}
                <section className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                      <Zap className="w-3 h-3" />
                      Focus Sessions
                      {sessionTotal > 0 && (
                        <span className="font-normal text-muted-foreground/60">
                          ({sessionTotal})
                        </span>
                      )}
                    </h2>
                    {showSessionFilters && (
                      <HistoryFilters
                        completionType={sessionFilters.completionType}
                        onCompletionTypeChange={handleCompletionTypeChange}
                        onResetFilters={handleResetFilters}
                      />
                    )}
                  </div>
                  <SessionHistoryList
                    sessions={sessions}
                    pagination={pagination}
                    isLoading={isLoadingSessions}
                    isRefreshing={isRefreshingSessions}
                    error={errorSessions}
                    refreshError={sessionsRefreshError}
                    onRetry={refetchSessions}
                    onPageChange={setSessionPage}
                    hasActiveFilter={hasActiveFilter}
                    activeFilterLabel={getOutcomeFilterLabel(sessionFilters.completionType)}
                    onResetFilters={handleResetFilters}
                    emptyStateType={hasPlannedWork ? "plan_no_sessions" : "default"}
                  />
                </section>
              </>
            )}

          </div>
        </div>
      </div>
    </div>
  );
}
