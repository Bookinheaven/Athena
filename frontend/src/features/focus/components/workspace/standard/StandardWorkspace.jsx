import React, { useMemo } from "react";
import { FocusTaskCard } from "../../task/FocusTaskCard.jsx";
import { FocusTimerDisplay } from "../FocusTimerDisplay.jsx";
import { FocusControls } from "../FocusControls.jsx";
import { MotivationalBanner } from "../../shared/MotivationalBanner.jsx";
import {
  resolveFocusTaskTitle,
  getActivePauseReason,
} from "../../../utils/sessionContext.js";

export const StandardWorkspace = ({
  runtime,
  timerData,
  todos,
  navContext,
  handleStart,
  handleStop,
  handleReset,
  selectedDuration,
  setSelectedDuration,
  showQuotes,
  setShowQuotes,
  onUpdateTodoTitle,
  clockAppearance = {},
}) => {
  const {
    phase,
    sessionTitle,
    currentSegment,
    segmentIndex,
    segments,
    isRunning,
    isPaused,
    isIdle,
    isCompleting,
    commands,
    state,
  } = runtime;

  const totalFocusSegments = segments.filter((s) => s.type === "focus").length || 1;
  const completedFocusSegments = segments.filter((s) => s.type === "focus" && s.completedAt).length;
  const totalBreakSegments = segments.filter((s) => s.type === "break").length || 0;
  const completedBreakSegments = segments.filter((s) => s.type === "break" && s.completedAt).length;

  const activeTaskTitle = useMemo(
    () =>
      resolveFocusTaskTitle({
        runtimeState: state,
        sessionTitle,
        todos,
        navContext,
      }),
    [sessionTitle, state, todos, navContext]
  );

  const activePauseReason = useMemo(
    () => getActivePauseReason(state.pauseEvents, isPaused),
    [state.pauseEvents, isPaused]
  );

  const handleUpdateTitle = (newTitle) => {
    const trimmed = newTitle?.trim();
    if (!trimmed) return;
    commands.setTitle(trimmed);
    const linkedTaskId = state.taskIds?.[0];
    if (linkedTaskId && onUpdateTodoTitle) {
      onUpdateTodoTitle(linkedTaskId, trimmed);
    }
  };

  return (
    <div className="w-full flex flex-col items-center max-w-3xl mx-auto px-3 sm:px-4 py-2 sm:py-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300">
      <FocusTaskCard
        taskTitle={activeTaskTitle}
        setTaskTitle={handleUpdateTitle}
        navContext={navContext}
        runtimeState={state}
        isScheduled={state.isScheduled}
        scheduleBlock={state.scheduleBlockId}
        currentSegment={currentSegment}
        segmentIndex={segmentIndex}
        totalSegments={segments.length}
        totalFocusSegments={totalFocusSegments}
        totalBreakSegments={totalBreakSegments}
        plannedDuration={state.plannedDuration}
        todos={todos}
      />

      <FocusTimerDisplay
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
        config={clockAppearance}
      />

      <FocusControls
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

      <MotivationalBanner
        show={showQuotes}
        onClose={() => setShowQuotes(false)}
      />
    </div>
  );
};

export default StandardWorkspace;
