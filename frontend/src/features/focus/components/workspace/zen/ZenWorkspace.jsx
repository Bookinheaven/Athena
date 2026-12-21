import React, { useMemo } from "react";
import { FocusTimerDisplay } from "../FocusTimerDisplay.jsx";
import { FocusControls } from "../FocusControls.jsx";
import { FocusTaskCard } from "../../task/FocusTaskCard.jsx";
import { Eye } from "lucide-react";
import {
  resolveFocusTaskTitle,
  getActivePauseReason,
} from "../../../utils/sessionContext.js";

export const ZenWorkspace = ({
  runtime,
  timerData,
  todos,
  navContext,
  handleStart,
  handleStop,
  handleReset,
  selectedDuration,
  setSelectedDuration,
  toggleZenMode,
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
    isCompleted,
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
    <div className="relative w-full flex-1 flex flex-col items-center justify-center px-3 sm:px-4 py-4 sm:py-8 max-w-2xl mx-auto select-none motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500">
      <div className="w-full flex justify-end mb-2 sm:mb-3 z-40">
        <button
          type="button"
          onClick={toggleZenMode}
          aria-label="Exit Zen Mode (Z)"
          className="flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-full bg-secondary/70 hover:bg-secondary border border-border/60 text-xs font-bold text-muted-foreground hover:text-foreground motion-safe:transition-all shadow-sm cursor-pointer"
          title="Exit Zen Mode (Z)"
        >
          <Eye size={13} />
          <span>Exit Zen</span>
          <kbd className="text-[10px] opacity-60">Z</kbd>
        </button>
      </div>

      <div className="w-full mb-2">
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
      </div>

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
        isZenMode={true}
      />
    </div>
  );
};

export default ZenWorkspace;
