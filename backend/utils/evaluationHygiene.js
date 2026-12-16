import { getProductDate } from "./dateUtils.js";
import { computeRecommendationMetrics } from "./shadowTargetEngine.js";

export const DEFAULT_AUTOMATED_TEST_EMAIL_PATTERN =
  /(example\.com|test\.local|@test\.|smoke|e2e|vitest|benchmark|seed|devtest)/i;
export const DEFAULT_AUTOMATED_TEST_USERNAME_PATTERN =
  /^(test|smoke|e2e|seed|shadow|adaptive|hier|focus|task)[_-]/i;

const MEASUREMENT_VALID_DAY_CLASSES = new Set(["focus_only_aligned"]);

/**
 * Classifies account provenance independently from historical observation quality.
 *
 * Pre-M2.1 break-inflated observations do NOT reclassify a genuine user as
 * `'synthetic_seeded'`. Observation quality is evaluated separately per day by
 * `classifyFocusAccountingDay()`.
 *
 * @param {object} params
 * @param {object} params.user Domain/row user record (never returned in output)
 * @param {Array<object>} [params.dailyStats=[]] User daily_stats rows
 * @param {object} [params.options]
 * @returns {{
 *   cohort: "genuine_user" | "developer_account" | "synthetic_seeded" | "automated_test",
 *   isGenuineUser: boolean,
 *   flags: string[]
 * }}
 */
export function classifyUserProvenance({
  user,
  dailyStats = [],
  options = {},
}) {
  const {
    allowlistUserIds = new Set(),
    blocklistUserIds = new Set(),
    syntheticSeededUserIds = new Set(),
    emailPattern = DEFAULT_AUTOMATED_TEST_EMAIL_PATTERN,
    usernamePattern = DEFAULT_AUTOMATED_TEST_USERNAME_PATTERN,
    excludeDeveloperAccounts = true,
  } = options;

  const userId = String(user?.id || "");
  const email = String(user?.email || "");
  const username = String(user?.username || "");
  const accountType = String(user?.accountType || user?.account_type || "user");
  const tz = String(user?.timezone || "UTC");
  const flags = [];

  if (blocklistUserIds.has(userId)) {
    flags.push("explicit_blocklist");
    return { cohort: "automated_test", isGenuineUser: false, flags };
  }

  if (emailPattern.test(email) || usernamePattern.test(username)) {
    flags.push("test_identifier_pattern");
    return { cohort: "automated_test", isGenuineUser: false, flags };
  }

  if (syntheticSeededUserIds.has(userId) || user?.isSeeded === true) {
    flags.push("explicit_seeded_marker");
    return { cohort: "synthetic_seeded", isGenuineUser: false, flags };
  }

  const accountCreatedAt = user?.createdAt || user?.created_at || null;
  if (accountCreatedAt && dailyStats.length > 0) {
    const createdProductDate = getProductDate(new Date(accountCreatedAt), tz);
    const hasPreSignupDailyStats = dailyStats.some((stat) => {
      const pDate = String(stat.productDate || stat.product_date || "").slice(0, 10);
      return pDate && pDate < createdProductDate;
    });
    if (hasPreSignupDailyStats) {
      flags.push("pre_signup_backdated_daily_stats");
      return { cohort: "synthetic_seeded", isGenuineUser: false, flags };
    }
  }

  if (allowlistUserIds.has(userId)) {
    flags.push("explicit_allowlist");
    return { cohort: "genuine_user", isGenuineUser: true, flags };
  }

  if (accountType === "admin") {
    flags.push("admin_account_type");
    return {
      cohort: "developer_account",
      isGenuineUser: !excludeDeveloperAccounts,
      flags,
    };
  }

  return { cohort: "genuine_user", isGenuineUser: true, flags };
}

/**
 * Aggregates completed sessions into local product-date totals using Athena's
 * M1 `startedAt` session-day attribution policy.
 */
export function buildSessionDayRollupMap(sessions = [], timezone = "UTC") {
  const map = new Map();
  for (const s of sessions) {
    if (s.status && s.status !== "completed") continue;
    const refTs =
      s.startedAt || s.started_at || s.createdAt || s.created_at || s.endedAt || s.ended_at;
    if (!refTs) continue;
    const dt = getProductDate(new Date(refTs), timezone);
    if (!map.has(dt)) {
      map.set(dt, { sessionCount: 0, focusSeconds: 0, breakSeconds: 0, durationSeconds: 0 });
    }
    const bucket = map.get(dt);
    bucket.sessionCount += 1;
    bucket.focusSeconds += Number(s.totalFocusSeconds ?? s.total_focus_seconds ?? 0);
    bucket.breakSeconds += Number(s.totalBreakSeconds ?? s.total_break_seconds ?? 0);
    bucket.durationSeconds += Number(s.durationSeconds ?? s.duration_seconds ?? 0);
  }
  return map;
}

/**
 * Classifies day-level focus-accounting quality independently of user provenance.
 */
export function classifyFocusAccountingDay({ dailyStat, daySummary }) {
  const dsFocus = Number(dailyStat?.focusMinutes ?? dailyStat?.focus_minutes ?? 0);
  if (!daySummary || daySummary.sessionCount === 0) {
    return {
      classification: dsFocus > 0 ? "missing_session_records" : "empty_day",
      dsFocusMinutes: dsFocus,
      sessionFocusMinutes: 0,
      sessionDurationMinutes: 0,
    };
  }

  const focusMins = Math.round(daySummary.focusSeconds / 60);
  const durMins = Math.round(daySummary.durationSeconds / 60);
  const hasBreakDiscrepancy = daySummary.breakSeconds >= 120 && Math.abs(focusMins - durMins) >= 2;

  if (Math.abs(dsFocus - focusMins) <= 2) {
    return {
      classification: "focus_only_aligned",
      dsFocusMinutes: dsFocus,
      sessionFocusMinutes: focusMins,
      sessionDurationMinutes: durMins,
    };
  }

  if (hasBreakDiscrepancy && Math.abs(dsFocus - durMins) <= 2) {
    return {
      classification: "break_inflated_duration",
      dsFocusMinutes: dsFocus,
      sessionFocusMinutes: focusMins,
      sessionDurationMinutes: durMins,
    };
  }

  return {
    classification: "timezone_or_unattributed_mismatch",
    dsFocusMinutes: dsFocus,
    sessionFocusMinutes: focusMins,
    sessionDurationMinutes: durMins,
  };
}

/**
 * Offline evaluation entry point consuming both `classifyUserProvenance()` and
 * `classifyFocusAccountingDay()`.
 *
 * - Excludes developer/seeded/automated-test accounts by provenance.
 * - Stratifies historical observations per user-day so genuine users with mixed
 *   pre-M2.1 and post-M2.1 data retain all measurement-valid observations.
 * - Never exposes emails, usernames, or user IDs in output.
 */
export function evaluateOfflineTelemetryCohort({
  userDatasets = [],
  options = {},
} = {}) {
  const {
    excludeInvalidDays = true,
    includeEmptyDays = false,
  } = options;

  const cohortCounts = {
    genuine_user: 0,
    developer_account: 0,
    synthetic_seeded: 0,
    automated_test: 0,
  };

  const dayQualityCounts = {
    focus_only_aligned: 0,
    break_inflated_duration: 0,
    missing_session_records: 0,
    timezone_or_unattributed_mismatch: 0,
    empty_day: 0,
  };

  const acceptedDailyStats = [];
  const acceptedRecommendations = [];
  const acceptedShadows = [];
  let genuineUsersWithMixedQuality = 0;
  let validDaysPreserved = 0;
  let invalidDaysExcluded = 0;

  for (const entry of userDatasets) {
    const user = entry?.user || {};
    const dailyStats = Array.isArray(entry?.dailyStats) ? entry.dailyStats : [];
    const sessions = Array.isArray(entry?.sessions) ? entry.sessions : [];
    const recommendations = Array.isArray(entry?.recommendations) ? entry.recommendations : [];
    const shadowRecommendations = Array.isArray(entry?.shadowRecommendations)
      ? entry.shadowRecommendations
      : [];

    const prov = classifyUserProvenance({ user, dailyStats, options });
    cohortCounts[prov.cohort] = (cohortCounts[prov.cohort] || 0) + 1;
    if (!prov.isGenuineUser) continue;

    const tz = String(user?.timezone || "UTC");
    const dayRollups = buildSessionDayRollupMap(sessions, tz);
    const allowedDates = new Set();
    let userValidDays = 0;
    let userInvalidDays = 0;

    for (const stat of dailyStats) {
      const pDate = String(stat.productDate || stat.product_date || stat.date || "").slice(0, 10);
      const daySummary = dayRollups.get(pDate);
      const q = classifyFocusAccountingDay({ dailyStat: stat, daySummary });
      dayQualityCounts[q.classification] = (dayQualityCounts[q.classification] || 0) + 1;

      const isValidClass =
        MEASUREMENT_VALID_DAY_CLASSES.has(q.classification) ||
        (includeEmptyDays && q.classification === "empty_day");

      if (isValidClass || !excludeInvalidDays) {
        if (pDate) allowedDates.add(pDate);
        acceptedDailyStats.push(stat);
        if (isValidClass) {
          userValidDays += 1;
          validDaysPreserved += 1;
        }
      } else {
        userInvalidDays += 1;
        invalidDaysExcluded += 1;
      }
    }

    if (userValidDays > 0 && userInvalidDays > 0) {
      genuineUsersWithMixedQuality += 1;
    }

    for (const rec of recommendations) {
      const pDate = String(rec.productDate || rec.product_date || "").slice(0, 10);
      if (!excludeInvalidDays || allowedDates.has(pDate)) {
        acceptedRecommendations.push(rec);
      }
    }
    for (const sh of shadowRecommendations) {
      const pDate = String(sh.productDate || sh.product_date || "").slice(0, 10);
      if (!excludeInvalidDays || allowedDates.has(pDate)) {
        acceptedShadows.push(sh);
      }
    }
  }

  const metrics = computeRecommendationMetrics({
    recommendations: acceptedRecommendations,
    shadowRecommendations: acceptedShadows,
    dailyStats: acceptedDailyStats,
    streak: {},
  });

  return {
    cohortSummary: {
      totalUsersEvaluated: userDatasets.length,
      genuineUsersSelected: cohortCounts.genuine_user,
      genuineUsersWithMixedQuality,
      excludedUsersCount:
        cohortCounts.developer_account +
        cohortCounts.synthetic_seeded +
        cohortCounts.automated_test,
      cohortBreakdown: cohortCounts,
    },
    qualityStratification: {
      excludeInvalidDays,
      validDaysPreserved,
      invalidDaysExcluded,
      dayQualityCounts,
    },
    metrics,
  };
}
