import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { PHASES } from "../../runtime/constants.js";
import { getUserScopedKey } from "@services/userStateService";
import { FocusHeader } from "./FocusHeader.jsx";
import { StandardWorkspace } from "./standard/StandardWorkspace.jsx";
import { ZenWorkspace } from "./zen/ZenWorkspace.jsx";
import { CustomWorkspace } from "./custom/CustomWorkspace.jsx";
import { FocusDrawers } from "./FocusDrawers.jsx";
import { SessionReview } from "../review/SessionReview.jsx";
import { AlertCircle, Loader2 } from "lucide-react";
import { createSegments } from "../../runtime/segmentUtils.js";

export function resolveFocusWorkspaceShortcutAction(
  e,
  { isCompleted = false, isCompleting = false, isIdle = false } = {}
) {
  if (!e || e.metaKey || e.ctrlKey || e.altKey) return null;

  const target = e.target;
  const tagName = target?.tagName || "";
  const isTyping =
    /^(input|textarea|select)$/i.test(tagName) ||
    Boolean(target?.isContentEditable) ||
    Boolean(target?.closest?.(".ProseMirror"));

  if (isTyping) return null;

  const key = typeof e.key === "string" ? e.key.toLowerCase() : "";

  if (e.code === "Space") {
    if (isCompleted || isCompleting) return null;
    if (target?.closest?.("button, a, [role='button'], [role='menuitem'], [role='option']")) {
      return null;
    }
    return "toggle_play_pause";
  }

  if (key === "r" && !e.shiftKey) {
    if (isIdle || isCompleted || isCompleting) return null;
    return "reset";
  }

  if (key === "z" && !e.shiftKey) {
    if (isCompleted || isCompleting) return null;
    return "toggle_zen";
  }

  if (e.key === "F11") {
    return "toggle_fullscreen";
  }

  return null;
}

export const FocusWorkspace = ({
  userId,
  runtime,
  settings,
  modifySettings,
  resetSettings,
  notesProps,
  todos,
  newTodo,
  setNewTodo,
  onAddTodo,
  onUpdateTodoStatus,
  onDeleteTodo,
  onUpdateTodoTitle,
  sessionReview,
  onReviewUpdate,
  onDistractionToggle,
  onFinalSaveAndStartNew,
  isSubmittingReview = false,
  navContext,
}) => {
  const containerRef = useRef(null);

  // Duration selection in IDLE state before start
  const hasExplicitDuration = Boolean(
    runtime?.state?.isScheduled ||
    runtime?.state?.routineStepOccurrenceId ||
    navContext?.plannedDuration
  );
  const [hasCustomDurationSelected, setHasCustomDurationSelected] = useState(false);
  const [selectedDuration, setSelectedDurationState] = useState(
    navContext?.plannedDuration || runtime.state.plannedDuration || settings?.focusDuration || 1500
  );

  const setSelectedDuration = useCallback((durationSec) => {
    setHasCustomDurationSelected(true);
    setSelectedDurationState(durationSec);
  }, []);

  useEffect(() => {
    if (runtime.state.plannedDuration && hasExplicitDuration) {
      setSelectedDurationState(runtime.state.plannedDuration);
    }
  }, [runtime.state.plannedDuration, hasExplicitDuration]);

  useEffect(() => {
    if (
      runtime.isIdle &&
      !hasExplicitDuration &&
      !hasCustomDurationSelected &&
      settings?.focusDuration
    ) {
      setSelectedDurationState(settings.focusDuration);
    }
  }, [runtime.isIdle, hasExplicitDuration, hasCustomDurationSelected, settings?.focusDuration]);

  const effectiveNavContext = useMemo(() => {
    const rs = runtime?.state;
    const hasRuntimeIdentity = Boolean(
      rs &&
        (rs.backendCreated ||
          rs.sessionId ||
          rs.routineStepOccurrenceId ||
          rs.routineOccurrenceId ||
          rs.scheduleBlockId ||
          rs.isScheduled ||
          rs.source)
    );
    const navMatchesRuntime =
      !hasRuntimeIdentity ||
      Boolean(
        navContext &&
          ((rs?.routineStepOccurrenceId &&
            navContext.routineStepOccurrenceId === rs.routineStepOccurrenceId) ||
            (rs?.scheduleBlockId &&
              navContext.scheduleBlockId === rs.scheduleBlockId) ||
            (rs?.sessionTitle && navContext.title === rs.sessionTitle))
      );
    const baseNav = navMatchesRuntime ? navContext : null;

    if (!rs) return baseNav;
    return {
      ...(baseNav || {}),
      source:
        rs.source ||
        baseNav?.source ||
        (rs.scheduleBlockId
          ? "timeline"
          : rs.routineStepOccurrenceId
            ? "today"
            : null),
      routineOccurrenceId:
        rs.routineOccurrenceId || baseNav?.routineOccurrenceId || null,
      routineStepOccurrenceId:
        rs.routineStepOccurrenceId || baseNav?.routineStepOccurrenceId || null,
      routineTitle: rs.routineTitle || baseNav?.routineTitle || null,
      routineStepTitle: rs.routineStepTitle || baseNav?.routineStepTitle || null,
      scheduleBlockId: rs.scheduleBlockId || baseNav?.scheduleBlockId || null,
      startTime: rs.scheduleSnapshot?.startTime || baseNav?.startTime || null,
      endTime: rs.scheduleSnapshot?.endTime || baseNav?.endTime || null,
    };
  }, [navContext, runtime?.state]);

  // Workspace mode: standard | zen | custom
  const modeKey = useMemo(
    () => getUserScopedKey("focus_workspace_mode_v3", userId),
    [userId]
  );

  const [workspaceMode, setWorkspaceModeState] = useState(() => {
    try {
      const saved = localStorage.getItem(modeKey);
      if (saved === "standard" || saved === "zen" || saved === "custom") return saved;
    } catch {}
    return "standard";
  });

  const lastNonZenModeRef = useRef(
    workspaceMode === "zen" ? "standard" : workspaceMode
  );

  const setWorkspaceMode = useCallback(
    (newMode) => {
      if (newMode !== "zen") {
        lastNonZenModeRef.current = newMode;
      }
      setWorkspaceModeState(newMode);
      try {
        localStorage.setItem(modeKey, newMode);
      } catch {}
    },
    [modeKey]
  );

  const toggleZenMode = useCallback(() => {
    setWorkspaceMode(
      workspaceMode === "zen" ? lastNonZenModeRef.current : "zen"
    );
  }, [workspaceMode, setWorkspaceMode]);

  // Fullscreen support
  const [isDeepFocus, setIsDeepFocus] = useState(false);

  const toggleDeepFocus = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(console.error);
    } else {
      document.exitFullscreen().catch(console.error);
    }
  }, []);

  useEffect(() => {
    const onFSChange = () => setIsDeepFocus(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onFSChange);
    return () => document.removeEventListener("fullscreenchange", onFSChange);
  }, []);

  // Quotes banner toggle
  const [showQuotes, setShowQuotes] = useState(false);
  const toggleQuotes = useCallback(() => setShowQuotes((q) => !q), []);

  // Drawers state
  const [activeDrawers, setActiveDrawers] = useState({
    todos: false,
    notes: false,
    distraction: false,
    settings: false,
  });

  const toggleDrawer = useCallback((name) => {
    setActiveDrawers((prev) => ({
      ...prev,
      [name]: !prev[name],
    }));
  }, []);

  const closeDrawer = useCallback((name) => {
    setActiveDrawers((prev) => ({
      ...prev,
      [name]: false,
    }));
  }, []);

  const {
    phase,
    saveStatus,
    completionError,
    isRunning,
    isPaused,
    isIdle,
    isCompleted,
    isCompleting,
    commands,
  } = runtime;

  // Todo counts
  const todoCount = useMemo(
    () => ({
      completed: todos.filter((t) => t.status === "Completed").length,
      total: todos.length,
    }),
    [todos]
  );

  const linkedTasks = useMemo(() => {
    const rawIds = runtime?.state?.taskIds || [];
    if (!rawIds.length) return [];
    return rawIds.map((id) => {
      const match =
        todos?.find((t) => String(t.id || t._id) === String(id)) ||
        notesProps?.tasks?.find((t) => String(t.id || t._id) === String(id));
      return {
        id: String(id),
        title: match?.title || "Linked Task",
        priority: match?.priority || "medium",
        status: match?.status || "todo",
      };
    });
  }, [runtime?.state?.taskIds, todos, notesProps?.tasks]);

  // Primary controls actions
  const handleStart = useCallback(() => {
    if (isIdle) {
      const s = settings;
      const segs = createSegments(
        selectedDuration,
        s.breakDuration ?? 5 * 60,
        s.breaksNumber ?? 4,
        { skipBreaks: Boolean(s.skipBreaks) }
      );
      commands.start(segs, selectedDuration);
    } else {
      commands.start();
    }
  }, [isIdle, selectedDuration, settings, commands]);

  const handleStartPause = useCallback(() => {
    if (isRunning) {
      commands.pause();
    } else if (isPaused) {
      commands.resume();
    } else {
      handleStart();
    }
  }, [isRunning, isPaused, commands, handleStart]);

  const handleStop = useCallback(() => {
    if (isRunning || isPaused) {
      if (settings.confirmReset) {
        if (!window.confirm("Stop current session and reflect on your focus?")) return;
      }
      commands.discard();
    } else {
      commands.stop();
    }
  }, [settings.confirmReset, isRunning, isPaused, commands]);

  const handleReset = useCallback(() => {
    if (settings.confirmReset && (isRunning || isPaused)) {
      if (!window.confirm("Reset the current session back to start?")) return;
    }
    commands.reset();
  }, [settings.confirmReset, isRunning, isPaused, commands]);

  // Global Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e) => {
      const action = resolveFocusWorkspaceShortcutAction(e, {
        isCompleted,
        isCompleting,
        isIdle,
      });
      if (!action) return;

      e.preventDefault();
      if (action === "toggle_play_pause") {
        handleStartPause();
      } else if (action === "reset") {
        handleReset();
      } else if (action === "toggle_zen") {
        toggleZenMode();
      } else if (action === "toggle_fullscreen") {
        toggleDeepFocus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    isCompleted,
    isCompleting,
    isIdle,
    handleStartPause,
    handleReset,
    toggleZenMode,
    toggleDeepFocus,
  ]);

  // Loading state
  if (phase === PHASES.LOADING) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
        <div className="flex flex-col items-center gap-3">
          <Loader2 size={36} className="animate-spin text-primary" />
          <p className="text-sm font-medium text-muted-foreground">
            Loading Focus workspace...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative min-h-screen w-full flex flex-col bg-background text-foreground overflow-x-hidden select-none"
    >
      {/* Header hidden in Zen mode */}
      {workspaceMode !== "zen" && (
        <FocusHeader
          isDeepFocus={isDeepFocus}
          toggleDeepFocus={toggleDeepFocus}
          workspaceMode={workspaceMode}
          setWorkspaceMode={setWorkspaceMode}
          toggleQuotes={toggleQuotes}
          showQuotes={showQuotes}
          activeDrawers={activeDrawers}
          toggleDrawer={toggleDrawer}
          isRunning={isRunning}
          isPaused={isPaused}
          isIdle={isIdle}
          saveStatus={saveStatus}
          todoCount={todoCount}
          portalContainer={isDeepFocus ? containerRef.current : undefined}
        />
      )}

      <main className="flex-1 flex flex-col items-center justify-center px-2 sm:px-4 py-4 w-full relative z-10">
        {/* Completion review */}
        {isCompleted || isCompleting ? (
          <div className="w-full max-w-xl mx-auto p-4 sm:p-6 md:p-8 rounded-2xl bg-card border border-border shadow-lg motion-safe:animate-in motion-safe:zoom-in-95 motion-safe:duration-300 max-h-[92vh] overflow-y-auto custom-scrollbar">
            {isCompleting && completionError ? (
              <div className="flex flex-col items-center gap-4 py-8 text-center">
                <AlertCircle className="text-destructive w-10 h-10" />
                <h3 className="text-lg font-bold">Sync Failed</h3>
                <p className="text-xs text-muted-foreground">{completionError}</p>
                <button
                  onClick={() => commands.retryComplete()}
                  className="px-5 py-2.5 bg-primary text-primary-foreground text-xs font-bold rounded-xl shadow-md"
                >
                  Retry Sync
                </button>
              </div>
            ) : (
              <SessionReview
                reviewData={sessionReview}
                onUpdate={onReviewUpdate}
                onDistractionToggle={onDistractionToggle}
                onNewSession={onFinalSaveAndStartNew}
                isSubmitting={isSubmittingReview}
                isDiscarded={runtime.state.completionType === "abandoned"}
                onSkipReview={() => commands.stop()}
                isSingleTask={linkedTasks.length === 1}
                linkedTasks={linkedTasks}
                routineOccurrenceId={runtime?.state?.routineOccurrenceId}
                routineStepOccurrenceId={runtime?.state?.routineStepOccurrenceId}
                routineTitle={runtime?.state?.routineTitle}
                routineStepTitle={runtime?.state?.routineStepTitle}
                taskTitle={
                  linkedTasks[0]?.title ||
                  todos?.find((t) => String(t.id || t._id) === String(runtime?.state?.taskIds?.[0]))?.title ||
                  notesProps?.tasks?.find((t) => String(t.id || t._id) === String(runtime?.state?.taskIds?.[0]))?.title ||
                  (runtime?.state?.taskIds?.length === 0 ? null : runtime?.state?.sessionTitle)
                }
              />
            )}
          </div>
        ) : workspaceMode === "zen" ? (
          <ZenWorkspace
            runtime={runtime}
            todos={todos}
            navContext={effectiveNavContext}
            handleStart={handleStart}
            handleStop={handleStop}
            handleReset={handleReset}
            selectedDuration={selectedDuration}
            setSelectedDuration={setSelectedDuration}
            toggleZenMode={toggleZenMode}
            onDistractionToggle={onDistractionToggle}
            onUpdateTodoTitle={onUpdateTodoTitle}
          />
        ) : workspaceMode === "custom" ? (
          <CustomWorkspace
            userId={userId}
            runtime={runtime}
            settings={settings}
            notesProps={notesProps}
            todos={todos}
            newTodo={newTodo}
            setNewTodo={setNewTodo}
            onAddTodo={onAddTodo}
            onUpdateTodoStatus={onUpdateTodoStatus}
            onDeleteTodo={onDeleteTodo}
            onUpdateTodoTitle={onUpdateTodoTitle}
            sessionReview={sessionReview}
            onDistractionToggle={onDistractionToggle}
            navContext={effectiveNavContext}
            handleStart={handleStart}
            handleStop={handleStop}
            handleReset={handleReset}
            selectedDuration={selectedDuration}
            setSelectedDuration={setSelectedDuration}
          />
        ) : (
          <StandardWorkspace
            runtime={runtime}
            todos={todos}
            navContext={effectiveNavContext}
            handleStart={handleStart}
            handleStop={handleStop}
            handleReset={handleReset}
            selectedDuration={selectedDuration}
            setSelectedDuration={setSelectedDuration}
            showQuotes={showQuotes}
            setShowQuotes={setShowQuotes}
            onDistractionToggle={onDistractionToggle}
            onUpdateTodoTitle={onUpdateTodoTitle}
          />
        )}
      </main>

      {/* Drawers and modals */}
      <FocusDrawers
        portalContainer={isDeepFocus ? containerRef.current : undefined}
        activeDrawers={activeDrawers}
        closeDrawer={closeDrawer}
        todos={todos}
        newTodo={newTodo}
        setNewTodo={setNewTodo}
        onAddTodo={onAddTodo}
        onUpdateTodoStatus={onUpdateTodoStatus}
        onDeleteTodo={onDeleteTodo}
        runtime={runtime}
        notesProps={notesProps}
        settingsProps={{
          plannedDuration: runtime.state.plannedDuration,
          settings,
          onSave: modifySettings,
          onReset: resetSettings,
        }}
        sessionReview={sessionReview}
        onDistractionToggle={onDistractionToggle}
      />
    </div>
  );
};

export default FocusWorkspace;
