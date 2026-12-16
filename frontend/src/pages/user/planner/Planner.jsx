import { useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@contexts/AuthContext";
import { getPreferredFocusDurationSeconds } from "../../../features/focus/hooks/useFocusSettings.js";
import { usePlannerStore } from "../../../stores/plannerStore.js";
import {
  usePlannerData,
  PlannerHeader,
  TodayPlanView,
  TimelineView,
  TasksView,
  GoalsView,
  NotesView,
  RoutinesView,
  TaskModal,
  TaskBreakdownModal,
  TaskHierarchyConfirmDialog,
  GoalModal,
  NoteModal,
  DurationModal,
} from "../../../features/planner";
import { AlertCircle, ArrowRight, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Skeleton } from "@/components/ui/skeleton.jsx";
import { APP_CONFIG } from "@/config/branding";

export default function Planner() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const dateParam = searchParams.get("date");
  const tabParam = searchParams.get("tab");

  const activeTab = usePlannerStore((state) => state.activeTab);
  const setActiveTab = usePlannerStore((state) => state.setActiveTab);
  const selectedTaskId = usePlannerStore((state) => state.selectedTaskId);
  const setSelectedTaskId = usePlannerStore((state) => state.setSelectedTaskId);
  const selectedGoalId = usePlannerStore((state) => state.selectedGoalId);
  const setSelectedGoalId = usePlannerStore((state) => state.setSelectedGoalId);
  const selectedNoteId = usePlannerStore((state) => state.selectedNoteId);
  const setSelectedNoteId = usePlannerStore((state) => state.setSelectedNoteId);
  const setSelectedDate = usePlannerStore((state) => state.setSelectedDate);

  useEffect(() => {
    if (dateParam) {
      setSelectedDate(dateParam);
      setActiveTab(tabParam || "timeline");
    } else if (tabParam) {
      setActiveTab(tabParam);
    }
  }, [dateParam, tabParam, setSelectedDate, setActiveTab]);

  const {
    isLoading,
    isRefreshing,
    isError,
    error,
    refreshError,
    partialErrors,
    hasPartialErrors,
    refetch,
    activeSession,
    tasks,
    todayTasks,
    activeTasks,
    goals,
    notes,
    routinesCount,
    modals,
    actions,
  } = usePlannerData();

  if (isError) {
    return (
      <div className="flex-1 flex items-center justify-center min-h-[70vh] bg-background">
        <div className="text-center space-y-4 max-w-sm p-6">
          <div className="w-12 h-12 rounded-2xl bg-destructive/10 text-destructive flex items-center justify-center mx-auto">
            <AlertCircle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-foreground">
              Couldn't load planner
            </h2>
            <p className="text-sm text-muted-foreground">
              {error || `An error occurred while connecting to ${APP_CONFIG.shortName} services.`}
            </p>
          </div>
          <Button
            onClick={refetch}
            variant="outline"
            className="rounded-xl font-medium"
          >
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const partialKeys = Object.keys(partialErrors).filter(
    (k) => k !== "tasks" && k !== "activeSession"
  );
  const showPlannerNotice =
    !isLoading && (Boolean(refreshError) || (hasPartialErrors && partialKeys.length > 0));

  return (
    <div className="flex-1 bg-background text-foreground">
      <div className="max-w-6xl mx-auto px-6 sm:px-8 md:px-10 py-8 lg:py-10 space-y-8 pb-24">
        {/* Active Session Alert Banner */}
        {activeSession && (
          <div className="flex items-center justify-between p-4 bg-primary/10 border border-primary/20 rounded-2xl">
            <div className="flex items-center gap-3">
              <span className="relative flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary"></span>
              </span>
              <div>
                <p className="text-sm font-semibold text-foreground">
                  Focus Session in Progress: {activeSession.title}
                </p>
                <p className="text-xs text-muted-foreground">
                  An active session is currently running.
                </p>
              </div>
            </div>
            <Button
              size="sm"
              onClick={() => navigate("/focus-page", { state: { resume: true } })}
              className="gap-1.5 rounded-xl font-semibold text-xs shadow-xs"
            >
              Resume Session <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}

        {/* 1. Header with View Tabs */}
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-9 w-48 rounded-xl" />
            <Skeleton className="h-10 w-96 rounded-xl" />
          </div>
        ) : (
          <>
            <PlannerHeader
              activeTab={activeTab}
              onTabChange={setActiveTab}
              todayCount={todayTasks.length}
              tasksCount={activeTasks.length}
              routinesCount={routinesCount}
              goalsCount={goals.length}
              notesCount={notes.length}
              onOpenCreateTask={() =>
                actions.openCreateTask(null, activeTab === "today")
              }
              onOpenCreateGoal={actions.openCreateGoal}
            />
            {showPlannerNotice && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-xs text-foreground"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-amber-500 shrink-0" />
                  <span>
                    {refreshError
                      ? "Couldn't refresh planner data — showing previously loaded items."
                      : `Some planner sections couldn't load (${partialKeys.join(", ")}).`}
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
          </>
        )}

        {/* 2. Active Tab Content */}
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-14 w-full rounded-xl" />
            <Skeleton className="h-14 w-full rounded-xl" />
            <Skeleton className="h-14 w-full rounded-xl" />
          </div>
        ) : (
          <div key={activeTab} className="animate-in fade-in-50 duration-200 transition-all">
            {activeTab === "today" && (
              <TodayPlanView
                tasks={tasks}
                goals={goals}
                onToggleStatus={actions.toggleTaskStatus}
                onStartFocus={actions.startFocus}
                onAddToToday={actions.addToToday}
                onRemoveFromToday={actions.removeFromToday}
                onEditTask={actions.openEditTask}
                onDeleteTask={actions.deleteTask}
                onOpenCreateTask={() => actions.openCreateTask(null, true)}
              />
            )}

            {activeTab === "timeline" && (
              <TimelineView
                tasks={tasks}
                goals={goals}
                onOpenCreateTask={() => actions.openCreateTask(null, false)}
              />
            )}

            {activeTab === "tasks" && (
              <TasksView
                tasks={tasks}
                goals={goals}
                selectedTaskId={selectedTaskId}
                onSelectTask={setSelectedTaskId}
                onToggleStatus={actions.toggleTaskStatus}
                onStartFocus={actions.startFocus}
                onAddToToday={actions.addToToday}
                onRemoveFromToday={actions.removeFromToday}
                onEditTask={actions.openEditTask}
                onDeleteTask={actions.deleteTask}
                onCancelTask={actions.cancelTask}
                onCreateSubtask={actions.createSubtask}
                onOpenBreakdown={actions.openBreakdownModal}
                onReparentTask={actions.requestReparent}
                onOpenCreateTask={() => actions.openCreateTask(null, false)}
                onBatchUpdateTasks={actions.batchUpdateTasks}
              />
            )}

            {activeTab === "goals" && (
              <GoalsView
                goals={goals}
                tasks={tasks}
                selectedGoalId={selectedGoalId}
                onSelectGoal={setSelectedGoalId}
                onToggleTaskStatus={actions.toggleTaskStatus}
                onStartFocus={actions.startFocus}
                onEditGoal={actions.openEditGoal}
                onDeleteGoal={actions.deleteGoal}
                onOpenCreateGoal={actions.openCreateGoal}
                onOpenCreateTaskForGoal={(goalId) =>
                  actions.openCreateTask(goalId, false)
                }
              />
            )}

            {activeTab === "routines" && (
              <RoutinesView goals={goals} />
            )}

            {activeTab === "notes" && (
              <NotesView
                notes={notes}
                goals={goals}
                tasks={tasks}
                selectedNoteId={selectedNoteId}
                onSelectNote={setSelectedNoteId}
                onCreateNote={actions.saveNote}
                onUpdateNote={actions.saveNote}
                onDeleteNote={actions.deleteNote}
                onOpenCreateNote={actions.openCreateNote}
              />
            )}
          </div>
        )}
      </div>

      {/* Modals */}
      <TaskModal
        open={modals.taskModalOpen}
        onOpenChange={modals.setTaskModalOpen}
        task={modals.editingTask}
        goals={goals}
        defaultGoalId={modals.taskDefaultGoalId}
        defaultPlannedToday={modals.taskDefaultPlannedToday}
        onSave={actions.saveTask}
      />

      <GoalModal
        open={modals.goalModalOpen}
        onOpenChange={modals.setGoalModalOpen}
        goal={modals.editingGoal}
        onSave={actions.saveGoal}
      />

      <NoteModal
        open={modals.noteModalOpen}
        onOpenChange={modals.setNoteModalOpen}
        note={modals.editingNote}
        goals={goals}
        tasks={tasks}
        onSave={actions.saveNote}
      />

      <DurationModal
        open={modals.durationModalOpen}
        onOpenChange={modals.setDurationModalOpen}
        tasksToStart={modals.tasksToStart}
        defaultDurationMinutes={Math.round(
          getPreferredFocusDurationSeconds(user?.id, user) / 60
        )}
        onConfirmStart={actions.confirmStartFocus}
      />

      <TaskBreakdownModal
        open={modals.breakdownModalOpen}
        onOpenChange={modals.setBreakdownModalOpen}
        task={modals.breakdownTask}
        frictionContext={modals.breakdownFrictionContext}
        onSuccess={actions.handleBreakdownSuccess}
      />

      <TaskHierarchyConfirmDialog
        prompt={modals.hierarchyConfirmPrompt}
        isSubmitting={modals.isHierarchyConfirmSubmitting}
        onCancel={actions.dismissHierarchyPrompt}
        onConfirm={actions.confirmHierarchyPrompt}
      />
    </div>
  );
}
