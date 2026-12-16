import behavioralAdvisoryRepository, {
  normalizeUuid,
} from "../repositories/behavioralAdvisoryRepository.js";
import taskRepository from "../repositories/taskRepository.js";
import taskOccurrenceRepository from "../repositories/taskOccurrenceRepository.js";
import sessionRepository from "../repositories/sessionRepository.js";
import scheduleBlockRepository from "../repositories/scheduleBlockRepository.js";
import dailyStatsRepository from "../repositories/dailyStatsRepository.js";
import { computeTaskFriction } from "../utils/taskFrictionEngine.js";
import {
  calculateRollingCapacity,
  calculatePlanningOverload,
  getPrecedingDateWindow,
  CAPACITY_WINDOW_DAYS,
} from "../utils/capacityEngine.js";
import {
  ADVISORY_TYPES,
  ADVISORY_STATUSES,
  buildTaskFrictionSnapshot,
  buildCapacityOverloadSnapshot,
  computeTaskFrictionCooldownUntil,
  computeSnoozeUntil,
  evaluateTaskFrictionSuppression,
  evaluateCapacityOverloadSuppression,
} from "../utils/advisorySuppression.js";
import { getProductDate, resolveUserTimezone } from "../utils/dateUtils.js";

function createError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.status = statusCode;
  return err;
}

function isStrictCalendarDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return !isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

class BehavioralAdvisoryService {
  constructor(deps = {}) {
    this.advisoryRepo = deps.advisoryRepository || behavioralAdvisoryRepository;
    this.taskRepo = deps.taskRepository || taskRepository;
    this.taskOccurrenceRepo =
      deps.taskOccurrenceRepository || taskOccurrenceRepository;
    this.sessionRepo = deps.sessionRepository || sessionRepository;
    this.scheduleBlockRepo =
      deps.scheduleBlockRepository || scheduleBlockRepository;
    this.dailyStatsRepo = deps.dailyStatsRepository || dailyStatsRepository;
  }

  async _resolveProductDate(userId, dateParam = null, timezone = null) {
    const tz = timezone || (await resolveUserTimezone(userId));
    if (
      typeof dateParam === "string" &&
      /^\d{4}-\d{2}-\d{2}$/.test(dateParam.trim())
    ) {
      const trimmed = dateParam.trim();
      if (!isStrictCalendarDate(trimmed)) {
        throw createError("Invalid calendar date provided", 400);
      }
      return trimmed;
    }

    try {
      return getProductDate(dateParam || new Date(), tz);
    } catch {
      throw createError("Invalid date provided", 400);
    }
  }

  async _evaluateRawTaskFriction(userId, taskId, deps = {}) {
    const cleanTaskId = normalizeUuid(taskId);
    if (!cleanTaskId) {
      throw createError("Invalid taskId format", 400);
    }

    const tRepo = deps.taskRepo || this.taskRepo;
    const occRepo = deps.taskOccurrenceRepo || this.taskOccurrenceRepo;
    const sRepo = deps.sessionRepo || this.sessionRepo;
    const dbClient = deps.dbClient || null;

    const task = await tRepo.findById(userId, cleanTaskId, dbClient);
    if (!task) {
      throw createError("Task not found or access denied", 404);
    }

    const [occurrences, focusSeconds] = await Promise.all([
      occRepo.findByUserAndTaskId(userId, cleanTaskId, dbClient),
      sRepo.getFocusSecondsForTask(userId, cleanTaskId),
    ]);

    return {
      cleanTaskId,
      task,
      friction: computeTaskFriction({ task, occurrences, focusSeconds }),
    };
  }

  async _evaluateRawCapacityAlert(userId, targetProductDate) {
    const { windowStart, windowEnd } = getPrecedingDateWindow(
      targetProductDate,
      CAPACITY_WINDOW_DAYS
    );

    const [pastStats, blocks] = await Promise.all([
      this.dailyStatsRepo.findByUserAndDateRange(userId, windowStart, windowEnd),
      this.scheduleBlockRepo.findByUserAndDate(userId, targetProductDate),
    ]);

    const scheduledMinutes = blocks
      .filter((b) => b.status !== "skipped")
      .reduce((sum, b) => sum + (b.durationMinutes || 0), 0);

    const capacityResult = calculateRollingCapacity(pastStats, targetProductDate);
    return calculatePlanningOverload(
      scheduledMinutes,
      capacityResult,
      targetProductDate
    );
  }

  async getTaskFrictionWithSuppression(userId, taskId, options = {}) {
    const now = options.now ? new Date(options.now) : new Date();
    const { cleanTaskId, friction } = await this._evaluateRawTaskFriction(
      userId,
      taskId,
      options
    );
    const aRepo = options.advisoryRepo || this.advisoryRepo;
    const advisory = await aRepo.findByTask(userId, cleanTaskId);
    const suppression = evaluateTaskFrictionSuppression(advisory, friction, {
      now,
      rescheduleEscalationDelta: options.rescheduleEscalationDelta,
    });

    return {
      ...friction,
      ...suppression,
    };
  }

  async getCapacityAlertWithSuppression(
    userId,
    dateParam = null,
    timezone = null,
    options = {}
  ) {
    const now = options.now ? new Date(options.now) : new Date();
    const targetProductDate = await this._resolveProductDate(
      userId,
      dateParam,
      timezone
    );
    const alert = await this._evaluateRawCapacityAlert(userId, targetProductDate);
    const advisory = await this.advisoryRepo.findByProductDate(
      userId,
      targetProductDate
    );
    const suppression = evaluateCapacityOverloadSuppression(advisory, alert, {
      now,
      minutesDelta: options.minutesDelta,
      relativeIncrease: options.relativeIncrease,
    });

    return {
      ...alert,
      ...suppression,
    };
  }

  async dismissTaskFriction(userId, taskId, options = {}) {
    const now = options.now ? new Date(options.now) : new Date();
    const { cleanTaskId, friction } = await this._evaluateRawTaskFriction(
      userId,
      taskId,
      { dbClient: options.dbClient || null }
    );
    const snapshot = buildTaskFrictionSnapshot(friction);
    const cooldownUntil = computeTaskFrictionCooldownUntil(
      now,
      options.cooldownDays
    );

    const advisory = await this.advisoryRepo.upsertSuppression({
      userId,
      advisoryType: ADVISORY_TYPES.TASK_FRICTION,
      taskId: cleanTaskId,
      status: ADVISORY_STATUSES.DISMISSED,
      triggerSnapshot: snapshot,
      cooldownUntil,
      now,
      dbClient: options.dbClient || null,
      shouldRefreshExisting: (existing) => {
        if (existing.status !== ADVISORY_STATUSES.DISMISSED) return true;
        const evalState = evaluateTaskFrictionSuppression(
          existing,
          { ...friction, trigger: true },
          { now }
        );
        return !evalState.isSuppressed;
      },
    });

    return {
      advisory,
      isSuppressed: true,
      dismissedUntil: advisory.cooldownUntil,
      suppressionReason: "dismissed_cooldown",
    };
  }

  async snoozeTaskFriction(userId, taskId, options = {}) {
    const now = options.now ? new Date(options.now) : new Date();
    const { cleanTaskId, friction } = await this._evaluateRawTaskFriction(
      userId,
      taskId
    );
    const snapshot = buildTaskFrictionSnapshot(friction);
    const cooldownUntil = computeSnoozeUntil(now, options);

    const advisory = await this.advisoryRepo.upsertSuppression({
      userId,
      advisoryType: ADVISORY_TYPES.TASK_FRICTION,
      taskId: cleanTaskId,
      status: ADVISORY_STATUSES.SNOOZED,
      triggerSnapshot: snapshot,
      cooldownUntil,
      now,
      shouldRefreshExisting: () => true,
    });

    return {
      advisory,
      isSuppressed: true,
      dismissedUntil: advisory.cooldownUntil,
      suppressionReason: "snoozed",
    };
  }

  async dismissCapacityOverload(
    userId,
    { date = null, productDate = null, now = new Date() } = {},
    timezone = null
  ) {
    const nowDate = now instanceof Date ? now : new Date(now);
    const targetProductDate = await this._resolveProductDate(
      userId,
      productDate || date || nowDate,
      timezone
    );
    const alert = await this._evaluateRawCapacityAlert(userId, targetProductDate);
    const snapshot = buildCapacityOverloadSnapshot(alert);

    const advisory = await this.advisoryRepo.upsertSuppression({
      userId,
      advisoryType: ADVISORY_TYPES.CAPACITY_OVERLOAD,
      productDate: targetProductDate,
      status: ADVISORY_STATUSES.DISMISSED,
      triggerSnapshot: snapshot,
      cooldownUntil: null,
      now: nowDate,
      shouldRefreshExisting: (existing) => {
        if (existing.status !== ADVISORY_STATUSES.DISMISSED) return true;
        const evalState = evaluateCapacityOverloadSuppression(
          existing,
          { ...alert, isOverloaded: true },
          { now: nowDate }
        );
        return !evalState.isSuppressed;
      },
    });

    return {
      advisory,
      isSuppressed: true,
      dismissedUntil: advisory.cooldownUntil,
      suppressionReason: "dismissed_for_date",
    };
  }

  async snoozeCapacityOverload(
    userId,
    {
      date = null,
      productDate = null,
      durationMinutes = undefined,
      hours = undefined,
      now = new Date(),
    } = {},
    timezone = null
  ) {
    const nowDate = now instanceof Date ? now : new Date(now);
    const targetProductDate = await this._resolveProductDate(
      userId,
      productDate || date || nowDate,
      timezone
    );
    const cooldownUntil = computeSnoozeUntil(nowDate, { durationMinutes, hours });
    const alert = await this._evaluateRawCapacityAlert(userId, targetProductDate);
    const snapshot = buildCapacityOverloadSnapshot(alert);

    const advisory = await this.advisoryRepo.upsertSuppression({
      userId,
      advisoryType: ADVISORY_TYPES.CAPACITY_OVERLOAD,
      productDate: targetProductDate,
      status: ADVISORY_STATUSES.SNOOZED,
      triggerSnapshot: snapshot,
      cooldownUntil,
      now: nowDate,
      shouldRefreshExisting: () => true,
    });

    return {
      advisory,
      isSuppressed: true,
      dismissedUntil: advisory.cooldownUntil,
      suppressionReason: "snoozed",
    };
  }

  async getSuppressionState(userId, query = {}, timezone = null) {
    const filters = {};
    if (query.type) {
      if (
        query.type !== ADVISORY_TYPES.TASK_FRICTION &&
        query.type !== ADVISORY_TYPES.CAPACITY_OVERLOAD
      ) {
        throw createError("Invalid advisory type", 400);
      }
      filters.advisoryType = query.type;
    }

    if (query.taskId) {
      const cleanTaskId = normalizeUuid(query.taskId);
      if (!cleanTaskId) {
        throw createError("Invalid taskId format", 400);
      }
      const task = await this.taskRepo.findById(userId, cleanTaskId);
      if (!task) {
        throw createError("Task not found or access denied", 404);
      }
      filters.taskId = cleanTaskId;
    }

    if (query.date || query.productDate) {
      filters.productDate = await this._resolveProductDate(
        userId,
        query.productDate || query.date,
        timezone
      );
    }

    if (query.status) {
      if (!Object.values(ADVISORY_STATUSES).includes(query.status)) {
        throw createError("Invalid advisory status", 400);
      }
      filters.status = query.status;
    }

    return this.advisoryRepo.listByUser(userId, filters);
  }
}

export { BehavioralAdvisoryService };
export default new BehavioralAdvisoryService();
