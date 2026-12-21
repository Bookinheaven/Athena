import { formatDisplayDate, getTodayProductDate, parseProductDate } from "@/utils/dateUtils.js";
import { buildExcludedDecomposedParentIds, getParentTaskId, getTaskId } from "./taskHierarchy.js";

/**
 * Extracts a canonical "YYYY-MM-DD" calendar date without timezone rollover.
 * Preserves date-only strings and ISO UTC-midnight stamps as calendar dates while
 * formatting local Date objects using local calendar getters.
 */
export function formatGoalDateInput(rawDate) {
  if (!rawDate) return "";
  if (typeof rawDate === "string") {
    const trimmed = rawDate.trim();
    if (!trimmed) return "";
    const isoDatePrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:$|[T\s])/);
    if (isoDatePrefix) {
      return isoDatePrefix[1];
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return "";
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  }
  if (rawDate instanceof Date) {
    if (Number.isNaN(rawDate.getTime())) return "";
    return `${rawDate.getFullYear()}-${String(rawDate.getMonth() + 1).padStart(2, "0")}-${String(rawDate.getDate()).padStart(2, "0")}`;
  }
  return "";
}

/**
 * Formats a goal date using local noon construction to prevent UTC midnight shifting.
 */
export function formatGoalDateShort(rawDate) {
  const canonical = formatGoalDateInput(rawDate);
  if (!canonical) return "";
  const { year, month, day } = parseProductDate(canonical);
  const localNoon = new Date(year, month - 1, day, 12, 0, 0);
  return localNoon.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatGoalDateFull(rawDate) {
  const canonical = formatGoalDateInput(rawDate);
  if (!canonical) return "";
  return formatDisplayDate(canonical);
}

/**
 * Computes deadline state relative to the user's current product date ("YYYY-MM-DD").
 */
export function getGoalDeadlineInfo(goal, todayProductDate = getTodayProductDate()) {
  const dueStr = formatGoalDateInput(goal?.dueDate);
  if (!dueStr) return null;

  const isCompleted = goal?.status === "completed";
  if (isCompleted) {
    return {
      dueDate: dueStr,
      formattedDate: formatGoalDateShort(dueStr),
      state: "completed",
      label: `Due ${formatGoalDateShort(dueStr)}`,
      tone: "muted",
      diffDays: null,
    };
  }

  const dueParts = parseProductDate(dueStr);
  const todayParts = parseProductDate(todayProductDate);
  const dueNoon = new Date(dueParts.year, dueParts.month - 1, dueParts.day, 12, 0, 0);
  const todayNoon = new Date(todayParts.year, todayParts.month - 1, todayParts.day, 12, 0, 0);
  const diffDays = Math.round((dueNoon.getTime() - todayNoon.getTime()) / 86400000);

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      dueDate: dueStr,
      formattedDate: formatGoalDateShort(dueStr),
      state: "overdue",
      label: `${overdueDays}d overdue`,
      detailLabel: `${overdueDays} ${overdueDays === 1 ? "day" : "days"} overdue`,
      tone: "destructive",
      diffDays,
    };
  }

  if (diffDays === 0) {
    return {
      dueDate: dueStr,
      formattedDate: formatGoalDateShort(dueStr),
      state: "due_today",
      label: "Due today",
      detailLabel: "Due today",
      tone: "warning",
      diffDays: 0,
    };
  }

  if (diffDays <= 7) {
    return {
      dueDate: dueStr,
      formattedDate: formatGoalDateShort(dueStr),
      state: "due_soon",
      label: `${diffDays}d left`,
      detailLabel: `${diffDays} ${diffDays === 1 ? "day" : "days"} remaining`,
      tone: "warning",
      diffDays,
    };
  }

  return {
    dueDate: dueStr,
    formattedDate: formatGoalDateShort(dueStr),
    state: "upcoming",
    label: `${diffDays}d left`,
    detailLabel: `${diffDays} days remaining`,
    tone: "muted",
    diffDays,
  };
}

export function formatEffortMinutes(minutes) {
  const num = Number(minutes);
  if (!Number.isFinite(num) || num <= 0) return "";
  const rounded = Math.round(num);
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export function getGoalLinkedId(entity) {
  if (!entity || typeof entity !== "object") return null;
  const raw = entity.goal ?? entity.goalId;
  if (!raw) return null;
  if (typeof raw === "object") {
    return raw._id || raw.id ? String(raw._id || raw.id) : null;
  }
  return String(raw);
}

/**
 * Computes honest task, effort, and routine metrics for a goal without fabricating
 * progress percentages or estimates when no reliable data is present.
 */
export function computeGoalMetrics(goal, linkedTasks = [], linkedRoutines = []) {
  const totalTasks = linkedTasks.length;
  let completedCount = 0;
  let activeCount = 0;
  let cancelledCount = 0;

  for (const task of linkedTasks) {
    if (task.status === "completed") completedCount += 1;
    else if (task.status === "cancelled") cancelledCount += 1;
    else activeCount += 1;
  }

  const actionableCount = completedCount + activeCount;
  const hasTasks = totalTasks > 0;
  const progress = actionableCount > 0 ? Math.round((completedCount / actionableCount) * 100) : null;

  // Avoid double counting decomposed parents alongside scheduled subtasks
  const excludedParentIds = buildExcludedDecomposedParentIds(linkedTasks);
  let remainingMinutesSum = 0;
  let activeCountForEffort = 0;
  let estimatedActiveCount = 0;

  for (const task of linkedTasks) {
    if (task.status === "completed" || task.status === "cancelled") continue;
    const tid = getTaskId(task);
    if (tid && excludedParentIds.has(tid)) continue;
    // Skip duplicate counting if both parent and child exist under the goal and parent only carries aggregated estimate
    const parentId = getParentTaskId(task);
    const est = task.estimatedMinutes;
    activeCountForEffort += 1;
    if (Number.isFinite(Number(est)) && Number(est) > 0) {
      remainingMinutesSum += Number(est);
      estimatedActiveCount += 1;
    } else if (!parentId && Number.isFinite(Number(task.effectiveEstimatedMinutes)) && Number(task.effectiveEstimatedMinutes) > 0) {
      remainingMinutesSum += Number(task.effectiveEstimatedMinutes);
      estimatedActiveCount += 1;
    }
  }

  const hasRemainingEffort = estimatedActiveCount > 0;
  const hasPartialEffort =
    hasRemainingEffort && estimatedActiveCount < activeCountForEffort;

  const activeOrPausedRoutines = linkedRoutines.filter(
    (r) => r && r.status !== "archived"
  );

  return {
    total: totalTasks,
    completed: completedCount,
    active: activeCount,
    cancelled: cancelledCount,
    actionableTotal: actionableCount,
    hasTasks,
    progress,
    remainingMinutes: hasRemainingEffort ? remainingMinutesSum : null,
    remainingEffortLabel: hasRemainingEffort
      ? `${formatEffortMinutes(remainingMinutesSum)}${hasPartialEffort ? "+" : ""} est.`
      : null,
    hasPartialEffort,
    linkedRoutinesCount: activeOrPausedRoutines.length,
    linkedRoutines: activeOrPausedRoutines,
    isGoalCompleted: goal?.status === "completed",
  };
}
