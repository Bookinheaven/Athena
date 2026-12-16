import {
  DEFAULT_DAILY_TARGET,
  DEFAULT_MAX_TARGET,
  DEFAULT_MIN_TARGET,
  MIN_ACTIVE_DAYS_REQUIRED,
  TARGET_STEP_MINUTES,
  calculateAdaptiveTarget,
  isActiveDay,
} from "./targetEngine.js";

export const BASELINE_ALGORITHM_KEY = "prod_target_engine_v1";
export const BASELINE_ALGORITHM_VERSION = "1.0.0";

export const EXPECTED_SHADOW_ALGORITHMS = Object.freeze([
  Object.freeze({
    algorithmKey: "rule_v3_target_only",
    algorithmVersion: "3.0.0-shadow",
  }),
  Object.freeze({
    algorithmKey: "prod_v1_cooldown_backoff",
    algorithmVersion: "1.1.0-shadow",
  }),
]);

export function areAllShadowsRecorded(recordedRows = []) {
  if (!Array.isArray(recordedRows) || recordedRows.length < EXPECTED_SHADOW_ALGORITHMS.length) {
    return false;
  }
  const recordedSet = new Set(
    recordedRows
      .filter((row) => row && row.algorithmKey && row.algorithmVersion)
      .map((row) => `${row.algorithmKey}@${row.algorithmVersion}`)
  );
  return EXPECTED_SHADOW_ALGORITHMS.every((alg) =>
    recordedSet.has(`${alg.algorithmKey}@${alg.algorithmVersion}`)
  );
}

export const SINGLE_DISMISSAL_COOLDOWN_DAYS = 3;
export const REPEATED_DISMISSAL_COOLDOWN_DAYS = 7;

function diffProductDays(dateA, dateB) {
  if (!dateA || !dateB) return 999;
  const a = new Date(`${String(dateA).slice(0, 10)}T00:00:00.000Z`);
  const b = new Date(`${String(dateB).slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 999;
  return Math.round((a.getTime() - b.getTime()) / (24 * 60 * 60 * 1000));
}

/**
 * Evaluates deterministic dismissal/rejection cooldown from server-persisted telemetry.
 *
 * Policy:
 * - Never treats dismissal as negative burnout; only spaces out future prompts.
 * - Any resolved recommendation today settles today's banner (no duplicate prompt on refresh).
 * - 1 dismissal/rejection within 7 days enforces a 3-day cooldown.
 * - >=2 dismissals/rejections within 14 days enforces a 7-day cooldown.
 */
export function evaluateDismissalCooldown(recentRecommendations = [], targetProductDate) {
  let todayResolved = null;
  let lastDismissalDate = null;
  let lastNonHoldDate = null;
  let lastDirection = 0;
  let recentDismissals7d = 0;
  let recentDismissals14d = 0;

  const sorted = [...recentRecommendations].sort((a, b) =>
    String(b.productDate).localeCompare(String(a.productDate)) ||
    new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
  );

  for (const rec of sorted) {
    const pDate = String(rec.productDate || "").slice(0, 10);
    if (!pDate) continue;

    if (
      pDate === targetProductDate &&
      ["accepted", "rejected", "dismissed", "superseded"].includes(rec.status) &&
      !todayResolved
    ) {
      todayResolved = rec;
    }

    const daysAgo = diffProductDays(targetProductDate, pDate);
    if (rec.direction && rec.direction !== "none" && !lastNonHoldDate && daysAgo >= 1) {
      lastNonHoldDate = pDate;
      lastDirection = rec.direction === "increase" ? 1 : -1;
    }

    if (rec.status === "dismissed" || rec.status === "rejected") {
      if (daysAgo >= 1 && daysAgo <= 7) recentDismissals7d += 1;
      if (daysAgo >= 1 && daysAgo <= 14) recentDismissals14d += 1;
      if (daysAgo >= 1 && !lastDismissalDate) {
        lastDismissalDate = pDate;
      }
    }
  }

  const daysSinceLastDismissal = lastDismissalDate
    ? diffProductDays(targetProductDate, lastDismissalDate)
    : 999;
  const daysSinceLastPrompt = lastNonHoldDate
    ? diffProductDays(targetProductDate, lastNonHoldDate)
    : 999;

  let cooldownActive = false;
  let cooldownReason = null;

  if (recentDismissals14d >= 2 && daysSinceLastDismissal < REPEATED_DISMISSAL_COOLDOWN_DAYS) {
    cooldownActive = true;
    cooldownReason = "repeated_dismissal_backoff_7d";
  } else if (recentDismissals7d >= 1 && daysSinceLastDismissal < SINGLE_DISMISSAL_COOLDOWN_DAYS) {
    cooldownActive = true;
    cooldownReason = "recent_dismissal_cooldown_3d";
  }

  return {
    settledToday: Boolean(todayResolved),
    todayResolvedStatus: todayResolved?.status || null,
    todayResolvedId: todayResolved?.id || null,
    cooldownActive,
    cooldownReason,
    daysSinceLastDismissal,
    daysSinceLastPrompt,
    lastDirection,
    recentDismissals7d,
    recentDismissals14d,
  };
}

/**
 * Determines whether a daily_stats record represents a day with planned task/routine
 * commitments (`effectivePlanned > 0` or fallback `totalPlanned > 0` / positive completion).
 * Distinguishes zero-commitment days from days where planned work was missed.
 */
export function hasPlannedCommitmentsOnDay(stat) {
  if (!stat || typeof stat !== "object") return false;
  if (stat.effectivePlanned !== undefined && stat.effectivePlanned !== null) {
    if (Number(stat.effectivePlanned) > 0) return true;
    // If all planned commitments were cancelled/skipped/rescheduled, effectivePlanned is 0.
    return false;
  }
  if (Number(stat.totalPlanned ?? 0) > 0) return true;
  if (stat.state && stat.state !== "neutral") return true;
  return Number(stat.completionRate || 0) > 0;
}

/**
 * Builds strictly minimized, non-PII bounded numerical context for storage & shadow evaluation.
 */
export function buildBoundedBehavioralContext({
  decision,
  dailyStats = [],
  sessionSummary7d = {},
  scheduleSummary7d = {},
  cooldown = {},
}) {
  const evidence = decision?.evidence || {};
  const activeStats7d = dailyStats
    .filter((s) => isActiveDay(s))
    .slice(-7);

  const attainments = activeStats7d.map((s) => {
    const tgt = Math.max(1, Number(s.dailyTargetMinutes || decision?.currentTargetMinutes || 25));
    return Math.min(1.5, Number(s.focusMinutes || 0) / tgt);
  });
  const meanAttainment7d = attainments.length
    ? Number((attainments.reduce((acc, v) => acc + v, 0) / attainments.length).toFixed(4))
    : 0;

  // Backward-compatible scalar over all active days (retained so production/shadow gates stay invariant)
  const meanTaskCompletion7d = activeStats7d.length
    ? Number(
        (
          activeStats7d.reduce((acc, s) => acc + Number(s.completionRate || 0), 0) /
          activeStats7d.length
        ).toFixed(4)
      )
    : 0;

  // Research-clean zero-commitment stratification fields (distinguishes "0 planned" vs "0 completed")
  const plannedStats7d = activeStats7d.filter(hasPlannedCommitmentsOnDay);
  const plannedDaysCount7d = plannedStats7d.length;
  const zeroCommitmentDaysCount7d = Math.max(0, activeStats7d.length - plannedDaysCount7d);
  const hasPlannedCommitments7d = plannedDaysCount7d > 0;
  const meanPlannedTaskCompletion7d = hasPlannedCommitments7d
    ? Number(
        (
          plannedStats7d.reduce((acc, s) => acc + Number(s.completionRate || 0), 0) /
          plannedDaysCount7d
        ).toFixed(4)
      )
    : null;

  const totalSessions7d = Number(sessionSummary7d.totalSessions || 0);
  const completedSessions7d = Number(sessionSummary7d.completedSessions || 0);
  const sessionCompletionRate7d =
    totalSessions7d > 0 ? Number((completedSessions7d / totalSessions7d).toFixed(4)) : 1.0;

  const totalPauseSec7d = Number(sessionSummary7d.totalPauseSeconds || 0);
  const totalFocusSec7d = Math.max(1, Number(sessionSummary7d.totalFocusSeconds || 0));
  const interruptions7d = Number(sessionSummary7d.totalInterruptions || 0);
  const pauseRatio7d = Math.min(1.0, totalPauseSec7d / (totalFocusSec7d + totalPauseSec7d + 1));
  const interruptionLoad7d =
    totalSessions7d > 0
      ? Number(Math.min(1.0, 0.5 * pauseRatio7d + 0.5 * Math.min(1.0, interruptions7d / (totalSessions7d * 3))).toFixed(4))
      : 0.0;

  const freezes7d = Number(evidence.freezesUsedCount || 0);
  const freezeRate = activeStats7d.length > 0 ? freezes7d / activeStats7d.length : 0;
  const strainProxy7d = Number(
    Math.min(
      1.0,
      Math.max(
        0.0,
        0.4 * (1 - sessionCompletionRate7d) +
          0.35 * interruptionLoad7d +
          0.25 * Math.min(1.0, freezeRate * 2)
      )
    ).toFixed(4)
  );

  return {
    targetProductDate: String(evidence.targetProductDate || ""),
    windowStart: String(evidence.windowStart || ""),
    windowEnd: String(evidence.windowEnd || ""),
    currentTargetMinutes: Number(decision?.currentTargetMinutes ?? DEFAULT_DAILY_TARGET),
    minTargetMinutes: Number(evidence.minTargetMinutes ?? DEFAULT_MIN_TARGET),
    maxTargetMinutes: Number(evidence.maxTargetMinutes ?? DEFAULT_MAX_TARGET),
    activeDaysCount: Number(evidence.activeDaysCount ?? 0),
    successfulDaysCount: Number(evidence.successfulDaysCount ?? 0),
    underperformingDaysCount: Number(evidence.underperformingDaysCount ?? 0),
    consecutiveSuccessCount: Number(evidence.consecutiveSuccessCount ?? 0),
    freezesUsedCount: freezes7d,
    medianFocusMinutes: Number(evidence.medianFocusMinutes ?? 0),
    averageFocusMinutes: Number(evidence.averageFocusMinutes ?? 0),
    meanAttainment7d,
    meanTaskCompletion7d,
    meanPlannedTaskCompletion7d,
    plannedDaysCount7d,
    zeroCommitmentDaysCount7d,
    hasPlannedCommitments7d,
    totalSessions7d,
    completedSessions7d,
    sessionCompletionRate7d,
    interruptionLoad7d,
    strainProxy7d,
    scheduledMinutes7d: Number(scheduleSummary7d.scheduledMinutes || 0),
    recentDismissals7d: Number(cooldown.recentDismissals7d || 0),
    recentDismissals14d: Number(cooldown.recentDismissals14d || 0),
    daysSinceLastPrompt: Number(cooldown.daysSinceLastPrompt ?? 999),
    lastDirection: Number(cooldown.lastDirection ?? 0),
  };
}

/**
 * Evaluates shadow candidates on the identical bounded context snapshot without altering user settings.
 */
export function evaluateShadowCandidates(contextSnapshot, opts = {}) {
  const ctx = contextSnapshot || {};
  const current = Math.round(Number(ctx.currentTargetMinutes || DEFAULT_DAILY_TARGET));
  const minT = Math.round(Number(ctx.minTargetMinutes || DEFAULT_MIN_TARGET));
  const maxT = Math.round(Number(ctx.maxTargetMinutes || DEFAULT_MAX_TARGET));
  const activeDays = Number(ctx.activeDaysCount || 0);
  const cooldownDays = Number(ctx.daysSinceLastPrompt ?? 999);
  const recentDismissals7d = Number(ctx.recentDismissals7d || 0);
  const recentDismissals14d = Number(ctx.recentDismissals14d || 0);
  const lastDir = Number(ctx.lastDirection || 0);

  const candidates = [];

  // Candidate 1: RuleV3 Target-Only (Phase 4E.3 highest-gate target-only rule controller)
  {
    let actionCode = "hold";
    let direction = "none";
    let proposed = current;
    let reasonCode = "maintain_consistency";
    let wasEligible = true;

    const effectiveCooldown = 3 + (recentDismissals7d >= 1 ? 5 : 0);
    if (activeDays < MIN_ACTIVE_DAYS_REQUIRED) {
      wasEligible = false;
      reasonCode = "insufficient_data";
    } else if (recentDismissals14d >= 2 || cooldownDays <= effectiveCooldown) {
      wasEligible = false;
      reasonCode = "cooldown_guard";
    } else {
      const att = Number(ctx.meanAttainment7d || 0);
      const strain = Number(ctx.strainProxy7d || 0);
      const freezes = Number(ctx.freezesUsedCount || 0);
      const under = Number(ctx.underperformingDaysCount || 0);
      const consec = Number(ctx.consecutiveSuccessCount || 0);
      const tc = Number(ctx.meanTaskCompletion7d || 0);
      const sc = Number(ctx.sessionCompletionRate7d ?? 1);
      const interr = Number(ctx.interruptionLoad7d || 0);

      const targetStruggling =
        att < 0.84 ||
        freezes >= 1 ||
        strain >= 0.30 ||
        (strain >= 0.28 && att < 0.94) ||
        (under >= 3 && att < 0.90);

      const healthyGrowthReady =
        att >= 0.98 &&
        consec >= 3 &&
        tc >= 0.87 &&
        sc >= 0.89 &&
        interr <= 0.15 &&
        strain <= 0.15 &&
        freezes === 0 &&
        under === 0 &&
        recentDismissals7d === 0;

      const reversalBlockedUp = cooldownDays <= 8 && lastDir < 0;
      const reversalBlockedDown = cooldownDays <= 8 && lastDir > 0;

      if (targetStruggling && current > minT && !reversalBlockedDown) {
        actionCode = "decrease_5m";
        direction = "decrease";
        proposed = Math.max(minT, current - TARGET_STEP_MINUTES);
        reasonCode = "shadow_hysteresis_ease";
      } else if (healthyGrowthReady && current < maxT && !reversalBlockedUp && tc >= 0.65 && strain <= 0.34) {
        actionCode = "increase_5m";
        direction = "increase";
        proposed = Math.min(maxT, current + TARGET_STEP_MINUTES);
        reasonCode = "shadow_hysteresis_grow";
      }
    }

    candidates.push({
      algorithmKey: "rule_v3_target_only",
      algorithmVersion: "3.0.0-shadow",
      actionCode,
      direction,
      previousTargetMinutes: current,
      proposedTargetMinutes: proposed,
      reasonCode,
      wasEligible,
    });
  }

  // Candidate 2: ProdV1 + Cooldown + Rejection Backoff
  {
    const dailyStatsSample = opts.dailyStats || null;
    const baseDecision = dailyStatsSample
      ? calculateAdaptiveTarget(dailyStatsSample, ctx.targetProductDate, {
          currentTargetMinutes: current,
          minTargetMinutes: minT,
          maxTargetMinutes: maxT,
        })
      : {
          direction:
            Number(ctx.consecutiveSuccessCount || 0) >= 5 && Number(ctx.freezesUsedCount || 0) === 0
              ? current < maxT
                ? "increase"
                : "none"
              : Number(ctx.underperformingDaysCount || 0) >= 2 || Number(ctx.freezesUsedCount || 0) >= 2
              ? current > minT
                ? "decrease"
                : "none"
              : "none",
          proposedTargetMinutes: current,
          reason: "maintain_consistency",
        };

    let actionCode = "hold";
    let direction = "none";
    let proposed = current;
    let reasonCode = baseDecision.reason || "maintain_consistency";
    let wasEligible = activeDays >= MIN_ACTIVE_DAYS_REQUIRED;

    const effectiveCooldown = 3 + (recentDismissals7d >= 1 ? 5 : 0);
    if (!wasEligible) {
      reasonCode = "insufficient_data";
    } else if (recentDismissals14d >= 2 || cooldownDays <= effectiveCooldown) {
      wasEligible = false;
      reasonCode = "cooldown_guard";
    } else if (baseDecision.direction === "increase" && !(cooldownDays <= 8 && lastDir < 0) && current < maxT) {
      actionCode = "increase_5m";
      direction = "increase";
      proposed = Math.min(maxT, current + TARGET_STEP_MINUTES);
      reasonCode = "shadow_prod_v1_cooldown_grow";
    } else if (baseDecision.direction === "decrease" && !(cooldownDays <= 8 && lastDir > 0) && current > minT) {
      actionCode = "decrease_5m";
      direction = "decrease";
      proposed = Math.max(minT, current - TARGET_STEP_MINUTES);
      reasonCode = "shadow_prod_v1_cooldown_ease";
    }

    candidates.push({
      algorithmKey: "prod_v1_cooldown_backoff",
      algorithmVersion: "1.1.0-shadow",
      actionCode,
      direction,
      previousTargetMinutes: current,
      proposedTargetMinutes: proposed,
      reasonCode,
      wasEligible,
    });
  }

  return candidates;
}

/**
 * Separates directly observed recommendation telemetry from contextual observational indicators.
 */
export function computeRecommendationMetrics({
  recommendations = [],
  shadowRecommendations = [],
  dailyStats = [],
  streak = {},
}) {
  const counts = {
    generated: 0,
    presented: 0,
    accepted: 0,
    rejected: 0,
    dismissed: 0,
    superseded: 0,
    expired: 0,
  };

  let acceptedExactCount = 0;
  let acceptedModifiedCount = 0;
  const decisionLatenciesHours = [];
  const recDates = [];

  for (const r of recommendations) {
    if (counts[r.status] !== undefined) counts[r.status] += 1;
    if (r.productDate) recDates.push(String(r.productDate).slice(0, 10));
    if (r.status === "accepted") {
      if (r.appliedTargetMinutes === r.proposedTargetMinutes) acceptedExactCount += 1;
      else acceptedModifiedCount += 1;
    }
    if (r.decisionAt && r.createdAt && ["accepted", "rejected", "dismissed"].includes(r.status)) {
      const hrs = (new Date(r.decisionAt).getTime() - new Date(r.createdAt).getTime()) / (60 * 60 * 1000);
      if (Number.isFinite(hrs) && hrs >= 0) decisionLatenciesHours.push(hrs);
    }
  }

  const totalRecs = recommendations.length;
  const decidedCount = counts.accepted + counts.rejected + counts.dismissed;
  const presentedOrDecided = recommendations.filter((r) => r.presentedAt || decidedCount > 0 && ["accepted", "rejected", "dismissed"].includes(r.status)).length;

  const sortedDates = [...new Set(recDates)].sort();
  const gaps = [];
  for (let i = 1; i < sortedDates.length; i++) {
    gaps.push(diffProductDays(sortedDates[i], sortedDates[i - 1]));
  }
  const meanDaysBetweenRecommendations = gaps.length
    ? Number((gaps.reduce((a, b) => a + b, 0) / gaps.length).toFixed(2))
    : null;

  const sortedLatencies = [...decisionLatenciesHours].sort((a, b) => a - b);
  const medianHoursToDecision = sortedLatencies.length
    ? Number(sortedLatencies[Math.floor(sortedLatencies.length / 2)].toFixed(2))
    : null;

  // Shadow counterfactual comparison vs baseline by algorithm
  const recById = new Map(recommendations.map((r) => [r.id, r]));
  const shadowByAlgo = {};
  for (const s of shadowRecommendations) {
    const key = `${s.algorithmKey}@${s.algorithmVersion}`;
    if (!shadowByAlgo[key]) {
      shadowByAlgo[key] = {
        algorithmKey: s.algorithmKey,
        algorithmVersion: s.algorithmVersion,
        evaluatedDays: 0,
        eligibleDays: 0,
        cooldownBlockedDays: 0,
        nonHoldDays: 0,
        agreedWithBaselineCount: 0,
        pairedBaselineCount: 0,
        pairedRecommendedDays: 0,
        unpairedNonRecommendedDays: 0,
        actionDistribution: {
          hold: 0,
          increase: 0,
          decrease: 0,
        },
      };
    }
    const bucket = shadowByAlgo[key];
    bucket.evaluatedDays += 1;
    if (s.wasEligible !== false) bucket.eligibleDays += 1;
    if (s.reasonCode === "cooldown_guard") bucket.cooldownBlockedDays += 1;
    if (s.direction !== "none") bucket.nonHoldDays += 1;
    if (s.direction === "increase") bucket.actionDistribution.increase += 1;
    else if (s.direction === "decrease") bucket.actionDistribution.decrease += 1;
    else bucket.actionDistribution.hold += 1;

    if (s.baselineRecommendationId && recById.has(s.baselineRecommendationId)) {
      const parent = recById.get(s.baselineRecommendationId);
      bucket.pairedBaselineCount += 1;
      bucket.pairedRecommendedDays += 1;
      if (parent.direction === s.direction) bucket.agreedWithBaselineCount += 1;
    } else if (!s.baselineRecommendationId) {
      bucket.unpairedNonRecommendedDays += 1;
    }
  }

  // Observational contextual productivity indicators (not causal estimates!)
  const activeStats = dailyStats.filter((s) => isActiveDay(s));
  const plannedActiveStats = activeStats.filter(hasPlannedCommitmentsOnDay);
  const zeroCommitmentDaysEvaluated = Math.max(0, activeStats.length - plannedActiveStats.length);
  const adherenceDays = activeStats.filter((s) => Number(s.focusMinutes || 0) >= Number(s.dailyTargetMinutes || 25)).length;
  const focusRatios = activeStats.map((s) =>
    Number(s.focusMinutes || 0) / Math.max(1, Number(s.dailyTargetMinutes || 25))
  );
  const meanPlannedTaskCompletionRate =
    plannedActiveStats.length > 0
      ? Number(
          (
            plannedActiveStats.reduce((acc, s) => acc + Number(s.completionRate || 0), 0) /
            plannedActiveStats.length
          ).toFixed(4)
        )
      : null;

  return {
    directMeasurements: {
      observationSource: "prod_target_engine_v1_observed",
      totalRecommendations: totalRecs,
      openCount: counts.generated + counts.presented,
      acceptedCount: counts.accepted,
      acceptedVerbatimCount: acceptedExactCount,
      acceptedAdjustedCount: acceptedModifiedCount,
      rejectedCount: counts.rejected,
      dismissedCount: counts.dismissed,
      supersededCount: counts.superseded,
      expiredCount: counts.expired,
      presentedOrResolvedCount: presentedOrDecided,
      acceptanceRateOverDecided:
        decidedCount > 0 ? Number((counts.accepted / decidedCount).toFixed(4)) : null,
      rejectionRateOverDecided:
        decidedCount > 0 ? Number((counts.rejected / decidedCount).toFixed(4)) : null,
      dismissalRateOverDecided:
        decidedCount > 0 ? Number((counts.dismissed / decidedCount).toFixed(4)) : null,
      meanDaysBetweenRecommendations,
      medianHoursToDecision,
      adaptiveOptInEnabled: streak.adaptiveTargetEnabled ?? true,
    },
    contextualIndicators: {
      note: "Observational execution indicators over the window; association only, not causal effect of target changes.",
      causalInferenceAllowed: false,
      activeDaysEvaluated: activeStats.length,
      plannedCommitmentDaysEvaluated: plannedActiveStats.length,
      zeroCommitmentDaysEvaluated,
      meanPlannedTaskCompletionRate,
      targetAdherenceRate:
        activeStats.length > 0 ? Number((adherenceDays / activeStats.length).toFixed(4)) : null,
      meanFocusToTargetRatio:
        focusRatios.length > 0
          ? Number((focusRatios.reduce((a, b) => a + b, 0) / focusRatios.length).toFixed(4))
          : null,
      currentDailyTargetMinutes: streak.dailyTargetMinutes ?? DEFAULT_DAILY_TARGET,
    },
    shadowComparison: Object.values(shadowByAlgo).map((b) => ({
      ...b,
      evaluationMode: "passive_shadow_counterfactual",
      candidateAcceptanceRate: null,
      agreementRateOnPairedRecommendations:
        b.pairedBaselineCount > 0
          ? Number((b.agreedWithBaselineCount / b.pairedBaselineCount).toFixed(4))
          : null,
    })),
    evaluationMethodology: {
      observedBaselineOnly: true,
      shadowCandidatesNeverShownToUsers: true,
      independentStatisticalUnit: "user_not_day",
    },
  };
}
