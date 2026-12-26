import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "node:http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_m252_test_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
const baseUrlObj = new URL(
  process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://postgres:postgres@localhost:5433/app_dev"
);
const adminUrlObj = new URL(baseUrlObj.toString());
adminUrlObj.pathname = "/postgres";
const scratchUrlObj = new URL(baseUrlObj.toString());
scratchUrlObj.pathname = `/${scratchDbName}`;
const scratchDbUrl = scratchUrlObj.toString();

const ALLOWED_WEB_ORIGIN = "http://localhost:5173";
const bootstrapAdminPool = new pg.Pool({
  connectionString: adminUrlObj.toString(),
  max: 1,
  connectionTimeoutMillis: 5000,
});
await bootstrapAdminPool.query(`CREATE DATABASE "${scratchDbName}"`);

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = scratchDbUrl;
process.env.DIRECT_URL = scratchDbUrl;
process.env.ALLOWED_ORIGINS = ALLOWED_WEB_ORIGIN;
process.env.CLIENT_URL = ALLOWED_WEB_ORIGIN;
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.SESSION_HMAC_SECRET =
  process.env.SESSION_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const TEST_PREFIX = `test_m252_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const dailyStatsRepository = (await import("../repositories/dailyStatsRepository.js")).default;
const adaptiveRecommendationRepository = (
  await import("../repositories/adaptiveRecommendationRepository.js")
).default;
const streakService = (await import("../services/streakService.js")).default;
const sessionService = (await import("../services/sessionService.js")).default;
const { getProductDate, productDateToStart } = await import("../utils/dateUtils.js");
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const otpStoreModule = await import("../infrastructure/redis/otpStore.js");
const {
  hasPlannedCommitmentsOnDay,
  buildBoundedBehavioralContext,
  computeRecommendationMetrics,
  evaluateShadowCandidates,
} = await import("../utils/shadowTargetEngine.js");
const { calculateAdaptiveTarget } = await import("../utils/targetEngine.js");
const {
  classifyUserProvenance,
  classifyFocusAccountingDay,
  evaluateOfflineTelemetryCohort,
} = await import("../utils/evaluationHygiene.js");

function parseSetCookieHeader(rawSetCookies = []) {
  const map = new Map();
  for (const line of rawSetCookies) {
    const [nv] = line.split(";").map((p) => p.trim());
    const eqIdx = nv.indexOf("=");
    if (eqIdx === -1) continue;
    map.set(nv.slice(0, eqIdx), nv.slice(eqIdx + 1));
  }
  return map;
}

describe("Milestone 2.5.2 — Telemetry Hygiene & Evaluation Semantics (PostgreSQL)", () => {
  let testPool;
  let testDb;
  let redisClient;
  let server;
  let baseUrl;

  const origSessionStoreClient = sessionStoreDefault.getClient;
  const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
  const origOtpClient = otpStoreModule.default.getClient;
  const origOtpPrefix = otpStoreModule.default.keyPrefix;

  async function loginAs(email) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ALLOWED_WEB_ORIGIN,
      },
      body: JSON.stringify({
        usernameOrEmail: email,
        password: "Password123!",
        rememberMe: false,
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const cookies = parseSetCookieHeader(res.headers.getSetCookie?.() || []);
    return {
      cookie: `app_sid=${cookies.get("app_sid")}`,
      csrf: body.csrfToken,
    };
  }

  function authedHeaders(auth, tz = "Asia/Kolkata") {
    return {
      "Content-Type": "application/json",
      Origin: ALLOWED_WEB_ORIGIN,
      Cookie: auth.cookie,
      "X-CSRF-Token": auth.csrf,
      "x-timezone": tz,
    };
  }

  before(async () => {
    redisClient = createRedisAdapter({
      NODE_ENV: "development",
      REDIS_URL: process.env.REDIS_URL,
    });
    assert.equal(await redisClient.ping(), "PONG");

    testPool = dbModule.getPgPool();
    testDb = dbModule.getDrizzleDb();
    await migrate(testDb, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    sessionStoreDefault.getClient = () => redisClient;
    sessionStoreDefault.keyPrefix = TEST_PREFIX;
    otpStoreModule.default.getClient = () => redisClient;
    otpStoreModule.default.keyPrefix = `${TEST_PREFIX}_otp`;

    const app = createApp({
      env: {
        NODE_ENV: "test",
        CLIENT_URL: ALLOWED_WEB_ORIGIN,
        ALLOWED_ORIGINS: ALLOWED_WEB_ORIGIN,
        SESSION_HMAC_SECRET: process.env.SESSION_HMAC_SECRET,
        OTP_HMAC_SECRET: process.env.OTP_HMAC_SECRET,
        REDIS_KEY_PREFIX: TEST_PREFIX,
      },
      getRedisClient: () => redisClient,
      getPool: () => testPool,
      getDb: () => testDb,
      userRepository,
      authSessionRepository: new AuthSessionRepository({ getDb: () => testDb }),
      redisKeyPrefix: TEST_PREFIX,
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;
    otpStoreModule.default.getClient = origOtpClient;
    otpStoreModule.default.keyPrefix = origOtpPrefix;

    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (redisClient) {
      await redisClient.close().catch(() => null);
    }
    await dbModule.closePgPool().catch(() => null);
    await bootstrapAdminPool
      .query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [scratchDbName]
      )
      .catch(() => null);
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`).catch(() => null);
    await bootstrapAdminPool.end().catch(() => null);
  });

  it("writes focus-only minutes (excluding breaks and pauses) to daily_stats on the user's intended timezone product date", async () => {
    const suffix = crypto.randomUUID().slice(0, 6);
    const email = `m252_live_${suffix}@example.com`;
    const user = await userRepository.create({
      username: `m252_u_${suffix}`,
      email,
      password: "Password123!",
      fullName: "M252 Live Focus",
      timezone: "Asia/Kolkata",
      isEmailVerified: true,
    });

    const auth = await loginAs(email);
    const clientSessionId = `sess_m252_${suffix}`;

    // Start session containing 2 focus segments (1500s + 900s = 2400s = 40m) and 1 break (600s = 10m)
    const startRes = await fetch(`${baseUrl}/api/session`, {
      method: "POST",
      headers: authedHeaders(auth, "Asia/Kolkata"),
      body: JSON.stringify({
        sessionId: clientSessionId,
        title: "Deep Focus Audit",
        plannedDuration: 3000,
        sessionSegments: [
          { segmentIndex: 0, type: "focus", plannedDuration: 1500 },
          { segmentIndex: 1, type: "break", plannedDuration: 600 },
          { segmentIndex: 2, type: "focus", plannedDuration: 900 },
        ],
      }),
    });
    assert.equal(startRes.status, 201);

    // Checkpoint mid-session with pauses (300s) + break (600s)
    const cpRes = await fetch(`${baseUrl}/api/session/${clientSessionId}/progress`, {
      method: "PATCH",
      headers: authedHeaders(auth, "Asia/Kolkata"),
      body: JSON.stringify({
        elapsedSeconds: 2100,
        sessionSegments: [
          { segmentIndex: 0, type: "focus", duration: 1500 },
          { segmentIndex: 1, type: "break", duration: 600 },
        ],
        pauseEvents: [{ pausedAt: new Date(Date.now() - 400000).toISOString(), resumedAt: new Date(Date.now() - 100000).toISOString(), duration: 300 }],
      }),
    });
    assert.equal(cpRes.status, 200);

    // Complete session (total duration reported 3300s including break + pauses; focus-only = 2400s = 40m)
    const completeRes = await fetch(`${baseUrl}/api/session/${clientSessionId}`, {
      method: "PATCH",
      headers: authedHeaders(auth, "Asia/Kolkata"),
      body: JSON.stringify({
        status: "completed",
        duration: 3300,
        sessionSegments: [
          { segmentIndex: 0, type: "focus", duration: 1500 },
          { segmentIndex: 1, type: "break", duration: 600 },
          { segmentIndex: 2, type: "focus", duration: 900 },
        ],
        sessionStats: {
          pauseCount: 1,
          totalPauseDuration: 300,
          focusSegmentsCompleted: 2,
          breakSegmentsCompleted: 1,
        },
      }),
    });
    assert.equal(completeRes.status, 200);
    const completedPayload = await completeRes.json();
    const s = completedPayload.session;
    assert.equal(s.totalFocusSeconds, 2400);
    assert.equal(s.totalBreakSeconds, 600);
    assert.equal(s.totalFocusMinutes, 40);
    assert.equal(s.totalBreakMinutes, 10);

    const expectedDate = getProductDate(new Date(s.endedAt), "Asia/Kolkata");
    const stat = await dailyStatsRepository.findByUserAndDate(user.id, expectedDate);
    assert.ok(stat, "daily_stats row must exist on user's Asia/Kolkata productDate");
    assert.equal(stat.focusMinutes, 40, "daily_stats must record 40m focus-only, excluding 10m break and 5m pauses");
    assert.equal(stat.sessionCount, 1);

    const parity = classifyFocusAccountingDay({
      dailyStat: stat,
      daySummary: {
        sessionCount: 1,
        focusSeconds: s.totalFocusSeconds,
        breakSeconds: s.totalBreakSeconds,
        durationSeconds: s.duration,
      },
    });
    assert.equal(parity.classification, "focus_only_aligned");
  });

  it("distinguishes zero planned commitments from missed, partial, and full completion without altering production or candidate thresholds", () => {
    const decision = calculateAdaptiveTarget([], "2026-12-16", { currentTargetMinutes: 25 });

    // Regime 1: 7 active focus days with ZERO planned commitments
    const zeroPlannedStats = Array.from({ length: 7 }, (_, i) => ({
      productDate: `2026-12-0${i + 9}`.replace("09", "09").slice(0, 10),
      focusMinutes: 45,
      dailyTargetMinutes: 25,
      totalPlanned: 0,
      effectivePlanned: 0,
      completionRate: 0,
      state: "neutral",
      usedFreeze: 0,
    }));
    zeroPlannedStats.forEach((d, i) => {
      d.productDate = `2026-12-${String(9 + i).padStart(2, "0")}`;
    });

    const ctxZero = buildBoundedBehavioralContext({ decision, dailyStats: zeroPlannedStats });
    assert.equal(ctxZero.hasPlannedCommitments7d, false);
    assert.equal(ctxZero.plannedDaysCount7d, 0);
    assert.equal(ctxZero.zeroCommitmentDaysCount7d, 7);
    assert.equal(ctxZero.meanPlannedTaskCompletion7d, null);

    // Regime 2: 7 days with planned commitments where 0 were completed (all missed)
    const missedStats = zeroPlannedStats.map((d) => ({
      ...d,
      totalPlanned: 3,
      effectivePlanned: 3,
      completionRate: 0,
      state: "red",
    }));
    const ctxMissed = buildBoundedBehavioralContext({ decision, dailyStats: missedStats });
    assert.equal(ctxMissed.hasPlannedCommitments7d, true);
    assert.equal(ctxMissed.plannedDaysCount7d, 7);
    assert.equal(ctxMissed.zeroCommitmentDaysCount7d, 0);
    assert.equal(ctxMissed.meanPlannedTaskCompletion7d, 0);

    // Regime 3: Mixed (4 days with 100% completion + 3 days focus-only with 0 planned)
    const mixedStats = zeroPlannedStats.map((d, idx) =>
      idx < 4
        ? { ...d, totalPlanned: 2, effectivePlanned: 2, completionRate: 1.0, state: "green" }
        : d
    );
    const ctxMixed = buildBoundedBehavioralContext({ decision, dailyStats: mixedStats });
    assert.equal(ctxMixed.hasPlannedCommitments7d, true);
    assert.equal(ctxMixed.plannedDaysCount7d, 4);
    assert.equal(ctxMixed.zeroCommitmentDaysCount7d, 3);
    assert.equal(ctxMixed.meanPlannedTaskCompletion7d, 1);

    // Verify RuleV3 and ProdV1 candidate decisions stay unchanged (no threshold tuning)
    const cands = evaluateShadowCandidates(ctxZero, { dailyStats: zeroPlannedStats });
    const ruleV3 = cands.find((c) => c.algorithmKey === "rule_v3_target_only");
    assert.equal(ruleV3.actionCode, "hold", "rule_v3_target_only thresholds must remain untouched");

    // Verify computeRecommendationMetrics distinguishes observational baseline vs passive shadow counterfactuals
    const metrics = computeRecommendationMetrics({
      recommendations: [],
      shadowRecommendations: [
        {
          algorithmKey: "rule_v3_target_only",
          algorithmVersion: "3.0.0-shadow",
          direction: "none",
          reasonCode: "maintain_consistency",
          wasEligible: true,
          baselineRecommendationId: null,
        },
      ],
      dailyStats: mixedStats,
      streak: { dailyTargetMinutes: 25, adaptiveTargetEnabled: true },
    });
    assert.equal(metrics.directMeasurements.observationSource, "prod_target_engine_v1_observed");
    assert.equal(metrics.directMeasurements.acceptanceRateOverDecided, null);
    assert.equal(metrics.contextualIndicators.causalInferenceAllowed, false);
    assert.equal(metrics.contextualIndicators.plannedCommitmentDaysEvaluated, 4);
    assert.equal(metrics.contextualIndicators.zeroCommitmentDaysEvaluated, 3);
    assert.equal(metrics.contextualIndicators.meanPlannedTaskCompletionRate, 1);
    assert.equal(metrics.shadowComparison[0].evaluationMode, "passive_shadow_counterfactual");
    assert.equal(metrics.shadowComparison[0].candidateAcceptanceRate, null);
    assert.equal(metrics.evaluationMethodology.shadowCandidatesNeverShownToUsers, true);
  });

  it("persists zero-commitment bounded fields in PostgreSQL adaptive_shadow_recommendations without PII", async () => {
    const suffix = crypto.randomUUID().slice(0, 6);
    const user = await userRepository.create({
      username: `m252_sh_${suffix}`,
      email: `m252_sh_${suffix}@example.com`,
      password: "Password123!",
      fullName: "M252 Shadow Hydration",
      timezone: "UTC",
      isEmailVerified: true,
    });

    const dates = [
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
      "2026-12-14",
      "2026-12-15",
    ];
    for (let i = 0; i < dates.length; i++) {
      await dailyStatsRepository.upsert(user.id, dates[i], {
        focusMinutes: 30,
        sessionCount: 1,
        dailyTargetMinutes: 25,
        totalPlanned: i < 2 ? 2 : 0,
        effectivePlanned: i < 2 ? 2 : 0,
        completionRate: i < 2 ? 0.5 : 0,
        state: i < 2 ? "yellow" : "neutral",
      });
    }

    const res = await streakService.ensureAdaptiveRecommendation(
      user.id,
      new Date("2026-12-16T10:00:00Z"),
      "UTC"
    );
    assert.equal(res.shadowCount, 2);

    const shadows = await adaptiveRecommendationRepository.listShadowsForUser(user.id);
    assert.equal(shadows.length, 2);
    const snap = shadows[0].contextSnapshot;
    assert.equal(snap.hasPlannedCommitments7d, true);
    assert.equal(snap.plannedDaysCount7d, 2);
    assert.equal(snap.zeroCommitmentDaysCount7d, 5);
    assert.equal(snap.meanPlannedTaskCompletion7d, 0.5);
    assert.equal("email" in snap, false);
    assert.equal("userId" in snap, false);
  });

  it("separates user provenance from observation quality across all 6 cohorts and preserves valid days of mixed-quality genuine users", () => {
    // 1. Genuine user with entirely focus-only observations
    const genuineClean = classifyUserProvenance({
      user: {
        id: "u1",
        email: "alice@proton.me",
        username: "alice",
        accountType: "user",
        timezone: "UTC",
        createdAt: "2026-12-01T00:00:00Z",
      },
      dailyStats: [{ productDate: "2026-12-02", focusMinutes: 30 }],
    });
    assert.equal(genuineClean.cohort, "genuine_user");
    assert.equal(genuineClean.isGenuineUser, true);

    // 2. Genuine user with pre-M2.1 break-inflated observations MUST remain genuine_user
    const genuinePreM21 = classifyUserProvenance({
      user: {
        id: "u2",
        email: "bob@gmail.com",
        username: "bob_dev_real",
        accountType: "user",
        timezone: "UTC",
        createdAt: "2026-11-01T00:00:00Z",
      },
      dailyStats: [{ productDate: "2026-11-15", focusMinutes: 35 }],
    });
    assert.equal(genuinePreM21.cohort, "genuine_user");
    assert.equal(genuinePreM21.isGenuineUser, true);

    // 3. Developer account with otherwise valid observations
    const devAdmin = classifyUserProvenance({
      user: {
        id: "u3",
        email: "dev@athena.local",
        username: "devop",
        accountType: "admin",
        timezone: "UTC",
        createdAt: "2026-12-01T00:00:00Z",
      },
      dailyStats: [{ productDate: "2026-12-02", focusMinutes: 30 }],
    });
    assert.equal(devAdmin.cohort, "developer_account");
    assert.equal(devAdmin.isGenuineUser, false);

    // 4. Explicitly allowlisted admin account
    const allowlistedAdmin = classifyUserProvenance({
      user: {
        id: "u4",
        email: "founder@athena.app",
        username: "founder",
        accountType: "admin",
        timezone: "UTC",
        createdAt: "2026-11-01T00:00:00Z",
      },
      dailyStats: [{ productDate: "2026-11-10", focusMinutes: 30 }],
      options: { allowlistUserIds: new Set(["u4"]) },
    });
    assert.equal(allowlistedAdmin.cohort, "genuine_user");
    assert.equal(allowlistedAdmin.isGenuineUser, true);

    // 5. Automated test account
    const automatedTest = classifyUserProvenance({
      user: { id: "u5", email: "e2e_user@example.com", username: "test_01", accountType: "user" },
    });
    assert.equal(automatedTest.cohort, "automated_test");
    assert.equal(automatedTest.isGenuineUser, false);
    assert.equal("email" in automatedTest, false);
    assert.equal("userId" in automatedTest, false);

    // Seeded pre-signup history still classified distinctly as synthetic_seeded
    const syntheticSeeded = classifyUserProvenance({
      user: {
        id: "u6",
        email: "realformat@domain.io",
        username: "seeded_acct",
        accountType: "user",
        timezone: "UTC",
        createdAt: "2026-11-12T00:00:00Z",
      },
      dailyStats: [{ productDate: "2026-09-01", focusMinutes: 135 }],
    });
    assert.equal(syntheticSeeded.cohort, "synthetic_seeded");
    assert.equal(syntheticSeeded.isGenuineUser, false);
    assert.ok(syntheticSeeded.flags.includes("pre_signup_backdated_daily_stats"));

    // 6. Genuine user with MIXED-quality historical observations evaluated via offline pipeline:
    // preserves focus_only_aligned days while excluding only break_inflated_duration days!
    const evalResult = evaluateOfflineTelemetryCohort({
      userDatasets: [
        {
          user: {
            id: "u-mixed",
            email: "mixed_genuine@proton.me",
            username: "mixed_user",
            accountType: "user",
            timezone: "UTC",
            createdAt: "2026-11-01T00:00:00Z",
          },
          dailyStats: [
            { productDate: "2026-11-20", focusMinutes: 35, totalPlanned: 1, effectivePlanned: 1, completionRate: 1, state: "green" },
            { productDate: "2026-12-08", focusMinutes: 30, totalPlanned: 1, effectivePlanned: 1, completionRate: 1, state: "green" },
          ],
          sessions: [
            { status: "completed", startedAt: "2026-11-20T10:00:00Z", totalFocusSeconds: 1500, totalBreakSeconds: 600, durationSeconds: 2100 },
            { status: "completed", startedAt: "2026-12-08T10:00:00Z", totalFocusSeconds: 1800, totalBreakSeconds: 300, durationSeconds: 2100 },
          ],
          recommendations: [
            { id: "r1", productDate: "2026-11-20", status: "dismissed", direction: "increase" },
            { id: "r2", productDate: "2026-12-08", status: "accepted", direction: "increase", proposedTargetMinutes: 30, appliedTargetMinutes: 30 },
          ],
          shadowRecommendations: [
            { productDate: "2026-11-20", algorithmKey: "rule_v3_target_only", algorithmVersion: "3.0.0-shadow", direction: "none", baselineRecommendationId: "r1", wasEligible: true },
            { productDate: "2026-12-08", algorithmKey: "rule_v3_target_only", algorithmVersion: "3.0.0-shadow", direction: "increase", baselineRecommendationId: "r2", wasEligible: true },
          ],
        },
        {
          user: { id: "u-dev", email: "dev2@athena.local", username: "admin2", accountType: "admin", createdAt: "2026-11-01T00:00:00Z" },
          dailyStats: [{ productDate: "2026-12-08", focusMinutes: 30, totalPlanned: 1, effectivePlanned: 1, completionRate: 1, state: "green" }],
          sessions: [{ status: "completed", startedAt: "2026-12-08T10:00:00Z", totalFocusSeconds: 1800, totalBreakSeconds: 300, durationSeconds: 2100 }],
        },
      ],
    });

    assert.equal(evalResult.cohortSummary.genuineUsersSelected, 1);
    assert.equal(evalResult.cohortSummary.excludedUsersCount, 1);
    assert.equal(evalResult.cohortSummary.genuineUsersWithMixedQuality, 1);
    assert.equal(evalResult.qualityStratification.validDaysPreserved, 1);
    assert.equal(evalResult.qualityStratification.invalidDaysExcluded, 1);
    assert.equal(evalResult.qualityStratification.dayQualityCounts.break_inflated_duration, 1);
    assert.equal(evalResult.qualityStratification.dayQualityCounts.focus_only_aligned, 1);
    // Only valid Dec 08 decision/shadow remains after excluding invalid Nov 20 observation
    assert.equal(evalResult.metrics.directMeasurements.totalRecommendations, 1);
    assert.equal(evalResult.metrics.directMeasurements.acceptedCount, 1);
    assert.equal(evalResult.metrics.shadowComparison[0].evaluatedDays, 1);
    assert.equal(JSON.stringify(evalResult).includes("mixed_genuine@proton.me"), false);
    assert.equal(JSON.stringify(evalResult).includes("u-mixed"), false);
  });

  it("attributes a cross-midnight Asia/Kolkata focus session to its startedAt product date across daily_stats, session insights, and shadow telemetry without duplication", async () => {
    const suffix = crypto.randomUUID().slice(0, 6);
    const email = `m2521_midnight_${suffix}@example.com`;
    const user = await userRepository.create({
      username: `m2521_u_${suffix}`,
      email,
      password: "Password123!",
      fullName: "M2521 Midnight IST",
      timezone: "Asia/Kolkata",
      isEmailVerified: true,
    });

    const auth = await loginAs(email);
    const clientSessionId = `sess_m2521_midnight_${suffix}`;

    const startRes = await fetch(`${baseUrl}/api/session`, {
      method: "POST",
      headers: authedHeaders(auth, "Asia/Kolkata"),
      body: JSON.stringify({
        sessionId: clientSessionId,
        title: "Late Night IST Session",
        plannedDuration: 1800,
        sessionSegments: [
          { segmentIndex: 0, type: "focus", plannedDuration: 1500 },
          { segmentIndex: 1, type: "break", plannedDuration: 300 },
        ],
      }),
    });
    assert.equal(startRes.status, 201);

    // Position started_at 15 minutes BEFORE local Asia/Kolkata midnight (yesterday in IST),
    // while terminal completion happens at NOW() (today in IST).
    const now = new Date();
    const istToday = getProductDate(now, "Asia/Kolkata");
    const istTodayStartUtc = productDateToStart(istToday, "Asia/Kolkata");
    const preMidnightUtc = new Date(istTodayStartUtc.getTime() - 15 * 60 * 1000);
    const istYesterday = getProductDate(preMidnightUtc, "Asia/Kolkata");
    assert.notEqual(istYesterday, istToday, "Cross-midnight setup must span distinct IST product dates");

    await testDb
      .update(schema.sessions)
      .set({ startedAt: preMidnightUtc, createdAt: preMidnightUtc })
      .where(eq(schema.sessions.clientSessionId, clientSessionId));

    const completeBody = JSON.stringify({
      status: "completed",
      duration: 1800,
      sessionSegments: [
        { segmentIndex: 0, type: "focus", duration: 1500 },
        { segmentIndex: 1, type: "break", duration: 300 },
      ],
      sessionStats: {
        pauseCount: 1,
        totalPauseDuration: 120,
        focusSegmentsCompleted: 1,
        breakSegmentsCompleted: 1,
      },
    });

    // Complete after midnight + retry idempotently
    const termRes = await fetch(`${baseUrl}/api/session/${clientSessionId}`, {
      method: "PATCH",
      headers: authedHeaders(auth, "Asia/Kolkata"),
      body: completeBody,
    });
    assert.equal(termRes.status, 200);

    const retryRes = await fetch(`${baseUrl}/api/session/${clientSessionId}`, {
      method: "PATCH",
      headers: authedHeaders(auth, "Asia/Kolkata"),
      body: completeBody,
    });
    assert.equal(retryRes.status, 200);

    // 1. Focus minutes attributed strictly to startedAt product date (istYesterday), excluding 5m break
    const statYesterday = await dailyStatsRepository.findByUserAndDate(user.id, istYesterday);
    assert.ok(statYesterday, "daily_stats must exist on startedAt product date");
    assert.equal(statYesterday.focusMinutes, 25);
    assert.equal(statYesterday.sessionCount, 1);

    // 2. Zero focus minutes or duplicated session count on endedAt product date (istToday)
    const statToday = await dailyStatsRepository.findByUserAndDate(user.id, istToday);
    assert.equal(statToday?.focusMinutes ?? 0, 0);
    assert.equal(statToday?.sessionCount ?? 0, 0);

    // 3. M1 session insights parity: belongs to istYesterday, not istToday
    const yesterdayInsights = await sessionService.getTodaysInsights(user.id, {
      timezone: "Asia/Kolkata",
      asOfDate: preMidnightUtc,
    });
    assert.equal(yesterdayInsights.sessions, 1);

    const todayInsights = await sessionService.getTodaysInsights(user.id, {
      timezone: "Asia/Kolkata",
      asOfDate: now,
    });
    assert.equal(todayInsights.sessions, 0);

    // 4. Adaptive bounded execution summary parity: focus seconds recorded on istYesterday, 0 on istToday
    const execYesterday = await adaptiveRecommendationRepository.getBoundedExecutionSummary(
      user.id,
      istYesterday,
      istYesterday,
      { timezone: "Asia/Kolkata" }
    );
    assert.equal(execYesterday.sessionSummary7d.totalSessions, 1);
    assert.equal(execYesterday.sessionSummary7d.totalFocusSeconds, 1500);

    const execToday = await adaptiveRecommendationRepository.getBoundedExecutionSummary(
      user.id,
      istToday,
      istToday,
      { timezone: "Asia/Kolkata" }
    );
    assert.equal(execToday.sessionSummary7d.totalSessions, 0);
    assert.equal(execToday.sessionSummary7d.totalFocusSeconds, 0);
  });
});
