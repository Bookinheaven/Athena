/**
 * taskHierarchyEngine.js
 *
 * Pure deterministic calculations for one-level parent/child task progress
 * and effective duration estimates.
 *
 * Estimate invariant:
 * - Active children exclude `status === 'cancelled'`.
 * - If 100% of active children have estimates, `effectiveEstimatedMinutes` equals
 *   the sum of active child estimates.
 * - If active child estimates are incomplete (or none exist), fall back to the
 *   parent's `estimatedMinutes ?? null`.
 * - Never sums parent estimate and child estimates together.
 */

export function computeEstimateRollup(parentTask = null, children = []) {
  const validChildren = Array.isArray(children) ? children : [];
  const activeChildren = validChildren.filter(
    (c) => c && c.status !== "cancelled"
  );
  const estimatedChildren = activeChildren.filter(
    (c) => c.estimatedMinutes !== null && c.estimatedMinutes !== undefined
  );

  const knownChildEstimatedMinutes =
    estimatedChildren.length > 0
      ? estimatedChildren.reduce(
          (sum, c) => sum + Number(c.estimatedMinutes || 0),
          0
        )
      : null;

  const activeChildrenCount = activeChildren.length;
  const estimatedChildrenCount = estimatedChildren.length;
  const isComplete =
    activeChildrenCount > 0 && estimatedChildrenCount === activeChildrenCount;

  let coverageStatus = "leaf";
  if (activeChildrenCount > 0) {
    if (isComplete) {
      coverageStatus = "complete_children";
    } else if (estimatedChildrenCount > 0) {
      coverageStatus = "partial_children";
    } else {
      coverageStatus = "unestimated_children";
    }
  }

  let effectiveEstimatedMinutes = parentTask?.estimatedMinutes ?? null;
  if (activeChildrenCount > 0 && isComplete) {
    effectiveEstimatedMinutes = knownChildEstimatedMinutes;
  }

  return {
    knownChildEstimatedMinutes,
    effectiveEstimatedMinutes,
    estimateCoverage: {
      activeChildrenCount,
      estimatedChildrenCount,
      isComplete,
      status: coverageStatus,
    },
  };
}

export function computeSubtaskSummary(parentTask = null, children = []) {
  const validChildren = Array.isArray(children) ? children : [];
  const hasChildren = validChildren.length > 0;
  const estimateRollup = computeEstimateRollup(parentTask, validChildren);

  if (!hasChildren) {
    return {
      hasChildren: false,
      subtaskSummary: null,
      readyToCompleteParent: false,
      ...estimateRollup,
    };
  }

  let completedCount = 0;
  let inProgressCount = 0;
  let todoCount = 0;
  let cancelledCount = 0;

  for (const child of validChildren) {
    switch (child?.status) {
      case "completed":
        completedCount++;
        break;
      case "in-progress":
        inProgressCount++;
        break;
      case "cancelled":
        cancelledCount++;
        break;
      case "todo":
      default:
        todoCount++;
        break;
    }
  }

  const totalCount = validChildren.length;
  const activeCount = totalCount - cancelledCount;
  const completionPercent =
    activeCount > 0 ? Math.round((completedCount / activeCount) * 100) : null;

  const readyToCompleteParent =
    activeCount > 0 &&
    completedCount === activeCount &&
    parentTask?.status !== "completed" &&
    parentTask?.status !== "cancelled";

  return {
    hasChildren: true,
    subtaskSummary: {
      totalCount,
      activeCount,
      completedCount,
      inProgressCount,
      todoCount,
      cancelledCount,
      completionPercent,
    },
    readyToCompleteParent,
    ...estimateRollup,
  };
}
