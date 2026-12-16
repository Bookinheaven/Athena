import { getDrizzleDb } from "../db/index.js";
import taskRepository, {
  normalizeTaskId,
  normalizeEstimatedMinutes,
} from "../repositories/taskRepository.js";
import scheduleBlockRepository from "../repositories/scheduleBlockRepository.js";
import taskOccurrenceRepository from "../repositories/taskOccurrenceRepository.js";
import taskBreakdownRequestRepository, {
  normalizeIdempotencyKey,
  canonicalizeBreakdownPayload,
  computeBreakdownRequestHash,
} from "../repositories/taskBreakdownRequestRepository.js";
import sessionRepository from "../repositories/sessionRepository.js";
import GoalService from "./goalService.js";
import TaskOccurrenceService from "./taskOccurrenceService.js";
import streakService from "./streakService.js";
import behavioralAdvisoryService from "./behavioralAdvisoryService.js";
import { computeSubtaskSummary } from "../utils/taskHierarchyEngine.js";
import {
  isValidTimezone,
  getProductDate,
  productDateToStart,
  resolveUserTimezone,
} from "../utils/dateUtils.js";

function createHttpError(message, statusCode = 400, extras = {}) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.status = statusCode;
  Object.assign(err, extras);
  return err;
}

function isValidCalendarDateString(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return !isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

function parseValidatedProductDate(rawDate, tz) {
  if (typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim())) {
    const trimmed = rawDate.trim();
    if (!isValidCalendarDateString(trimmed)) {
      throw createHttpError("Invalid calendar date provided", 400);
    }
    return trimmed;
  }
  try {
    return getProductDate(rawDate, tz);
  } catch {
    throw createHttpError("Invalid date provided", 400);
  }
}

function normalizePlannedFields(input, tz) {
  let customPlannedDate;
  let plannedDate;

  if (input.customPlannedDate !== undefined) {
    if (input.customPlannedDate) {
      const pDate = parseValidatedProductDate(input.customPlannedDate, tz);
      customPlannedDate = pDate;
      plannedDate = productDateToStart(pDate, tz);
    } else {
      customPlannedDate = null;
      plannedDate = null;
    }
  } else if (input.plannedDate !== undefined) {
    if (input.plannedDate) {
      const pDate = parseValidatedProductDate(input.plannedDate, tz);
      customPlannedDate = pDate;
      plannedDate = productDateToStart(pDate, tz);
    } else {
      customPlannedDate = null;
      plannedDate = null;
    }
  }

  return { customPlannedDate, plannedDate };
}

function buildEnrichedTask(task, children = [], parentContext = null) {
  if (!task) return null;
  if (task.parentTaskId) {
    const base = computeSubtaskSummary(task, []);
    const readyToCompleteParent = parentContext
      ? computeSubtaskSummary(parentContext.parent, parentContext.siblings)
          .readyToCompleteParent
      : false;
    return {
      ...task,
      ...base,
      readyToCompleteParent,
    };
  }

  return {
    ...task,
    ...computeSubtaskSummary(task, children),
  };
}

class TaskService {
  constructor(deps = {}) {
    this.taskRepo = deps.taskRepository || taskRepository;
    this.taskOccurrenceRepo =
      deps.taskOccurrenceRepository || taskOccurrenceRepository;
    this.sessionRepo = deps.sessionRepository || sessionRepository;
    this.advisoryService = deps.advisoryService || behavioralAdvisoryService;
    this.breakdownRepo =
      deps.taskBreakdownRequestRepository || taskBreakdownRequestRepository;
  }

  _resolveAsOfAndTz(asOfDateOrTimezone = new Date(), timezone = null) {
    let asOfDate = asOfDateOrTimezone;
    let tz = timezone;
    if (
      typeof asOfDateOrTimezone === "string" &&
      isValidTimezone(asOfDateOrTimezone)
    ) {
      tz = asOfDateOrTimezone;
      asOfDate = new Date();
    }
    return { asOfDate, tz };
  }

  async createTask(userId, data, asOfDateOrTimezone = new Date(), timezone = null) {
    const { asOfDate, tz: explicitTz } = this._resolveAsOfAndTz(
      asOfDateOrTimezone,
      timezone
    );
    const tz = explicitTz || (await resolveUserTimezone(userId));
    const todayProductDate = getProductDate(asOfDate, tz);

    const { user, _id, completedAt: _ignoredCompletedAt, ...safeData } = data;
    if (safeData.estimatedMinutes !== undefined) {
      safeData.estimatedMinutes = normalizeEstimatedMinutes(
        safeData.estimatedMinutes
      );
    }

    const { customPlannedDate, plannedDate } = normalizePlannedFields(safeData, tz);
    if (customPlannedDate !== undefined) {
      safeData.customPlannedDate = customPlannedDate;
      safeData.plannedDate = plannedDate;
    }

    const { task, affectedGoalIds, affectedDates, parentContext } =
      await getDrizzleDb().transaction(async (tx) => {
        const created = safeData.parentTaskId
          ? await this.taskRepo.createChildTask(
              userId,
              safeData.parentTaskId,
              safeData,
              tx
            )
          : await this.taskRepo.create(userId, safeData, tx);

        const datesSet = new Set();
        const goalsSet = new Set();
        if (created.goalId) goalsSet.add(created.goalId);

        if (
          created.plannedDate ||
          created.plannedProductDate ||
          created.customPlannedDate
        ) {
          await TaskOccurrenceService.syncTaskPlannedDate(
            userId,
            created,
            null,
            tz,
            tx
          );
          const plannedPDate =
            created.customPlannedDate || created.plannedProductDate;
          if (plannedPDate) datesSet.add(plannedPDate);
        }

        let parentCtx = null;
        if (created.parentTaskId) {
          const rec = await this.taskOccurrenceRepo.reconcileParentStreakExclusion(
            userId,
            created.parentTaskId,
            todayProductDate,
            tx
          );
          for (const d of rec.affectedDates) datesSet.add(d);

          const [parentRow, siblings] = await Promise.all([
            this.taskRepo.findById(userId, created.parentTaskId, tx),
            this.taskRepo.findChildrenByParentId(userId, created.parentTaskId, tx),
          ]);
          if (parentRow) {
            parentCtx = { parent: parentRow, siblings };
            if (parentRow.goalId) goalsSet.add(parentRow.goalId);
          }
        }

        for (const gid of goalsSet) {
          await GoalService.recalculateProgress(gid, tx);
        }

        const datesList = Array.from(datesSet).filter(
          (d) => d <= todayProductDate
        );
        if (datesList.length > 0) {
          await streakService.processDailyStreak(userId, asOfDate, tz, {
            affectedDates: datesList,
            tx,
          });
        }

        return {
          task: created,
          affectedGoalIds: Array.from(goalsSet),
          affectedDates: datesList,
          parentContext: parentCtx,
        };
      });

    void affectedGoalIds;
    void affectedDates;
    return buildEnrichedTask(task, [], parentContext);
  }

  async createChildTask(
    userId,
    parentTaskId,
    data,
    asOfDateOrTimezone = new Date(),
    timezone = null
  ) {
    return this.createTask(
      userId,
      { ...data, parentTaskId },
      asOfDateOrTimezone,
      timezone
    );
  }

  async getTasks(userId) {
    const allTasks = await this.taskRepo.findByUserId(userId);
    const childrenByParent = new Map();
    const byId = new Map();

    for (const t of allTasks) {
      byId.set(t.id, t);
      if (t.parentTaskId) {
        if (!childrenByParent.has(t.parentTaskId)) {
          childrenByParent.set(t.parentTaskId, []);
        }
        childrenByParent.get(t.parentTaskId).push(t);
      }
    }

    return allTasks.map((t) => {
      if (t.parentTaskId) {
        const parent = byId.get(t.parentTaskId) || null;
        const siblings = childrenByParent.get(t.parentTaskId) || [];
        return buildEnrichedTask(t, [], parent ? { parent, siblings } : null);
      }
      return buildEnrichedTask(t, childrenByParent.get(t.id) || []);
    });
  }

  async getTaskHierarchy(userId, taskId) {
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanTaskId) {
      throw createHttpError("Invalid task ID format", 400);
    }

    const hierarchy = await this.taskRepo.findTaskHierarchy(userId, cleanTaskId);
    if (!hierarchy || !hierarchy.parent) {
      throw createHttpError("Task not found or access denied", 404);
    }

    const { parent, task, children } = hierarchy;
    const summary = computeSubtaskSummary(parent, children);
    const enrichedParent = { ...parent, ...summary };
    const enrichedChildren = children.map((c) =>
      buildEnrichedTask(c, [], { parent, siblings: children })
    );
    const enrichedTarget =
      task.id === parent.id
        ? enrichedParent
        : buildEnrichedTask(task, [], { parent, siblings: children });

    const focusSummary = await this.sessionRepo.getHierarchyFocusBreakdown(
      userId,
      parent.id,
      children.map((c) => c.id)
    );

    return {
      parent: enrichedParent,
      task: enrichedTarget,
      children: enrichedChildren,
      ...summary,
      focusSummary,
    };
  }

  async updateTask(userId, taskId, data, asOfDateOrTimezone = new Date(), timezone = null) {
    const { asOfDate, tz: explicitTz } = this._resolveAsOfAndTz(
      asOfDateOrTimezone,
      timezone
    );
    const tz = explicitTz || (await resolveUserTimezone(userId));
    const todayProductDate = getProductDate(asOfDate, tz);

    const {
      user,
      _id,
      completedAt: _ignoredCompletedAt,
      confirmCompleteChildren,
      cascadeCancel,
      parentTaskId: requestedParentTaskId,
      ...updateData
    } = data;

    if (updateData.estimatedMinutes !== undefined) {
      updateData.estimatedMinutes = normalizeEstimatedMinutes(
        updateData.estimatedMinutes
      );
    }

    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanTaskId) {
      throw createHttpError("Invalid task ID format", 400);
    }

    const { customPlannedDate, plannedDate } = normalizePlannedFields(
      updateData,
      tz
    );
    if (customPlannedDate !== undefined) {
      updateData.customPlannedDate = customPlannedDate;
      updateData.plannedDate = plannedDate;
    }

    return getDrizzleDb().transaction(async (tx) => {
      const existingTask = await this.taskRepo.findById(userId, cleanTaskId, tx);
      if (!existingTask) {
        throw createHttpError("Task not found or access denied", 404);
      }

      const previousPlannedDate =
        existingTask.plannedDate || existingTask.plannedProductDate;
      const previousStatus = existingTask.status;
      const previousParentId = existingTask.parentTaskId;
      const nextStatus = updateData.status || previousStatus;

      // Enforce completed/cancelled schedule lock (M2.2 fix preserved)
      const isClosedWithoutReopen =
        (previousStatus === "completed" || previousStatus === "cancelled") &&
        (nextStatus === "completed" || nextStatus === "cancelled");
      const isSchedulePayloadProvided =
        updateData.customPlannedDate !== undefined ||
        updateData.plannedDate !== undefined;
      if (isClosedWithoutReopen && isSchedulePayloadProvided) {
        const existingProductDate =
          existingTask.customPlannedDate ||
          existingTask.plannedProductDate ||
          (existingTask.plannedDate
            ? getProductDate(existingTask.plannedDate, tz)
            : null);
        const requestedProductDate = updateData.customPlannedDate ?? null;
        if (requestedProductDate !== existingProductDate) {
          throw createHttpError(
            `Cannot change schedule of a ${previousStatus} task. Reopen it first.`,
            400
          );
        }
      }

      // Acquire deterministic sorted row locks over all affected tasks
      const directChildren = await this.taskRepo.findChildrenByParentId(
        userId,
        cleanTaskId,
        tx
      );
      const reparentRequested =
        requestedParentTaskId !== undefined &&
        requestedParentTaskId !== previousParentId;

      const lockIds = [
        cleanTaskId,
        previousParentId,
        reparentRequested ? requestedParentTaskId : null,
        ...directChildren.map((c) => c.id),
      ].filter(Boolean);
      await this.taskRepo.lockTasksInOrder(tx, userId, lockIds);

      // Re-fetch locked rows for consistency
      const lockedChildren = await this.taskRepo.findChildrenByParentId(
        userId,
        cleanTaskId,
        tx
      );

      // Guard parent completion & cancellation when active children exist
      const unfinishedChildren = lockedChildren.filter(
        (c) => c.status === "todo" || c.status === "in-progress"
      );

      if (
        updateData.status === "completed" &&
        unfinishedChildren.length > 0 &&
        confirmCompleteChildren !== true
      ) {
        throw createHttpError(
          "Cannot complete parent task while unfinished subtasks remain. Complete subtasks first or confirm with confirmCompleteChildren: true.",
          409,
          {
            code: "UNFINISHED_SUBTASKS",
            unfinishedChildrenCount: unfinishedChildren.length,
          }
        );
      }

      if (
        updateData.status === "cancelled" &&
        unfinishedChildren.length > 0 &&
        cascadeCancel !== true
      ) {
        throw createHttpError(
          "Cannot cancel parent task while active subtasks remain. Confirm with cascadeCancel: true.",
          409,
          {
            code: "ACTIVE_SUBTASKS",
            activeChildrenCount: unfinishedChildren.length,
          }
        );
      }

      const affectedDates = new Set();
      const affectedGoalIds = new Set();
      if (existingTask.goalId) affectedGoalIds.add(existingTask.goalId);

      // Execute optional reparenting/detachment
      if (reparentRequested) {
        await this.taskRepo.updateParentTaskId(
          userId,
          cleanTaskId,
          requestedParentTaskId,
          tx
        );
      }

      // Execute explicit child cascades when confirmed
      if (
        updateData.status === "completed" &&
        unfinishedChildren.length > 0 &&
        confirmCompleteChildren === true
      ) {
        for (const child of unfinishedChildren) {
          const updatedChild = await this.taskRepo.update(
            userId,
            child.id,
            { status: "completed" },
            tx
          );
          await TaskOccurrenceService.syncTaskStatus(
            userId,
            updatedChild,
            child.status,
            asOfDate,
            tz,
            tx
          );
          if (updatedChild.goalId) affectedGoalIds.add(updatedChild.goalId);
          if (updatedChild.plannedProductDate) {
            affectedDates.add(updatedChild.plannedProductDate);
          }
          affectedDates.add(todayProductDate);
        }
      } else if (
        updateData.status === "cancelled" &&
        unfinishedChildren.length > 0 &&
        cascadeCancel === true
      ) {
        for (const child of unfinishedChildren) {
          const updatedChild = await this.taskRepo.update(
            userId,
            child.id,
            { status: "cancelled" },
            tx
          );
          await TaskOccurrenceService.syncTaskStatus(
            userId,
            updatedChild,
            child.status,
            asOfDate,
            tz,
            tx
          );
          if (updatedChild.goalId) affectedGoalIds.add(updatedChild.goalId);
          if (updatedChild.plannedProductDate) {
            affectedDates.add(updatedChild.plannedProductDate);
          }
          affectedDates.add(todayProductDate);
        }
      }

      const task = await this.taskRepo.update(userId, cleanTaskId, updateData, tx);
      if (!task) {
        throw createHttpError("Task not found", 404);
      }

      if (task.goalId) affectedGoalIds.add(task.goalId);

      // Sync pending occurrence estimates
      if (updateData.estimatedMinutes !== undefined) {
        await this.taskOccurrenceRepo.syncPendingEstimatedMinutes(
          userId,
          task.id,
          task.estimatedMinutes,
          tx
        );
      }

      // Sync plannedDate changes
      if (
        updateData.plannedDate !== undefined ||
        updateData.customPlannedDate !== undefined
      ) {
        await TaskOccurrenceService.syncTaskPlannedDate(
          userId,
          task,
          previousPlannedDate,
          tz,
          tx,
          asOfDate
        );
        if (previousPlannedDate) {
          affectedDates.add(getProductDate(previousPlannedDate, tz));
        }
        if (task.customPlannedDate || task.plannedProductDate) {
          affectedDates.add(task.customPlannedDate || task.plannedProductDate);
        }
      }

      // Sync status transitions
      if (updateData.status && updateData.status !== previousStatus) {
        await TaskOccurrenceService.syncTaskStatus(
          userId,
          task,
          previousStatus,
          asOfDate,
          tz,
          tx
        );
        affectedDates.add(todayProductDate);
        if (task.plannedProductDate) affectedDates.add(task.plannedProductDate);
      }

      // Reconcile parent occurrence streak exclusions across any affected parent IDs
      const parentIdsToReconcile = Array.from(
        new Set(
          [
            previousParentId,
            task.parentTaskId,
            lockedChildren.length > 0 ? task.id : null,
          ].filter(Boolean)
        )
      );

      for (const pId of parentIdsToReconcile) {
        const rec = await this.taskOccurrenceRepo.reconcileParentStreakExclusion(
          userId,
          pId,
          todayProductDate,
          tx
        );
        for (const d of rec.affectedDates) affectedDates.add(d);

        const pTask = await this.taskRepo.findById(userId, pId, tx);
        if (pTask?.goalId) affectedGoalIds.add(pTask.goalId);
      }

      for (const gid of affectedGoalIds) {
        await GoalService.recalculateProgress(gid, tx);
      }

      const relevantDates = Array.from(affectedDates).filter(
        (d) => d && d <= todayProductDate
      );
      if (
        relevantDates.length > 0 ||
        updateData.status === "completed" ||
        updateData.status === "cancelled" ||
        reparentRequested
      ) {
        await streakService.processDailyStreak(userId, asOfDate, tz, {
          affectedDates: relevantDates,
          tx,
        });
      }

      if (task.parentTaskId) {
        const [parentRow, siblings] = await Promise.all([
          this.taskRepo.findById(userId, task.parentTaskId, tx),
          this.taskRepo.findChildrenByParentId(userId, task.parentTaskId, tx),
        ]);
        return buildEnrichedTask(
          task,
          [],
          parentRow ? { parent: parentRow, siblings } : null
        );
      }

      const finalChildren = await this.taskRepo.findChildrenByParentId(
        userId,
        task.id,
        tx
      );
      return buildEnrichedTask(task, finalChildren);
    });
  }

  async breakdownTask(
    userId,
    taskId,
    idempotencyKey,
    payload = {},
    asOfDateOrTimezone = new Date(),
    timezone = null
  ) {
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanTaskId) {
      throw createHttpError("Invalid task ID format", 400);
    }

    const cleanKey = normalizeIdempotencyKey(idempotencyKey);
    const rawSubtasks = payload?.subtasks;
    if (
      !Array.isArray(rawSubtasks) ||
      rawSubtasks.length < 1 ||
      rawSubtasks.length > 20
    ) {
      throw createHttpError("subtasks must be an array of 1 to 20 items", 400);
    }

    const { asOfDate, tz: explicitTz } = this._resolveAsOfAndTz(
      asOfDateOrTimezone,
      timezone
    );
    const tz = explicitTz || (await resolveUserTimezone(userId));
    const now = asOfDate instanceof Date ? asOfDate : new Date(asOfDate);
    const todayProductDate = getProductDate(now, tz);

    const validPriorities = ["low", "medium", "high"];
    const normalizedSubtasks = rawSubtasks.map((item, idx) => {
      const title = typeof item?.title === "string" ? item.title.trim() : "";
      if (!title) {
        throw createHttpError(
          `Subtask at index ${idx} must have a non-empty title`,
          400
        );
      }
      const estimatedMinutes =
        item?.estimatedMinutes === undefined
          ? null
          : normalizeEstimatedMinutes(item.estimatedMinutes);

      let plannedProductDate = null;
      if (item?.plannedDate) {
        plannedProductDate = parseValidatedProductDate(item.plannedDate, tz);
      }

      const priority = validPriorities.includes(item?.priority)
        ? item.priority
        : null;

      return {
        title: title.slice(0, 200),
        estimatedMinutes: estimatedMinutes ?? null,
        plannedDate: plannedProductDate,
        priority,
      };
    });

    const canonicalInput = canonicalizeBreakdownPayload({
      subtasks: normalizedSubtasks.map((s) => ({
        ...s,
        priority: s.priority || "medium",
      })),
      dismissFriction: payload?.dismissFriction,
    });
    const requestHash = computeBreakdownRequestHash(canonicalInput);
    const dismissFriction = canonicalInput.dismissFriction;

    return getDrizzleDb().transaction(async (tx) => {
      // 1. Lock parent task FOR UPDATE
      const locked = await this.taskRepo.lockTasksInOrder(tx, userId, [
        cleanTaskId,
      ]);
      const parent = locked[0];
      if (!parent) {
        throw createHttpError("Parent task not found or access denied", 404);
      }
      if (parent.parentTaskId !== null) {
        throw createHttpError(
          "Task hierarchy depth cannot exceed 1: child tasks cannot be broken down further",
          400
        );
      }
      if (parent.status === "completed" || parent.status === "cancelled") {
        throw createHttpError(
          `Cannot break down a ${parent.status} task`,
          400
        );
      }

      // 2. Check idempotency record under lock
      const existingRecord = await this.breakdownRepo.findByIdempotencyKey(
        userId,
        cleanTaskId,
        cleanKey,
        { dbClient: tx, forUpdate: true }
      );

      if (existingRecord) {
        const expiresMs = existingRecord.expiresAt
          ? new Date(existingRecord.expiresAt).getTime()
          : 0;
        if (expiresMs <= now.getTime()) {
          throw createHttpError(
            "Idempotency-Key has expired. Submit with a new Idempotency-Key.",
            409,
            { code: "IDEMPOTENCY_KEY_EXPIRED" }
          );
        }

        this.breakdownRepo.verifyMatchingRequestHash(existingRecord, requestHash);
        return {
          replay: true,
          ...existingRecord.responseSnapshot,
        };
      }

      // 3. Create child tasks & scheduled occurrences
      const existingChildren = await this.taskRepo.findChildrenByParentId(
        userId,
        cleanTaskId,
        tx
      );
      const baseOrder =
        existingChildren.length > 0
          ? Math.max(...existingChildren.map((c) => Number(c.orderIndex || 0))) +
            1
          : 0;

      const createdChildren = [];
      const affectedDates = new Set();

      for (let i = 0; i < normalizedSubtasks.length; i++) {
        const sub = normalizedSubtasks[i];
        const child = await this.taskRepo.createChildTask(
          userId,
          cleanTaskId,
          {
            title: sub.title,
            estimatedMinutes: sub.estimatedMinutes,
            priority: sub.priority || parent.priority || "medium",
            goalId: parent.goalId ?? null,
            orderIndex: baseOrder + i,
            customPlannedDate: sub.plannedDate,
            plannedDate: sub.plannedDate
              ? productDateToStart(sub.plannedDate, tz)
              : null,
          },
          tx
        );

        if (sub.plannedDate) {
          await TaskOccurrenceService.syncTaskPlannedDate(
            userId,
            child,
            null,
            tz,
            tx
          );
          affectedDates.add(sub.plannedDate);
        }

        createdChildren.push(child);
      }

      // 4. Reconcile parent pending streak exclusions (preserve row, never delete)
      const rec = await this.taskOccurrenceRepo.reconcileParentStreakExclusion(
        userId,
        cleanTaskId,
        todayProductDate,
        tx
      );
      for (const d of rec.affectedDates) affectedDates.add(d);

      // 5. Optionally dismiss active task-friction advisory atomically
      let advisoryDismissed = false;
      if (dismissFriction) {
        await this.advisoryService.dismissTaskFriction(userId, cleanTaskId, {
          now,
          dbClient: tx,
        });
        advisoryDismissed = true;
      }

      // 6. Recalculate goal progress & streak state inside same tx
      if (parent.goalId) {
        await GoalService.recalculateProgress(parent.goalId, tx);
      }

      const relevantDates = Array.from(affectedDates).filter(
        (d) => d && d <= todayProductDate
      );
      if (relevantDates.length > 0) {
        await streakService.processDailyStreak(userId, now, tz, {
          affectedDates: relevantDates,
          tx,
        });
      }

      // 7. Build complete hierarchy response snapshot & persist idempotency record
      const allChildren = await this.taskRepo.findChildrenByParentId(
        userId,
        cleanTaskId,
        tx
      );
      const summary = computeSubtaskSummary(parent, allChildren);
      const enrichedParent = { ...parent, ...summary };
      const enrichedCreated = createdChildren.map((c) =>
        buildEnrichedTask(c, [], { parent, siblings: allChildren })
      );
      const enrichedAllChildren = allChildren.map((c) =>
        buildEnrichedTask(c, [], { parent, siblings: allChildren })
      );

      const responseSnapshot = {
        parent: enrichedParent,
        createdChildren: enrichedCreated,
        children: enrichedAllChildren,
        ...summary,
        advisoryDismissed,
        idempotencyKey: cleanKey,
      };

      const ttlHours =
        payload?.ttlHours !== undefined ? Number(payload.ttlHours) : 24;
      await this.breakdownRepo.persistIdempotencyResult(
        {
          userId,
          parentTaskId: cleanTaskId,
          idempotencyKey: cleanKey,
          requestHash,
          responseSnapshot,
          ttlHours,
          now,
        },
        tx
      );

      return {
        replay: false,
        ...responseSnapshot,
      };
    });
  }

  async deleteTask(userId, taskId, asOfDate = new Date(), timezone = null) {
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanTaskId) {
      throw createHttpError("Invalid task ID format", 400);
    }

    const tz = timezone || (await resolveUserTimezone(userId));
    const todayProductDate = getProductDate(asOfDate, tz);

    return getDrizzleDb().transaction(async (tx) => {
      // 1. Verify task belongs to user and lock row (+ parent if child)
      const existing = await this.taskRepo.findById(userId, cleanTaskId, tx);
      if (!existing) {
        throw createHttpError("Task not found", 404);
      }

      const lockIds = existing.parentTaskId
        ? [cleanTaskId, existing.parentTaskId]
        : [cleanTaskId];
      await this.taskRepo.lockTasksInOrder(tx, userId, lockIds);

      // 2. Reject parent deletion when any children exist (never silently detach)
      const existingChildren = await this.taskRepo.findChildrenByParentId(
        userId,
        cleanTaskId,
        tx
      );
      if (existingChildren.length > 0) {
        throw createHttpError(
          "Cannot delete a parent task while it has child tasks",
          409
        );
      }

      // 3. Check for historical session execution
      const hasSessions = await this.sessionRepo.hasSessionsForTask(cleanTaskId);
      if (hasSessions) {
        throw createHttpError(
          "Task cannot be deleted because it has historical focus session records.",
          409
        );
      }

      // 4. Check for historical task occurrences (completed, rescheduled, missed, past dates)
      const hasHistoricalOccurrences =
        await this.taskOccurrenceRepo.hasHistoricalOccurrences(
          userId,
          cleanTaskId,
          todayProductDate
        );
      if (hasHistoricalOccurrences) {
        throw createHttpError(
          "Task cannot be deleted because it has historical planning records.",
          409
        );
      }

      // 5. Safe cleanup + delete inside transaction
      await this.taskOccurrenceRepo.deletePendingByTaskId(userId, cleanTaskId, tx);
      await scheduleBlockRepository.deleteByTaskId(userId, cleanTaskId);

      const pgDeleted = await this.taskRepo.delete(userId, cleanTaskId, tx);
      if (!pgDeleted) {
        throw createHttpError("Task not found", 404);
      }

      const affectedDates = new Set();
      if (
        pgDeleted.customPlannedDate ||
        pgDeleted.plannedProductDate ||
        todayProductDate
      ) {
        affectedDates.add(
          pgDeleted.customPlannedDate ||
            pgDeleted.plannedProductDate ||
            todayProductDate
        );
      }

      if (pgDeleted.parentTaskId) {
        const rec = await this.taskOccurrenceRepo.reconcileParentStreakExclusion(
          userId,
          pgDeleted.parentTaskId,
          todayProductDate,
          tx
        );
        for (const d of rec.affectedDates) affectedDates.add(d);

        const parentTask = await this.taskRepo.findById(
          userId,
          pgDeleted.parentTaskId,
          tx
        );
        if (parentTask?.goalId) {
          await GoalService.recalculateProgress(parentTask.goalId, tx);
        }
      }

      if (pgDeleted.goalId) {
        await GoalService.recalculateProgress(pgDeleted.goalId, tx);
      }

      const relevantDates = Array.from(affectedDates).filter(
        (d) => d && d <= todayProductDate
      );
      if (relevantDates.length > 0) {
        await streakService.processDailyStreak(userId, asOfDate, tz, {
          affectedDates: relevantDates,
          tx,
        });
      }

      return pgDeleted;
    });
  }

  async reorderTasks(userId, updates) {
    await this.taskRepo.reorder(userId, updates);
  }

  async getTaskFriction(userId, taskId, options = {}) {
    return (
      this.advisoryService || behavioralAdvisoryService
    ).getTaskFrictionWithSuppression(userId, taskId, {
      ...options,
      taskRepo: this.taskRepo,
      taskOccurrenceRepo: this.taskOccurrenceRepo,
      sessionRepo: this.sessionRepo,
    });
  }
}

export { TaskService };
export default new TaskService();
