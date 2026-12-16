/**
 * Shared Focus session identity helpers so Standard, Zen, and Custom workspaces
 * and FocusTaskCard all resolve title, routine context, schedule context, and
 * active pause reason consistently from authoritative runtime state first.
 */

export function resolveFocusTaskTitle({
  runtimeState,
  sessionTitle,
  todos = [],
  navContext,
} = {}) {
  if (sessionTitle && sessionTitle !== 'Untitled Work') {
    return sessionTitle;
  }

  if (runtimeState?.routineTitle && runtimeState?.routineStepTitle) {
    return `${runtimeState.routineTitle}: ${runtimeState.routineStepTitle}`;
  }

  if (
    !runtimeState?.backendCreated &&
    navContext?.routineTitle &&
    navContext?.routineStepTitle
  ) {
    return `${navContext.routineTitle}: ${navContext.routineStepTitle}`;
  }

  if (runtimeState?.taskIds?.length > 0) {
    const firstId = String(runtimeState.taskIds[0]);
    const task = todos?.find((t) => String(t.id || t._id) === firstId);
    if (task?.title) return task.title;
  }

  return navContext?.title || sessionTitle || 'Focus Session';
}

export function resolveAuthoritativeSessionContext({
  runtimeState,
  navContext,
  scheduleBlock,
} = {}) {
  const hasAuthoritativeRuntime = Boolean(
    runtimeState &&
      (runtimeState.backendCreated ||
        runtimeState.sessionId ||
        runtimeState.routineStepOccurrenceId ||
        runtimeState.routineOccurrenceId ||
        runtimeState.scheduleBlockId ||
        runtimeState.isScheduled ||
        runtimeState.source)
  );

  const navMatchesRuntime =
    !hasAuthoritativeRuntime ||
    Boolean(
      navContext &&
        ((runtimeState?.routineStepOccurrenceId &&
          navContext.routineStepOccurrenceId === runtimeState.routineStepOccurrenceId) ||
          (runtimeState?.scheduleBlockId &&
            navContext.scheduleBlockId === runtimeState.scheduleBlockId) ||
          (runtimeState?.sessionTitle && navContext.title === runtimeState.sessionTitle))
    );

  const fallbackNav = navMatchesRuntime ? navContext : null;

  const scheduleBlockId =
    runtimeState?.scheduleBlockId || fallbackNav?.scheduleBlockId || null;
  const isScheduled = Boolean(
    runtimeState?.isScheduled ||
      scheduleBlockId ||
      fallbackNav?.source === 'timeline'
  );

  const routineOccurrenceId =
    runtimeState?.routineOccurrenceId || fallbackNav?.routineOccurrenceId || null;
  const routineStepOccurrenceId =
    runtimeState?.routineStepOccurrenceId ||
    fallbackNav?.routineStepOccurrenceId ||
    null;
  const routineTitle =
    runtimeState?.routineTitle || fallbackNav?.routineTitle || null;
  const routineStepTitle =
    runtimeState?.routineStepTitle || fallbackNav?.routineStepTitle || null;

  const source =
    runtimeState?.source ||
    fallbackNav?.source ||
    (isScheduled
      ? 'timeline'
      : routineStepOccurrenceId
        ? 'today'
        : null);

  const startTime =
    runtimeState?.scheduleSnapshot?.startTime ||
    fallbackNav?.startTime ||
    scheduleBlock?.startTime ||
    null;
  const endTime =
    runtimeState?.scheduleSnapshot?.endTime ||
    fallbackNav?.endTime ||
    scheduleBlock?.endTime ||
    null;

  return {
    isScheduled,
    scheduleBlockId,
    routineOccurrenceId,
    routineStepOccurrenceId,
    routineTitle,
    routineStepTitle,
    source,
    startTime,
    endTime,
  };
}

/**
 * Returns the explicit user-selected pause reason for the currently open pause
 * event, or null when no specific reason was chosen yet (avoiding fake defaults
 * like pre-selecting "Break").
 */
export function getActivePauseReason(pauseEvents = [], isPaused = false) {
  if (!isPaused || !Array.isArray(pauseEvents) || pauseEvents.length === 0) {
    return null;
  }
  const latest = pauseEvents[pauseEvents.length - 1];
  if (!latest || latest.endTime) return null;
  const reason = typeof latest.reason === 'string' ? latest.reason.trim() : '';
  if (!reason || reason === 'Manual Pause') return null;
  return reason;
}
