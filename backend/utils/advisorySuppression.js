/**
 * advisorySuppression.js
 *
 * Pure, deterministic suppression and resurfacing rules for persistent
 * behavioral advisories (`task_friction` and `capacity_overload`).
 *
 * Zero LLM / probabilistic logic; all thresholds are explicit and configurable.
 */

export const ADVISORY_TYPES = {
  TASK_FRICTION: "task_friction",
  CAPACITY_OVERLOAD: "capacity_overload",
};

export const ADVISORY_STATUSES = {
  ACTIVE: "active",
  DISMISSED: "dismissed",
  SNOOZED: "snoozed",
};

/**
 * Initial cooldown applied when dismissing a task-friction advisory (3 days,
 * matching Athena's behavioral dismissal spacing convention).
 */
export const TASK_FRICTION_COOLDOWN_DAYS = 3;

/**
 * Additional task reschedules beyond the dismissed snapshot required to
 * resurface a dismissed/snoozed task-friction advisory before cooldown expires.
 */
export const TASK_FRICTION_RESCHEDULE_ESCALATION_DELTA = 2;

/**
 * Workload escalation gates for resurfacing a dismissed capacity-overload
 * advisory on the same product date: BOTH an absolute +30 scheduled minutes
 * increase AND at least +20% relative workload increase over the dismissed snapshot.
 */
export const CAPACITY_ESCALATION_MINUTES_DELTA = 30;
export const CAPACITY_ESCALATION_RELATIVE_INCREASE = 0.2;

export const DEFAULT_SNOOZE_MINUTES = 24 * 60; // 24 hours
export const MIN_SNOOZE_MINUTES = 15;
export const MAX_SNOOZE_MINUTES = 30 * 24 * 60; // 30 days

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function computeTaskFrictionCooldownUntil(
  now = new Date(),
  cooldownDays = TASK_FRICTION_COOLDOWN_DAYS
) {
  const base = now instanceof Date ? now : new Date(now);
  return new Date(base.getTime() + Number(cooldownDays) * MS_PER_DAY);
}

export function computeSnoozeUntil(
  now = new Date(),
  { durationMinutes = undefined, hours = undefined } = {}
) {
  const base = now instanceof Date ? now : new Date(now);
  if (isNaN(base.getTime())) {
    const err = new Error("Invalid reference timestamp for snooze");
    err.statusCode = 400;
    throw err;
  }

  let effectiveMinutes = DEFAULT_SNOOZE_MINUTES;
  if (durationMinutes !== undefined && durationMinutes !== null) {
    effectiveMinutes = Number(durationMinutes);
  } else if (hours !== undefined && hours !== null) {
    effectiveMinutes = Number(hours) * 60;
  }

  if (
    !Number.isFinite(effectiveMinutes) ||
    effectiveMinutes < MIN_SNOOZE_MINUTES ||
    effectiveMinutes > MAX_SNOOZE_MINUTES
  ) {
    const err = new Error(
      `Snooze duration must be between ${MIN_SNOOZE_MINUTES} and ${MAX_SNOOZE_MINUTES} minutes`
    );
    err.statusCode = 400;
    throw err;
  }

  return new Date(base.getTime() + Math.round(effectiveMinutes) * MS_PER_MINUTE);
}

export function buildTaskFrictionSnapshot(frictionResult = {}) {
  return {
    rescheduleCount: Math.max(0, Number(frictionResult.rescheduleCount || 0)),
    focusMinutes: Math.max(0, Number(frictionResult.focusMinutes || 0)),
    focusSeconds: Math.max(0, Number(frictionResult.focusSeconds || 0)),
    status: frictionResult.status || "normal",
    capturedAt: new Date().toISOString(),
  };
}

export function buildCapacityOverloadSnapshot(capacityAlert = {}) {
  const rawRatio = capacityAlert.overloadRatio;
  return {
    scheduledMinutes: Math.max(0, Number(capacityAlert.scheduledMinutes || 0)),
    rollingCapacityMinutes:
      capacityAlert.rollingCapacityMinutes == null
        ? null
        : Math.max(0, Number(capacityAlert.rollingCapacityMinutes)),
    overloadRatio: Number.isFinite(rawRatio) ? Number(rawRatio) : null,
    threshold:
      capacityAlert.threshold == null ? null : Number(capacityAlert.threshold),
    status: capacityAlert.status || "insufficient_data",
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Evaluates whether a stored task_friction advisory suppresses a live trigger.
 */
export function evaluateTaskFrictionSuppression(
  advisory,
  currentFriction,
  options = {}
) {
  const now = options.now ? new Date(options.now) : new Date();
  const escalationDelta =
    options.rescheduleEscalationDelta ?? TASK_FRICTION_RESCHEDULE_ESCALATION_DELTA;

  if (!currentFriction?.trigger) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: null,
      advisoryId: advisory?.id || null,
      advisoryStatus: advisory?.status || null,
    };
  }

  if (!advisory || advisory.status === ADVISORY_STATUSES.ACTIVE) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: null,
      advisoryId: advisory?.id || null,
      advisoryStatus: advisory?.status || null,
    };
  }

  const cooldownUntilDate = advisory.cooldownUntil
    ? new Date(advisory.cooldownUntil)
    : null;

  if (cooldownUntilDate && now.getTime() >= cooldownUntilDate.getTime()) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: "cooldown_expired",
      advisoryId: advisory.id,
      advisoryStatus: advisory.status,
    };
  }

  const dismissedReschedules = Number(
    advisory.triggerSnapshot?.rescheduleCount ?? 0
  );
  const currentReschedules = Number(currentFriction.rescheduleCount ?? 0);
  if (currentReschedules >= dismissedReschedules + escalationDelta) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: "reschedule_escalated",
      advisoryId: advisory.id,
      advisoryStatus: advisory.status,
    };
  }

  return {
    isSuppressed: true,
    dismissedUntil: cooldownUntilDate ? cooldownUntilDate.toISOString() : null,
    suppressionReason:
      advisory.status === ADVISORY_STATUSES.SNOOZED
        ? "snoozed"
        : "dismissed_cooldown",
    advisoryId: advisory.id,
    advisoryStatus: advisory.status,
  };
}

/**
 * Evaluates whether a stored capacity_overload advisory suppresses a live alert.
 */
export function evaluateCapacityOverloadSuppression(
  advisory,
  currentAlert,
  options = {}
) {
  const now = options.now ? new Date(options.now) : new Date();
  const minutesDelta =
    options.minutesDelta ?? CAPACITY_ESCALATION_MINUTES_DELTA;
  const relativeIncrease =
    options.relativeIncrease ?? CAPACITY_ESCALATION_RELATIVE_INCREASE;

  if (!currentAlert?.isOverloaded) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: null,
      advisoryId: advisory?.id || null,
      advisoryStatus: advisory?.status || null,
    };
  }

  if (!advisory || advisory.status === ADVISORY_STATUSES.ACTIVE) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: null,
      advisoryId: advisory?.id || null,
      advisoryStatus: advisory?.status || null,
    };
  }

  const cooldownUntilDate = advisory.cooldownUntil
    ? new Date(advisory.cooldownUntil)
    : null;

  if (
    advisory.status === ADVISORY_STATUSES.SNOOZED &&
    cooldownUntilDate &&
    now.getTime() >= cooldownUntilDate.getTime()
  ) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: "snooze_expired",
      advisoryId: advisory.id,
      advisoryStatus: advisory.status,
    };
  }

  const dismissedScheduled = Number(
    advisory.triggerSnapshot?.scheduledMinutes ?? 0
  );
  const currentScheduled = Number(currentAlert.scheduledMinutes ?? 0);
  const minByAbsolute = dismissedScheduled + minutesDelta;
  const minByRelative =
    dismissedScheduled === 0
      ? minutesDelta
      : dismissedScheduled * (1 + relativeIncrease);

  if (currentScheduled >= Math.max(minByAbsolute, minByRelative)) {
    return {
      isSuppressed: false,
      dismissedUntil: null,
      suppressionReason: "workload_escalated",
      advisoryId: advisory.id,
      advisoryStatus: advisory.status,
    };
  }

  return {
    isSuppressed: true,
    dismissedUntil: cooldownUntilDate ? cooldownUntilDate.toISOString() : null,
    suppressionReason:
      advisory.status === ADVISORY_STATUSES.SNOOZED
        ? "snoozed"
        : "dismissed_for_date",
    advisoryId: advisory.id,
    advisoryStatus: advisory.status,
  };
}
