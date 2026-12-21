import { useEffect, useRef, useCallback, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "@contexts/AuthContext";
import { getPreferredFocusDurationSeconds } from "../../../features/focus/hooks/useFocusSettings.js";
import { usePlannerStore } from "../../../stores/plannerStore.js";
import { getTaskId } from "../../../features/planner/utils/taskHierarchy.js";
import { ConfirmModal } from "@/components/ConfirmModal.jsx";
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

const VALID_PLANNER_TABS = new Set([
  "today",
  "timeline",
  "tasks",
  "routines",
  "goals",
  "notes",
]);

export default function Planner() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const dateParam = searchParams.get("date");
  const tabParam = searchParams.get("tab");
  const taskIdParam = searchParams.get("taskId");
  const goalIdParam = searchParams.get("goalId");
  const noteIdParam = searchParams.get("noteId");

  const plannerRootRef = useRef(null);
  const [createRoutineTrigger, setCreateRoutineTrigger] = useState(0);
  const lastRouteTabSyncRef = useRef("");
  const lastDeepLinkSyncRef = useRef("");
  const activeTab = usePlannerStore((state) => state.activeTab);
  const setActiveTab = usePlannerStore((state) => state.setActiveTab);
  const selectedTaskId = usePlannerStore((state) => state.selectedTaskId);
  const setSelectedTaskId = usePlannerStore((state) => state.setSelectedTaskId);
  const selectedGoalId = usePlannerStore((state) => state.selectedGoalId);
  const setSelectedGoalId = usePlannerStore((state) => state.setSelectedGoalId);
  const selectedNoteId = usePlannerStore((state) => state.selectedNoteId);
  const setSelectedNoteId = usePlannerStore((state) => state.setSelectedNoteId);
  const setSelectedDate = usePlannerStore((state) => state.setSelectedDate);

  const todaySearch = usePlannerStore((state) => state.todaySearch);
  const setTodaySearch = usePlannerStore((state) => state.setTodaySearch);
  const taskFilter = usePlannerStore((state) => state.taskFilter);
  const setTaskFilter = usePlannerStore((state) => state.setTaskFilter);
  const tasksGoalFilter = usePlannerStore((state) => state.tasksGoalFilter);
  const setTasksGoalFilter = usePlannerStore((state) => state.setTasksGoalFilter);
  const tasksPriorityFilter = usePlannerStore((state) => state.tasksPriorityFilter);
  const setTasksPriorityFilter = usePlannerStore((state) => state.setTasksPriorityFilter);
  const tasksSortBy = usePlannerStore((state) => state.tasksSortBy);
  const setTasksSortBy = usePlannerStore((state) => state.setTasksSortBy);
  const tasksSearch = usePlannerStore((state) => state.tasksSearch);
  const setTasksSearch = usePlannerStore((state) => state.setTasksSearch);
  const goalsFilter = usePlannerStore((state) => state.goalsFilter);
  const setGoalsFilter = usePlannerStore((state) => state.setGoalsFilter);
  const goalsSearch = usePlannerStore((state) => state.goalsSearch);
  const setGoalsSearch = usePlannerStore((state) => state.setGoalsSearch);
  const routinesFilter = usePlannerStore((state) => state.routinesFilter);
  const setRoutinesFilter = usePlannerStore((state) => state.setRoutinesFilter);
  const routinesSearch = usePlannerStore((state) => state.routinesSearch);
  const setRoutinesSearch = usePlannerStore((state) => state.setRoutinesSearch);
  const notesSearch = usePlannerStore((state) => state.notesSearch);
  const setNotesSearch = usePlannerStore((state) => state.setNotesSearch);
  const notesFilterMode = usePlannerStore((state) => state.notesFilterMode);
  const setNotesFilterMode = usePlannerStore((state) => state.setNotesFilterMode);
  const tabScrollPositions = usePlannerStore((state) => state.tabScrollPositions);
  const setTabScrollPosition = usePlannerStore((state) => state.setTabScrollPosition);
  const tabScrollPositionsRef = useRef(tabScrollPositions);
  tabScrollPositionsRef.current = tabScrollPositions;

  const getScrollContainer = useCallback(() => {
    const el = plannerRootRef.current;
    if (!el || typeof el.closest !== "function") return null;
    return el.closest("main");
  }, []);

  const handleTabChange = useCallback(
    (nextTab) => {
      if (nextTab === activeTab) return;
      const scroller = getScrollContainer();
      if (scroller) {
        setTabScrollPosition(activeTab, scroller.scrollTop);
      }
      setActiveTab(nextTab);
    },
    [activeTab, getScrollContainer, setTabScrollPosition, setActiveTab]
  );

  useEffect(() => {
    const validTabParam =
      tabParam && VALID_PLANNER_TABS.has(tabParam) ? tabParam : null;
    const routeTabKey = `${dateParam || ""}|${validTabParam || ""}|${
      taskIdParam || ""
    }|${goalIdParam || ""}|${noteIdParam || ""}`;
    if (lastRouteTabSyncRef.current === routeTabKey) return;
    lastRouteTabSyncRef.current = routeTabKey;

    if (dateParam) {
      setSelectedDate(dateParam);
      setActiveTab(validTabParam || "timeline");
    } else if (validTabParam) {
      setActiveTab(validTabParam);
    } else if (taskIdParam) {
      setActiveTab("tasks");
    } else if (goalIdParam) {
      setActiveTab("goals");
    } else if (noteIdParam) {
      setActiveTab("notes");
    }
  }, [
    dateParam,
    tabParam,
    taskIdParam,
    goalIdParam,
    noteIdParam,
    setSelectedDate,
    setActiveTab,
  ]);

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
    routines,
    routinesCount,
    modals,
    actions,
  } = usePlannerData();

  useEffect(() => {
    if (isLoading || isError) return;
    const deepLinkKey = `${taskIdParam || ""}|${goalIdParam || ""}|${noteIdParam || ""}`;
    if (deepLinkKey === "||") {
      lastDeepLinkSyncRef.current = "";
      return;
    }
    if (lastDeepLinkSyncRef.current === deepLinkKey) return;
    lastDeepLinkSyncRef.current = deepLinkKey;

    if (taskIdParam) {
      const matchedTask = tasks.find((t) => getTaskId(t) === taskIdParam);
      setSelectedTaskId(matchedTask ? getTaskId(matchedTask) : null);
    }
    if (goalIdParam) {
      const matchedGoal = goals.find((g) => g._id === goalIdParam);
      setSelectedGoalId(matchedGoal ? matchedGoal._id : null);
    }
    if (noteIdParam) {
      const matchedNote = notes.find((n) => (n._id || n.id) === noteIdParam);
      setSelectedNoteId(
        matchedNote ? matchedNote._id || matchedNote.id : null
      );
    }
  }, [
    isLoading,
    isError,
    taskIdParam,
    goalIdParam,
    noteIdParam,
    tasks,
    goals,
    notes,
    setSelectedTaskId,
    setSelectedGoalId,
    setSelectedNoteId,
  ]);

  useEffect(() => {
    if (isError) return;
    const scroller = getScrollContainer();
    if (!scroller) return;
    const savedTop = tabScrollPositionsRef.current[activeTab] ?? 0;
    if (typeof scroller.scrollTo === "function") {
      scroller.scrollTo({ top: savedTop, behavior: "instant" });
    } else {
      scroller.scrollTop = savedTop;
    }
  }, [activeTab, isError, getScrollContainer]);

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
    <div ref={plannerRootRef} className="flex-1 bg-background text-foreground">
      <div className="w-full max-w-[1440px] mx-auto px-5 sm:px-7 md:px-10 2xl:px-14 py-6 sm:py-8 lg:py-10 space-y-8 pb-24">
        {/* Active Session Alert Banner */}
        {activeSession && (
          <div className="flex items-center justify-between gap-4 p-4 bg-primary/10 border border-primary/20 rounded-2xl">
            <div className="flex items-center gap-3 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                <span className="motion-safe:animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-primary"></span>
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground truncate">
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
              className="gap-1.5 rounded-xl font-semibold text-xs shadow-xs shrink-0"
            >
              Resume Session <ArrowRight className="w-3.5 h-3.5" />
            </Button>
          </div>
        )}

        {/* 1. Header with View Tabs */}
        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-9 w-48 rounded-xl" />
            <Skeleton className="h-10 w-96 max-w-full rounded-xl" />
          </div>
        ) : (
          <>
            <PlannerHeader
              activeTab={activeTab}
              onTabChange={handleTabChange}
              todayCount={todayTasks.length}
              tasksCount={activeTasks.length}
              routinesCount={routinesCount}
              goalsCount={goals.length}
              notesCount={notes.length}
              onOpenCreateTask={() =>
                actions.openCreateTask(null, activeTab === "today")
              }
              onOpenCreateRoutine={() =>
                setCreateRoutineTrigger((n) => n + 1)
              }
              onOpenCreateGoal={actions.openCreateGoal}
              onOpenCreateNote={actions.openCreateNote}
            />
            {showPlannerNotice && (
              <div
                role="status"
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-warning/30 bg-warning/10 text-xs text-foreground"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 text-warning shrink-0" />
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
                  <RefreshCw className={`w-3 h-3 ${isRefreshing ? "motion-safe:animate-spin" : ""}`} />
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
          <div
            key={activeTab}
            id={`planner-panel-${activeTab}`}
            role="tabpanel"
            aria-labelledby={`planner-tab-${activeTab}`}
          >
            {activeTab === "today" && (
              <TodayPlanView
                tasks={tasks}
                goals={goals}
                onToggleStatus={actions.toggleTaskStatus}
                onStartFocus={actions.startFocus}
                onAddToToday={actions.addToToday}
                onRemoveFromToday={actions.removeFromToday}
                onEditTask={actions.openEditTask}
                onDeleteTask={actions.requestDeleteTask}
                onOpenCreateTask={() => actions.openCreateTask(null, true)}
                unplannedSearch={todaySearch}
                onUnplannedSearchChange={setTodaySearch}
              />
            )}

            {activeTab === "timeline" && (
              <TimelineView
                tasks={tasks}
                goals={goals}
                onOpenCreateTask={() => actions.openCreateTask(null, false)}
                onCreateTask={actions.saveTask}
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
                onDeleteTask={actions.requestDeleteTask}
                onCancelTask={actions.cancelTask}
                onCreateSubtask={actions.createSubtask}
                onOpenBreakdown={actions.openBreakdownModal}
                onReparentTask={actions.requestReparent}
                onOpenCreateTask={() => actions.openCreateTask(null, false)}
                onBatchUpdateTasks={actions.batchUpdateTasks}
                filter={taskFilter}
                onFilterChange={setTaskFilter}
                goalFilter={tasksGoalFilter}
                onGoalFilterChange={setTasksGoalFilter}
                priorityFilter={tasksPriorityFilter}
                onPriorityFilterChange={setTasksPriorityFilter}
                sortBy={tasksSortBy}
                onSortByChange={setTasksSortBy}
                search={tasksSearch}
                onSearchChange={setTasksSearch}
              />
            )}

            {activeTab === "goals" && (
              <GoalsView
                goals={goals}
                tasks={tasks}
                routines={routines}
                selectedGoalId={selectedGoalId}
                onSelectGoal={setSelectedGoalId}
                onToggleTaskStatus={actions.toggleTaskStatus}
                onStartFocus={actions.startFocus}
                onEditGoal={actions.openEditGoal}
                onDeleteGoal={actions.requestDeleteGoal}
                onOpenCreateGoal={actions.openCreateGoal}
                onOpenCreateTaskForGoal={(goalId) =>
                  actions.openCreateTask(goalId, false)
                }
                onCreateTask={actions.saveTask}
                onSaveGoal={actions.saveGoal}
                isLoading={isLoading}
                isError={Boolean(partialErrors?.goals)}
                error={partialErrors?.goals || null}
                onRetry={refetch}
                filter={goalsFilter}
                onFilterChange={setGoalsFilter}
                search={goalsSearch}
                onSearchChange={setGoalsSearch}
              />
            )}

            {activeTab === "routines" && (
              <RoutinesView
                goals={goals}
                activeFilter={routinesFilter}
                onActiveFilterChange={setRoutinesFilter}
                searchQuery={routinesSearch}
                onSearchQueryChange={setRoutinesSearch}
                createRoutineTrigger={createRoutineTrigger}
              />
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
                onDeleteNote={actions.requestDeleteNote}
                deletingNoteId={modals.deletingNoteId}
                onOpenCreateNote={actions.openCreateNote}
                searchQuery={notesSearch}
                onSearchChange={setNotesSearch}
                filterMode={notesFilterMode}
                onFilterModeChange={setNotesFilterMode}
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

      <ConfirmModal
        isOpen={Boolean(modals.deleteConfirmPrompt)}
        type="delete"
        title={modals.deleteConfirmPrompt?.title || "Delete item permanently?"}
        message={modals.deleteConfirmPrompt?.message || ""}
        notice={modals.deleteConfirmPrompt?.notice || ""}
        error={modals.deleteConfirmPrompt?.error || ""}
        confirmLabel={modals.deleteConfirmPrompt?.confirmLabel || "Delete"}
        isLoading={modals.isDeleteSubmitting}
        secondaryLabel={
          modals.deleteConfirmPrompt?.canCancelInstead
            ? "Cancel Task Instead"
            : null
        }
        onSecondary={
          modals.deleteConfirmPrompt?.canCancelInstead
            ? actions.resolveTaskDeleteConflictWithCancel
            : null
        }
        onConfirm={actions.confirmDelete}
        onCancel={actions.dismissDeleteConfirm}
      />
    </div>
  );
}
