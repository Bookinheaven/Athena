import { sql } from "drizzle-orm";
import { getDrizzleDb } from "../db/index.js";
import streakRepository from "../repositories/streakRepository.js";
import adaptiveRecommendationRepository, {
  normalizeRecommendationId,
} from "../repositories/adaptiveRecommendationRepository.js";
import dailyStatsRepository from "../repositories/dailyStatsRepository.js";
import taskOccurrenceRepository from "../repositories/taskOccurrenceRepository.js";
import routineOccurrenceRepository from "../repositories/routineOccurrenceRepository.js";
import sessionRepository from "../repositories/sessionRepository.js";
import { normalizeUserId } from "../repositories/userRepository.js";
import {
  MIN_ACTIVE_DAYS_REQUIRED,
  calculateAdaptiveTarget,
  formatTargetRecommendation,
  getPrecedingDateWindow,
} from "../utils/targetEngine.js";
import {
  BASELINE_ALGORITHM_KEY,
  BASELINE_ALGORITHM_VERSION,
  areAllShadowsRecorded,
  buildBoundedBehavioralContext,
  computeRecommendationMetrics,
  evaluateDismissalCooldown,
  evaluateShadowCandidates,
} from "../utils/shadowTargetEngine.js";
import {
  getProductDate,
  resolveUserTimezone,
} from "../utils/dateUtils.js";

const DEFAULT_STREAK_FIELDS = Object.freeze({
  currentStreak: 0,
  longestStreak: 0,
  freezeBalance: 3,
  totalFreezesUsed: 0,
  maxFreezeBalance: 3,
  dailyTargetMinutes: 25,
  minTargetMinutes: 20,
  maxTargetMinutes: 90,
  adaptiveTargetEnabled: true,
  lastTargetReason: "no_change",
  lastCountedDate: null,
  lastProcessedDate: null,
});

function toProductDateString(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  const s = String(val).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function projectVirtualMissedTaskOccurrences(taskOccs = [], todayProductDate) {
  return taskOccs.map((occ) => {
    const pDate = toProductDateString(occ.productDate || occ.date);
    if (pDate && pDate < todayProductDate && occ.outcome === "pending") {
      return { ...occ, outcome: "missed" };
    }
    return occ;
  });
}

function projectVirtualMissedRoutineOccurrences(routineOccs = [], todayProductDate) {
  return routineOccs.map((occ) => {
    const pDate = toProductDateString(occ.productDate || occ.date);
    if (
      pDate &&
      pDate < todayProductDate &&
      (occ.status === "pending" || occ.status === "in_progress")
    ) {
      return { ...occ, status: "missed" };
    }
    return occ;
  });
}

function hasDailyStatChanged(existingStat, nextPayload) {
  if (!existingStat) return true;
  if ((existingStat.state || "neutral") !== nextPayload.state) return true;
  if ((existingStat.resultType || "neutral") !== nextPayload.resultType) return true;
  if ((existingStat.streakCount ?? 0) !== nextPayload.streakCount) return true;
  if ((existingStat.dailyTargetMinutes ?? 25) !== nextPayload.dailyTargetMinutes) return true;
  if (Number(existingStat.completionRate ?? 0).toFixed(4) !== Number(nextPayload.completionRate ?? 0).toFixed(4)) {
    return true;
  }
  if ((existingStat.tasksCompleted ?? 0) !== nextPayload.tasksCompleted) return true;
  if ((existingStat.tasksPartiallyCompleted ?? 0) !== nextPayload.tasksPartiallyCompleted) return true;
  if ((existingStat.tasksRescheduled ?? 0) !== nextPayload.tasksRescheduled) return true;
  if ((existingStat.tasksMissed ?? 0) !== nextPayload.tasksMissed) return true;
  if ((existingStat.tasksCancelled ?? 0) !== nextPayload.tasksCancelled) return true;
  if ((existingStat.totalPlanned ?? 0) !== nextPayload.totalPlanned) return true;
  if ((existingStat.effectivePlanned ?? 0) !== nextPayload.effectivePlanned) return true;
  return false;
}

export function filterStreakEligibleTaskOccurrences(taskOccurrences = []) {
  return (Array.isArray(taskOccurrences) ? taskOccurrences : []).filter(
    (occ) => occ && !occ.excludedFromStreak
  );
}

class StreakService {
  /**
   * Helper to compute unified task & routine commitment outcome metrics on a single day.
   * Uses filterStreakEligibleTaskOccurrences so excluded decomposed-container
   * occurrences are consistently omitted from both processDailyStreak and summary projections.
   *
   * @param {Array<object>} taskOccurrences
   * @param {Array<object>} routineOccurrences
   * @param {boolean} isCurrentDay
   * @returns {object}
   */
  evaluateCommitmentsArray(taskOccurrences = [], routineOccurrences = [], isCurrentDay = false) {
    const eligibleTaskOccurrences = filterStreakEligibleTaskOccurrences(taskOccurrences);

    // 1. Task outcomes
    const tasksTotalPlanned = eligibleTaskOccurrences.length;
    let tasksCompleted = 0;
    let tasksPartiallyCompleted = 0;
    let tasksRescheduled = 0;
    let tasksCancelled = 0;
    let tasksMissed = 0;
    let tasksPending = 0;

    for (const occ of eligibleTaskOccurrences) {
      switch (occ.outcome) {
        case "completed":
          tasksCompleted++;
          break;
        case "partially_completed":
          tasksPartiallyCompleted++;
          break;
        case "rescheduled":
          tasksRescheduled++;
          break;
        case "cancelled":
          tasksCancelled++;
          break;
        case "missed":
          tasksMissed++;
          break;
        case "pending":
          tasksPending++;
          break;
        default:
          break;
      }
    }

    const tasksEffectivePlanned = tasksTotalPlanned - tasksRescheduled - tasksCancelled;
    const taskWeightedCompleted = tasksCompleted * 1.0 + tasksPartiallyCompleted * 0.5;

    // 2. Routine outcomes
    // Filter out occurrences for archived routines if any were retrieved
    const activeRoutineOccs = routineOccurrences.filter(
      (r) => r.routineStatus !== "archived" && r.status !== "archived"
    );
    const routinesTotalPlanned = activeRoutineOccs.length;
    let routinesCompleted = 0;
    let routinesSkipped = 0;
    let routinesMissed = 0;
    let routinesPending = 0;

    for (const r of activeRoutineOccs) {
      switch (r.status) {
        case "completed":
          routinesCompleted++;
          break;
        case "skipped":
          routinesSkipped++;
          break;
        case "missed":
          routinesMissed++;
          break;
        case "in_progress":
        case "pending":
          routinesPending++;
          break;
        default:
          break;
      }
    }

    // Skipped routines excluded from effective planned denominator
    const routinesEffectivePlanned = routinesTotalPlanned - routinesSkipped;
    const routineWeightedCompleted = routinesCompleted * 1.0; // zero credit for partial step completion

    // 3. Combined Commitments
    const totalPlanned = tasksTotalPlanned + routinesTotalPlanned;
    const effectivePlanned = tasksEffectivePlanned + routinesEffectivePlanned;
    const completedCommitments = tasksCompleted + routinesCompleted;
    const weightedCompleted = taskWeightedCompleted + routineWeightedCompleted;
    const completionRate = effectivePlanned > 0 ? weightedCompleted / effectivePlanned : 0;
    const pendingCommitments = tasksPending + routinesPending;

    // 4. Threshold & State Evaluation (80% threshold, neutral day when 0 effective)
    let state = "neutral";
    let resultType = "neutral";

    if (effectivePlanned === 0) {
      state = "neutral";
      resultType = "neutral";
    } else if (completionRate >= 0.8) {
      state = "green";
      resultType = "success";
    } else {
      if (isCurrentDay && pendingCommitments > 0) {
        // Current day is still in progress / undecided while commitments remain pending
        state = "neutral";
        resultType = "neutral";
      } else {
        if (completionRate > 0) {
          state = "yellow";
          resultType = "partial";
        } else {
          state = "red";
          resultType = "failed";
        }
      }
    }

    return {
      // Combined totals
      totalPlanned,
      effectivePlanned,
      completedCommitments,
      completionRate,
      state,
      resultType,

      // Task breakdown (preserved for existing callers/tests)
      tasksTotalPlanned,
      tasksEffectivePlanned,
      tasksCompleted,
      tasksPartiallyCompleted,
      tasksRescheduled,
      tasksCancelled,
      tasksMissed,
      tasksPending,
      completed: tasksCompleted,
      partiallyCompleted: tasksPartiallyCompleted,
      rescheduled: tasksRescheduled,
      cancelled: tasksCancelled,
      missed: tasksMissed,
      pending: tasksPending,

      // Routine breakdown
      routinesTotalPlanned,
      routinesEffectivePlanned,
      routinesCompleted,
      routinesSkipped,
      routinesMissed,
      routinesPending,
    };
  }

  /**
   * Preserved compatibility helper for task-only callers.
   */
  evaluateOccurrencesArray(occurrences = [], isCurrentDay = false) {
    return this.evaluateCommitmentsArray(occurrences, [], isCurrentDay);
  }

  /**
   * Pure deterministic timeline evaluator used by both the incremental
   * production engine (starting from a verified checkpoint) and the
   * full-history reference oracle in regression verification tests.
   *
   * @param {object} params
   * @returns {object}
   */
  replayStreakTimeline({
    pastTaskOccurrences = [],
    pastRoutineOccurrences = [],
    pastStats = [],
    todayTaskOccurrences = [],
    todayRoutineOccurrences = [],
    todayProductDate,
    startingRunningStreak = 0,
    initialLongestStreak = 0,
    startingLastCountedDate = null,
    defaultDailyTargetMinutes = 25,
  }) {
    const pastOccsByDate = new Map();
    for (const occ of pastTaskOccurrences) {
      const pDate = toProductDateString(occ.productDate) || getProductDate(occ.date, "UTC");
      if (!pDate || pDate >= todayProductDate) continue;
      if (!pastOccsByDate.has(pDate)) pastOccsByDate.set(pDate, []);
      pastOccsByDate.get(pDate).push(occ);
    }

    const pastRoutinesByDate = new Map();
    for (const occ of pastRoutineOccurrences) {
      const pDate = toProductDateString(occ.productDate || occ.date);
      if (!pDate || pDate >= todayProductDate) continue;
      if (!pastRoutinesByDate.has(pDate)) pastRoutinesByDate.set(pDate, []);
      pastRoutinesByDate.get(pDate).push(occ);
    }

    const pastStatsByDate = new Map();
    for (const stat of pastStats) {
      const pDate = toProductDateString(stat.productDate) || getProductDate(stat.date, "UTC");
      if (!pDate || pDate >= todayProductDate) continue;
      pastStatsByDate.set(pDate, stat);
    }

    const uniquePastDates = Array.from(
      new Set([
        ...Array.from(pastOccsByDate.keys()),
        ...Array.from(pastRoutinesByDate.keys()),
        ...Array.from(pastStatsByDate.keys()),
      ])
    ).sort();

    let runningStreak = startingRunningStreak;
    let maxHistoricalStreak = initialLongestStreak || 0;
    let lastPastCountedDate = toProductDateString(startingLastCountedDate);

    const pastDayUpdates = [];
    for (const pDate of uniquePastDates) {
      const occurrences = pastOccsByDate.get(pDate) || [];
      const routineOccs = pastRoutinesByDate.get(pDate) || [];
      const dayEval = this.evaluateCommitmentsArray(occurrences, routineOccs, false);

      if (dayEval.state === "green") {
        runningStreak += 1;
        lastPastCountedDate = pDate;
        if (runningStreak > maxHistoricalStreak) {
          maxHistoricalStreak = runningStreak;
        }
      } else if (dayEval.state === "yellow" || dayEval.state === "red") {
        runningStreak = 0;
      }

      const existingStat = pastStatsByDate.get(pDate) || null;
      const statPayload = {
        dailyTargetMinutes:
          existingStat?.dailyTargetMinutes ||
          defaultDailyTargetMinutes ||
          25,
        streakRate: dayEval.completionRate,
        completionRate: dayEval.completionRate,
        state: dayEval.state,
        resultType: dayEval.resultType,
        streakCount: runningStreak,
        tasksCompleted: dayEval.tasksCompleted,
        tasksPartiallyCompleted: dayEval.tasksPartiallyCompleted,
        tasksRescheduled: dayEval.tasksRescheduled,
        tasksMissed: dayEval.tasksMissed,
        tasksCancelled: dayEval.tasksCancelled,
        totalPlanned: dayEval.totalPlanned,
        effectivePlanned: dayEval.effectivePlanned,
      };

      pastDayUpdates.push({
        productDate: pDate,
        dayEval,
        existingStat,
        statPayload,
      });
    }

    const todayEval = this.evaluateCommitmentsArray(
      todayTaskOccurrences,
      todayRoutineOccurrences,
      true
    );

    let currentStreak = runningStreak;
    let todayCountedDate = lastPastCountedDate;

    if (todayEval.state === "green") {
      currentStreak = runningStreak + 1;
      todayCountedDate = todayProductDate;
      if (currentStreak > maxHistoricalStreak) {
        maxHistoricalStreak = currentStreak;
      }
    }

    const todayStatPayload = {
      dailyTargetMinutes: defaultDailyTargetMinutes || 25,
      streakRate: todayEval.completionRate,
      completionRate: todayEval.completionRate,
      state: todayEval.state,
      resultType: todayEval.resultType,
      streakCount: currentStreak,
      tasksCompleted: todayEval.tasksCompleted,
      tasksPartiallyCompleted: todayEval.tasksPartiallyCompleted,
      tasksRescheduled: todayEval.tasksRescheduled,
      tasksMissed: todayEval.tasksMissed,
      tasksCancelled: todayEval.tasksCancelled,
      totalPlanned: todayEval.totalPlanned,
      effectivePlanned: todayEval.effectivePlanned,
    };

    return {
      uniquePastDates,
      pastDayUpdates,
      todayEval,
      todayStatPayload,
      currentStreak,
      longestStreak: maxHistoricalStreak,
      lastCountedDate: todayCountedDate,
    };
  }

  /**
   * Computes a non-mutating live rollover + today projection for read paths
   * when there is an unprocessed gap since lastProcessedDate (or when today
   * has not been persisted yet). Never executes DB writes.
   */
  async _projectSummaryReadView(userId, todayProductDate, pgStreak) {
    const streak = pgStreak || DEFAULT_STREAK_FIELDS;
    const defaultTarget = streak.dailyTargetMinutes ?? 25;

    const [todayStats, todayTaskOccs, todayRoutineOccs] = await Promise.all([
      dailyStatsRepository.findByUserAndDate(userId, todayProductDate).catch(() => null),
      taskOccurrenceRepository.findByUserAndDate(userId, todayProductDate).catch(() => []),
      routineOccurrenceRepository.findByUserAndDate(userId, todayProductDate).catch(() => []),
    ]);

    const lastProcessed = toProductDateString(streak.lastProcessedDate);
    let projectedCurrentStreak = streak.currentStreak ?? 0;
    let projectedLongestStreak = streak.longestStreak ?? 0;
    let projectedLastCounted = toProductDateString(streak.lastCountedDate);
    let todayEval;

    if (!lastProcessed || lastProcessed === todayProductDate) {
      // Steady-state same-day read OR brand-new user with no processed history yet.
      let runningStreakBeforeToday = streak.currentStreak ?? 0;
      let pastLastCounted = toProductDateString(streak.lastCountedDate);

      if (lastProcessed === todayProductDate && todayStats && todayStats.state === "green") {
        // Persistently counted today already; adjust baseline cleanly before live todayEval.
        runningStreakBeforeToday = Math.max(0, runningStreakBeforeToday - 1);
      }

      const timeline = this.replayStreakTimeline({
        todayTaskOccurrences: todayTaskOccs,
        todayRoutineOccurrences: todayRoutineOccs,
        todayProductDate,
        startingRunningStreak: runningStreakBeforeToday,
        initialLongestStreak: projectedLongestStreak,
        startingLastCountedDate: pastLastCounted,
        defaultDailyTargetMinutes: defaultTarget,
      });

      todayEval = timeline.todayEval;
      projectedCurrentStreak = timeline.currentStreak;
      projectedLongestStreak = timeline.longestStreak;
      projectedLastCounted = timeline.lastCountedDate;
    } else {
      // Unprocessed gap (e.g. first dashboard load after midnight or timezone shift):
      // read ONLY the bounded window [recalcStartDate, todayProductDate) and checkpoint strictly before it.
      const recalcStartDate = lastProcessed < todayProductDate ? lastProcessed : todayProductDate;
      const pastWindowEnd = recalcStartDate; // checkpoint is strictly < recalcStartDate

      const prevStat = await dailyStatsRepository
        .findLatestBeforeDate(userId, pastWindowEnd)
        .catch(() => null);
      let checkpointLastCounted = null;
      if (prevStat) {
        if (prevStat.state === "green") {
          checkpointLastCounted = prevStat.productDate;
        } else {
          const prevGreen = await dailyStatsRepository
            .findLatestGreenBeforeDate(userId, pastWindowEnd)
            .catch(() => null);
          checkpointLastCounted = prevGreen ? prevGreen.productDate : null;
        }
      }

      const yesterdayEndDate = new Date(`${todayProductDate}T00:00:00.000Z`);
      yesterdayEndDate.setUTCDate(yesterdayEndDate.getUTCDate() - 1);
      const maxPastDate = yesterdayEndDate.toISOString().slice(0, 10);

      let pastTaskOccs = [];
      let pastRoutineOccs = [];
      let pastStats = [];
      if (recalcStartDate <= maxPastDate) {
        const [rawTasks, rawRoutines, rawStats] = await Promise.all([
          taskOccurrenceRepository.findByUserAndDateRange(userId, recalcStartDate, maxPastDate).catch(() => []),
          routineOccurrenceRepository.findByUserAndDateRange(userId, recalcStartDate, maxPastDate).catch(() => []),
          dailyStatsRepository.findByUserAndDateRange(userId, recalcStartDate, maxPastDate).catch(() => []),
        ]);
        pastTaskOccs = projectVirtualMissedTaskOccurrences(rawTasks, todayProductDate);
        pastRoutineOccs = projectVirtualMissedRoutineOccurrences(rawRoutines, todayProductDate);
        pastStats = rawStats;
      }

      const timeline = this.replayStreakTimeline({
        pastTaskOccurrences: pastTaskOccs,
        pastRoutineOccurrences: pastRoutineOccs,
        pastStats,
        todayTaskOccurrences: todayTaskOccs,
        todayRoutineOccurrences: todayRoutineOccs,
        todayProductDate,
        startingRunningStreak: prevStat ? prevStat.streakCount : 0,
        initialLongestStreak: projectedLongestStreak,
        startingLastCountedDate: checkpointLastCounted,
        defaultDailyTargetMinutes: defaultTarget,
      });

      todayEval = timeline.todayEval;
      projectedCurrentStreak = timeline.currentStreak;
      projectedLongestStreak = timeline.longestStreak;
      projectedLastCounted = timeline.lastCountedDate;
    }

    return {
      streak,
      todayStats,
      todayEval,
      currentStreak: projectedCurrentStreak,
      longestStreak: projectedLongestStreak,
      lastCountedDate: projectedLastCounted,
    };
  }

  /**
   * Retrieve summary streak data for dashboard / overview.
   * Strictly read-only: performs zero database writes.
   */
  async getSummaryData(userId, asOfDate = new Date(), timezone = null) {
    const tz = timezone || (await resolveUserTimezone(userId));
    const todayProductDate = getProductDate(asOfDate, tz);

    const pgStreak = await streakRepository.findByUserId(userId).catch(() => null);
    const [adaptiveTarget, view] = await Promise.all([
      this.evaluateAdaptiveTarget(userId, asOfDate, tz, { streak: pgStreak }).catch(() => null),
      this._projectSummaryReadView(userId, todayProductDate, pgStreak),
    ]);
    const { streak, todayStats, todayEval, currentStreak, longestStreak, lastCountedDate } = view;

    return {
      currentStreak,
      longestStreak,
      freezeBalance: streak.freezeBalance ?? 3,
      totalFreezesUsed: streak.totalFreezesUsed ?? 0,
      maxFreezeBalance: streak.maxFreezeBalance ?? 3,
      dailyTargetMinutes: streak.dailyTargetMinutes ?? 25,
      minTargetMinutes: streak.minTargetMinutes ?? 20,
      maxTargetMinutes: streak.maxTargetMinutes ?? 90,
      adaptiveTargetEnabled: streak.adaptiveTargetEnabled ?? true,
      lastTargetReason: streak.lastTargetReason ?? "no_change",
      lastCountedDate,
      adaptiveTarget,
      state: todayEval.state,
      resultType: todayEval.resultType,
      focusMinutes: todayStats?.focusMinutes || 0,
      sessions: todayStats?.sessions || todayStats?.sessionCount || 0,
      streakCount: currentStreak,
      plannedCount: todayEval.totalPlanned,
      effectivePlanned: todayEval.effectivePlanned,
      completedCount: todayEval.completedCommitments,
      tasksPlanned: todayEval.tasksTotalPlanned,
      tasksCompleted: todayEval.tasksCompleted,
      tasksEffectivePlanned: todayEval.tasksEffectivePlanned,
      routinesPlanned: todayEval.routinesTotalPlanned,
      routinesCompleted: todayEval.routinesCompleted,
      routinesSkipped: todayEval.routinesSkipped,
      routinesMissed: todayEval.routinesMissed,
      routinesEffectivePlanned: todayEval.routinesEffectivePlanned,
      partialCount: todayEval.tasksPartiallyCompleted,
      rescheduledCount: todayEval.tasksRescheduled,
      missedCount: todayEval.tasksMissed + todayEval.routinesMissed,
      cancelledCount: todayEval.tasksCancelled,
      completionRate: todayEval.completionRate,
      streakRate: todayEval.completionRate,
      freezeUsed: todayStats?.usedFreeze || 0,
    };
  }

  /**
   * Main unified daily outcome and streak evaluation engine (incremental & transactional).
   * Acquires a PostgreSQL transaction-scoped advisory lock per user to ensure serialization
   * and idempotency across concurrent requests, then evaluates ONLY [recalcStartDate..todayProductDate]
   * starting from a verified daily_stats checkpoint strictly prior to recalcStartDate.
   *
   * @param {string} userId
   * @param {Date | string} [asOfDate=new Date()]
   * @param {string} [timezone=null]
   * @param {object} [options={}]
   */
  async processDailyStreak(userId, asOfDate = new Date(), timezone = null, options = {}) {
    const cleanUserId = normalizeUserId(userId) || String(userId || "");
    const tz = timezone || (await resolveUserTimezone(userId));
    const todayProductDate = getProductDate(asOfDate, tz);
    const db = getDrizzleDb();

    const affectedInputs = [];
    if (options?.affectedDate) {
      const d = toProductDateString(options.affectedDate);
      if (d) affectedInputs.push(d);
    }
    if (Array.isArray(options?.affectedDates)) {
      for (const item of options.affectedDates) {
        const d = toProductDateString(item);
        if (d) affectedInputs.push(d);
      }
    }
    const forceFullReconcile = Boolean(options?.fullReconcile);
    const externalTx = options?.tx || null;

    const execute = async (tx) => {
      // Serialize concurrent streak processing per user using PostgreSQL transaction-scoped advisory lock
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`streak:${cleanUserId}`}))`);

      let pgStreak = await streakRepository.findByUserId(cleanUserId, tx);
      if (!pgStreak) {
        pgStreak = await streakRepository.createForUser(cleanUserId, {}, tx);
      }
      const streak = pgStreak || { ...DEFAULT_STREAK_FIELDS };
      const defaultTarget = streak.dailyTargetMinutes ?? 25;

      // 1. Transition past pending/in_progress occurrences (< todayProductDate) to "missed" inside this tx
      // and capture exact productDates that changed so incremental scope always includes them.
      const [missedTaskDates, missedRoutineDates] = await Promise.all([
        taskOccurrenceRepository.evaluateMissedOccurrencesReturningDates(cleanUserId, todayProductDate, tx),
        routineOccurrenceRepository.evaluateMissedOccurrencesReturningDates(cleanUserId, todayProductDate, tx),
      ]);

      const lastProcessedDate = toProductDateString(streak.lastProcessedDate);

      // 2. Determine minimal incremental recalculation start date
      let recalcStartDate = todayProductDate;
      let isFullReconcile = forceFullReconcile || !lastProcessedDate;

      if (isFullReconcile) {
        const [earliestTaskDate, earliestRoutineDate, earliestStatDate] = await Promise.all([
          taskOccurrenceRepository.findEarliestOccurrenceDate(cleanUserId, tx),
          routineOccurrenceRepository.findEarliestOccurrenceDate(cleanUserId, tx),
          dailyStatsRepository.findEarliestStatDate(cleanUserId, tx),
        ]);
        const candidates = [
          earliestTaskDate,
          earliestRoutineDate,
          earliestStatDate,
          ...affectedInputs,
          ...missedTaskDates,
          ...missedRoutineDates,
          todayProductDate,
        ].filter(Boolean);
        recalcStartDate = candidates.sort()[0] || todayProductDate;
      } else {
        const candidates = [
          todayProductDate,
          lastProcessedDate,
          ...affectedInputs,
          ...missedTaskDates,
          ...missedRoutineDates,
        ].filter(Boolean);
        recalcStartDate = candidates.sort()[0] || todayProductDate;
      }

      if (recalcStartDate > todayProductDate) {
        recalcStartDate = todayProductDate;
      }

      // 3. Load single verified checkpoint strictly prior to recalcStartDate (O(1) indexed query)
      let startingRunningStreak = 0;
      let startingLastCountedDate = null;
      let initialLongestStreak = streak.longestStreak || 0;

      if (!isFullReconcile) {
        const prevStat = await dailyStatsRepository.findLatestBeforeDate(
          cleanUserId,
          recalcStartDate,
          tx
        );
        if (prevStat) {
          startingRunningStreak = prevStat.streakCount ?? 0;
          if (prevStat.state === "green") {
            startingLastCountedDate = prevStat.productDate;
          } else {
            const prevGreen = await dailyStatsRepository.findLatestGreenBeforeDate(
              cleanUserId,
              recalcStartDate,
              tx
            );
            startingLastCountedDate = prevGreen ? prevGreen.productDate : null;
          }
        }
      } else {
        // Full history reconciliation still preserves any legacy floor on longestStreak
        initialLongestStreak = streak.longestStreak || 0;
      }

      // 4. Fetch ONLY occurrences & stats inside the bounded window [recalcStartDate, todayProductDate]
      let pastTaskOccurrences = [];
      let pastRoutineOccurrences = [];
      let pastStats = [];

      if (recalcStartDate < todayProductDate) {
        const yesterdayDate = new Date(`${todayProductDate}T00:00:00.000Z`);
        yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
        const pastEndDate = yesterdayDate.toISOString().slice(0, 10);

        [pastTaskOccurrences, pastRoutineOccurrences, pastStats] = await Promise.all([
          taskOccurrenceRepository.findByUserAndDateRange(cleanUserId, recalcStartDate, pastEndDate, tx),
          routineOccurrenceRepository.findByUserAndDateRange(cleanUserId, recalcStartDate, pastEndDate, tx),
          dailyStatsRepository.findByUserAndDateRange(cleanUserId, recalcStartDate, pastEndDate, tx),
        ]);
      }

      const [todayOccurrences, todayRoutineOccurrences, existingTodayStat] = await Promise.all([
        taskOccurrenceRepository.findByUserAndDate(cleanUserId, todayProductDate, tx),
        routineOccurrenceRepository.findByUserAndDate(cleanUserId, todayProductDate, tx),
        dailyStatsRepository.findByUserAndDate(cleanUserId, todayProductDate, tx),
      ]);

      // 5. Evaluate bounded timeline from checkpoint through today
      const timeline = this.replayStreakTimeline({
        pastTaskOccurrences,
        pastRoutineOccurrences,
        pastStats,
        todayTaskOccurrences: todayOccurrences,
        todayRoutineOccurrences,
        todayProductDate,
        startingRunningStreak,
        initialLongestStreak,
        startingLastCountedDate,
        defaultDailyTargetMinutes: defaultTarget,
      });

      // 6. Upsert ONLY changed past DailyStats rows within the bounded window
      for (const dayUpdate of timeline.pastDayUpdates) {
        if (hasDailyStatChanged(dayUpdate.existingStat, dayUpdate.statPayload)) {
          await dailyStatsRepository.upsert(
            cleanUserId,
            dayUpdate.productDate,
            dayUpdate.statPayload,
            tx
          );
        }
      }

      // 7. Update Streaks summary atomically inside the same transaction
      await streakRepository.update(
        cleanUserId,
        {
          currentStreak: timeline.currentStreak,
          longestStreak: timeline.longestStreak,
          lastProcessedDate: todayProductDate,
          lastCountedDate: timeline.lastCountedDate,
        },
        tx
      );

      // 8. Upsert DailyStats for today if changed (or if missing)
      let stats = existingTodayStat;
      if (hasDailyStatChanged(existingTodayStat, timeline.todayStatPayload)) {
        stats = await dailyStatsRepository.upsert(
          cleanUserId,
          todayProductDate,
          timeline.todayStatPayload,
          tx
        );
      }

      const todayEval = timeline.todayEval;

      return {
        state: todayEval.state,
        resultType: todayEval.resultType,
        focusMinutes: stats?.focusMinutes || 0,
        sessions: stats?.sessions || stats?.sessionCount || 0,
        streakCount: timeline.currentStreak,
        currentStreak: timeline.currentStreak,
        longestStreak: timeline.longestStreak,
        plannedCount: todayEval.totalPlanned,
        effectivePlanned: todayEval.effectivePlanned,
        completedCount: todayEval.completedCommitments,
        tasksPlanned: todayEval.tasksTotalPlanned,
        tasksCompleted: todayEval.tasksCompleted,
        tasksEffectivePlanned: todayEval.tasksEffectivePlanned,
        routinesPlanned: todayEval.routinesTotalPlanned,
        routinesCompleted: todayEval.routinesCompleted,
        routinesSkipped: todayEval.routinesSkipped,
        routinesMissed: todayEval.routinesMissed,
        routinesEffectivePlanned: todayEval.routinesEffectivePlanned,
        partialCount: todayEval.tasksPartiallyCompleted,
        rescheduledCount: todayEval.tasksRescheduled,
        missedCount: todayEval.tasksMissed + todayEval.routinesMissed,
        cancelledCount: todayEval.tasksCancelled,
        completionRate: todayEval.completionRate,
        streakRate: todayEval.completionRate,
        freezeUsed: stats?.usedFreeze || 0,
      };
    };

    if (externalTx) {
      return execute(externalTx);
    }
    return db.transaction(execute);
  }

  /**
   * Focus session completion/abandon updates focusMinutes and sessions.
   * Separate from task completion and daily streak outcome.
   */
  async dailyStreakUpdate(userId, sessionMinutes, sessionDate = new Date(), timezone = null) {
    const tz = timezone || (await resolveUserTimezone(userId));
    const productDate = getProductDate(sessionDate, tz);

    await dailyStatsRepository.incrementFocus(userId, productDate, sessionMinutes);
  }

  /**
   * Read-only single streak field lookup (zero database writes).
   * Projects live rollover values for currentStreak / longestStreak / lastCountedDate
   * so /streak/:type stays strictly consistent with /streak/summary.
   */
  async getSpecificField(userId, type, asOfDate = new Date(), timezone = null) {
    const pgStreak = await streakRepository.findByUserId(userId).catch(() => null);
    if (type === "currentStreak" || type === "longestStreak" || type === "lastCountedDate") {
      const tz = timezone || (await resolveUserTimezone(userId));
      const todayProductDate = getProductDate(asOfDate, tz);
      const view = await this._projectSummaryReadView(userId, todayProductDate, pgStreak);
      return { [type]: view[type] };
    }
    if (pgStreak && pgStreak[type] !== undefined) {
      return { [type]: pgStreak[type] };
    }
    if (Object.prototype.hasOwnProperty.call(DEFAULT_STREAK_FIELDS, type)) {
      return { [type]: DEFAULT_STREAK_FIELDS[type] };
    }
    return {};
  }

  /**
   * Read-only monthly productivity statistics for calendar / history views.
   * Performs zero database writes; overlays virtual rollover / live today state
   * purely in memory if the requested month contains unprocessed days.
   */
  async getMonthlyStats(userId, year, month, timezone = null) {
    const tz = timezone || (await resolveUserTimezone(userId));
    const todayProductDate = getProductDate(new Date(), tz);

    const parsedYear = parseInt(year, 10) || new Date().getUTCFullYear();
    const parsedMonth = parseInt(month, 10) || new Date().getUTCMonth() + 1;

    const monthStr = String(parsedMonth).padStart(2, "0");
    const daysInMonth = new Date(Date.UTC(parsedYear, parsedMonth, 0)).getUTCDate();
    const startPDate = `${parsedYear}-${monthStr}-01`;
    const endPDate = `${parsedYear}-${monthStr}-${String(daysInMonth).padStart(2, "0")}`;

    const [statsList, rawRoutineOccs, pgStreak] = await Promise.all([
      dailyStatsRepository.findByUserAndDateRange(userId, startPDate, endPDate).catch(() => []),
      routineOccurrenceRepository.findByUserAndDateRange(userId, startPDate, endPDate).catch(() => []),
      streakRepository.findByUserId(userId).catch(() => null),
    ]);

    const routineOccs = projectVirtualMissedRoutineOccurrences(rawRoutineOccs, todayProductDate);
    const mergedStats = [...statsList];

    // If the requested month spans todayProductDate and needs live/rollover projection in memory:
    const lastProcessed = toProductDateString(pgStreak?.lastProcessedDate);
    const monthContainsTodayOrGap =
      todayProductDate >= startPDate &&
      (!lastProcessed || lastProcessed <= endPDate);

    if (monthContainsTodayOrGap && todayProductDate >= startPDate && todayProductDate <= endPDate) {
      const recalcStart = !lastProcessed || lastProcessed > todayProductDate
        ? todayProductDate
        : lastProcessed;
      const clampedStart = recalcStart < startPDate ? startPDate : recalcStart;

      // Only run virtual projection if today or gap days exist inside the month
      const hasGapOrMissingToday =
        !lastProcessed ||
        lastProcessed < todayProductDate ||
        !mergedStats.some((s) => s.productDate === todayProductDate);

      if (hasGapOrMissingToday) {
        const [rawTasks, existingRangeRoutines] = await Promise.all([
          taskOccurrenceRepository.findByUserAndDateRange(userId, clampedStart, todayProductDate).catch(() => []),
          routineOccurrenceRepository.findByUserAndDateRange(userId, clampedStart, todayProductDate).catch(() => []),
        ]);
        const virtualTasks = projectVirtualMissedTaskOccurrences(rawTasks, todayProductDate);
        const virtualRoutines = projectVirtualMissedRoutineOccurrences(existingRangeRoutines, todayProductDate);

        const prevStat = await dailyStatsRepository
          .findLatestBeforeDate(userId, clampedStart)
          .catch(() => null);

        const pastTasks = virtualTasks.filter((t) => toProductDateString(t.productDate) < todayProductDate);
        const todayTasks = virtualTasks.filter((t) => toProductDateString(t.productDate) === todayProductDate);
        const pastRoutines = virtualRoutines.filter((r) => toProductDateString(r.productDate) < todayProductDate);
        const todayRoutines = virtualRoutines.filter((r) => toProductDateString(r.productDate) === todayProductDate);

        const timeline = this.replayStreakTimeline({
          pastTaskOccurrences: pastTasks,
          pastRoutineOccurrences: pastRoutines,
          pastStats: mergedStats.filter((s) => s.productDate >= clampedStart && s.productDate < todayProductDate),
          todayTaskOccurrences: todayTasks,
          todayRoutineOccurrences: todayRoutines,
          todayProductDate,
          startingRunningStreak: prevStat ? prevStat.streakCount : 0,
          initialLongestStreak: pgStreak?.longestStreak || 0,
          startingLastCountedDate: pgStreak?.lastCountedDate || null,
          defaultDailyTargetMinutes: pgStreak?.dailyTargetMinutes || 25,
        });

        const statByDate = new Map(mergedStats.map((s) => [s.productDate, s]));
        for (const u of timeline.pastDayUpdates) {
          if (u.productDate >= startPDate && u.productDate <= endPDate) {
            const base = statByDate.get(u.productDate) || {
              productDate: u.productDate,
              date: u.productDate,
              focusMinutes: 0,
              sessions: 0,
              sessionCount: 0,
              usedFreeze: 0,
            };
            statByDate.set(u.productDate, { ...base, ...u.statPayload, productDate: u.productDate, date: u.productDate });
          }
        }
        const existingToday = statByDate.get(todayProductDate);
        if (!existingToday || !lastProcessed || lastProcessed < todayProductDate) {
          const base = existingToday || {
            productDate: todayProductDate,
            date: todayProductDate,
            focusMinutes: 0,
            sessions: 0,
            sessionCount: 0,
            usedFreeze: 0,
          };
          statByDate.set(todayProductDate, { ...base, ...timeline.todayStatPayload, productDate: todayProductDate, date: todayProductDate });
        }
        mergedStats.splice(
          0,
          mergedStats.length,
          ...Array.from(statByDate.values()).sort((a, b) => a.productDate.localeCompare(b.productDate))
        );
      }
    }

    const routinesByDate = new Map();
    for (const r of routineOccs) {
      const pDate = toProductDateString(r.productDate || r.date);
      if (!pDate) continue;
      if (!routinesByDate.has(pDate)) routinesByDate.set(pDate, []);
      routinesByDate.get(pDate).push(r);
    }

    return mergedStats.map((stat) => {
      const dayRoutines = (routinesByDate.get(stat.productDate) || []).filter(
        (r) => r.routineStatus !== "archived" && r.status !== "archived"
      );
      const routinesPlanned = dayRoutines.length;
      const routinesCompleted = dayRoutines.filter((r) => r.status === "completed").length;
      const routinesSkipped = dayRoutines.filter((r) => r.status === "skipped").length;
      const routinesMissed = dayRoutines.filter((r) => r.status === "missed").length;

      // Limitation: daily_stats stores combined total_planned (tasks + routines).
      // Reconstructed tasksPlanned subtracts active/non-archived routine_occurrences for that date;
      // if historical routine_occurrences are missing, tasksPlanned reflects the residual total.
      return {
        ...stat,
        tasksPlanned: Math.max(0, (stat.totalPlanned ?? 0) - routinesPlanned),
        tasksEffectivePlanned: Math.max(
          0,
          (stat.effectivePlanned ?? 0) - (routinesPlanned - routinesSkipped)
        ),
        routinesPlanned,
        routinesCompleted,
        routinesSkipped,
        routinesMissed,
        commitmentsPlanned: stat.totalPlanned ?? 0,
        commitmentsEffective: stat.effectivePlanned ?? 0,
        commitmentsCompleted: (stat.tasksCompleted ?? 0) + routinesCompleted,
      };
    });
  }

  /**
   * Read-only evaluation of Adaptive Daily Focus Target combined with persisted
   * opt-out, dismissal cooldown, and active recommendation state.
   *
   * @param {string} userId
   * @param {Date | string} [asOfDate=new Date()]
   * @param {string} [timezone=null]
   * @returns {Promise<object>}
   */
  async evaluateAdaptiveTarget(userId, asOfDate = new Date(), timezone = null, preloaded = {}) {
    const asOf = asOfDate instanceof Date ? asOfDate : new Date(asOfDate);
    const tz = timezone || (await resolveUserTimezone(userId));
    const targetProductDate = getProductDate(asOf, tz);

    const fallbackStreak = {
      dailyTargetMinutes: 25,
      minTargetMinutes: 20,
      maxTargetMinutes: 90,
      adaptiveTargetEnabled: true,
      lastTargetReason: "no_change",
    };
    const streak =
      preloaded.streak !== undefined
        ? preloaded.streak || fallbackStreak
        : (await streakRepository.findByUserId(userId).catch(() => null)) || fallbackStreak;

    const currentTarget = streak.dailyTargetMinutes ?? 25;
    const minTarget = streak.minTargetMinutes ?? 20;
    const maxTarget = streak.maxTargetMinutes ?? 90;
    const adaptiveEnabled = streak.adaptiveTargetEnabled ?? true;

    const { windowStart, windowEnd } = getPrecedingDateWindow(targetProductDate, 14);
    const [pastStats, recentRecs] = await Promise.all([
      preloaded.pastStats !== undefined
        ? Promise.resolve(preloaded.pastStats)
        : dailyStatsRepository.findByUserAndDateRange(userId, windowStart, windowEnd).catch(() => []),
      preloaded.recentRecs !== undefined
        ? Promise.resolve(preloaded.recentRecs)
        : adaptiveRecommendationRepository.listRecentForUser(userId, { limit: 30 }).catch(() => []),
    ]);

    const decision = calculateAdaptiveTarget(pastStats, targetProductDate, {
      currentTargetMinutes: currentTarget,
      minTargetMinutes: minTarget,
      maxTargetMinutes: maxTarget,
    });
    const projection = formatTargetRecommendation(decision);
    const cooldown = evaluateDismissalCooldown(recentRecs, targetProductDate);
    const activeDaysCount = decision.evidence?.activeDaysCount ?? 0;
    const shadowEligibleToday = Boolean(adaptiveEnabled && activeDaysCount >= MIN_ACTIVE_DAYS_REQUIRED);

    let shadowEvaluatedToday = false;
    if (shadowEligibleToday) {
      const shadowKeys =
        preloaded.shadowKeysOnDate !== undefined
          ? preloaded.shadowKeysOnDate
          : await adaptiveRecommendationRepository
              .listShadowKeysForUserOnDate(userId, targetProductDate)
              .catch(() => []);
      shadowEvaluatedToday = areAllShadowsRecorded(shadowKeys);
    }

    if (!adaptiveEnabled) {
      return {
        ...decision,
        status: "disabled",
        proposedTargetMinutes: currentTarget,
        direction: "none",
        reason: "user_opted_out",
        summary: "Adaptive target recommendations paused",
        explanation: "You opted out of adaptive target suggestions in Focus Settings.",
        badgeText: "Disabled",
        adaptiveTargetEnabled: false,
        shadowEligibleToday: false,
        shadowEvaluatedToday: false,
        recommendationId: null,
        recommendationStatus: null,
        cooldown,
        lastTargetReason: streak.lastTargetReason || "no_change",
      };
    }

    const openRec = recentRecs.find(
      (r) =>
        (r.status === "generated" || r.status === "presented") &&
        r.productDate === targetProductDate &&
        new Date(r.expiresAt).getTime() > asOf.getTime()
    );

    if (
      openRec &&
      openRec.previousTargetMinutes === currentTarget &&
      openRec.proposedTargetMinutes === decision.proposedTargetMinutes &&
      openRec.direction === decision.direction &&
      decision.status === "recommended"
    ) {
      return {
        ...decision,
        ...projection,
        adaptiveTargetEnabled: true,
        shadowEligibleToday,
        shadowEvaluatedToday,
        recommendationId: openRec.id,
        recommendationStatus: openRec.status,
        expiresAt: openRec.expiresAt,
        cooldown,
        lastTargetReason: streak.lastTargetReason || "no_change",
      };
    }

    if (cooldown.settledToday) {
      const todayRec = recentRecs.find((r) => r.id === cooldown.todayResolvedId) || null;
      return {
        ...decision,
        ...projection,
        status: "settled",
        proposedTargetMinutes: currentTarget,
        direction: "none",
        reason: "settled_today",
        summary: "Today's adaptive target settled",
        explanation:
          cooldown.todayResolvedStatus === "accepted"
            ? `Your target was updated to ${todayRec?.appliedTargetMinutes ?? currentTarget}m today.`
            : "Today's target recommendation was already resolved.",
        badgeText:
          cooldown.todayResolvedStatus === "accepted" ? "Applied Today" : "Resolved",
        adaptiveTargetEnabled: true,
        shadowEligibleToday,
        shadowEvaluatedToday,
        recommendationId: cooldown.todayResolvedId,
        recommendationStatus: cooldown.todayResolvedStatus,
        settledTargetMinutes: todayRec?.appliedTargetMinutes ?? null,
        cooldown,
        lastTargetReason: streak.lastTargetReason || "no_change",
      };
    }

    if (cooldown.cooldownActive && decision.status === "recommended") {
      return {
        ...decision,
        ...projection,
        status: "cooldown",
        proposedTargetMinutes: currentTarget,
        direction: "none",
        reason: cooldown.cooldownReason || "recent_dismissal_cooldown",
        summary: "Target paused briefly after recent dismissal",
        explanation:
          "Giving your current focus target a few settled days before suggesting another adjustment.",
        badgeText: "Cooldown",
        adaptiveTargetEnabled: true,
        shadowEligibleToday,
        shadowEvaluatedToday,
        recommendationId: null,
        recommendationStatus: null,
        cooldown,
        lastTargetReason: streak.lastTargetReason || "no_change",
      };
    }

    return {
      ...decision,
      ...projection,
      adaptiveTargetEnabled: true,
      shadowEligibleToday,
      shadowEvaluatedToday,
      recommendationId: null,
      recommendationStatus: null,
      cooldown,
      lastTargetReason: streak.lastTargetReason || "no_change",
    };
  }

  /**
   * Server-owned generation/retrieval of today's persisted adaptive recommendation and
   * paired shadow candidate evaluations. Strictly idempotent per user/productDate.
   */
  async ensureAdaptiveRecommendation(userId, asOfDate = new Date(), timezone = null) {
    const asOf = asOfDate instanceof Date ? asOfDate : new Date(asOfDate);
    const tz = timezone || (await resolveUserTimezone(userId));
    const targetProductDate = getProductDate(asOf, tz);

    let streak = await streakRepository.findByUserId(userId);
    if (!streak) {
      streak = await streakRepository.createForUser(userId);
    }

    const adaptiveEnabled = streak?.adaptiveTargetEnabled ?? true;

    if (!adaptiveEnabled) {
      await adaptiveRecommendationRepository.expireStaleForUser(
        userId,
        asOf,
        targetProductDate
      );
      await adaptiveRecommendationRepository.supersedeOpenForUser(
        userId,
        "user_opted_out",
        asOf
      );
      const view = await this.evaluateAdaptiveTarget(userId, asOf, tz, { streak });
      return {
        created: false,
        recommendation: null,
        adaptiveTarget: view,
        shadowCount: 0,
      };
    }

    const currentTarget = streak.dailyTargetMinutes ?? 25;
    const minTarget = streak.minTargetMinutes ?? 20;
    const maxTarget = streak.maxTargetMinutes ?? 90;

    const { windowStart, windowEnd } = getPrecedingDateWindow(targetProductDate, 14);
    const { windowStart: execStart, windowEnd: execEnd } = getPrecedingDateWindow(
      targetProductDate,
      7
    );

    const [pastStats, rawRecentRecs, existingShadowKeys] = await Promise.all([
      dailyStatsRepository.findByUserAndDateRange(userId, windowStart, windowEnd),
      adaptiveRecommendationRepository.listRecentForUser(userId, { limit: 30 }),
      adaptiveRecommendationRepository
        .listShadowKeysForUserOnDate(userId, targetProductDate)
        .catch(() => []),
    ]);

    let recentRecs = rawRecentRecs;
    const hasStaleOpen = rawRecentRecs.some(
      (r) =>
        ["generated", "presented"].includes(r.status) &&
        (r.productDate < targetProductDate || new Date(r.expiresAt).getTime() <= asOf.getTime())
    );
    if (hasStaleOpen) {
      const expiredCount = await adaptiveRecommendationRepository.expireStaleForUser(
        userId,
        asOf,
        targetProductDate
      );
      if (expiredCount > 0) {
        recentRecs = await adaptiveRecommendationRepository.listRecentForUser(userId, { limit: 30 });
      }
    }

    const decision = calculateAdaptiveTarget(pastStats, targetProductDate, {
      currentTargetMinutes: currentTarget,
      minTargetMinutes: minTarget,
      maxTargetMinutes: maxTarget,
    });
    const cooldown = evaluateDismissalCooldown(recentRecs, targetProductDate);

    const shouldEnsureProductionRec =
      decision.status === "recommended" &&
      !cooldown.settledToday &&
      !cooldown.cooldownActive;

    const activeDaysCount = decision.evidence?.activeDaysCount ?? 0;
    const needsShadowInsert =
      activeDaysCount >= MIN_ACTIVE_DAYS_REQUIRED &&
      !areAllShadowsRecorded(existingShadowKeys);

    let contextSnapshot = null;
    if (shouldEnsureProductionRec || needsShadowInsert) {
      const boundedExec = await adaptiveRecommendationRepository
        .getBoundedExecutionSummary(userId, execStart, execEnd, { timezone: tz })
        .catch(() => ({ sessionSummary7d: {}, scheduleSummary7d: {} }));
      contextSnapshot = buildBoundedBehavioralContext({
        decision,
        dailyStats: pastStats,
        sessionSummary7d: boundedExec.sessionSummary7d,
        scheduleSummary7d: boundedExec.scheduleSummary7d,
        cooldown,
      });
    }

    let recommendation = null;
    let created = false;

    if (shouldEnsureProductionRec) {
      const expiresAt = new Date(asOf.getTime() + 24 * 60 * 60 * 1000);
      const res = await adaptiveRecommendationRepository.createOrReturnActive({
        userId,
        productDate: targetProductDate,
        algorithmKey: BASELINE_ALGORITHM_KEY,
        algorithmVersion: BASELINE_ALGORITHM_VERSION,
        direction: decision.direction,
        reasonCode: decision.reason,
        previousTargetMinutes: currentTarget,
        proposedTargetMinutes: decision.proposedTargetMinutes,
        confidence: decision.confidence,
        contextSnapshot,
        expiresAt,
        now: asOf,
      });
      recommendation = res.recommendation;
      created = Boolean(res.created);
      if (recommendation) {
        recentRecs = [
          recommendation,
          ...recentRecs.filter((r) => r.id !== recommendation.id),
        ];
      }
    }

    // Record shadow candidates independently of whether baseline proposed a change (never mutates settings!)
    let shadowCount = 0;
    let finalShadowKeys = existingShadowKeys;
    if (needsShadowInsert) {
      const shadowCandidates = evaluateShadowCandidates(contextSnapshot, {
        dailyStats: pastStats,
      });
      const insertedShadows = await adaptiveRecommendationRepository
        .recordShadowsTransactional(
          userId,
          shadowCandidates.map((cand) => ({
            ...cand,
            baselineRecommendationId: recommendation?.id || cooldown.todayResolvedId || null,
            userId,
            productDate: targetProductDate,
            contextSnapshot,
          }))
        )
        .catch(() => []);
      shadowCount = insertedShadows.length;
      if (insertedShadows.length > 0) {
        finalShadowKeys = [
          ...existingShadowKeys,
          ...insertedShadows.map((s) => ({
            algorithmKey: s.algorithmKey,
            algorithmVersion: s.algorithmVersion,
          })),
        ];
      } else {
        finalShadowKeys = await adaptiveRecommendationRepository
          .listShadowKeysForUserOnDate(userId, targetProductDate)
          .catch(() => existingShadowKeys);
      }
    }

    const view = await this.evaluateAdaptiveTarget(userId, asOf, tz, {
      streak,
      pastStats,
      recentRecs,
      shadowKeysOnDate: finalShadowKeys,
    });
    return {
      created,
      recommendation,
      adaptiveTarget: view,
      shadowCount,
    };
  }

  /**
   * Marks a server recommendation as presented idempotently (enforces ownership).
   */
  async markRecommendationPresented(userId, recommendationId, asOfDate = new Date()) {
    const cleanId = normalizeRecommendationId(recommendationId);
    if (!cleanId) {
      const err = new Error("Invalid recommendation ID.");
      err.statusCode = 400;
      throw err;
    }
    const asOf = asOfDate instanceof Date ? asOfDate : new Date(asOfDate);
    const result = await adaptiveRecommendationRepository.markPresented(
      userId,
      cleanId,
      asOf
    );
    if (result.notFound) {
      const err = new Error("Recommendation not found.");
      err.statusCode = 404;
      throw err;
    }
    return result;
  }

  /**
   * Idempotently and atomically decides ('accepted' | 'rejected' | 'dismissed') a recommendation.
   */
  async decideRecommendation(
    userId,
    recommendationId,
    { decision, targetMinutes = null } = {},
    timezone = null,
    asOfDate = new Date()
  ) {
    if (!["accepted", "rejected", "dismissed"].includes(decision)) {
      const err = new Error("Decision must be one of: accepted, rejected, dismissed.");
      err.statusCode = 400;
      throw err;
    }
    const cleanId = normalizeRecommendationId(recommendationId);
    if (!cleanId) {
      const err = new Error("Invalid recommendation ID.");
      err.statusCode = 400;
      throw err;
    }

    const asOf = asOfDate instanceof Date ? asOfDate : new Date(asOfDate);
    const tz = timezone || (await resolveUserTimezone(userId));
    const productDate = getProductDate(asOf, tz);

    const outcome = await adaptiveRecommendationRepository.resolveDecisionTransactional({
      userId,
      recId: cleanId,
      decision,
      requestedTargetMinutes: targetMinutes,
      productDate,
      now: asOf,
      hasActiveSessionFn: async (uid) =>
        Boolean(await sessionRepository.findActiveSession(uid).catch(() => null)),
    });

    const updatedView = await this.evaluateAdaptiveTarget(userId, asOf, tz);
    return {
      ...outcome,
      recommendationView: updatedView,
    };
  }

  /**
   * Reads a user's persisted adaptive recommendation history, optional shadow records, and evaluation metrics.
   */
  async getRecommendationHistoryAndMetrics(
    userId,
    { days = 30, includeShadow = false } = {},
    timezone = null,
    asOfDate = new Date()
  ) {
    const safeDays = Math.max(1, Math.min(90, Math.round(Number(days) || 30)));
    const asOf = asOfDate instanceof Date ? asOfDate : new Date(asOfDate);
    const tz = timezone || (await resolveUserTimezone(userId));
    const todayDate = getProductDate(asOf, tz);
    const { windowStart } = getPrecedingDateWindow(todayDate, safeDays);

    const [streak, dailyStatsList, recommendations, shadowRecommendations] =
      await Promise.all([
        streakRepository.findByUserId(userId).catch(() => null),
        dailyStatsRepository
          .findByUserAndDateRange(userId, windowStart, todayDate)
          .catch(() => []),
        adaptiveRecommendationRepository.listRecentForUser(userId, {
          limit: 100,
          startDate: windowStart,
          endDate: todayDate,
        }),
        adaptiveRecommendationRepository.listShadowsForUser(userId, {
          limit: 200,
          startDate: windowStart,
          endDate: todayDate,
        }),
      ]);

    const metrics = computeRecommendationMetrics({
      recommendations,
      shadowRecommendations,
      dailyStats: dailyStatsList,
      streak: streak || DEFAULT_STREAK_FIELDS,
    });

    return {
      windowDays: safeDays,
      windowStart,
      windowEnd: todayDate,
      recommendations,
      shadowRecommendations: includeShadow ? shadowRecommendations : undefined,
      metrics,
    };
  }

  /**
   * Backwards-compatible adaptive-target application endpoint.
   * Delegates strictly through the canonical ensure + decideRecommendation lifecycle
   * so legacy callers cannot bypass opt-out, dismissal cooldown, or transactional checks.
   *
   * @param {string} userId
   * @param {number|null} [requestedTarget=null]
   * @param {string} [timezone=null]
   * @returns {Promise<object>}
   */
  async applyAdaptiveTarget(userId, requestedTarget = null, timezone = null) {
    const tz = timezone || (await resolveUserTimezone(userId));
    const now = new Date();
    const ensured = await this.ensureAdaptiveRecommendation(userId, now, tz);

    if (!ensured.adaptiveTarget?.adaptiveTargetEnabled) {
      const err = new Error("Adaptive target recommendations are disabled for this user.");
      err.statusCode = 409;
      err.code = "ADAPTIVE_TARGET_DISABLED";
      throw err;
    }

    const activeRec = ensured.recommendation;
    if (!activeRec || !["generated", "presented"].includes(activeRec.status)) {
      const status = ensured.adaptiveTarget?.status;
      const err = new Error(
        status === "settled"
          ? "Today's adaptive recommendation has already been resolved."
          : "No active adaptive recommendation is available to apply; use manual target settings instead."
      );
      err.statusCode = 409;
      err.code =
        status === "settled"
          ? "RECOMMENDATION_ALREADY_RESOLVED"
          : "RECOMMENDATION_NOT_ACTIVE";
      throw err;
    }

    const outcome = await this.decideRecommendation(
      userId,
      activeRec.id,
      {
        decision: "accepted",
        targetMinutes: requestedTarget,
      },
      tz,
      now
    );

    return {
      streak: outcome.streak,
      dailyTargetMinutes: outcome.streak?.dailyTargetMinutes,
      lastTargetReason: outcome.streak?.lastTargetReason || "no_change",
      recommendation: outcome.recommendationView,
      recommendationRecord: outcome.recommendation,
    };
  }

  /**
   * User-controlled target configuration (bounds, current target & adaptive opt-in/out).
   * Runs inside one transaction with consistent lock order and supersedes open prompts.
   *
   * @param {string} userId
   * @param {object} settings
   * @returns {Promise<object>}
   */
  async updateTargetSettings(userId, settings = {}) {
    return await adaptiveRecommendationRepository.updateTargetSettingsTransactional({
      userId,
      settings,
      hasActiveSessionFn: async (uid) =>
        Boolean(await sessionRepository.findActiveSession(uid).catch(() => null)),
      now: new Date(),
    });
  }
}

export default new StreakService();
