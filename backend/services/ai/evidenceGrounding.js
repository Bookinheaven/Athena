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
