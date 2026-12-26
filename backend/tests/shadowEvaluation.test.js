import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";

const streakService = (await import("../services/streakService.js")).default;
const streakRepository = (await import("../repositories/streakRepository.js")).default;
const dailyStatsRepository = (await import("../repositories/dailyStatsRepository.js")).default;
const adaptiveRecommendationRepository = (
  await import("../repositories/adaptiveRecommendationRepository.js")
).default;
const taskOccurrenceRepository = (
  await import("../repositories/taskOccurrenceRepository.js")
).default;
const routineOccurrenceRepository = (
  await import("../repositories/routineOccurrenceRepository.js")
).default;
const {
  EXPECTED_SHADOW_ALGORITHMS,
  areAllShadowsRecorded,
  evaluateDismissalCooldown,
} = await import("../utils/shadowTargetEngine.js");

function makeStatsDays(endProductDate, count, { focusMinutes = 25, target = 25, state = "green", usedFreeze = 0, overrides = {} } = {}) {
  const base = new Date(`${endProductDate}T00:00:00.000Z`);
  const list = [];
  for (let i = count; i >= 1; i--) {
    const pDate = new Date(base.getTime() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const ov = overrides[i] || {};
    list.push({
      productDate: pDate,
      date: pDate,
      focusMinutes: ov.focusMinutes ?? focusMinutes,
      sessionCount: 1,
      totalPlanned: 1,
      effectivePlanned: 1,
      tasksCompleted: 1,
      dailyTargetMinutes: ov.target ?? target,
      completionRate: ov.completionRate ?? 1.0,
      state: ov.state ?? state,
      resultType: (ov.state ?? state) === "green" ? "success" : "partial",
      usedFreeze: ov.usedFreeze ?? usedFreeze,
    });
  }
  return list;
}

describe("Shadow Evaluation Selection Bias Fix (In-Memory Behavioral & Concurrency Suite)", () => {
  const USER_ID = "11111111-1111-4111-8111-111111111111";

  let state;

  function installRepoStubs() {
    streakRepository.findByUserId = async (uid) =>
      uid === USER_ID ? state.streak : null;
    streakRepository.createForUser = async (uid, overrides = {}) => {
      state.streak = {
        userId: uid,
        dailyTargetMinutes: 25,
        minTargetMinutes: 20,
        maxTargetMinutes: 90,
        adaptiveTargetEnabled: true,
        lastTargetReason: "no_change",
        currentStreak: 0,
        longestStreak: 0,
        ...overrides,
      };
      return state.streak;
    };

    dailyStatsRepository.findByUserAndDate = async (_uid, pDate) =>
      state.dailyStats.find((s) => s.productDate === pDate) || null;
    dailyStatsRepository.findByUserAndDateRange = async (_uid, start, end) =>
      state.dailyStats
        .filter((s) => s.productDate >= start && s.productDate <= end)
        .sort((a, b) => a.productDate.localeCompare(b.productDate));

    taskOccurrenceRepository.findByUserAndDate = async () => [];
    routineOccurrenceRepository.findByUserAndDate = async () => [];

    adaptiveRecommendationRepository.listRecentForUser = async (_uid, { limit = 30 } = {}) =>
      [...state.recommendations]
        .sort((a, b) => b.productDate.localeCompare(a.productDate))
        .slice(0, limit);

    adaptiveRecommendationRepository.listShadowKeysForUserOnDate = async (_uid, pDate) => {
      state.shadowKeyQueries += 1;
      return state.shadows
        .filter((s) => s.productDate === pDate)
        .map((s) => ({
          algorithmKey: s.algorithmKey,
          algorithmVersion: s.algorithmVersion,
        }));
    };

    adaptiveRecommendationRepository.expireStaleForUser = async (_uid, now, curDate) => {
      let count = 0;
      for (const r of state.recommendations) {
        if (
          ["generated", "presented"].includes(r.status) &&
          (r.productDate < curDate || new Date(r.expiresAt).getTime() <= now.getTime())
        ) {
          r.status = "expired";
          count += 1;
        }
      }
      return count;
    };

    adaptiveRecommendationRepository.supersedeOpenForUser = async (_uid, source) => {
      const updated = [];
      for (const r of state.recommendations) {
        if (["generated", "presented"].includes(r.status)) {
          r.status = "superseded";
          r.decisionSource = source;
          updated.push(r);
        }
      }
      return updated;
    };

    adaptiveRecommendationRepository.getBoundedExecutionSummary = async () => {
      state.boundedExecQueries += 1;
      return {
        sessionSummary7d: {
          totalSessions: 6,
          completedSessions: 6,
          totalPauseSeconds: 60,
          totalFocusSeconds: 9000,
          totalInterruptions: 0,
        },
        scheduleSummary7d: { scheduledMinutes: 150 },
      };
    };

    adaptiveRecommendationRepository.createOrReturnActive = async (payload) => {
      // Simulate advisory lock serialization on async microtask boundary
      const run = async () => {
        const existingOpen = state.recommendations.find((r) =>
          ["generated", "presented"].includes(r.status)
        );
        if (existingOpen && existingOpen.productDate === payload.productDate) {
          return { recommendation: existingOpen, created: false };
        }
        const rec = {
          id: `rec-${++state.idSeq}`,
          userId: payload.userId,
          productDate: payload.productDate,
          algorithmKey: payload.algorithmKey,
          algorithmVersion: payload.algorithmVersion,
          status: "generated",
          direction: payload.direction,
          reasonCode: payload.reasonCode,
          previousTargetMinutes: payload.previousTargetMinutes,
          proposedTargetMinutes: payload.proposedTargetMinutes,
          appliedTargetMinutes: null,
          confidence: payload.confidence,
          contextSnapshot: payload.contextSnapshot,
          expiresAt: payload.expiresAt,
          createdAt: payload.now,
        };
        state.recommendations.push(rec);
        return { recommendation: rec, created: true };
      };
      const next = state.txLock.then(run);
      state.txLock = next.catch(() => null);
      return next;
    };

    adaptiveRecommendationRepository.recordShadowsTransactional = async (_uid, rows = []) => {
      const run = async () => {
        // Simulate a brief async yield inside DB transaction to stress concurrent callers
        await new Promise((r) => setTimeout(r, 5));
        const inserted = [];
        for (const row of rows) {
          const dup = state.shadows.some(
            (s) =>
              s.userId === row.userId &&
              s.productDate === row.productDate &&
              s.algorithmKey === row.algorithmKey &&
              s.algorithmVersion === row.algorithmVersion
          );
          if (!dup) {
            const created = {
              id: `shd-${++state.idSeq}`,
              ...row,
            };
            state.shadows.push(created);
            inserted.push(created);
          }
        }
        return inserted;
      };
      const next = state.txLock.then(run);
      state.txLock = next.catch(() => null);
      return next;
    };
  }

  beforeEach(() => {
    state = {
      streak: {
        userId: USER_ID,
        dailyTargetMinutes: 25,
        minTargetMinutes: 20,
        maxTargetMinutes: 90,
        adaptiveTargetEnabled: true,
        lastTargetReason: "no_change",
        currentStreak: 5,
        longestStreak: 5,
      },
      dailyStats: [],
      recommendations: [],
      shadows: [],
      shadowKeyQueries: 0,
      boundedExecQueries: 0,
      idSeq: 0,
      txLock: Promise.resolve(),
    };
    installRepoStubs();
  });

  it("evaluates shadows and creates production recommendation on a recommended day", async () => {
    const today = "2026-12-15";
    state.dailyStats = makeStatsDays(today, 6, { focusMinutes: 40, target: 25 });

    const summaryBefore = await streakService.getSummaryData(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(summaryBefore.adaptiveTarget.status, "recommended");
    assert.equal(summaryBefore.adaptiveTarget.proposedTargetMinutes, 30);
    assert.equal(summaryBefore.adaptiveTarget.shadowEligibleToday, true);
    assert.equal(summaryBefore.adaptiveTarget.shadowEvaluatedToday, false);
    assert.equal(state.recommendations.length, 0);
    assert.equal(state.shadows.length, 0);

    const ensured = await streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(ensured.created, true);
    assert.equal(ensured.recommendation.proposedTargetMinutes, 30);
    assert.equal(ensured.shadowCount, 2);
    assert.equal(ensured.adaptiveTarget.shadowEvaluatedToday, true);
    assert.equal(state.recommendations.length, 1);
    assert.equal(state.shadows.length, 2);
    assert.equal(state.shadows[0].baselineRecommendationId, ensured.recommendation.id);
  });

  it("evaluates shadow candidates on a stable day without creating user-facing recommendations", async () => {
    const today = "2026-12-15";
    // Day 1 slightly below target (22m >= 0.8*25 so not underperforming, breaks 5-day consecutive streak -> stable)
    state.dailyStats = makeStatsDays(today, 6, {
      focusMinutes: 28,
      target: 25,
      overrides: { 1: { focusMinutes: 22 } },
    });

    const summary = await streakService.getSummaryData(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(summary.adaptiveTarget.status, "stable");
    assert.equal(summary.adaptiveTarget.recommendationId, null);
    assert.equal(summary.adaptiveTarget.shadowEligibleToday, true);
    assert.equal(summary.adaptiveTarget.shadowEvaluatedToday, false);

    const ensured = await streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(ensured.created, false);
    assert.equal(ensured.recommendation, null);
    assert.equal(ensured.shadowCount, 2);
    assert.equal(ensured.adaptiveTarget.status, "stable");
    assert.equal(ensured.adaptiveTarget.shadowEvaluatedToday, true);

    assert.equal(state.recommendations.length, 0);
    assert.equal(state.shadows.length, 2);
    assert.equal(state.shadows[0].baselineRecommendationId, null);
    assert.equal(areAllShadowsRecorded(state.shadows), true);
  });

  it("evaluates shadow candidates on a cooldown day without creating user-facing recommendations", async () => {
    const today = "2026-12-15";
    state.dailyStats = makeStatsDays(today, 6, { focusMinutes: 40, target: 25 });
    state.recommendations.push({
      id: "rec-prev",
      userId: USER_ID,
      productDate: "2026-12-14",
      direction: "increase",
      status: "dismissed",
      previousTargetMinutes: 25,
      proposedTargetMinutes: 30,
      expiresAt: new Date("2026-12-15T00:00:00Z"),
    });

    const summary = await streakService.getSummaryData(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(summary.adaptiveTarget.status, "cooldown");
    assert.equal(summary.adaptiveTarget.shadowEligibleToday, true);
    assert.equal(summary.adaptiveTarget.shadowEvaluatedToday, false);

    const ensured = await streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(ensured.created, false);
    assert.equal(ensured.recommendation, null);
    assert.equal(ensured.shadowCount, 2);
    assert.equal(ensured.adaptiveTarget.status, "cooldown");
    assert.equal(ensured.adaptiveTarget.shadowEvaluatedToday, true);
    assert.equal(state.recommendations.length, 1); // Only prior dismissed rec
    assert.equal(state.shadows.length, 2);
    assert.equal(state.shadows.every((s) => s.reasonCode === "cooldown_guard"), true);
  });

  it("skips shadow and recommendation generation when behavioral history is insufficient (< 5 active days)", async () => {
    const today = "2026-12-15";
    state.dailyStats = makeStatsDays(today, 4, { focusMinutes: 40, target: 25 });

    const summary = await streakService.getSummaryData(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(summary.adaptiveTarget.status, "insufficient_data");
    assert.equal(summary.adaptiveTarget.shadowEligibleToday, false);
    assert.equal(summary.adaptiveTarget.shadowEvaluatedToday, false);
    assert.equal(state.shadowKeyQueries, 0);

    const ensured = await streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(ensured.created, false);
    assert.equal(ensured.shadowCount, 0);
    assert.equal(state.boundedExecQueries, 0);
    assert.equal(state.shadows.length, 0);
    assert.equal(state.recommendations.length, 0);
  });

  it("is idempotent across repeated and concurrent requests on the same product day", async () => {
    const today = "2026-12-15";
    state.dailyStats = makeStatsDays(today, 6, {
      focusMinutes: 28,
      target: 25,
      overrides: { 1: { focusMinutes: 22 } },
    });

    // Concurrent calls on stable day
    const [r1, r2, r3] = await Promise.all([
      streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T09:00:00Z`), "UTC"),
      streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T09:00:00Z`), "UTC"),
      streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T09:00:00Z`), "UTC"),
    ]);

    assert.equal(state.shadows.length, EXPECTED_SHADOW_ALGORITHMS.length);
    assert.equal(r1.shadowCount + r2.shadowCount + r3.shadowCount, EXPECTED_SHADOW_ALGORITHMS.length);
    assert.equal(r1.adaptiveTarget.shadowEvaluatedToday, true);
    assert.equal(r2.adaptiveTarget.shadowEvaluatedToday, true);
    assert.equal(r3.adaptiveTarget.shadowEvaluatedToday, true);

    // Subsequent repeated request on same product day skips bounded execution summary & writes 0 rows
    const execCallsBeforeRepeat = state.boundedExecQueries;
    const rRepeat = await streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T18:00:00Z`), "UTC");
    assert.equal(rRepeat.shadowCount, 0);
    assert.equal(state.boundedExecQueries, execCallsBeforeRepeat);
    assert.equal(state.shadows.length, EXPECTED_SHADOW_ALGORITHMS.length);
  });

  it("records separate shadow evaluations across different product days and user timezones", async () => {
    // Seed 7 days up through Dec 19
    state.dailyStats = makeStatsDays("2026-12-20", 7, {
      focusMinutes: 28,
      target: 25,
      overrides: { 1: { focusMinutes: 22 } },
    });

    // Instant 2026-12-20T05:00:00Z is 2026-12-19 in America/Los_Angeles and 2026-12-20 in Pacific/Auckland
    const instant = new Date("2026-12-20T05:00:00.000Z");

    const laRes = await streakService.ensureAdaptiveRecommendation(USER_ID, instant, "America/Los_Angeles");
    assert.equal(laRes.shadowCount, 2);
    assert.equal(laRes.adaptiveTarget.evidence.targetProductDate, "2026-12-19");

    const aklRes = await streakService.ensureAdaptiveRecommendation(USER_ID, instant, "Pacific/Auckland");
    assert.equal(aklRes.shadowCount, 2);
    assert.equal(aklRes.adaptiveTarget.evidence.targetProductDate, "2026-12-20");

    // Next UTC day Dec 21
    const dec21Res = await streakService.ensureAdaptiveRecommendation(
      USER_ID,
      new Date("2026-12-21T10:00:00.000Z"),
      "UTC"
    );
    assert.equal(dec21Res.shadowCount, 2);

    const uniqueDates = Array.from(new Set(state.shadows.map((s) => s.productDate))).sort();
    assert.deepEqual(uniqueDates, ["2026-12-19", "2026-12-20", "2026-12-21"]);
    assert.equal(state.shadows.length, 6);
  });

  it("does not evaluate shadows or recommendations when adaptive recommendations are disabled", async () => {
    const today = "2026-12-15";
    state.dailyStats = makeStatsDays(today, 6, { focusMinutes: 40, target: 25 });
    state.streak.adaptiveTargetEnabled = false;

    const summary = await streakService.getSummaryData(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(summary.adaptiveTarget.status, "disabled");
    assert.equal(summary.adaptiveTarget.shadowEligibleToday, false);
    assert.equal(summary.adaptiveTarget.shadowEvaluatedToday, false);
    assert.equal(state.shadowKeyQueries, 0);

    const ensured = await streakService.ensureAdaptiveRecommendation(USER_ID, new Date(`${today}T10:00:00Z`), "UTC");
    assert.equal(ensured.created, false);
    assert.equal(ensured.shadowCount, 0);
    assert.equal(state.shadows.length, 0);
    assert.equal(state.recommendations.length, 0);
  });

  it("ignores same-day recommendation rows when computing daysSinceLastPrompt for prior prompts", () => {
    const cooldown = evaluateDismissalCooldown(
      [
        { id: "today-rec", productDate: "2026-12-15", direction: "increase", status: "generated" },
        { id: "old-rec", productDate: "2026-12-05", direction: "increase", status: "accepted" },
      ],
      "2026-12-15"
    );
    assert.equal(cooldown.daysSinceLastPrompt, 10);
  });
});
