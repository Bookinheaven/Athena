import React from "react";
import { getComponentDefinition } from "./componentRegistry.js";
import { normalizeInstanceConfig } from "./workspaceSchema.js";

function resolvePaddingClass(contentPadding, fallback = "p-3 sm:p-4") {
  if (contentPadding === "none") return "p-0";
  if (contentPadding === "compact") return "p-1.5 sm:p-2";
  if (contentPadding === "spacious") return "p-5 sm:p-6";
  if (contentPadding === "comfortable") return "p-3 sm:p-4";
  return fallback;
}

export const WidgetInstanceRenderer = React.memo(function WidgetInstanceRenderer({
  instance,
  configOverride = null,
  runtime,
  timerData,
  todos,
  onAddTodo,
  onUpdateTodoStatus,
  onDeleteTodo,
  notesProps,
  sessionReview,
  onDistractionToggle,
  navContext,
  handleStart,
  handleStop,
  handleReset,
  selectedDuration,
  setSelectedDuration,
  activeTaskTitle,
  activePauseReason,
  totalFocusSegments,
  completedFocusSegments,
  totalBreakSegments,
  completedBreakSegments,
  onUpdateTitle,
}) {
  const def = getComponentDefinition(instance?.type);
  if (!def || !def.component) {
    return (
      <div className="p-4 text-xs text-muted-foreground flex flex-col gap-1">
        <span className="font-semibold text-foreground">Unsupported Component</span>
        <span>Unknown widget type: {String(instance?.type || "unknown")}</span>
      </div>
    );
  }

  const Component = def.component;
  const { commands, currentSegment, phase, isRunning, isPaused, isIdle, isCompleting, segmentIndex, segments, state } =
    runtime;
  const instanceConfig = normalizeInstanceConfig(
    def.type,
    configOverride ?? instance?.config
  );
  const padClass = resolvePaddingClass(instanceConfig.contentPadding);
  const showHeader = instanceConfig.showHeader !== false;

  switch (def.type) {
    case "task":
      return (
        <div className={`${resolvePaddingClass(instanceConfig.contentPadding, "p-3 sm:p-5")} h-full flex flex-col justify-center`}>
          <Component
            instanceId={instance.id}
            config={instanceConfig}
            taskTitle={activeTaskTitle}
            setTaskTitle={onUpdateTitle}
            navContext={navContext}
            runtimeState={state}
            isScheduled={state.isScheduled}
            scheduleBlock={state.scheduleBlockId}
            currentSegment={currentSegment}
            segmentIndex={segmentIndex}
            totalSegments={segments.length}
            plannedDuration={state.plannedDuration}
          />
        </div>
      );

    case "timer":
      return (
        <div className={`${padClass} flex items-center justify-center h-full`}>
          <Component
            instanceId={instance.id}
            config={instanceConfig}
            runtime={runtime}
            timeLeft={
              timerData
                ? isIdle && timerData.elapsed === 0
                  ? selectedDuration
                  : timerData.timeLeft
                : undefined
            }
            elapsed={timerData?.elapsed}
            currentSegment={currentSegment}
            isIdle={isIdle}
            isRunning={isRunning}
            plannedDuration={selectedDuration}
            onSelectDuration={setSelectedDuration}
            totalFocusSegments={totalFocusSegments}
            completedFocusSegments={completedFocusSegments}
            totalBreakSegments={totalBreakSegments}
            completedBreakSegments={completedBreakSegments}
          />
        </div>
      );

    case "controls":
      return (
        <div className={`${padClass} flex items-center justify-center h-full`}>
          <Component
            instanceId={instance.id}
            config={instanceConfig}
            phase={phase}
            isRunning={isRunning}
            isPaused={isPaused}
            isCompleting={isCompleting}
            currentSegment={currentSegment}
            onStart={handleStart}
            onPause={() => commands.pause()}
            onResume={() => commands.resume()}
            onStop={handleStop}
            onReset={handleReset}
            onSkipBreak={() => commands.skipBreak()}
            activePauseReason={activePauseReason}
            onSelectPauseReason={(reason) => commands.setPauseReason(reason)}
          />
        </div>
      );

    case "checklist":
      return (
        <div className={`${padClass} flex flex-col h-full`}>
          {showHeader && (
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border/40 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground truncate pr-2">
                {instanceConfig.customTitle || "Task Checklist"}
              </span>
              {instanceConfig.showCounter !== false && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-secondary text-foreground shrink-0">
                  {todos.filter((t) => t.status === "Completed").length} / {todos.length}
                </span>
              )}
            </div>
          )}
          <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar">
            <Component
              instanceId={instance.id}
              config={instanceConfig}
              todos={todos}
              onAddTodo={onAddTodo}
              onUpdateStatus={onUpdateTodoStatus}
              onDeleteTodo={onDeleteTodo}
              show={true}
              hideHeader={true}
            />
          </div>
        </div>
      );

    case "notes":
      return (
        <div className={`${padClass} flex flex-col h-full`}>
          {showHeader && (
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border/40 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground truncate pr-2">
                {instanceConfig.customTitle || "Focus Scratchpad"}
              </span>
            </div>
          )}
          <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar">
            {notesProps && (
              <Component
                instanceId={instance.id}
                config={instanceConfig}
                notes={notesProps.notes}
                todos={todos}
                tasks={notesProps.tasks}
                createNote={notesProps.createNote}
                updateNote={notesProps.updateNote}
                deleteNote={notesProps.deleteNote}
                show={true}
                hideHeader={true}
              />
            )}
          </div>
        </div>
      );

    case "progress":
      return (
        <div className={`${padClass} flex flex-col h-full`}>
          {showHeader && (
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-border/40 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground truncate pr-2">
                {instanceConfig.customTitle || "Active Focus"}
              </span>
            </div>
          )}
          <div className="flex-1 overflow-y-auto min-h-0 custom-scrollbar">
            <Component
              instanceId={instance.id}
              config={instanceConfig}
              todos={todos}
              runtime={runtime}
              show={true}
              hideHeader={true}
            />
          </div>
        </div>
      );

    case "distractions":
      return (
        <div className={`${padClass} h-full`}>
          <Component
            instanceId={instance.id}
            config={instanceConfig}
            sessionReview={sessionReview}
            onDistractionToggle={onDistractionToggle}
          />
        </div>
      );

    case "motivation":
      return (
        <div className={`${padClass} h-full flex items-center`}>
          <Component
            instanceId={instance.id}
            config={instanceConfig}
            embedded={true}
            show={true}
          />
        </div>
      );

    case "stats":
      return (
        <div className={`${padClass} h-full`}>
          <Component
            instanceId={instance.id}
            config={instanceConfig}
            runtime={runtime}
            timerData={timerData}
            totalFocusSegments={totalFocusSegments}
            completedFocusSegments={completedFocusSegments}
            totalBreakSegments={totalBreakSegments}
            completedBreakSegments={completedBreakSegments}
          />
        </div>
      );

    default:
      return null;
  }
});

export default WidgetInstanceRenderer;
