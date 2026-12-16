import { isTaskPlannedForToday } from "@/utils/dateUtils.js";

export const MAX_BREAKDOWN_SUBTASKS = 20;

export function getTaskId(task) {
  if (!task || typeof task !== "object") return null;
  const raw = task.id || task._id;
  return raw ? String(raw) : null;
}

export function getParentTaskId(task) {
  if (!task || typeof task !== "object") return null;
  return task.parentTaskId ? String(task.parentTaskId) : null;
}

export function buildTaskMap(tasks = []) {
  const map = new Map();
  for (const task of tasks) {
    const id = getTaskId(task);
    if (id) map.set(id, task);
  }
  return map;
}

export function getParentTitle(task, taskMapOrTasks) {
  const parentId = getParentTaskId(task);
  if (!parentId) return null;
  const taskMap =
    taskMapOrTasks instanceof Map ? taskMapOrTasks : buildTaskMap(taskMapOrTasks || []);
  return taskMap.get(parentId)?.title || task?.parentTitle || null;
}

export function hasTaskScheduledDate(task) {
  if (!task || typeof task !== "object") return false;
  return Boolean(
    task.plannedProductDate ||
      task.plannedDate ||
      task.customPlannedDate ||
      task.isPlannedToday
  );
}

/**
 * Precomputes the Set of decomposed parent task IDs that must be excluded from
 * daily actionable lists in a single O(N) pass over `allTasks`.
 */
export function buildExcludedDecomposedParentIds(allTasks = []) {
  const excluded = new Set();
  for (const candidate of allTasks) {
    if (!candidate || candidate.status === "cancelled") continue;
    const parentId = getParentTaskId(candidate);
    if (!parentId || excluded.has(parentId)) continue;
    if (hasTaskScheduledDate(candidate)) {
      excluded.add(parentId);
    }
  }
  return excluded;
}

/**
 * Mirrors backend TaskOccurrenceRepository.reconcileParentStreakExclusion:
 * A container parent is excluded from daily actionable commitment lists when it has
 * at least one non-cancelled child that has a planned date. When all children are
 * unscheduled, cancelled, or detached, the parent remains actionable.
 *
 * Accepts either a precomputed Set (from buildExcludedDecomposedParentIds) for O(1)
 * lookup or the full tasks array for standalone callers.
 */
export function isExcludedDecomposedParent(task, allTasksOrExcludedSet = []) {
  const taskId = getTaskId(task);
  if (!taskId) return false;
  if (allTasksOrExcludedSet instanceof Set) {
    return allTasksOrExcludedSet.has(taskId);
  }
  for (const candidate of allTasksOrExcludedSet) {
    if (
      getParentTaskId(candidate) === taskId &&
      candidate.status !== "cancelled" &&
      hasTaskScheduledDate(candidate)
    ) {
      return true;
    }
  }
  return false;
}

export function isActionableTodayTask(task, allTasksOrExcludedSet = []) {
  if (!isTaskPlannedForToday(task)) return false;
  return !isExcludedDecomposedParent(task, allTasksOrExcludedSet);
}

export function isActionableTimelineBacklogTask(task, allTasksOrExcludedSet = []) {
  if (!task || task.status === "completed" || task.status === "cancelled") {
    return false;
  }
  return !isExcludedDecomposedParent(task, allTasksOrExcludedSet);
}

/**
 * Groups tasks into top-level rows with nested children (max depth 1) while preserving
 * flat-task ordering and keeping filtered children visible underneath their parent.
 */
export function groupTasksForHierarchyView(allTasks = [], filteredTasks = allTasks) {
  const allMap = buildTaskMap(allTasks);
  const childrenByParentId = new Map();

  for (const task of allTasks) {
    const parentId = getParentTaskId(task);
    if (!parentId || !allMap.has(parentId)) continue;
    if (!childrenByParentId.has(parentId)) {
      childrenByParentId.set(parentId, []);
    }
    childrenByParentId.get(parentId).push(task);
  }

  const filteredIds = new Set(filteredTasks.map((t) => getTaskId(t)).filter(Boolean));
  const includedTopLevelIds = new Set();
  const topLevelNodes = [];

  const ensureTopLevelParent = (task) => {
    const id = getTaskId(task);
    if (!id || includedTopLevelIds.has(id)) return;
    includedTopLevelIds.add(id);
    const allChildren = childrenByParentId.get(id) || [];
    const matchingChildren = allChildren.filter((child) => filteredIds.has(getTaskId(child)));
    const parentMatchedDirectly = filteredIds.has(id);
    topLevelNodes.push({
      task,
      parentMatchedDirectly,
      allChildren,
      visibleChildren: matchingChildren,
      matchedViaChild: !parentMatchedDirectly && matchingChildren.length > 0,
    });
  };

  for (const task of filteredTasks) {
    const parentId = getParentTaskId(task);
    if (parentId && allMap.has(parentId)) {
      ensureTopLevelParent(allMap.get(parentId));
    } else {
      ensureTopLevelParent(task);
    }
  }

  return topLevelNodes;
}

export function getEligibleParentCandidates(task, allTasks = []) {
  const targetId = getTaskId(task);
  if (!targetId) return [];
  // Depth-1 enforcement: tasks that already have children cannot become children.
  const hasChildren =
    Boolean(task.hasChildren) ||
    allTasks.some((candidate) => getParentTaskId(candidate) === targetId);
  if (hasChildren) return [];

  return allTasks.filter((candidate) => {
    const cid = getTaskId(candidate);
    if (!cid || cid === targetId) return false;
    if (getParentTaskId(candidate)) return false;
    if (candidate.status === "completed" || candidate.status === "cancelled") {
      return false;
    }
    return true;
  });
}

export function formatFocusSeconds(seconds) {
  const safeSeconds = Number(seconds);
  if (!Number.isFinite(safeSeconds) || safeSeconds <= 0) return "0m";
  if (safeSeconds < 60) return "<1m";
  const totalMinutes = Math.round(safeSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
}

export function getEstimateCoverageDisplay(entity) {
  const coverage = entity?.estimateCoverage;
  if (!coverage || coverage.status === "leaf") {
    return {
      status: "leaf",
      label: entity?.estimatedMinutes ? `${entity.estimatedMinutes}m direct` : "Not estimated",
      isComplete: entity?.estimatedMinutes != null,
    };
  }

  const active = Number(coverage.activeChildrenCount || 0);
  const estimated = Number(coverage.estimatedChildrenCount || 0);

  if (coverage.status === "complete_children" || coverage.isComplete) {
    return {
      status: "complete_children",
      label: `Complete (${estimated}/${active} active subtasks)`,
      isComplete: true,
    };
  }

  if (coverage.status === "partial_children") {
    return {
      status: "partial_children",
      label: `Incomplete (${estimated}/${active} active subtasks estimated)`,
      isComplete: false,
    };
  }

  return {
    status: "unestimated_children",
    label: `Incomplete (0/${active} active subtasks estimated)`,
    isComplete: false,
  };
}

export function normalizeBreakdownRows(rows = []) {
  return rows.map((row) => {
    const title = typeof row?.title === "string" ? row.title.trim() : "";
    const rawEst = row?.estimatedMinutes;
    let estimatedMinutes = null;
    if (rawEst !== "" && rawEst !== null && rawEst !== undefined) {
      const parsed = Number(rawEst);
      estimatedMinutes = Number.isInteger(parsed) ? parsed : parsed;
    }
    const priority =
      row?.priority && ["low", "medium", "high"].includes(row.priority)
        ? row.priority
        : undefined;
    const plannedDate =
      typeof row?.plannedDate === "string" && row.plannedDate.trim()
        ? row.plannedDate.trim()
        : null;

    const entry = { title };
    if (estimatedMinutes !== null) entry.estimatedMinutes = estimatedMinutes;
    if (priority) entry.priority = priority;
    if (plannedDate) entry.plannedDate = plannedDate;
    return entry;
  });
}

export function validateBreakdownRows(rows = []) {
  const indexedNonEmptyRows = [];
  for (let idx = 0; idx < rows.length; idx++) {
    const r = rows[idx];
    const hasContent =
      (r?.title && r.title.trim().length > 0) ||
      (r?.estimatedMinutes !== "" &&
        r?.estimatedMinutes !== null &&
        r?.estimatedMinutes !== undefined) ||
      Boolean(r?.plannedDate);
    if (hasContent) {
      indexedNonEmptyRows.push({ row: r, rowNumber: idx + 1 });
    }
  }

  if (indexedNonEmptyRows.length === 0) {
    return { valid: false, error: "Add at least one subtask title." };
  }
  if (indexedNonEmptyRows.length > MAX_BREAKDOWN_SUBTASKS) {
    return {
      valid: false,
      error: `A breakdown can create at most ${MAX_BREAKDOWN_SUBTASKS} subtasks at once.`,
    };
  }

  for (const { row, rowNumber } of indexedNonEmptyRows) {
    const title = typeof row?.title === "string" ? row.title.trim() : "";
    if (!title) {
      return { valid: false, error: `Subtask #${rowNumber} requires a title.` };
    }
    if (title.length > 200) {
      return {
        valid: false,
        error: `Subtask #${rowNumber} title must be 200 characters or less.`,
      };
    }
    const rawEst = row?.estimatedMinutes;
    if (rawEst !== "" && rawEst !== null && rawEst !== undefined) {
      const parsed = Number(rawEst);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
        return {
          valid: false,
          error: `Subtask #${rowNumber} estimate must be a whole number between 1 and 1440 minutes.`,
        };
      }
    }
    if (row?.plannedDate && !/^\d{4}-\d{2}-\d{2}$/.test(row.plannedDate.trim())) {
      return {
        valid: false,
        error: `Subtask #${rowNumber} planned date must use YYYY-MM-DD format.`,
      };
    }
  }

  return {
    valid: true,
    error: null,
    rows: indexedNonEmptyRows.map((entry) => entry.row),
  };
}

export function buildCanonicalBreakdownPayload(rows = [], dismissFriction = true) {
  const validation = validateBreakdownRows(rows);
  if (!validation.valid) {
    return { valid: false, error: validation.error, payload: null, signature: null };
  }
  const normalizedSubtasks = normalizeBreakdownRows(validation.rows);
  const payload = {
    subtasks: normalizedSubtasks,
    dismissFriction: Boolean(dismissFriction),
  };
  return {
    valid: true,
    error: null,
    payload,
    signature: JSON.stringify(payload),
  };
}

export function createBreakdownSubmissionKey() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `brk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export class BreakdownSubmissionTracker {
  constructor(generateKey = createBreakdownSubmissionKey) {
    this.generateKey = generateKey;
    this.activeKey = null;
    this.activeSignature = null;
    this.inFlight = false;
  }

  getOrCreateKey(signature) {
    if (this.activeKey && this.activeSignature === signature) {
      return this.activeKey;
    }
    this.activeKey = this.generateKey();
    this.activeSignature = signature;
    return this.activeKey;
  }

  rotateKey(signature = null) {
    this.activeKey = this.generateKey();
    if (signature !== null) {
      this.activeSignature = signature;
    }
    return this.activeKey;
  }

  reset() {
    this.activeKey = null;
    this.activeSignature = null;
    this.inFlight = false;
  }
}
