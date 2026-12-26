/**
 * Backend-owned factual evidence catalog and reference resolver for Ask Athena.
 *
 * Security & accuracy invariants:
 * - Facts originate strictly from the authenticated, allowlisted, bounded backend
 *   context snapshot (`preparedContext`) that was actually supplied to the model.
 * - Model outputs may only reference catalog IDs (`factRefs`). Models cannot inject
 *   free-form statements, numbers, or statuses into the factual response section.
 * - Unknown/invented references are ignored and counted without echoing arbitrary text.
 * - Null/missing context fields are never coerced to 0; they are tracked as unavailable.
 * - Preserves source and time-window metadata and never includes PII, descriptions, or notes.
 */

import { AI_SCHEMA_LIMITS } from "./aiSchemas.js";

const SAFE_FACT_ID_REGEX = /^[a-zA-Z0-9._:-]+$/;
const MAX_ENTITY_ID_CHARS = 64;
const MAX_AVAILABLE_FACT_IDS = 60;

function isSafeEntityId(id) {
  return (
    typeof id === "string" &&
    id.length >= 1 &&
    id.length <= MAX_ENTITY_ID_CHARS &&
    /^[a-zA-Z0-9._-]+$/.test(id)
  );
}

function formatDurationSeconds(seconds) {
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  if (sec < 60) return `${sec}s`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

function formatShortDateWindow(windowMeta) {
  if (!windowMeta) return "";
  if (windowMeta.type === "date_range" && windowMeta.startDate && windowMeta.endDate) {
    return `${windowMeta.startDate} to ${windowMeta.endDate}`;
  }
  if (windowMeta.date) {
    return windowMeta.date;
  }
  return "";
}

function addFact(catalog, fact) {
  if (!fact || typeof fact.id !== "string" || !SAFE_FACT_ID_REGEX.test(fact.id)) {
    return;
  }
  catalog.factsById.set(fact.id, Object.freeze(fact));
  if (catalog.availableIds.length < MAX_AVAILABLE_FACT_IDS) {
    catalog.availableIds.push(fact.id);
  }
}

function addScalarOrMissing(
  catalog,
  { id, source, label, value, isAvailable, statement, timeWindow, truncated = false }
) {
  if (!isAvailable) {
    catalog.missingFieldIds.add(id);
    return;
  }
  addFact(catalog, {
    id,
    source,
    label,
    value,
    statement,
    timeWindow,
    ...(truncated ? { truncated: true } : {}),
  });
}

/**
 * Builds a bounded, backend-owned catalog of verifiable facts from the exact
 * allowlisted context snapshot returned by `prepareAllowlistedContext()`.
 *
 * @param {Record<string, any>} context - Prepared allowlisted context
 * @param {Record<string, any>} [contextMeta] - Metadata from `contextAssembler`
 */
export function buildEvidenceCatalog(context = {}, contextMeta = {}) {
  const safeContext = context && typeof context === "object" ? context : {};
  const factsMeta = safeContext.factsMeta || {};

  const timezone = factsMeta.timezone || contextMeta?.timezone || "UTC";
  const productDate = factsMeta.productDate || contextMeta?.productDate || null;
  const focusStart =
    factsMeta.focusWindowStart || contextMeta?.focusWindow?.startDate || null;
  const focusEnd =
    factsMeta.focusWindowEnd || contextMeta?.focusWindow?.endDate || null;
  const focusRangeDays =
    factsMeta.focusRangeDays || contextMeta?.focusWindow?.rangeDays || null;

  const dayWindow = Object.freeze({
    type: "product_date",
    ...(productDate ? { date: productDate } : {}),
    timezone,
  });

  const focusWindow = Object.freeze({
    type: "date_range",
    ...(focusStart ? { startDate: focusStart } : {}),
    ...(focusEnd ? { endDate: focusEnd } : {}),
    ...(Number.isInteger(focusRangeDays) ? { rangeDays: focusRangeDays } : {}),
    timezone,
  });

  const catalog = {
    factsById: new Map(),
    availableIds: [],
    missingFieldIds: new Set(),
    truncatedSections: [],
  };

  if (contextMeta?.truncated) {
    catalog.truncatedSections.push("context");
  }

  const dayLabel = formatShortDateWindow(dayWindow);
  const daySuffix = dayLabel ? ` (${dayLabel}, ${timezone})` : "";

  // 1. Today overview
  const overview = safeContext.todayOverview;
  if (overview && typeof overview === "object") {
    const counts = overview.counts && typeof overview.counts === "object" ? overview.counts : {};
    const routinesTruncated = Boolean(overview.routinesTruncated);
    if (routinesTruncated) catalog.truncatedSections.push("today_overview.routines");

    const scalarCounts = [
      ["today.planned_tasks", "plannedTasksToday", "Planned tasks today"],
      ["today.completed_tasks", "completedTasksToday", "Completed tasks today"],
      ["today.unfinished_tasks", "unfinishedTasksToday", "Unfinished tasks today"],
      ["today.overdue_tasks", "overdueTasks", "Overdue tasks"],
      ["today.total_unfinished_tasks", "totalUnfinishedTasks", "Total unfinished tasks"],
      ["today.scheduled_blocks", "scheduledBlocksToday", "Scheduled blocks today"],
      ["today.routines_planned", "routinesPlannedToday", "Routines planned today"],
      ["today.routines_completed", "routinesCompletedToday", "Routines completed today"],
    ];

    for (const [id, key, label] of scalarCounts) {
      const raw = counts[key];
      const available = Number.isInteger(raw) && raw >= 0;
      addScalarOrMissing(catalog, {
        id,
        source: "today_overview",
        label,
        value: available ? raw : null,
        isAvailable: available,
        statement: `${label}${daySuffix}: ${raw}.`,
        timeWindow: dayWindow,
      });
    }

    const focusMins = overview.focusMinutesToday;
    const focusMinsOk = typeof focusMins === "number" && Number.isFinite(focusMins) && focusMins >= 0;
    addScalarOrMissing(catalog, {
      id: "today.focus_minutes",
      source: "today_overview",
      label: "Focus minutes today",
      value: focusMinsOk ? focusMins : null,
      isAvailable: focusMinsOk,
      statement: `Focus minutes today${daySuffix}: ${focusMins}m.`,
      timeWindow: dayWindow,
    });

    const targetMins = overview.dailyTargetMinutes;
    const targetOk = Number.isInteger(targetMins) && targetMins > 0;
    addScalarOrMissing(catalog, {
      id: "today.daily_target_minutes",
      source: "today_overview",
      label: "Daily focus target",
      value: targetOk ? targetMins : null,
      isAvailable: targetOk,
      statement: `Daily focus target${daySuffix}: ${targetMins}m.`,
      timeWindow: dayWindow,
    });

    const streak = overview.currentStreak;
    const streakOk = Number.isInteger(streak) && streak >= 0;
    addScalarOrMissing(catalog, {
      id: "today.current_streak",
      source: "today_overview",
      label: "Current streak",
      value: streakOk ? streak : null,
      isAvailable: streakOk,
      statement: `Current streak as of ${dayLabel || "today"} (${timezone}): ${streak} ${streak === 1 ? "day" : "days"}.`,
      timeWindow: dayWindow,
    });

    if (Array.isArray(overview.routines)) {
      for (const r of overview.routines) {
        if (!r || !isSafeEntityId(r.id)) continue;
        const details = [`status: ${r.status}`];
        if (Number.isInteger(r.totalSteps) && r.totalSteps > 0) {
          details.push(`${r.completedSteps}/${r.totalSteps} steps`);
        }
        if (Number.isInteger(r.estimatedMinutes) && r.estimatedMinutes >= 0) {
          details.push(`${r.estimatedMinutes}m est.`);
        }
        if (typeof r.targetTime === "string" && r.targetTime) {
          details.push(`target ${r.targetTime}`);
        }
        addFact(catalog, {
          id: `routine:${r.id}`,
          source: "today_overview.routines",
          label: `Routine: ${r.title}`,
          value: Object.freeze({
            title: r.title,
            status: r.status,
            completedSteps: r.completedSteps,
            totalSteps: r.totalSteps,
            estimatedMinutes: r.estimatedMinutes ?? null,
            targetTime: r.targetTime ?? null,
          }),
          statement: `Routine "${r.title}"${daySuffix} — ${details.join(", ")}.`,
          timeWindow: dayWindow,
          ...(routinesTruncated ? { truncated: true } : {}),
        });
      }
    }
  } else {
    for (const missing of [
      "today.planned_tasks",
      "today.completed_tasks",
      "today.unfinished_tasks",
      "today.overdue_tasks",
      "today.total_unfinished_tasks",
      "today.scheduled_blocks",
      "today.routines_planned",
      "today.routines_completed",
      "today.focus_minutes",
      "today.daily_target_minutes",
      "today.current_streak",
    ]) {
      catalog.missingFieldIds.add(missing);
    }
  }

  // 2. Unfinished tasks
  const unfinished = safeContext.unfinishedTasks;
  if (unfinished && typeof unfinished === "object") {
    const truncated = Boolean(unfinished.truncated);
    if (truncated) catalog.truncatedSections.push("unfinished_tasks");

    if (
      Number.isInteger(unfinished.totalMatching) &&
      Number.isInteger(unfinished.returnedCount)
    ) {
      addFact(catalog, {
        id: "tasks.summary",
        source: "unfinished_tasks",
        label: "Unfinished tasks snapshot",
        value: Object.freeze({
          totalMatching: unfinished.totalMatching,
          returnedCount: unfinished.returnedCount,
          truncated,
        }),
        statement: `Unfinished tasks${daySuffix}: ${unfinished.totalMatching} total (showing ${unfinished.returnedCount}${truncated ? ", truncated" : ""}).`,
        timeWindow: dayWindow,
        ...(truncated ? { truncated: true } : {}),
      });
    }

    if (Array.isArray(unfinished.tasks)) {
      for (const t of unfinished.tasks) {
        if (!t || !isSafeEntityId(t.id)) continue;
        const parts = [`status: ${t.status}`, `priority: ${t.priority}`];
        if (Number.isInteger(t.estimatedMinutes) && t.estimatedMinutes > 0) {
          parts.push(`estimate: ${t.estimatedMinutes}m`);
        }
        if (t.plannedDate) parts.push(`planned: ${t.plannedDate}`);
        if (t.dueDate) parts.push(`due: ${t.dueDate}`);
        if (t.isOverdue === true) parts.push("overdue");
        addFact(catalog, {
          id: `task:${t.id}`,
          source: "unfinished_tasks",
          label: `Task: ${t.title}`,
          value: Object.freeze({
            title: t.title,
            status: t.status,
            priority: t.priority,
            estimatedMinutes: t.estimatedMinutes ?? null,
            dueDate: t.dueDate ?? null,
            plannedDate: t.plannedDate ?? null,
            isPlannedToday: Boolean(t.isPlannedToday),
            isOverdue: t.isOverdue ?? null,
            isSubtask: Boolean(t.isSubtask),
          }),
          statement: `Task "${t.title}" — ${parts.join(", ")}.`,
          timeWindow: dayWindow,
          ...(truncated ? { truncated: true } : {}),
        });
      }
    }
  } else {
    catalog.missingFieldIds.add("tasks.summary");
  }

  // 3. Today schedule
  const schedule = safeContext.todaySchedule;
  if (schedule && typeof schedule === "object") {
    const truncated = Boolean(schedule.truncated);
    if (truncated) catalog.truncatedSections.push("today_schedule");

    if (
      Number.isInteger(schedule.totalBlocks) &&
      Number.isInteger(schedule.remainingScheduledMinutes)
    ) {
      addFact(catalog, {
        id: "schedule.summary",
        source: "today_schedule",
        label: "Today schedule snapshot",
        value: Object.freeze({
          totalBlocks: schedule.totalBlocks,
          returnedCount: Number.isInteger(schedule.returnedCount) ? schedule.returnedCount : 0,
          remainingScheduledMinutes: schedule.remainingScheduledMinutes,
          truncated,
        }),
        statement: `Schedule${daySuffix}: ${schedule.totalBlocks} block(s), ${schedule.remainingScheduledMinutes}m remaining${truncated ? " (truncated)" : ""}.`,
        timeWindow: dayWindow,
        ...(truncated ? { truncated: true } : {}),
      });
    }

    if (Array.isArray(schedule.blocks)) {
      for (const b of schedule.blocks) {
        if (!b || !isSafeEntityId(b.id)) continue;
        const timeRange =
          b.startTime && b.endTime
            ? `${b.startTime}-${b.endTime}`
            : b.startTime || "unscheduled time";
        const parts = [timeRange];
        if (Number.isInteger(b.durationMinutes) && b.durationMinutes >= 0) {
          parts.push(`${b.durationMinutes}m`);
        }
        parts.push(`status: ${b.status}`);
        addFact(catalog, {
          id: `schedule:${b.id}`,
          source: "today_schedule",
          label: `Schedule: ${b.title}`,
          value: Object.freeze({
            kind: b.kind,
            title: b.title,
            startTime: b.startTime ?? null,
            endTime: b.endTime ?? null,
            durationMinutes: b.durationMinutes ?? null,
            status: b.status,
          }),
          statement: `Schedule block "${b.title}" (${parts.join(", ")}).`,
          timeWindow: dayWindow,
          ...(truncated ? { truncated: true } : {}),
        });
      }
    }
  } else {
    catalog.missingFieldIds.add("schedule.summary");
  }

  // 4. Focus summary
  const focus = safeContext.focusSummary;
  const focusLabel = formatShortDateWindow(focusWindow);
  const focusSuffix = focusLabel ? ` (${focusLabel}, ${timezone})` : "";

  if (focus && typeof focus === "object") {
    const truncated = Boolean(focus.truncated);
    if (truncated) catalog.truncatedSections.push("focus_summary");
    const totals = focus.totals && typeof focus.totals === "object" ? focus.totals : {};

    const countOk = Number.isInteger(totals.sessionsCount) && totals.sessionsCount >= 0;
    addScalarOrMissing(catalog, {
      id: "focus.sessions_count",
      source: "focus_summary",
      label: "Focus sessions count",
      value: countOk ? totals.sessionsCount : null,
      isAvailable: countOk,
      statement: `Focus sessions${focusSuffix}: ${totals.sessionsCount}.`,
      timeWindow: focusWindow,
      truncated,
    });

    const compOk = Number.isInteger(totals.sessionsCompleted) && totals.sessionsCompleted >= 0;
    addScalarOrMissing(catalog, {
      id: "focus.sessions_completed",
      source: "focus_summary",
      label: "Completed focus sessions",
      value: compOk ? totals.sessionsCompleted : null,
      isAvailable: compOk,
      statement: `Completed focus sessions${focusSuffix}: ${totals.sessionsCompleted}.`,
      timeWindow: focusWindow,
      truncated,
    });

    const abanOk = Number.isInteger(totals.sessionsAbandoned) && totals.sessionsAbandoned >= 0;
    addScalarOrMissing(catalog, {
      id: "focus.sessions_abandoned",
      source: "focus_summary",
      label: "Abandoned focus sessions",
      value: abanOk ? totals.sessionsAbandoned : null,
      isAvailable: abanOk,
      statement: `Abandoned focus sessions${focusSuffix}: ${totals.sessionsAbandoned}.`,
      timeWindow: focusWindow,
      truncated,
    });

    const actualSecOk =
      Number.isInteger(totals.actualFocusSeconds) && totals.actualFocusSeconds >= 0;
    addScalarOrMissing(catalog, {
      id: "focus.actual_focus_seconds",
      source: "focus_summary",
      label: "Actual focus duration",
      value: actualSecOk ? totals.actualFocusSeconds : null,
      isAvailable: actualSecOk,
      statement: `Actual focus time${focusSuffix}: ${formatDurationSeconds(totals.actualFocusSeconds)} (${totals.actualFocusSeconds}s).`,
      timeWindow: focusWindow,
      truncated,
    });

    const actualBreakOk =
      Number.isInteger(totals.actualBreakSeconds) && totals.actualBreakSeconds >= 0;
    addScalarOrMissing(catalog, {
      id: "focus.actual_break_seconds",
      source: "focus_summary",
      label: "Actual break duration",
      value: actualBreakOk ? totals.actualBreakSeconds : null,
      isAvailable: actualBreakOk,
      statement: `Actual break time${focusSuffix}: ${formatDurationSeconds(totals.actualBreakSeconds)} (${totals.actualBreakSeconds}s).`,
      timeWindow: focusWindow,
      truncated,
    });

    const plannedSecOk =
      Number.isInteger(totals.plannedFocusSeconds) && totals.plannedFocusSeconds >= 0;
    addScalarOrMissing(catalog, {
      id: "focus.planned_focus_seconds",
      source: "focus_summary",
      label: "Planned focus duration",
      value: plannedSecOk ? totals.plannedFocusSeconds : null,
      isAvailable: plannedSecOk,
      statement: `Planned focus time${focusSuffix}: ${formatDurationSeconds(totals.plannedFocusSeconds)} (${totals.plannedFocusSeconds}s).`,
      timeWindow: focusWindow,
      truncated,
    });

    const moodOk = typeof totals.avgMood === "number" && Number.isFinite(totals.avgMood);
    addScalarOrMissing(catalog, {
      id: "focus.avg_mood",
      source: "focus_summary",
      label: "Average mood",
      value: moodOk ? totals.avgMood : null,
      isAvailable: moodOk,
      statement: `Average session mood${focusSuffix}: ${totals.avgMood}.`,
      timeWindow: focusWindow,
      truncated,
    });

    const qualityOk =
      typeof totals.avgFocusQuality === "number" && Number.isFinite(totals.avgFocusQuality);
    addScalarOrMissing(catalog, {
      id: "focus.avg_focus_quality",
      source: "focus_summary",
      label: "Average focus quality",
      value: qualityOk ? totals.avgFocusQuality : null,
      isAvailable: qualityOk,
      statement: `Average focus quality${focusSuffix}: ${totals.avgFocusQuality}.`,
      timeWindow: focusWindow,
      truncated,
    });

    const scoreOk =
      Number.isInteger(totals.productivityScore) && totals.productivityScore >= 0;
    addScalarOrMissing(catalog, {
      id: "focus.productivity_score",
      source: "focus_summary",
      label: "Productivity score",
      value: scoreOk ? totals.productivityScore : null,
      isAvailable: scoreOk,
      statement: `Productivity score${focusSuffix}: ${totals.productivityScore}.`,
      timeWindow: focusWindow,
      truncated,
    });

    if (Array.isArray(focus.recentSessions)) {
      for (const s of focus.recentSessions) {
        if (!s || !isSafeEntityId(s.id)) continue;
        const outcome = s.completionType ? `${s.status} (${s.completionType})` : s.status;
        const todoNote =
          s.todosCompleted === null || s.todosCompleted === undefined
            ? `tasks outcome: ${s.todoCompletionStatus}`
            : `tasks completed: ${s.todosCompleted}/${s.todosTotal}`;
        addFact(catalog, {
          id: `session:${s.id}`,
          source: "focus_summary.recent_sessions",
          label: `Session: ${s.title}`,
          value: Object.freeze({
            title: s.title,
            productDate: s.productDate ?? null,
            status: s.status,
            completionType: s.completionType ?? null,
            actualFocusSeconds: s.actualFocusSeconds,
            plannedFocusSeconds: s.plannedFocusSeconds,
            todosTotal: s.todosTotal,
            todosCompleted: s.todosCompleted ?? null,
            todoCompletionStatus: s.todoCompletionStatus,
          }),
          statement: `Session "${s.title}"${s.productDate ? ` (${s.productDate})` : ""} — ${outcome}, actual focus: ${formatDurationSeconds(s.actualFocusSeconds)}, ${todoNote}.`,
          timeWindow: focusWindow,
          ...(truncated ? { truncated: true } : {}),
        });
      }
    }
  } else {
    for (const missing of [
      "focus.sessions_count",
      "focus.sessions_completed",
      "focus.sessions_abandoned",
      "focus.actual_focus_seconds",
      "focus.actual_break_seconds",
      "focus.planned_focus_seconds",
      "focus.avg_mood",
      "focus.avg_focus_quality",
      "focus.productivity_score",
    ]) {
      catalog.missingFieldIds.add(missing);
    }
  }

  return catalog;
}

/**
 * Resolves model-supplied `factRefs` strictly against the backend evidence catalog.
 *
 * - Deduplicates valid references while preserving order.
 * - Caps resolved facts to `maxFacts` (`AI_SCHEMA_LIMITS.maxFacts`).
 * - Safely ignores unknown/invented IDs without echoing them back.
 * - Separates unavailable/null metrics from completely invented IDs.
 *
 * @param {unknown} rawFactRefs
 * @param {ReturnType<typeof buildEvidenceCatalog>} catalog
 * @param {{ maxFacts?: number, contextMeta?: Record<string, any> }} [options]
 */
export function resolveGroundedFacts(rawFactRefs, catalog, options = {}) {
  const maxFacts =
    Number.isInteger(options.maxFacts) && options.maxFacts > 0
      ? Math.min(options.maxFacts, AI_SCHEMA_LIMITS.maxFacts)
      : AI_SCHEMA_LIMITS.maxFacts;
  const refs = Array.isArray(rawFactRefs) ? rawFactRefs : [];
  const seen = new Set();
  const groundedFacts = [];
  let ignoredRefCount = 0;
  let unavailableRefCount = 0;
  let truncatedByCap = false;

  for (const rawRef of refs) {
    if (typeof rawRef !== "string") {
      ignoredRefCount += 1;
      continue;
    }
    const refId = rawRef.trim();
    if (!refId || !SAFE_FACT_ID_REGEX.test(refId)) {
      ignoredRefCount += 1;
      continue;
    }
    if (seen.has(refId)) continue;
    seen.add(refId);

    const fact = catalog?.factsById?.get(refId);
    if (fact) {
      if (groundedFacts.length >= maxFacts) {
        truncatedByCap = true;
        continue;
      }
      groundedFacts.push(fact);
    } else if (catalog?.missingFieldIds?.has(refId)) {
      unavailableRefCount += 1;
    } else {
      ignoredRefCount += 1;
    }
  }

  const contextTruncated = Boolean(
    options.contextMeta?.anyToolTruncated ||
      options.contextMeta?.truncated ||
      (catalog?.truncatedSections?.length || 0) > 0
  );

  const backendWarnings = [];
  if (contextTruncated) {
    backendWarnings.push(
      "Some Athena records were truncated to fit context limits; referenced snapshots may be partial."
    );
  }
  if (unavailableRefCount > 0) {
    backendWarnings.push(
      "Some requested Athena metrics are unavailable or missing for this period."
    );
  }
  if (ignoredRefCount > 0) {
    backendWarnings.push(
      "Some model references could not be verified against Athena data and were omitted."
    );
  }
  if (truncatedByCap) {
    backendWarnings.push(
      `Only the first ${maxFacts} verified facts were included.`
    );
  }

  return {
    groundedFacts,
    facts: groundedFacts.map((f) => f.statement),
    meta: {
      factsOrigin: "backend_context",
      modelSummaryVerified: false,
      requestedRefCount: refs.length,
      resolvedRefCount: groundedFacts.length,
      ignoredRefCount,
      unavailableRefCount,
      truncated: Boolean(contextTruncated || truncatedByCap),
      truncatedSections: [...(catalog?.truncatedSections || [])],
    },
    backendWarnings,
  };
}

/**
 * Generates a deterministic, backend-owned activity summary directly from the
 * assembled allowlisted context snapshot (no second analytics engine, no planned
 * duration substitutions, and no coercing missing/null values to zero).
 *
 * @param {Record<string, any>} context
 * @param {Record<string, any>} [contextMeta]
 */
export function buildDeterministicActivitySummary(context = {}, contextMeta = {}) {
  const safeContext = context && typeof context === "object" ? context : {};
  const factsMeta = safeContext.factsMeta || {};
  const timezone = factsMeta.timezone || contextMeta?.timezone || "UTC";
  const productDate = factsMeta.productDate || contextMeta?.productDate || null;
  const focusStart =
    factsMeta.focusWindowStart || contextMeta?.focusWindow?.startDate || null;
  const focusEnd =
    factsMeta.focusWindowEnd || contextMeta?.focusWindow?.endDate || null;
  const focusRangeDays =
    factsMeta.focusRangeDays || contextMeta?.focusWindow?.rangeDays || null;

  const missingMetrics = [];
  const truncated = Boolean(
    contextMeta?.anyToolTruncated ||
      contextMeta?.truncated ||
      safeContext.todayOverview?.routinesTruncated ||
      safeContext.unfinishedTasks?.truncated ||
      safeContext.todaySchedule?.truncated ||
      safeContext.focusSummary?.truncated
  );

  // Today snapshot (strictly from todayOverview domain tool)
  let today = null;
  const overview = safeContext.todayOverview;
  if (overview && typeof overview === "object" && overview.counts) {
    const c = overview.counts;
    const plannedTasksToday = Number.isInteger(c.plannedTasksToday) ? c.plannedTasksToday : null;
    const completedTasksToday = Number.isInteger(c.completedTasksToday) ? c.completedTasksToday : null;
    const unfinishedTasksToday = Number.isInteger(c.unfinishedTasksToday) ? c.unfinishedTasksToday : null;
    const overdueTasks = Number.isInteger(c.overdueTasks) ? c.overdueTasks : null;
    const totalUnfinishedTasks = Number.isInteger(c.totalUnfinishedTasks) ? c.totalUnfinishedTasks : null;
    const scheduledBlocksToday = Number.isInteger(c.scheduledBlocksToday) ? c.scheduledBlocksToday : null;
    const routinesPlannedToday = Number.isInteger(c.routinesPlannedToday) ? c.routinesPlannedToday : null;
    const routinesCompletedToday = Number.isInteger(c.routinesCompletedToday) ? c.routinesCompletedToday : null;

    const focusMinutesToday =
      typeof overview.focusMinutesToday === "number" && Number.isFinite(overview.focusMinutesToday)
        ? overview.focusMinutesToday
        : null;
    const dailyTargetMinutes =
      Number.isInteger(overview.dailyTargetMinutes) && overview.dailyTargetMinutes > 0
        ? overview.dailyTargetMinutes
        : null;
    const currentStreak =
      Number.isInteger(overview.currentStreak) && overview.currentStreak >= 0
        ? overview.currentStreak
        : null;

    if (focusMinutesToday === null) missingMetrics.push("Today's focus minutes");
    if (dailyTargetMinutes === null) missingMetrics.push("Daily focus target");
    if (currentStreak === null) missingMetrics.push("Current streak");

    const dayTag = productDate ? `${productDate}, ${timezone}` : timezone;
    const parts = [];
    if (plannedTasksToday !== null && completedTasksToday !== null && unfinishedTasksToday !== null) {
      parts.push(
        `${plannedTasksToday} planned (${completedTasksToday} completed, ${unfinishedTasksToday} unfinished today)`
      );
    }
    if (overdueTasks !== null) parts.push(`${overdueTasks} overdue`);
    if (totalUnfinishedTasks !== null) parts.push(`${totalUnfinishedTasks} total unfinished`);
    if (scheduledBlocksToday !== null) {
      parts.push(`${scheduledBlocksToday} scheduled block${scheduledBlocksToday === 1 ? "" : "s"}`);
    }
    if (routinesPlannedToday !== null && routinesPlannedToday > 0 && routinesCompletedToday !== null) {
      parts.push(`${routinesCompletedToday}/${routinesPlannedToday} routines completed`);
    }

    today = Object.freeze({
      headline:
        parts.length > 0
          ? `Today (${dayTag}): ${parts.join(", ")}.`
          : `Today (${dayTag}): task counts unavailable.`,
      plannedTasksToday,
      completedTasksToday,
      unfinishedTasksToday,
      overdueTasks,
      totalUnfinishedTasks,
      scheduledBlocksToday,
      routinesPlannedToday,
      routinesCompletedToday,
      focusMinutesToday,
      dailyTargetMinutes,
      currentStreak,
    });
  } else {
    missingMetrics.push("Today overview");
  }

  // Focus activity snapshot (strictly actual durations, never planned)
  let focus = null;
  const focusSummary = safeContext.focusSummary;
  const focusWindow = Object.freeze({
    ...(focusStart ? { startDate: focusStart } : {}),
    ...(focusEnd ? { endDate: focusEnd } : {}),
    ...(Number.isInteger(focusRangeDays) ? { rangeDays: focusRangeDays } : {}),
    timezone,
  });

  if (focusSummary && typeof focusSummary === "object" && focusSummary.totals) {
    const t = focusSummary.totals;
    const sessionsCount = Number.isInteger(t.sessionsCount) ? t.sessionsCount : null;
    const sessionsCompleted = Number.isInteger(t.sessionsCompleted) ? t.sessionsCompleted : null;
    const sessionsAbandoned = Number.isInteger(t.sessionsAbandoned) ? t.sessionsAbandoned : null;
    const sessionsOtherOutcome =
      sessionsCount !== null && sessionsCompleted !== null && sessionsAbandoned !== null
        ? Math.max(0, sessionsCount - sessionsCompleted - sessionsAbandoned)
        : null;

    const actualFocusSeconds =
      Number.isInteger(t.actualFocusSeconds) && t.actualFocusSeconds >= 0
        ? t.actualFocusSeconds
        : null;
    const actualBreakSeconds =
      Number.isInteger(t.actualBreakSeconds) && t.actualBreakSeconds >= 0
        ? t.actualBreakSeconds
        : null;
    const avgMood =
      typeof t.avgMood === "number" && Number.isFinite(t.avgMood) ? t.avgMood : null;
    const avgFocusQuality =
      typeof t.avgFocusQuality === "number" && Number.isFinite(t.avgFocusQuality)
        ? t.avgFocusQuality
        : null;
    const productivityScore =
      Number.isInteger(t.productivityScore) && t.productivityScore >= 0
        ? t.productivityScore
        : null;

    if (sessionsCount === null) missingMetrics.push("Session count");
    if (actualFocusSeconds === null) missingMetrics.push("Actual focus duration");
    if (actualBreakSeconds === null) missingMetrics.push("Actual break duration");
    if (avgMood === null) missingMetrics.push("Average mood");
    if (avgFocusQuality === null) missingMetrics.push("Average focus quality");
    if (productivityScore === null) missingMetrics.push("Productivity score");

    const rangeTag =
      focusStart && focusEnd ? `${focusStart} to ${focusEnd}, ${timezone}` : timezone;
    const focusParts = [];

    if (sessionsCount !== null) {
      const outcomeParts = [];
      if (sessionsCompleted !== null) outcomeParts.push(`${sessionsCompleted} completed`);
      if (sessionsAbandoned !== null) outcomeParts.push(`${sessionsAbandoned} abandoned`);
      if (sessionsOtherOutcome !== null && sessionsOtherOutcome > 0) {
        outcomeParts.push(`${sessionsOtherOutcome} other/unknown outcome`);
      }
      const suffix = outcomeParts.length > 0 ? ` (${outcomeParts.join(", ")})` : "";
      focusParts.push(`${sessionsCount} session${sessionsCount === 1 ? "" : "s"}${suffix}`);
    }
    if (actualFocusSeconds !== null) {
      focusParts.push(`${formatDurationSeconds(actualFocusSeconds)} actual focus`);
    }
    if (actualBreakSeconds !== null) {
      focusParts.push(`${formatDurationSeconds(actualBreakSeconds)} actual break`);
    }

    focus = Object.freeze({
      headline:
        focusParts.length > 0
          ? `Focus activity (${rangeTag}): ${focusParts.join(", ")}.`
          : `Focus activity (${rangeTag}): focus metrics unavailable.`,
      sessionsCount,
      sessionsCompleted,
      sessionsAbandoned,
      sessionsOtherOutcome,
      actualFocusSeconds,
      actualBreakSeconds,
      actualFocusFormatted:
        actualFocusSeconds !== null ? formatDurationSeconds(actualFocusSeconds) : null,
      actualBreakFormatted:
        actualBreakSeconds !== null ? formatDurationSeconds(actualBreakSeconds) : null,
      avgMood,
      avgFocusQuality,
      productivityScore,
    });
  } else {
    missingMetrics.push("Focus summary");
  }

  // Unfinished tasks snapshot (authoritative bounded task records from backend)
  let tasks = null;
  const unfinished = safeContext.unfinishedTasks;
  if (unfinished && typeof unfinished === "object" && Array.isArray(unfinished.tasks)) {
    const items = unfinished.tasks
      .filter((t) => t && isSafeEntityId(t.id) && typeof t.title === "string")
      .map((t) =>
        Object.freeze({
          id: `task:${t.id}`,
          title: t.title,
          status: typeof t.status === "string" ? t.status : "todo",
          priority: typeof t.priority === "string" ? t.priority : "medium",
          estimatedMinutes:
            Number.isInteger(t.estimatedMinutes) && t.estimatedMinutes > 0
              ? t.estimatedMinutes
              : null,
          dueDate: t.dueDate ?? null,
          plannedDate: t.plannedDate ?? null,
          isPlannedToday: Boolean(t.isPlannedToday),
          isOverdue: t.isOverdue === true ? true : t.isOverdue === false ? false : null,
          isSubtask: Boolean(t.isSubtask),
        })
      );
    const totalMatching = Number.isInteger(unfinished.totalMatching)
      ? unfinished.totalMatching
      : items.length;
    const returnedCount = Number.isInteger(unfinished.returnedCount)
      ? unfinished.returnedCount
      : items.length;
    const tasksTruncated = Boolean(unfinished.truncated);

    tasks = Object.freeze({
      totalMatching,
      returnedCount,
      truncated: tasksTruncated,
      unfinishedTodayCount: today?.unfinishedTasksToday ?? null,
      items,
    });
  } else {
    missingMetrics.push("Unfinished tasks list");
  }

  return Object.freeze({
    origin: "backend_deterministic",
    timezone,
    productDate,
    focusWindow,
    truncated,
    today,
    focus,
    tasks,
    missingMetrics,
  });
}

/**
 * Resolves task evidence references on model-generated recommendations strictly
 * against known backend `task:*` entries in the evidence catalog.
 * Never allows model text to override backend-owned task titles, statuses,
 * priorities, or dates.
 *
 * @param {unknown} rawSuggestions
 * @param {ReturnType<typeof buildEvidenceCatalog>} catalog
 */
export function resolveGroundedRecommendations(rawSuggestions, catalog) {
  const suggestions = Array.isArray(rawSuggestions) ? rawSuggestions : [];
  let requestedTaskRefCount = 0;
  let resolvedTaskRefCount = 0;
  let ignoredTaskRefCount = 0;

  const recommendations = suggestions
    .slice(0, AI_SCHEMA_LIMITS.maxAskAthenaSuggestions)
    .map((s) => {
    const rawRefs = Array.isArray(s?.taskRefs) ? s.taskRefs : [];
    const seen = new Set();
    const groundedTasks = [];

    for (const rawRef of rawRefs) {
      requestedTaskRefCount += 1;
      if (typeof rawRef !== "string") {
        ignoredTaskRefCount += 1;
        continue;
      }
      const refId = rawRef.trim();
      if (!refId || !refId.startsWith("task:") || !SAFE_FACT_ID_REGEX.test(refId)) {
        ignoredTaskRefCount += 1;
        continue;
      }
      if (seen.has(refId)) continue;
      seen.add(refId);

      const fact = catalog?.factsById?.get(refId);
      if (!fact || !fact.value || typeof fact.value !== "object") {
        ignoredTaskRefCount += 1;
        continue;
      }

      resolvedTaskRefCount += 1;
      groundedTasks.push(
        Object.freeze({
          id: fact.id,
          title: fact.value.title,
          status: fact.value.status,
          priority: fact.value.priority,
          estimatedMinutes: fact.value.estimatedMinutes ?? null,
          dueDate: fact.value.dueDate ?? null,
          plannedDate: fact.value.plannedDate ?? null,
          isPlannedToday: Boolean(fact.value.isPlannedToday),
          isOverdue: fact.value.isOverdue ?? null,
        })
      );
    }

    return Object.freeze({
      title: s.title,
      rationale: s.rationale,
      ...(s.priority ? { priority: s.priority } : {}),
      groundedTasks,
    });
  });

  const backendWarnings =
    ignoredTaskRefCount > 0
      ? ["Some recommendation task references could not be verified and were omitted."]
      : [];

  return {
    recommendations,
    meta: {
      requestedTaskRefCount,
      resolvedTaskRefCount,
      ignoredTaskRefCount,
    },
    backendWarnings,
  };
}
