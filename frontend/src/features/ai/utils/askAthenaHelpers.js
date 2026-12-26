export const MAX_ASK_QUESTION_LENGTH = 2000;

export const SUGGESTED_QUESTIONS = Object.freeze([
  "What should I focus on today?",
  "What tasks are still unfinished?",
  "Summarize my focus this week.",
  "Am I behind today's plan?",
]);

const SOURCE_LABELS = Object.freeze({
  today_overview: "Today overview",
  "today_overview.routines": "Today's routines",
  unfinished_tasks: "Unfinished tasks",
  today_schedule: "Today's schedule",
  focus_summary: "Focus summary",
  "focus_summary.recent_sessions": "Recent focus sessions",
});

export function validateQuestion(rawQuestion) {
  if (typeof rawQuestion !== "string") {
    return { ok: false, value: "", error: "Enter a question for Athena." };
  }
  const trimmed = rawQuestion.trim();
  if (!trimmed) {
    return { ok: false, value: "", error: "Enter a question before submitting." };
  }
  if (trimmed.length > MAX_ASK_QUESTION_LENGTH) {
    return {
      ok: false,
      value: trimmed,
      error: `Keep your question under ${MAX_ASK_QUESTION_LENGTH} characters.`,
    };
  }
  return { ok: true, value: trimmed, error: "" };
}

export function getSourceLabel(source) {
  if (typeof source !== "string") return "Athena data";
  return SOURCE_LABELS[source] || "Athena data";
}

export function formatTimeWindow(timeWindow) {
  if (!timeWindow || typeof timeWindow !== "object") return null;
  const tz = typeof timeWindow.timezone === "string" && timeWindow.timezone
    ? timeWindow.timezone
    : null;

  if (timeWindow.type === "date_range" && timeWindow.startDate && timeWindow.endDate) {
    return tz
      ? `${timeWindow.startDate} – ${timeWindow.endDate} (${tz})`
      : `${timeWindow.startDate} – ${timeWindow.endDate}`;
  }

  if (timeWindow.date) {
    return tz ? `${timeWindow.date} (${tz})` : String(timeWindow.date);
  }

  return tz;
}

function formatDurationSeconds(seconds) {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

/**
 * Formats a backend-grounded fact's structured value into a readable string
 * without exposing raw JSON or internal evidence IDs.
 */
export function formatGroundedFactValue(fact) {
  if (!fact || typeof fact !== "object") return "";
  const { id, value } = fact;

  if (value === null || value === undefined) {
    return "Unavailable";
  }

  if (typeof value === "number") {
    if (typeof id === "string" && id.endsWith("_seconds")) {
      return formatDurationSeconds(value);
    }
    if (typeof id === "string" && id.endsWith("_minutes")) {
      return `${value}m`;
    }
    if (id === "today.current_streak") {
      return `${value} ${value === 1 ? "day" : "days"}`;
    }
    return String(value);
  }

  if (typeof value === "string" || typeof value === "boolean") {
    return String(value);
  }

  if (typeof value === "object" && !Array.isArray(value)) {
    const parts = [];
    if (typeof value.totalMatching === "number") {
      parts.push(`${value.totalMatching} total`);
      if (typeof value.returnedCount === "number") {
        parts.push(`showing ${value.returnedCount}`);
      }
    }
    if (typeof value.totalBlocks === "number") {
      parts.push(`${value.totalBlocks} block${value.totalBlocks === 1 ? "" : "s"}`);
      if (typeof value.remainingScheduledMinutes === "number") {
        parts.push(`${value.remainingScheduledMinutes}m remaining`);
      }
    }
    if (value.status) {
      parts.push(
        value.completionType ? `${value.status} (${value.completionType})` : String(value.status)
      );
    }
    if (value.priority) parts.push(`${value.priority} priority`);
    if (typeof value.estimatedMinutes === "number") {
      parts.push(`${value.estimatedMinutes}m est.`);
    }
    if (typeof value.durationMinutes === "number") {
      parts.push(`${value.durationMinutes}m`);
    }
    if (value.startTime && value.endTime) {
      parts.push(`${value.startTime}–${value.endTime}`);
    } else if (value.startTime) {
      parts.push(String(value.startTime));
    }
    if (typeof value.actualFocusSeconds === "number") {
      parts.push(`actual focus ${formatDurationSeconds(value.actualFocusSeconds)}`);
    }
    if (typeof value.totalSteps === "number" && value.totalSteps > 0) {
      parts.push(`${value.completedSteps ?? 0}/${value.totalSteps} steps`);
    }
    if (value.plannedDate) parts.push(`planned ${value.plannedDate}`);
    if (value.dueDate) parts.push(`due ${value.dueDate}`);
    if (value.isOverdue === true) parts.push("overdue");
    if (typeof value.todosCompleted === "number" && typeof value.todosTotal === "number") {
      parts.push(`${value.todosCompleted}/${value.todosTotal} tasks completed`);
    } else if (value.todoCompletionStatus && value.todoCompletionStatus !== "none") {
      parts.push(`tasks: ${String(value.todoCompletionStatus).replace(/_/g, " ")}`);
    }
    if (parts.length > 0) return parts.join(" · ");
  }

  return typeof fact.statement === "string" ? fact.statement : "";
}

function isPlainObject(v) {
  return Boolean(v && typeof v === "object" && !Array.isArray(v));
}

function isValidGroundedFact(entry) {
  return (
    isPlainObject(entry) &&
    typeof entry.id === "string" &&
    entry.id.trim().length > 0 &&
    typeof entry.source === "string" &&
    entry.source.trim().length > 0 &&
    typeof entry.label === "string" &&
    entry.label.trim().length > 0 &&
    Object.prototype.hasOwnProperty.call(entry, "value")
  );
}

function isValidGroundedTask(entry) {
  return (
    isPlainObject(entry) &&
    typeof entry.id === "string" &&
    entry.id.trim().length > 0 &&
    typeof entry.title === "string" &&
    entry.title.trim().length > 0 &&
    typeof entry.status === "string" &&
    typeof entry.priority === "string"
  );
}

function isValidSuggestion(entry) {
  return (
    isPlainObject(entry) &&
    typeof entry.title === "string" &&
    entry.title.trim().length > 0 &&
    typeof entry.rationale === "string" &&
    entry.rationale.trim().length > 0 &&
    (entry.groundedTasks === undefined ||
      (Array.isArray(entry.groundedTasks) && entry.groundedTasks.every(isValidGroundedTask)))
  );
}

/**
 * Strictly validates the `/api/ai/ask` response payload.
 * Intentionally ignores `answer.facts` (free-form string array) and accepts ONLY
 * structured backend-verified `answer.groundedFacts` as the factual evidence source.
 */
export function validateAskAthenaResponse(payload) {
  if (!isPlainObject(payload) || payload.success !== true || !isPlainObject(payload.answer)) {
    return {
      ok: false,
      reason: "invalid_envelope",
      error: "Athena returned an unexpected response format. Please try again.",
    };
  }

  const { answer, meta } = payload;

  if (typeof answer.summary !== "string" || !answer.summary.trim()) {
    return {
      ok: false,
      reason: "missing_summary",
      error: "Athena returned an incomplete response. Please try again.",
    };
  }

  const rawGrounded = answer.groundedFacts === undefined ? [] : answer.groundedFacts;
  const rawSuggestions = answer.suggestions === undefined ? [] : answer.suggestions;
  const rawWarnings = answer.warnings === undefined ? [] : answer.warnings;

  if (
    !Array.isArray(rawGrounded) ||
    !Array.isArray(rawSuggestions) ||
    !Array.isArray(rawWarnings)
  ) {
    return {
      ok: false,
      reason: "invalid_array_field",
      error: "Athena returned an unexpected response format. Please try again.",
    };
  }

  if (!rawGrounded.every(isValidGroundedFact)) {
    return {
      ok: false,
      reason: "invalid_grounded_fact",
      error: "Athena returned data that could not be verified. Please try again.",
    };
  }
  if (!rawSuggestions.every(isValidSuggestion)) {
    return {
      ok: false,
      reason: "invalid_suggestion",
      error: "Athena returned data that could not be verified. Please try again.",
    };
  }
  if (!rawWarnings.every((w) => typeof w === "string")) {
    return {
      ok: false,
      reason: "invalid_warnings",
      error: "Athena returned data that could not be verified. Please try again.",
    };
  }

  const safeMeta = isPlainObject(meta) ? meta : {};
  const safeGrounding = isPlainObject(safeMeta.grounding) ? safeMeta.grounding : {};
  const rawActivity = isPlainObject(answer.activitySummary) ? answer.activitySummary : null;

  const rawTasks = isPlainObject(rawActivity?.tasks) ? rawActivity.tasks : null;
  const normalizedTasks =
    rawTasks && Array.isArray(rawTasks.items) && rawTasks.items.every(isValidGroundedTask)
      ? {
          totalMatching: Number.isInteger(rawTasks.totalMatching)
            ? rawTasks.totalMatching
            : rawTasks.items.length,
          returnedCount: Number.isInteger(rawTasks.returnedCount)
            ? rawTasks.returnedCount
            : rawTasks.items.length,
          truncated: Boolean(rawTasks.truncated),
          unfinishedTodayCount: Number.isInteger(rawTasks.unfinishedTodayCount)
            ? rawTasks.unfinishedTodayCount
            : null,
          items: rawTasks.items.map((t) => ({
            id: t.id,
            title: t.title.trim(),
            status: t.status,
            priority: t.priority,
            estimatedMinutes:
              Number.isInteger(t.estimatedMinutes) && t.estimatedMinutes > 0
                ? t.estimatedMinutes
                : null,
            dueDate: typeof t.dueDate === "string" ? t.dueDate : null,
            plannedDate: typeof t.plannedDate === "string" ? t.plannedDate : null,
            isPlannedToday: Boolean(t.isPlannedToday),
            isOverdue: t.isOverdue === true ? true : t.isOverdue === false ? false : null,
            isSubtask: Boolean(t.isSubtask),
          })),
        }
      : null;

  const activitySummary = rawActivity
    ? {
        origin: "backend_deterministic",
        timezone: typeof rawActivity.timezone === "string" ? rawActivity.timezone : "UTC",
        productDate: typeof rawActivity.productDate === "string" ? rawActivity.productDate : null,
        focusWindow: isPlainObject(rawActivity.focusWindow) ? rawActivity.focusWindow : null,
        truncated: Boolean(rawActivity.truncated),
        today: isPlainObject(rawActivity.today) ? rawActivity.today : null,
        focus: isPlainObject(rawActivity.focus) ? rawActivity.focus : null,
        tasks: normalizedTasks,
        missingMetrics: Array.isArray(rawActivity.missingMetrics)
          ? rawActivity.missingMetrics.filter((m) => typeof m === "string" && m.trim())
          : [],
      }
    : null;

  return {
    ok: true,
    data: {
      activitySummary,
      summary: answer.summary.trim(),
      groundedFacts: rawGrounded.map((fact) => ({
        id: fact.id,
        source: fact.source,
        label: fact.label.trim(),
        value: fact.value,
        timeWindow: isPlainObject(fact.timeWindow) ? fact.timeWindow : null,
        truncated: Boolean(fact.truncated),
      })),
      suggestions: rawSuggestions.map((s) => ({
        title: s.title.trim(),
        rationale: s.rationale.trim(),
        priority:
          s.priority === "low" || s.priority === "medium" || s.priority === "high"
            ? s.priority
            : undefined,
        groundedTasks: Array.isArray(s.groundedTasks)
          ? s.groundedTasks.map((t) => ({
              id: t.id,
              title: t.title.trim(),
              status: t.status,
              priority: t.priority,
              estimatedMinutes:
                Number.isInteger(t.estimatedMinutes) && t.estimatedMinutes > 0
                  ? t.estimatedMinutes
                  : null,
              dueDate: typeof t.dueDate === "string" ? t.dueDate : null,
              plannedDate: typeof t.plannedDate === "string" ? t.plannedDate : null,
              isPlannedToday: Boolean(t.isPlannedToday),
              isOverdue: t.isOverdue === true ? true : t.isOverdue === false ? false : null,
            }))
          : [],
      })),
      confidence:
        answer.confidence === "low" ||
        answer.confidence === "medium" ||
        answer.confidence === "high"
          ? answer.confidence
          : undefined,
      warnings: rawWarnings.map((w) => w.trim()).filter(Boolean).slice(0, 5),
      meta: {
        timezone: typeof safeMeta.timezone === "string" ? safeMeta.timezone : "UTC",
        productDate: typeof safeMeta.productDate === "string" ? safeMeta.productDate : null,
        asOf: typeof safeMeta.asOf === "string" ? safeMeta.asOf : null,
        focusWindow: isPlainObject(safeMeta.focusWindow) ? safeMeta.focusWindow : null,
        truncated: Boolean(safeMeta.truncated || safeGrounding.truncated),
        ignoredRefCount:
          Number.isInteger(safeGrounding.ignoredRefCount) && safeGrounding.ignoredRefCount > 0
            ? safeGrounding.ignoredRefCount
            : 0,
        unavailableRefCount:
          Number.isInteger(safeGrounding.unavailableRefCount) &&
          safeGrounding.unavailableRefCount > 0
            ? safeGrounding.unavailableRefCount
            : 0,
        ignoredTaskRefCount:
          Number.isInteger(safeGrounding.ignoredTaskRefCount) &&
          safeGrounding.ignoredTaskRefCount > 0
            ? safeGrounding.ignoredTaskRefCount
            : 0,
        modelSummaryVerified: false,
      },
    },
  };
}

/**
 * Maps API, network, timeout, and cancellation errors into safe, user-facing messages.
 * Never exposes stack traces, internal provider names, base URLs, or raw errors.
 */
export function mapAiError(error) {
  if (!error) {
    return {
      code: "UNKNOWN",
      title: "Request failed",
      message: "Unable to get a response from Ask Athena. Please try again.",
      retryable: true,
      cancelled: false,
      action: null,
    };
  }

  if (error.name === "AbortError" || error.code === "AI_REQUEST_ABORTED") {
    return {
      code: "AI_REQUEST_ABORTED",
      title: "Request cancelled",
      message: "You cancelled this request.",
      retryable: true,
      cancelled: true,
      action: null,
    };
  }

  if (error.isTimeout || error.name === "TimeoutError" || error.code === "AI_PROVIDER_TIMEOUT") {
    return {
      code: "AI_PROVIDER_TIMEOUT",
      title: "Request timed out",
      message: "Ask Athena took too long to respond. Please try again in a moment.",
      retryable: true,
      cancelled: false,
      action: null,
    };
  }

  const code = error.code || error.data?.code || "";
  const status = error.status;
  const rawMessage = typeof error.message === "string" ? error.message.toLowerCase() : "";

  if (code === "AI_DISABLED") {
    return {
      code: "AI_DISABLED",
      title: "Ask Athena is unavailable",
      message: "AI assistance is currently disabled on this server.",
      retryable: false,
      cancelled: false,
      action: null,
    };
  }

  if (code === "AI_CONSENT_REQUIRED") {
    return {
      code: "AI_CONSENT_REQUIRED",
      title: "Enable Ask Athena to continue",
      message:
        "Allow Athena to share bounded productivity context with the configured AI provider in Settings.",
      retryable: false,
      cancelled: false,
      action: "open_settings",
    };
  }

  if (code === "AI_RATE_LIMITED" || status === 429) {
    const isConcurrent = rawMessage.includes("concurrent");
    return {
      code: isConcurrent ? "AI_CONCURRENT_LIMIT" : "AI_RATE_LIMITED",
      title: isConcurrent ? "Request already in progress" : "Rate limit reached",
      message: isConcurrent
        ? "Too many Ask Athena requests are running right now. Wait for them to finish and try again."
        : "You have reached the temporary Ask Athena limit. Please wait a few minutes and try again.",
      retryable: true,
      cancelled: false,
      action: null,
    };
  }

  if (code === "AI_PROVIDER_UNAVAILABLE" || status === 503) {
    return {
      code: "AI_PROVIDER_UNAVAILABLE",
      title: "Service temporarily unavailable",
      message:
        "Ask Athena or its supporting service is temporarily unavailable. Your workspace data is unaffected.",
      retryable: true,
      cancelled: false,
      action: null,
    };
  }

  if (code === "AI_MALFORMED_OUTPUT" || error.isMalformed || status === 502) {
    return {
      code: "AI_MALFORMED_OUTPUT",
      title: "Could not verify response",
      message: "Athena received an incomplete or invalid response and discarded it. Please try again.",
      retryable: true,
      cancelled: false,
      action: null,
    };
  }

  if (error.isNetworkError || status === undefined) {
    return {
      code: "NETWORK_ERROR",
      title: "Connection problem",
      message: "Unable to reach Athena right now. Check your connection and try again.",
      retryable: true,
      cancelled: false,
      action: null,
    };
  }

  if (code === "AI_INVALID_REQUEST" || status === 400) {
    const isQuestionValidation =
      rawMessage.includes("question") ||
      rawMessage.includes("character") ||
      rawMessage.includes("unsupported field");
    if (isQuestionValidation) {
      return {
        code: "AI_INVALID_REQUEST",
        title: "Check your question",
        message: "Please enter a valid question between 1 and 2000 characters.",
        retryable: false,
        cancelled: false,
        action: null,
      };
    }
    return {
      code: "AI_INVALID_REQUEST",
      title: "Unable to prepare request",
      message:
        "Athena could not prepare this request from your current workspace snapshot. Please try again.",
      retryable: true,
      cancelled: false,
      action: null,
    };
  }

  if (status === 401) {
    return {
      code: "UNAUTHORIZED",
      title: "Session expired",
      message: "Please sign in again to use Ask Athena.",
      retryable: false,
      cancelled: false,
      action: null,
    };
  }

  return {
    code: "UNKNOWN",
    title: "Unable to answer right now",
    message: "Something went wrong while processing your question. Please try again.",
    retryable: true,
    cancelled: false,
    action: null,
  };
}
