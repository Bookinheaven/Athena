import { useState } from "react";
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
  QuickContext,
  TodayInsight,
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
    hierarchyConfirmPrompt,
    isHierarchyConfirmSubmitting,
    actions,
  } = useTodayData();

  const [isAddingTask, setIsAddingTask] = useState(false);
  const [isCloseoutOpen, setIsCloseoutOpen] = useState(false);

  if (isError) {
    return <TodayError onRetry={refetch} message={error} />;
  }

  const nonRoutinePartialKeys = Object.keys(partialErrors).filter(
    (k) => k !== "routines" && k !== "tasks"
  );
  const showDashboardNotice =
    !isLoading && (Boolean(refreshError) || nonRoutinePartialKeys.length > 0);

  return (
    <div className="flex-1 bg-background text-foreground">
      <div className="max-w-6xl mx-auto px-6 sm:px-8 md:px-10 py-8 lg:py-10 space-y-8 pb-24">
        {isLoading ? (
          <TodaySkeleton />
        ) : (
          <div className="space-y-8 animate-in fade-in-50 duration-200 transition-all">
            {/* 1. Header */}
            <TodayHeader
              greeting={header.greeting}
              currentDate={header.currentDate}
            />

            {showDashboardNotice && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-foreground"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>
                    {refreshError
                      ? "Couldn't refresh Today's tasks — showing previously loaded data."
                      : `Some dashboard data couldn't load (${nonRoutinePartialKeys.join(", ")}).`}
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
                onApplyTarget={actions.handleApplyTarget}
                onDismissTarget={actions.handleDismissTarget}
                onPresentTarget={actions.handlePresentTarget}
              />
              <StreakSummary
                streakDays={streak.streakDays}
                focusMinutes={streak.focusMinutes}
                targetMinutes={streak.targetMinutes}
              />
            </section>

            {/* 3. Next Action */}
            <NextAction
              nextTask={tasks.nextTask}
              todayTasks={tasks.today}
              completedTasks={tasks.completed}
              goals={tasks.goals}
              onStartFocus={actions.handleStartFocus}
              onOpenQuickAdd={() => setIsAddingTask(true)}
            />

            {/* 4. Today's Routines, Today's Work & Quick Context */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              <div className="lg:col-span-7 xl:col-span-8 space-y-6">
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
                  onQuickAddTask={actions.handleQuickAddTask}
                  isAddingTask={isAddingTask}
                  setIsAddingTask={setIsAddingTask}
                  onOpenCloseout={() => setIsCloseoutOpen(true)}
                />
              </div>

              <div className="lg:col-span-5 xl:col-span-4 space-y-6 lg:sticky lg:top-8">
                <QuickContext
                  targetMinutes={progress.targetMinutes}
                  focusMinutes={progress.focusMinutes}
                  remainingMinutes={progress.remainingMinutes}
                  completedTasksCount={tasks.completed.length}
                  totalTasksCount={tasks.today.length}
                  completedRoutinesCount={
                    routines.occurrences.filter((o) => o.status === "completed").length
                  }
                  totalRoutinesCount={
                    routines.occurrences.filter(
                      (o) => o.status !== "archived" && o.routineStatus !== "archived"
                    ).length
                  }
                />

                <TodayInsight insight={insight} />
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