import React, { useEffect, useMemo, useRef } from "react";
import { useLocation } from "react-router-dom";
import {
  useFocus,
  useFocusTasks,
  useNotes,
  FocusWorkspace,
  ActiveSessionPromptModal,
} from "@/features/focus";
import toast from "react-hot-toast";

const FocusSession = () => {
  const location = useLocation();
  const {
    runtime,
    settings,
    modifySettings,
    resetSettings,
    userId,
    sessionReview,
    updateReview: handleReviewUpdate,
    toggleReviewDistraction: handleDistractionToggle,
    submitSessionReview: handleFinalSaveAndStartNew,
    isSubmittingReview,
    reviewError,
  } = useFocus();

  // Navigation context passed by Today / Planner / Timeline
  const navContext = location.state || null;
  const navContextHandledRef = useRef(null);

  useEffect(() => {
    if (!navContext || navContextHandledRef.current === navContext) return;
    navContextHandledRef.current = navContext;
    if (typeof runtime.commands.syncNavigationContext === "function") {
      runtime.commands.syncNavigationContext(navContext);
    } else {
      runtime.commands.startWithContext?.(navContext);
    }
    try {
      window.history.replaceState({}, document.title);
    } catch {
      // Ignore history mutation errors in restricted/headless contexts
    }
  }, [navContext, runtime.commands]);

  // Dedicated task hydration and checklist hook
  const {
    allTasks,
    todos,
    newTodo,
    setNewTodo,
    onAddTodo,
    onUpdateTodoStatus,
    onDeleteTodo,
    onUpdateTodoTitle,
  } = useFocusTasks({ runtime });

  // Scratchpad notes
  const { notes, createNote, updateNote, deleteNote } = useNotes();

  const notesProps = useMemo(
    () => ({
      notes,
      tasks: allTasks,
      createNote,
      updateNote,
      deleteNote,
    }),
    [notes, allTasks, createNote, updateNote, deleteNote]
  );

  const handleResumePrompt = () => {
    runtime.commands.resolveSessionPrompt("resume");
    toast.success("Resumed in-progress session");
  };

  const handleStartNewPrompt = () => {
    runtime.commands.resolveSessionPrompt("new");
    toast.success("Started fresh session");
  };

  return (
    <>
      <FocusWorkspace
        userId={userId}
        runtime={runtime}
        settings={settings}
        modifySettings={modifySettings}
        resetSettings={resetSettings}
        notesProps={notesProps}
        todos={todos}
        newTodo={newTodo}
        setNewTodo={setNewTodo}
        onAddTodo={onAddTodo}
        onUpdateTodoStatus={onUpdateTodoStatus}
        onDeleteTodo={onDeleteTodo}
        onUpdateTodoTitle={onUpdateTodoTitle}
        sessionReview={sessionReview}
        onReviewUpdate={handleReviewUpdate}
        onDistractionToggle={handleDistractionToggle}
        onFinalSaveAndStartNew={handleFinalSaveAndStartNew}
        isSubmittingReview={isSubmittingReview}
        reviewError={reviewError}
        navContext={navContext}
      />

      {/* Cross-device / Reopened Session Choice Modal */}
      {runtime.pendingSessionPrompt && (
        <ActiveSessionPromptModal
          session={runtime.pendingSessionPrompt.session}
          incomingContext={runtime.pendingSessionPrompt.incomingContext}
          onResume={handleResumePrompt}
          onStartNew={handleStartNewPrompt}
        />
      )}
    </>
  );
};

export default FocusSession;
