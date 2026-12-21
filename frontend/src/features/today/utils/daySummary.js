/**
 * Builds an ID-keyed Map of goal objects for O(1) lookup across Today components.
 */
export function buildGoalsMap(goals = []) {
  const map = new Map();
  if (!Array.isArray(goals)) return map;
  for (const g of goals) {
    const id = g?._id || g?.id;
    if (id) map.set(String(id), g);
  }
  return map;
}

/**
 * Resolves a task's goal reference regardless of whether it is stored as a
 * raw ID string, ObjectId-like value, or populated goal object.
 */
export function resolveGoalObject(goalRef, goalsById) {
  if (!goalRef) return null;
  if (typeof goalRef === "object") {
    const objId = goalRef._id || goalRef.id;
    if (objId && goalsById instanceof Map) {
      const fromMap = goalsById.get(String(objId));
      if (fromMap) return fromMap;
    }
    if (goalRef.title) return goalRef;
    const stringified =
      typeof goalRef.toString === "function" ? String(goalRef) : "";
    if (
      stringified &&
      stringified !== "[object Object]" &&
      goalsById instanceof Map
    ) {
      return goalsById.get(stringified) || null;
    }
    return null;
  }
  if (goalsById instanceof Map) {
    return goalsById.get(String(goalRef)) || null;
  }
  return null;
}

/**
 * Computes remaining estimated workload for Today without double counting tasks
 * and routine steps that already represent the same underlying work item.
 *
 * Keeps estimated work time strictly separate from the user's daily focus target.
 */
export function computeDayWorkloadSummary({
  todayTasks = [],
  routineOccurrences = [],
} = {}) {
  const safeTasks = Array.isArray(todayTasks) ? todayTasks : [];
  const safeOccurrences = Array.isArray(routineOccurrences)
    ? routineOccurrences
    : [];

  const allTodayTaskIds = new Set();
  const representedRoutineOccIds = new Set();
  const representedRoutineStepIds = new Set();

  for (const task of safeTasks) {
    const tId = task?._id || task?.id;
    if (tId) allTodayTaskIds.add(String(tId));
    if (task?.routineStepOccurrenceId) {
      // Task maps to a specific step rather than the entire occurrence
      representedRoutineStepIds.add(String(task.routineStepOccurrenceId));
    } else if (task?.routineOccurrenceId) {
      representedRoutineOccIds.add(String(task.routineOccurrenceId));
    }
  }

  const incompleteTasks = safeTasks.filter(
    (t) => t && t.status !== "completed" && t.status !== "cancelled"
  );

  let taskMinutes = 0;
  let tasksWithEstimate = 0;
  let tasksMissingEstimate = 0;

  for (const task of incompleteTasks) {
    const est = Number(task.estimatedMinutes);
    if (Number.isFinite(est) && est > 0) {
      taskMinutes += est;
      tasksWithEstimate += 1;
    } else {
      tasksMissingEstimate += 1;
    }
  }

  let routineMinutes = 0;
  let routineItemsCount = 0;
  let routinesWithEstimate = 0;
  let routinesMissingEstimate = 0;

  for (const occ of safeOccurrences) {
    if (
      !occ ||
      occ.status === "completed" ||
      occ.status === "skipped" ||
      occ.status === "archived" ||
      occ.routineStatus === "archived"
    ) {
      continue;
    }

    const occId = occ.id || occ._id;
    if (occId && representedRoutineOccIds.has(String(occId))) {
      continue;
    }

    const occLinkedTaskId = occ.taskId || occ.linkedTaskId;
    if (occLinkedTaskId && allTodayTaskIds.has(String(occLinkedTaskId))) {
      continue;
    }

    const steps = Array.isArray(occ.steps) ? occ.steps : [];
    const incompleteSteps = steps.filter((s) => s && s.status !== "completed");

    if (steps.length > 0) {
      const unrepresentedSteps = incompleteSteps.filter((step) => {
        const stepId = step.id || step._id;
        if (stepId && representedRoutineStepIds.has(String(stepId))) {
          return false;
        }
        const stepTaskId = step.taskId || step.linkedTaskId;
        if (stepTaskId && allTodayTaskIds.has(String(stepTaskId))) {
          return false;
        }
        return true;
      });

      if (unrepresentedSteps.length === 0) {
        continue;
      }

      routineItemsCount += 1;
      const stepEstimatedList = unrepresentedSteps.filter((s) => {
        const est = Number(s.estimatedMinutes);
        return Number.isFinite(est) && est > 0;
      });

      if (stepEstimatedList.length > 0) {
        for (const s of stepEstimatedList) {
          routineMinutes += Number(s.estimatedMinutes);
        }
        if (stepEstimatedList.length === unrepresentedSteps.length) {
          routinesWithEstimate += 1;
        } else {
          // Partially estimated steps: count partial time but flag missing coverage
          routinesMissingEstimate += 1;
        }
      } else {
        const occEst = Number(occ.estimatedMinutes);
        if (Number.isFinite(occEst) && occEst > 0) {
          const totalSteps = Math.max(steps.length, Number(occ.totalSteps) || 1);
          const remainingRatio = Math.min(1, unrepresentedSteps.length / totalSteps);
          routineMinutes += Math.max(1, Math.round(occEst * remainingRatio));
          routinesWithEstimate += 1;
        } else {
          routinesMissingEstimate += 1;
        }
      }
    } else {
      routineItemsCount += 1;
      const occEst = Number(occ.estimatedMinutes);
      if (Number.isFinite(occEst) && occEst > 0) {
        routineMinutes += occEst;
        routinesWithEstimate += 1;
      } else {
        routinesMissingEstimate += 1;
      }
    }
  }

  const totalRemainingItems = incompleteTasks.length + routineItemsCount;
  const estimatedMinutes = Math.round(taskMinutes + routineMinutes);
  const estimatedItemsCount = tasksWithEstimate + routinesWithEstimate;
  const missingEstimatesCount = tasksMissingEstimate + routinesMissingEstimate;

  return {
    estimatedMinutes,
    taskMinutes: Math.round(taskMinutes),
    routineMinutes: Math.round(routineMinutes),
    remainingTasksCount: incompleteTasks.length,
    remainingRoutinesCount: routineItemsCount,
    totalRemainingItems,
    estimatedItemsCount,
    missingEstimatesCount,
    hasAnyEstimate: estimatedItemsCount > 0 || estimatedMinutes > 0,
    hasIncompleteEstimates: missingEstimatesCount > 0,
  };
}
