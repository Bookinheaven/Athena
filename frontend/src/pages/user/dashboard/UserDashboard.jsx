import { useState, useCallback } from "react";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import {
  useTodayData,
  TodayHeader,
  DailyProgress,
  StreakSummary,
  NextAction,
  TodayRoutines,
  TodayWork,
  DayAtAGlance,
  TodaySkeleton,
  TodayError,
  DailyCloseoutModal,
} from "../../../features/today";
import { TaskHierarchyConfirmDialog } from "../../../features/planner";

const UserDashboard = () => {
  const {
    isLoading,
    isRefreshing,
    isError,
    error,
    refreshError,
    partialErrors,
    refetch,
    header,
    tasks,
    routines,
    progress,
    streak,
    insight,
    insightStatus,
    hierarchyConfirmPrompt,
    isHierarchyConfirmSubmitting,
    actions,
  } = useTodayData();

  const [isAddingTask, setIsAddingTask] = useState(false);
  const [quickAddFocusNonce, setQuickAddFocusNonce] = useState(0);
  const [isCloseoutOpen, setIsCloseoutOpen] = useState(false);

  const openAndFocusQuickAdd = useCallback(() => {
    setIsAddingTask(true);
    setQuickAddFocusNonce((prev) => prev + 1);
  }, []);

  if (isError) {
    return <TodayError onRetry={refetch} message={error} />;
  }

  // Routines, streak, and insights render dedicated partial-error states inside their own widgets.
  const generalPartialKeys = Object.keys(partialErrors).filter(
    (k) => k !== "routines" && k !== "tasks" && k !== "streak" && k !== "insights"
  );
  const showDashboardNotice =
    !isLoading && (Boolean(refreshError) || generalPartialKeys.length > 0);

  const activeRoutineOccurrences = routines.occurrences.filter(
    (o) => o.status !== "archived" && o.routineStatus !== "archived"
  );
  const completedRoutinesCount = activeRoutineOccurrences.filter(
    (o) => o.status === "completed"
  ).length;

  return (
    <div className="flex-1 bg-background text-foreground">
      <div className="w-full max-w-[1440px] mx-auto px-5 sm:px-7 md:px-10 2xl:px-14 py-6 sm:py-8 lg:py-10 space-y-8 pb-24">
        {isLoading ? (
          <TodaySkeleton />
        ) : (
          <div className="space-y-8">
            {/* 1. Header with balanced secondary actions */}
            <TodayHeader
              greeting={header.greeting}
              currentDate={header.currentDate}
              onNewTask={openAndFocusQuickAdd}
              onOpenCloseout={() => setIsCloseoutOpen(true)}
            />

            {showDashboardNotice && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-warning/30 bg-warning/10 text-xs text-foreground"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-warning shrink-0" />
                  <span>
                    {refreshError
                      ? "Couldn't refresh Today's tasks — showing previously loaded data."
                      : `Some dashboard data couldn't load (${generalPartialKeys.join(", ")}).`}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={refetch}
                  disabled={isRefreshing}
                  className="h-7 px-2.5 text-xs rounded-lg gap-1 shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${isRefreshing ? "animate-spin" : ""}`} />
                  Retry
                </Button>
              </div>
            )}

            {/* 2. Daily Overview (Progress & Streak) */}
            <section className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <DailyProgress
                focusMinutes={progress.focusMinutes}
                targetMinutes={progress.targetMinutes}
                progressPercent={progress.progressPercent}
                remainingMinutes={progress.remainingMinutes}
                adaptiveTarget={progress.adaptiveTarget}
                adaptiveTargetEnabled={progress.adaptiveTargetEnabled}
                isUnavailable={progress.isUnavailable}
                refreshError={progress.refreshError}
                onApplyTarget={actions.handleApplyTarget}
                onDismissTarget={actions.handleDismissTarget}
                onPresentTarget={actions.handlePresentTarget}
                onRetry={refetch}
              />
              <StreakSummary
                streakDays={streak.streakDays}
                focusMinutes={streak.focusMinutes}
                targetMinutes={streak.targetMinutes}
                isUnavailable={streak.isUnavailable}
                refreshError={streak.refreshError}
                onRetry={refetch}
              />
            </section>

            {/* 3. Next Action */}
            <NextAction
              nextTask={tasks.nextTask}
              todayTasks={tasks.today}
              allTasks={tasks.all}
              completedTasks={tasks.completed}
              goals={tasks.goals}
              onStartFocus={actions.handleStartFocus}
              onToggleStatus={actions.handleToggleTaskStatus}
              onOpenQuickAdd={openAndFocusQuickAdd}
            />

            {/* 4. Today's Routines, Today's Work & Day at a Glance */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 xl:gap-8 items-start">
              <div className="lg:col-span-7 xl:col-span-8 space-y-6 min-w-0">
                <TodayRoutines
                  occurrences={routines.occurrences}
                  isLoading={routines.isLoading}
                  isError={routines.isError}
                  refreshError={routines.refreshError}
                  onCompleteStep={actions.handleCompleteRoutineStep}
                  onSkipOccurrence={actions.handleSkipRoutineOccurrence}
                  onUnskipOccurrence={actions.handleUnskipRoutineOccurrence}
                  onStartFocusStep={actions.handleStartRoutineStepFocus}
                  onRetry={actions.handleRefetchRoutines}
                />

                <TodayWork
                  tasks={tasks.today}
                  allTasks={tasks.all}
                  completedTasks={tasks.completed}
                  goals={tasks.goals}
                  onToggleStatus={actions.handleToggleTaskStatus}
                  onStartFocus={actions.handleStartFocus}
                  onUnplanTask={actions.handleUnplanTask}
                  onOpenInPlanner={actions.handleOpenInPlanner}
                  onQuickAddTask={actions.handleQuickAddTask}
                  isAddingTask={isAddingTask}
                  setIsAddingTask={setIsAddingTask}
                  quickAddFocusNonce={quickAddFocusNonce}
                  hasRoutines={activeRoutineOccurrences.length > 0}
                />
              </div>

              <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-8 min-w-0">
                <DayAtAGlance
                  todayTasks={tasks.today}
                  routineOccurrences={activeRoutineOccurrences}
                  completedTasksCount={tasks.completed.length}
                  totalTasksCount={tasks.today.length}
                  completedRoutinesCount={completedRoutinesCount}
                  totalRoutinesCount={activeRoutineOccurrences.length}
                  targetMinutes={progress.targetMinutes}
                  remainingFocusMinutes={progress.remainingMinutes}
                  streakUnavailable={progress.isUnavailable}
                  streakRefreshError={progress.refreshError}
                  insight={insight}
                  insightUnavailable={insightStatus?.isUnavailable}
                  insightRefreshError={insightStatus?.refreshError}
                  routinesUnavailable={routines.isError}
                  onRetry={refetch}
                />
              </div>
            </div>

            {/* 5. Daily Closeout & Rollover Modal */}
            <DailyCloseoutModal
              open={isCloseoutOpen}
              onOpenChange={setIsCloseoutOpen}
              todayTasks={tasks.today}
              completedTasks={tasks.completed}
              progress={progress}
              streak={streak}
              goals={tasks.goals}
            />

            <TaskHierarchyConfirmDialog
              prompt={hierarchyConfirmPrompt}
              isSubmitting={isHierarchyConfirmSubmitting}
              onCancel={actions.dismissHierarchyPrompt}
              onConfirm={actions.confirmHierarchyPrompt}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default UserDashboard;