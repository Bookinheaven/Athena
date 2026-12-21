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
import { useClockAppearance } from "../../hooks/useClockAppearance.js";
import toast from "react-hot-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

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
  if (target?.closest?.("[role='dialog'], [role='alertdialog']")) return null;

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
  reviewError = null,
  navContext,
}) => {
  const containerRef = useRef(null);
  const {
    clockAppearance,
    updateClockAppearance,
    resetClockAppearance,
  } = useClockAppearance(userId);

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

  // Notify global PresenceReporter when a focus session is actively running
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.dispatchEvent !== "function" ||
      typeof CustomEvent !== "function"
    ) {
      return undefined;
    }
    const isWorking = Boolean(runtime?.isRunning);
    const title = isWorking ? (runtime?.state?.sessionTitle || "Focus Session") : "";
    window.dispatchEvent(
      new CustomEvent("athena:focus-presence", {
        detail: { active: isWorking, title },
      })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent("athena:focus-presence", {
          detail: { active: false, title: "" },
        })
      );
    };
  }, [runtime?.isRunning, runtime?.state?.sessionTitle]);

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
  const mountedModeKeyRef = useRef(modeKey);

  // Sync workspaceMode cleanly on account switch without leaking previous user's mode
  useEffect(() => {
    if (mountedModeKeyRef.current === modeKey) return;
    mountedModeKeyRef.current = modeKey;
    let next = "standard";
    try {
      const saved = localStorage.getItem(modeKey);
      if (saved === "standard" || saved === "zen" || saved === "custom") {
        next = saved;
      }
    } catch {
      // ignore storage errors
    }
    lastNonZenModeRef.current = next === "zen" ? "standard" : next;
    setWorkspaceModeState(next);
  }, [modeKey]);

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

  // Fullscreen support with safe rejection/error handling and browser state sync
  const [isDeepFocus, setIsDeepFocus] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState(null);

  const toggleDeepFocus = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        const el = containerRef.current;
        if (!el || typeof el.requestFullscreen !== "function") {
          toast.error("Fullscreen mode is not supported in this browser.");
          return;
        }
        await el.requestFullscreen();
      } else if (typeof document.exitFullscreen === "function") {
        await document.exitFullscreen();
      }
    } catch (err) {
      console.error("Fullscreen transition failed:", err);
      setIsDeepFocus(Boolean(document.fullscreenElement));
      toast.error("Fullscreen mode was blocked or unavailable.");
    }
  }, []);

  useEffect(() => {
    const onFSChange = () => {
      const fsEl = document.fullscreenElement;
      setIsDeepFocus(
        Boolean(fsEl && (!containerRef.current || fsEl === containerRef.current))
      );
    };
    const onFSError = () => {
      setIsDeepFocus(Boolean(document.fullscreenElement));
      toast.error("Fullscreen mode could not be enabled.");
    };
    document.addEventListener("fullscreenchange", onFSChange);
    document.addEventListener("fullscreenerror", onFSError);
    return () => {
      document.removeEventListener("fullscreenchange", onFSChange);
      document.removeEventListener("fullscreenerror", onFSError);
    };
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
        setPendingConfirm({
          type: "stop",
          title: "Stop current session?",
          description: "Stop the active focus session and move to reflection.",
          confirmLabel: "Stop Session",
          onConfirm: () => commands.discard(),
        });
        return;
      }
      commands.discard();
    } else {
      commands.stop();
    }
  }, [settings.confirmReset, isRunning, isPaused, commands]);

  const handleReset = useCallback(() => {
    if (settings.confirmReset && (isRunning || isPaused)) {
      setPendingConfirm({
        type: "reset",
        title: "Reset current session?",
        description: "Reset the timer back to the start of this session.",
        confirmLabel: "Reset Timer",
        onConfirm: () => commands.reset(),
      });
      return;
    }
    commands.reset();
  }, [settings.confirmReset, isRunning, isPaused, commands]);

  const requestExitConfirm = useCallback((onLeave) => {
    setPendingConfirm({
      type: "leave",
      title: "Leave active focus session?",
      description: "You have an active Focus session running. Are you sure you want to leave this page?",
      confirmLabel: "Leave Page",
      onConfirm: onLeave,
    });
  }, []);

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
      className={`relative w-full flex flex-col bg-background text-foreground overflow-x-hidden select-none ${
        isDeepFocus ? "h-screen overflow-y-auto" : "min-h-screen"
      }`}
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
          onRequestExitConfirm={requestExitConfirm}
        />
      )}

      <main
        className={
          workspaceMode === "custom"
            ? "flex-1 flex flex-col items-stretch justify-start w-full relative z-10"
            : "flex-1 flex flex-col items-center justify-center px-2 sm:px-4 py-4 w-full relative z-10"
        }
      >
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
                reviewError={reviewError}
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
            clockAppearance={clockAppearance}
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
            portalContainer={isDeepFocus ? containerRef.current : undefined}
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
            clockAppearance={clockAppearance}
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
          clockAppearance,
          onUpdateClockAppearance: updateClockAppearance,
          onResetClockAppearance: resetClockAppearance,
        }}
        sessionReview={sessionReview}
        onDistractionToggle={onDistractionToggle}
      />

      {/* Fullscreen-safe confirmation dialog for stop/reset/navigation */}
      <Dialog
        open={Boolean(pendingConfirm)}
        onOpenChange={(open) => {
          if (!open) setPendingConfirm(null);
        }}
      >
        <DialogContent
          container={isDeepFocus ? containerRef.current : undefined}
          className="sm:max-w-sm"
        >
          <DialogHeader>
            <DialogTitle>{pendingConfirm?.title}</DialogTitle>
            <DialogDescription>{pendingConfirm?.description}</DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPendingConfirm(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                const action = pendingConfirm?.onConfirm;
                setPendingConfirm(null);
                action?.();
              }}
            >
              {pendingConfirm?.confirmLabel || "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default FocusWorkspace;
