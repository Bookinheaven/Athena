const transformSessionForDashboard = (session) => {
  if (session?._isDashboardSummary) {
    const { _isDashboardSummary, ...summary } = session;
    return summary;
  }

  const s = session.toObject ? session.toObject() : session;
  const segments = Array.isArray(s.sessionSegments) ? s.sessionSegments : [];
  const hasSegments = segments.length > 0;

  const actualFocusDuration = hasSegments
    ? segments
        .filter((h) => h.type === "focus")
        .reduce((acc, h) => acc + Math.max(0, Number(h.duration ?? h.durationSeconds ?? 0) || 0), 0)
    : Math.max(0, Number(s.totalFocusSeconds ?? s.total_focus_seconds ?? 0) || 0);

  const actualBreakDuration = hasSegments
    ? segments
        .filter((h) => h.type === "break")
        .reduce((acc, h) => acc + Math.max(0, Number(h.duration ?? h.durationSeconds ?? 0) || 0), 0)
    : Math.max(0, Number(s.totalBreakSeconds ?? s.total_break_seconds ?? 0) || 0);

  const plannedFocusDuration = hasSegments
    ? segments
        .filter((h) => h.type === "focus")
        .reduce((acc, h) => acc + Math.max(0, Number(h.totalDuration ?? h.totalDurationSeconds ?? 0) || 0), 0)
    : Math.max(0, Number(s.plannedDuration ?? s.plannedDurationSeconds ?? 0) || 0);

  const plannedBreakDuration = hasSegments
    ? segments
        .filter((h) => h.type === "break")
        .reduce((acc, h) => acc + Math.max(0, Number(h.totalDuration ?? h.totalDurationSeconds ?? 0) || 0), 0)
    : Math.max(0, Number(s.sessionSettings?.breakDuration ?? 0) || 0);

  const completedSegments = segments.filter((h) => h.type === "focus" && h.completedAt != null).length;
  const totalSegments = segments.filter((h) => h.type === "focus").length;
  const plannedDuration = s.plannedDuration || s.plannedDurationSeconds || 0;
  const duration = s.duration ?? s.durationSeconds ?? 0;
  const completionType = s.completionType || null;
  const sessionTaskOutcome = s.sessionTaskOutcome || s.session_task_outcome || null;
  const isDone =
    completionType !== null
      ? completionType === "completed"
      : Boolean(s.endedAt != null && plannedDuration == duration);

  const todoList = Array.isArray(s.todos) ? s.todos : [];
  const todosTotal = todoList.length;
  let todosCompleted = 0;
  let todoCompletionStatus = "none";
  if (todosTotal > 0) {
    if (sessionTaskOutcome === "completed" && completionType === "completed") {
      todosCompleted = todosTotal;
      todoCompletionStatus = "completed";
    } else if (sessionTaskOutcome === "not_completed") {
      todosCompleted = 0;
      todoCompletionStatus = "not_completed";
    } else if (sessionTaskOutcome === "partially_completed") {
      todosCompleted = null;
      todoCompletionStatus = "partially_completed";
    } else if (completionType === "abandoned" || completionType === "skipped") {
      todosCompleted = null;
      todoCompletionStatus = completionType;
    } else {
      const hasExplicitStatuses = todoList.every(
        (t) => typeof t?.status === "string" && t.status !== "Unknown"
      );
      if (hasExplicitStatuses && sessionTaskOutcome !== null) {
        todosCompleted = todoList.filter((t) => t.status === "Completed").length;
        todoCompletionStatus = "recorded";
      } else {
        todosCompleted = null;
        todoCompletionStatus = "unknown";
      }
    }
  }

  return {
    id: s._id || s.id,
    title: s.title,
    startedAt: s.startedAt || s.createdAt || null,
    createdAt: s.createdAt,
    endedAt: s.endedAt,
    status: s.status,
    completionType,
    sessionTaskOutcome,
    isDone,
    plannedFocusDuration,
    plannedBreakDuration,
    actualFocusDuration,
    actualBreakDuration,
    completedSegments,
    totalSegments: totalSegments || 0,
    todosCompleted,
    todosTotal,
    todoCompletionStatus,
    feedbackMood: s.sessionFeedback?.mood ?? s.feedback?.mood ?? null,
    feedbackFocus: s.sessionFeedback?.focus ?? s.feedback?.focus ?? null,
    feedbackDistractions: s.sessionFeedback?.distractions ?? s.feedback?.distractions ?? "",
  };
};

export default transformSessionForDashboard;
