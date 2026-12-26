import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "node:http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { eq } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_p4e4_test_${Date.now()}`;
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

const TEST_PREFIX = `test_p4e4_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const streakRepository = (await import("../repositories/streakRepository.js")).default;
const dailyStatsRepository = (await import("../repositories/dailyStatsRepository.js")).default;
const adaptiveRecommendationRepository = (
  await import("../repositories/adaptiveRecommendationRepository.js")
).default;
const streakService = (await import("../services/streakService.js")).default;
const { getProductDate } = await import("../utils/dateUtils.js");
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const otpStoreModule = await import("../infrastructure/redis/otpStore.js");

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

describe("Phase 4E.4 — Production-Aligned Adaptive Recommendation Telemetry", () => {
  let testPool;
  let testDb;
  let redisClient;
  let server;
  let baseUrl;
  let userA;
  let userB;

  const origSessionStoreClient = sessionStoreDefault.getClient;
  const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
  const origOtpClient = otpStoreModule.default.getClient;
  const origOtpPrefix = otpStoreModule.default.keyPrefix;

  async function seedConsistentHistory(userId, todayStr, { days = 6, focusMinutes = 35, target = 25, state = "green", usedFreeze = 0 } = {}) {
    await streakRepository.createForUser(userId, {
      dailyTargetMinutes: target,
      minTargetMinutes: 20,
      maxTargetMinutes: 90,
      adaptiveTargetEnabled: true,
    });
    const base = new Date(`${todayStr}T00:00:00.000Z`);
    for (let i = 1; i <= days; i++) {
      const d = new Date(base.getTime() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      await dailyStatsRepository.upsert(userId, d, {
        focusMinutes,
        sessionCount: 1,
        totalPlanned: 1,
        effectivePlanned: 1,
        tasksCompleted: 1,
        dailyTargetMinutes: target,
        completionRate: 1.0,
        state,
        resultType: state === "green" ? "success" : "partial",
        usedFreeze,
      });
    }
  }

  async function loginAs(email) {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ALLOWED_WEB_ORIGIN,
      },
      body: JSON.stringify({
        usernameOrEmail: email,
        password: "StrongPassword1!",
      }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    const cookies = parseSetCookieHeader(res.headers.getSetCookie());
    const cookieHeader = Array.from(cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    const csrfToken = data.csrfToken;
    assert.ok(csrfToken, "Login must yield CSRF token");
    return { cookieHeader, csrfToken, user: data.user };
  }

  function authedHeaders(session, { includeCsrf = true, includeOrigin = true } = {}) {
    const headers = {
      "Content-Type": "application/json",
      Cookie: session.cookieHeader,
    };
    if (includeOrigin) headers.Origin = ALLOWED_WEB_ORIGIN;
    if (includeCsrf) headers["X-CSRF-Token"] = session.csrfToken;
    return headers;
  }

  before(async () => {
    redisClient = createRedisAdapter({
      NODE_ENV: "development",
      REDIS_URL: process.env.REDIS_URL,
    });
    assert.equal(await redisClient.ping(), "PONG");

    testPool = dbModule.getPgPool();
    testDb = dbModule.getDrizzleDb();
    await migrate(testDb, { migrationsFolder: path.resolve(__dirname, "../db/migrations") });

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
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;
    otpStoreModule.default.getClient = origOtpClient;
    otpStoreModule.default.keyPrefix = origOtpPrefix;

    if (server) await new Promise((r) => server.close(r));
    if (redisClient) await redisClient.close().catch(() => null);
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

  beforeEach(async () => {
    await testDb.delete(schema.adaptiveShadowRecommendations);
    await testDb.delete(schema.adaptiveRecommendations);
    await testDb.delete(schema.dailyStats);
    await testDb.delete(schema.sessions);
    await testDb.delete(schema.streaks);
    await testDb.delete(schema.authSessions);
    await testDb.delete(schema.users);

    userA = await userRepository.create({
      username: "alice_adapt",
      email: "alice_adapt@example.com",
      password: "StrongPassword1!",
      fullName: "Alice Adapt",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "UTC",
    });
    userB = await userRepository.create({
      username: "bob_adapt",
      email: "bob_adapt@example.com",
      password: "StrongPassword1!",
      fullName: "Bob Adapt",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "UTC",
    });
  });

  it("enforces authentication and CSRF protection on recommendation telemetry routes", async () => {
    const unauth = await fetch(`${baseUrl}/api/streak/adaptive-target/history`);
    assert.equal(unauth.status, 401);

    const sessionA = await loginAs("alice_adapt@example.com");

    // Missing CSRF header -> 403
    const noCsrf = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA, { includeCsrf: false }),
    });
    assert.equal(noCsrf.status, 403);

    // Invalid Origin -> 403
    const badOrigin = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: {
        ...authedHeaders(sessionA, { includeOrigin: false }),
        Origin: "https://evil.example",
      },
    });
    assert.equal(badOrigin.status, 403);
  });

  it("handles read-only summary, idempotent creation, concurrent creation race, presentation, accept, and shadow non-mutation", async () => {
    const todayStr = getProductDate(new Date(), "UTC");
    await seedConsistentHistory(userA.id, todayStr, { days: 6, focusMinutes: 40, target: 25 });
    const sessionA = await loginAs("alice_adapt@example.com");

    // 1. Read-only summary evaluates recommendation WITHOUT writing DB rows
    const sumRes = await fetch(`${baseUrl}/api/streak/summary`, {
      headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
    });
    assert.equal(sumRes.status, 200);
    const sumJson = await sumRes.json();
    assert.equal(sumJson.adaptiveTarget.status, "recommended");
    assert.equal(sumJson.adaptiveTarget.proposedTargetMinutes, 30);
    assert.equal(sumJson.adaptiveTarget.recommendationId, null);

    const beforeRows = await adaptiveRecommendationRepository.listRecentForUser(userA.id);
    assert.equal(beforeRows.length, 0);

    // 2. Concurrent POST /adaptive-target creates strictly ONE active recommendation row + shadow rows
    const [create1, create2] = await Promise.all([
      fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      }),
      fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      }),
    ]);
    assert.ok([200, 201].includes(create1.status));
    assert.ok([200, 201].includes(create2.status));
    const c1Json = await create1.json();
    const c2Json = await create2.json();
    assert.equal(c1Json.recommendationRecord.id, c2Json.recommendationRecord.id);
    assert.equal(c1Json.recommendationRecord.status, "generated");
    assert.equal(c1Json.recommendationRecord.proposedTargetMinutes, 30);

    // Shadow records exist and baseline user target remains unchanged at 25m
    const streakBeforeAccept = await streakRepository.findByUserId(userA.id);
    assert.equal(streakBeforeAccept.dailyTargetMinutes, 25);
    const shadowRows = await adaptiveRecommendationRepository.listShadowsForUser(userA.id);
    assert.equal(shadowRows.length, 2);
    const shadowAlgos = shadowRows.map((s) => s.algorithmKey).sort();
    assert.deepEqual(shadowAlgos, ["prod_v1_cooldown_backoff", "rule_v3_target_only"]);
    assert.equal(shadowRows[0].baselineRecommendationId, c1Json.recommendationRecord.id);

    const recId = c1Json.recommendationRecord.id;

    // 3. Presentation lifecycle (idempotent)
    const p1 = await fetch(`${baseUrl}/api/streak/adaptive-target/${recId}/present`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    assert.equal(p1.status, 200);
    const p1Json = await p1.json();
    assert.equal(p1Json.recommendationRecord.status, "presented");
    assert.ok(p1Json.recommendationRecord.presentedAt);
    assert.equal(p1Json.recommendationRecord.presentationCount, 1);

    const p2 = await fetch(`${baseUrl}/api/streak/adaptive-target/${recId}/present`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    assert.equal(p2.status, 200);
    const p2Json = await p2.json();
    assert.equal(p2Json.recommendationRecord.presentedAt, p1Json.recommendationRecord.presentedAt);
    assert.equal(p2Json.recommendationRecord.presentationCount, 2);

    // 4. Accept recommendation atomically updates streaks + daily_stats, and duplicate accept is idempotent
    const acc1 = await fetch(`${baseUrl}/api/streak/adaptive-target/${recId}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
    });
    assert.equal(acc1.status, 200);
    const acc1Json = await acc1.json();
    assert.equal(acc1Json.idempotent, false);
    assert.equal(acc1Json.recommendationRecord.status, "accepted");
    assert.equal(acc1Json.recommendationRecord.appliedTargetMinutes, 30);
    assert.equal(acc1Json.streak.dailyTargetMinutes, 30);

    const accDup = await fetch(`${baseUrl}/api/streak/adaptive-target/${recId}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
    });
    assert.equal(accDup.status, 200);
    const accDupJson = await accDup.json();
    assert.equal(accDupJson.idempotent, true);

    // 5. Refreshing summary now shows settled today (never re-prompts after refresh!)
    const sumAfter = await fetch(`${baseUrl}/api/streak/summary`, {
      headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
    });
    const sumAfterJson = await sumAfter.json();
    assert.equal(sumAfterJson.dailyTargetMinutes, 30);
    assert.equal(sumAfterJson.adaptiveTarget.status, "settled");
    assert.equal(sumAfterJson.adaptiveTarget.recommendationStatus, "accepted");

    // 6. History & metrics endpoint returns direct & contextual metrics cleanly
    const histRes = await fetch(
      `${baseUrl}/api/streak/adaptive-target/history?days=30&includeShadow=true`,
      { headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN } }
    );
    assert.equal(histRes.status, 200);
    const histJson = await histRes.json();
    assert.equal(histJson.recommendations.length, 1);
    assert.equal(histJson.shadowRecommendations.length, 2);
    assert.equal(histJson.metrics.directMeasurements.acceptedCount, 1);
    assert.equal(histJson.metrics.directMeasurements.acceptedVerbatimCount, 1);
    assert.ok(histJson.metrics.contextualIndicators.note.includes("not causal"));
  });

  it("serializes conflicting concurrent decisions via PostgreSQL FOR UPDATE lock (1 winner, 1 HTTP 409)", async () => {
    const todayStr = getProductDate(new Date(), "UTC");
    await seedConsistentHistory(userA.id, todayStr, { days: 6, focusMinutes: 40, target: 25 });
    const sessionA = await loginAs("alice_adapt@example.com");

    const createRes = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    const { recommendationRecord } = await createRes.json();
    const recId = recommendationRecord.id;

    // Concurrent accept vs dismiss race against same database row
    const [rAccept, rDismiss] = await Promise.all([
      fetch(`${baseUrl}/api/streak/adaptive-target/${recId}/decision`, {
        method: "POST",
        headers: authedHeaders(sessionA),
        body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
      }),
      fetch(`${baseUrl}/api/streak/adaptive-target/${recId}/decision`, {
        method: "POST",
        headers: authedHeaders(sessionA),
        body: JSON.stringify({ decision: "dismissed" }),
      }),
    ]);

    const statuses = [rAccept.status, rDismiss.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    const conflictResp = rAccept.status === 409 ? await rAccept.json() : await rDismiss.json();
    assert.equal(conflictResp.code, "RECOMMENDATION_CONFLICT");

    // Verify DB row matches the winning status cleanly without corruption
    const stored = await adaptiveRecommendationRepository.findByIdForUser(userA.id, recId);
    assert.ok(["accepted", "dismissed"].includes(stored.status));
    const streakAfter = await streakRepository.findByUserId(userA.id);
    assert.equal(streakAfter.dailyTargetMinutes, stored.status === "accepted" ? 30 : 25);
  });

  it("enforces strict ownership and cross-user isolation", async () => {
    const todayStr = getProductDate(new Date(), "UTC");
    await seedConsistentHistory(userA.id, todayStr, { days: 6, focusMinutes: 40, target: 25 });
    await streakRepository.createForUser(userB.id, { dailyTargetMinutes: 25 });

    const sessionA = await loginAs("alice_adapt@example.com");
    const sessionB = await loginAs("bob_adapt@example.com");

    const createRes = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    const recA = (await createRes.json()).recommendationRecord;

    // User B cannot present, decide, or inspect User A's recommendation
    const presentB = await fetch(`${baseUrl}/api/streak/adaptive-target/${recA.id}/present`, {
      method: "POST",
      headers: authedHeaders(sessionB),
    });
    assert.equal(presentB.status, 404);

    const decideB = await fetch(`${baseUrl}/api/streak/adaptive-target/${recA.id}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionB),
      body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
    });
    assert.equal(decideB.status, 404);

    const histB = await fetch(`${baseUrl}/api/streak/adaptive-target/history?includeShadow=true`, {
      headers: { Cookie: sessionB.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
    });
    const histBJson = await histB.json();
    assert.equal(histBJson.recommendations.length, 0);
    assert.equal(histBJson.shadowRecommendations.length, 0);

    // User A's record stays untouched
    const recStillOpen = await adaptiveRecommendationRepository.findByIdForUser(userA.id, recA.id);
    assert.equal(recStillOpen.status, "generated");
  });

  it("enforces expiration, manual-override superseding, user opt-out, and repeated dismissal backoff", async () => {
    const todayStr = getProductDate(new Date(), "UTC");
    await seedConsistentHistory(userA.id, todayStr, { days: 6, focusMinutes: 40, target: 25 });
    const sessionA = await loginAs("alice_adapt@example.com");

    // 1. Expiration check
    const created = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    const rec1 = (await created.json()).recommendationRecord;

    // Force expiresAt into the past directly in DB to simulate missed window
    await testDb
      .update(schema.adaptiveRecommendations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.adaptiveRecommendations.id, rec1.id));

    const decideExpired = await fetch(`${baseUrl}/api/streak/adaptive-target/${rec1.id}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
    });
    assert.equal(decideExpired.status, 409);
    assert.equal((await decideExpired.json()).code, "RECOMMENDATION_EXPIRED");
    const recAfterExp = await adaptiveRecommendationRepository.findByIdForUser(userA.id, rec1.id);
    assert.equal(recAfterExp.status, "expired");

    // 2. New recommendation -> Manual setting update supersedes open recommendation
    const created2 = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    const rec2 = (await created2.json()).recommendationRecord;
    assert.equal(rec2.status, "generated");

    const manualRes = await fetch(`${baseUrl}/api/streak/target-settings`, {
      method: "PUT",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ dailyTargetMinutes: 45, minTargetMinutes: 20, maxTargetMinutes: 90 }),
    });
    assert.equal(manualRes.status, 200);
    const rec2Sup = await adaptiveRecommendationRepository.findByIdForUser(userA.id, rec2.id);
    assert.equal(rec2Sup.status, "superseded");
    assert.equal(rec2Sup.decisionSource, "manual_setting_override");

    // 3. User opt-out disables recommendations immediately without touching manual target
    const optOutRes = await fetch(`${baseUrl}/api/streak/target-settings`, {
      method: "PUT",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ adaptiveTargetEnabled: false }),
    });
    assert.equal(optOutRes.status, 200);
    const optOutSum = await (
      await fetch(`${baseUrl}/api/streak/summary`, {
        headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      })
    ).json();
    assert.equal(optOutSum.adaptiveTargetEnabled, false);
    assert.equal(optOutSum.adaptiveTarget.status, "disabled");
    assert.equal(optOutSum.dailyTargetMinutes, 45);

    // Re-enable for dismissal cooldown policy check (via service with future synthetic dates)
    await streakService.updateTargetSettings(userA.id, {
      dailyTargetMinutes: 25,
      adaptiveTargetEnabled: true,
    });

    // Clean recs & simulate a dismissal 1 day ago + verify 3-day cooldown activates cleanly
    await testDb.delete(schema.adaptiveRecommendations).where(eq(schema.adaptiveRecommendations.userId, userA.id));
    const yesterdayStr = new Date(new Date(`${todayStr}T00:00:00.000Z`).getTime() - 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);

    await testDb.insert(schema.adaptiveRecommendations).values({
      userId: userA.id,
      productDate: yesterdayStr,
      direction: "increase",
      reasonCode: "increase_consistency",
      previousTargetMinutes: 25,
      proposedTargetMinutes: 30,
      status: "dismissed",
      confidence: "0.86",
      contextSnapshot: {},
      decisionAt: new Date(Date.now() - 20 * 60 * 60 * 1000),
      decisionSource: "user_action",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    const evalCooldown = await streakService.evaluateAdaptiveTarget(userA.id, new Date(), "UTC");
    assert.equal(evalCooldown.status, "cooldown");
    assert.equal(evalCooldown.direction, "none");
    assert.equal(evalCooldown.cooldown.cooldownActive, true);
    assert.equal(evalCooldown.cooldown.cooldownReason, "recent_dismissal_cooldown_3d");

    // Simulate a second dismissal 4 days ago -> >=2 dismissals within 14d activates 7d backoff!
    const fourDaysAgoStr = new Date(new Date(`${todayStr}T00:00:00.000Z`).getTime() - 4 * 24 * 60 * 60 * 1000)
      .toISOString()
      .slice(0, 10);
    await testDb.delete(schema.adaptiveRecommendations).where(eq(schema.adaptiveRecommendations.userId, userA.id));
    await testDb.insert(schema.adaptiveRecommendations).values([
      {
        userId: userA.id,
        productDate: fourDaysAgoStr,
        direction: "increase",
        reasonCode: "increase_consistency",
        previousTargetMinutes: 25,
        proposedTargetMinutes: 30,
        status: "dismissed",
        confidence: "0.86",
        contextSnapshot: {},
        decisionAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
        decisionSource: "user_action",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
      {
        userId: userA.id,
        productDate: new Date(new Date(`${todayStr}T00:00:00.000Z`).getTime() - 5 * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 10),
        direction: "increase",
        reasonCode: "increase_consistency",
        previousTargetMinutes: 25,
        proposedTargetMinutes: 30,
        status: "rejected",
        confidence: "0.86",
        contextSnapshot: {},
        decisionAt: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),
        decisionSource: "user_action",
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    ]);

    const evalRepeated = await streakService.evaluateAdaptiveTarget(userA.id, new Date(), "UTC");
    assert.equal(evalRepeated.status, "cooldown");
    assert.equal(evalRepeated.cooldown.cooldownReason, "repeated_dismissal_backoff_7d");

    // 4. Active Focus session blocks accepting an open recommendation (409) without finalizing it
    await testDb.delete(schema.adaptiveRecommendations).where(eq(schema.adaptiveRecommendations.userId, userA.id));
    const created3 = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    const rec3 = (await created3.json()).recommendationRecord;

    await testDb.insert(schema.sessions).values({
      clientSessionId: `active_${crypto.randomUUID().slice(0, 8)}`,
      userId: userA.id,
      title: "Focus Run",
      status: "active",
      plannedDurationSeconds: 1500,
    });
    const activeBlocked = await fetch(`${baseUrl}/api/streak/adaptive-target/${rec3.id}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
    });
    assert.equal(activeBlocked.status, 409);
    assert.equal((await activeBlocked.json()).code, "ACTIVE_SESSION_CONFLICT");
    const stillOpen = await adaptiveRecommendationRepository.findByIdForUser(userA.id, rec3.id);
    assert.equal(stillOpen.status, "generated");
  });

  it("rolls back all tables atomically on mid-transaction failure during acceptance", async () => {
    const todayStr = getProductDate(new Date(), "UTC");
    await seedConsistentHistory(userA.id, todayStr, { days: 6, focusMinutes: 40, target: 25 });
    const sessionA = await loginAs("alice_adapt@example.com");

    const createRes = await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    const rec = (await createRes.json()).recommendationRecord;
    await fetch(`${baseUrl}/api/streak/adaptive-target/${rec.id}/present`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });

    await assert.rejects(
      () =>
        adaptiveRecommendationRepository.resolveDecisionTransactional({
          userId: userA.id,
          recId: rec.id,
          decision: "accepted",
          requestedTargetMinutes: 30,
          productDate: todayStr,
          onBeforeCommit: async () => {
            throw new Error("SIMULATED_TX_FAILURE_BEFORE_COMMIT");
          },
        }),
      /SIMULATED_TX_FAILURE_BEFORE_COMMIT/
    );

    const recAfter = await adaptiveRecommendationRepository.findByIdForUser(userA.id, rec.id);
    assert.equal(recAfter.status, "presented");
    assert.equal(recAfter.appliedTargetMinutes, null);

    const streakAfter = await streakRepository.findByUserId(userA.id);
    assert.equal(streakAfter.dailyTargetMinutes, 25);

    const todayStatAfter = await dailyStatsRepository.findByUserAndDate(userA.id, todayStr);
    assert.equal(todayStatAfter, null);
  });

  it("enforces manual setting precedence sequentially and under concurrent lock races without deadlocks", async () => {
    const todayStr = getProductDate(new Date(), "UTC");
    await seedConsistentHistory(userA.id, todayStr, { days: 6, focusMinutes: 40, target: 25 });
    const sessionA = await loginAs("alice_adapt@example.com");

    // 1. Sequential: Generate rec -> Manual edit -> Attempt to accept stale rec -> 409; manual wins
    const rec1 = (
      await (
        await fetch(`${baseUrl}/api/streak/adaptive-target`, {
          method: "POST",
          headers: authedHeaders(sessionA),
        })
      ).json()
    ).recommendationRecord;

    const manRes = await fetch(`${baseUrl}/api/streak/target-settings`, {
      method: "PUT",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ dailyTargetMinutes: 55 }),
    });
    assert.equal(manRes.status, 200);

    const staleAccept = await fetch(`${baseUrl}/api/streak/adaptive-target/${rec1.id}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
    });
    assert.equal(staleAccept.status, 409);
    assert.equal((await staleAccept.json()).code, "RECOMMENDATION_CONFLICT");

    const streakSeq = await streakRepository.findByUserId(userA.id);
    assert.equal(streakSeq.dailyTargetMinutes, 55);

    // 2. Concurrent multi-operation stress: accept + manual override + disable + generate in parallel
    await testDb.delete(schema.adaptiveRecommendations).where(eq(schema.adaptiveRecommendations.userId, userA.id));
    await streakService.updateTargetSettings(userA.id, { dailyTargetMinutes: 25, adaptiveTargetEnabled: true });

    const rec2 = (
      await (
        await fetch(`${baseUrl}/api/streak/adaptive-target`, {
          method: "POST",
          headers: authedHeaders(sessionA),
        })
      ).json()
    ).recommendationRecord;

    const [rAccept, rManual, rDisable, rGen] = await Promise.all([
      fetch(`${baseUrl}/api/streak/adaptive-target/${rec2.id}/decision`, {
        method: "POST",
        headers: authedHeaders(sessionA),
        body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
      }),
      fetch(`${baseUrl}/api/streak/target-settings`, {
        method: "PUT",
        headers: authedHeaders(sessionA),
        body: JSON.stringify({ dailyTargetMinutes: 65 }),
      }),
      fetch(`${baseUrl}/api/streak/target-settings`, {
        method: "PUT",
        headers: authedHeaders(sessionA),
        body: JSON.stringify({ adaptiveTargetEnabled: false }),
      }),
      fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      }),
    ]);

    // Zero 500s / zero SQL deadlocks (40P01)
    for (const r of [rAccept, rManual, rDisable, rGen]) {
      assert.ok(r.status < 500, `Unexpected 5xx status ${r.status}`);
    }
    assert.equal(rManual.status, 200);
    assert.equal(rDisable.status, 200);

    // Because manual target write happens either before accept (making rec superseded->409)
    // or after accept (overwriting 30->65), if accept preceded manual, final target is 65;
    // in ALL cases no open rec survives opt-out and no deadlock occurred.
    const openAfter = await adaptiveRecommendationRepository.findOpenForUser(userA.id);
    assert.equal(openAfter, null);
    const finalStreak = await streakRepository.findByUserId(userA.id);
    assert.equal(finalStreak.adaptiveTargetEnabled, false);

    // Deterministic 2-way race check across 5 iterations: manual(65) ALWAYS overrides or blocks accept(30)
    for (let iter = 0; iter < 5; iter++) {
      await testDb.delete(schema.adaptiveRecommendations).where(eq(schema.adaptiveRecommendations.userId, userA.id));
      await streakService.updateTargetSettings(userA.id, { dailyTargetMinutes: 25, adaptiveTargetEnabled: true });
      const rFresh = (
        await (
          await fetch(`${baseUrl}/api/streak/adaptive-target`, {
            method: "POST",
            headers: authedHeaders(sessionA),
          })
        ).json()
      ).recommendationRecord;

      const resManual = fetch(`${baseUrl}/api/streak/target-settings`, {
        method: "PUT",
        headers: authedHeaders(sessionA),
        body: JSON.stringify({ dailyTargetMinutes: 65 }),
      });
      const resAcc = fetch(`${baseUrl}/api/streak/adaptive-target/${rFresh.id}/decision`, {
        method: "POST",
        headers: authedHeaders(sessionA),
        body: JSON.stringify({ decision: "accepted", targetMinutes: 30 }),
      });
      const [mOut, aOut] = await Promise.all([resManual, resAcc]);
      assert.equal(mOut.status, 200);
      assert.ok([200, 409].includes(aOut.status));
      if (aOut.status === 200) {
        // Accept ran strictly BEFORE manual -> manual overwrote to 65
        assert.equal((await streakRepository.findByUserId(userA.id)).dailyTargetMinutes, 65);
      } else {
        // Manual ran strictly BEFORE accept -> rec superseded (409) & stays 65
        assert.equal((await streakRepository.findByUserId(userA.id)).dailyTargetMinutes, 65);
      }
    }
  });

  it("verifies legacy apply endpoint delegates through lifecycle, rejects bypassed states, tests rejected transition, and isolates shadow rows", async () => {
    const todayStr = getProductDate(new Date(), "UTC");
    await seedConsistentHistory(userA.id, todayStr, { days: 6, focusMinutes: 40, target: 25 });
    const sessionA = await loginAs("alice_adapt@example.com");

    // 1. Legacy apply on eligible day creates & accepts canonical recommendation atomically
    const legacyOk = await fetch(`${baseUrl}/api/streak/adaptive-target/apply`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({}),
    });
    assert.equal(legacyOk.status, 200);
    const legacyJson = await legacyOk.json();
    assert.equal(legacyJson.dailyTargetMinutes, 30);
    assert.equal(legacyJson.recommendationRecord.status, "accepted");
    assert.equal(legacyJson.recommendationRecord.appliedTargetMinutes, 30);

    // Calling legacy apply again same day refuses (no bypass of settled state!)
    const legacyDup = await fetch(`${baseUrl}/api/streak/adaptive-target/apply`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ targetMinutes: 35 }),
    });
    assert.equal(legacyDup.status, 409);
    assert.equal((await legacyDup.json()).code, "RECOMMENDATION_ALREADY_RESOLVED");
    assert.equal((await streakRepository.findByUserId(userA.id)).dailyTargetMinutes, 30);

    // 2. Rejected transition from presented state + terminal immutability + shadow uniqueness collapse
    await testDb.delete(schema.adaptiveShadowRecommendations).where(eq(schema.adaptiveShadowRecommendations.userId, userA.id));
    await testDb.delete(schema.adaptiveRecommendations).where(eq(schema.adaptiveRecommendations.userId, userA.id));
    await streakService.updateTargetSettings(userA.id, { dailyTargetMinutes: 25, adaptiveTargetEnabled: true });

    const created = (
      await (
        await fetch(`${baseUrl}/api/streak/adaptive-target`, {
          method: "POST",
          headers: authedHeaders(sessionA),
        })
      ).json()
    ).recommendationRecord;
    await fetch(`${baseUrl}/api/streak/adaptive-target/${created.id}/present`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });

    // Reject recommendation explicitly
    const rejRes = await fetch(`${baseUrl}/api/streak/adaptive-target/${created.id}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ decision: "rejected" }),
    });
    assert.equal(rejRes.status, 200);
    assert.equal((await rejRes.json()).recommendationRecord.status, "rejected");

    // Attempt to reopen via present or switch to accepted -> present stays alreadyResolved, decision throws 409
    const presAfterRej = await (
      await fetch(`${baseUrl}/api/streak/adaptive-target/${created.id}/present`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      })
    ).json();
    assert.equal(presAfterRej.alreadyResolved, true);
    assert.equal(presAfterRej.recommendationRecord.status, "rejected");

    const accAfterRej = await fetch(`${baseUrl}/api/streak/adaptive-target/${created.id}/decision`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ decision: "accepted" }),
    });
    assert.equal(accAfterRej.status, 409);

    // Second same-day shadow ensure leaves identical unique count = 2 (collapsed cleanly on user+date+algo+version)
    await fetch(`${baseUrl}/api/streak/adaptive-target`, {
      method: "POST",
      headers: authedHeaders(sessionA),
    });
    const shadowsSameDay = await adaptiveRecommendationRepository.listShadowsForUser(userA.id);
    assert.equal(shadowsSameDay.length, 2);
    assert.deepEqual(shadowsSameDay[0].contextSnapshot, shadowsSameDay[1].contextSnapshot);

    // Opt-out blocks legacy apply AND stops generating new shadow or visible recs while preserving history
    await fetch(`${baseUrl}/api/streak/target-settings`, {
      method: "PUT",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({ adaptiveTargetEnabled: false }),
    });
    const legacyDisabled = await fetch(`${baseUrl}/api/streak/adaptive-target/apply`, {
      method: "POST",
      headers: authedHeaders(sessionA),
      body: JSON.stringify({}),
    });
    assert.equal(legacyDisabled.status, 409);
    assert.equal((await legacyDisabled.json()).code, "ADAPTIVE_TARGET_DISABLED");

    const histPreserved = await (
      await fetch(`${baseUrl}/api/streak/adaptive-target/history?includeShadow=true`, {
        headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      })
    ).json();
    assert.ok(histPreserved.recommendations.length >= 1);
    assert.equal(histPreserved.metrics.directMeasurements.adaptiveOptInEnabled, false);
  });

  it("decouples shadow evaluation across stable, cooldown, insufficient history, repeated/concurrent, cross-day, timezone, and disabled states", async () => {
    const todayUtc = getProductDate(new Date(), "UTC");
    const sessionA = await loginAs("alice_adapt@example.com");

    // 1. Insufficient behavioral history (< 5 active days): no recommendation, no shadow rows, not shadow-eligible
    await seedConsistentHistory(userA.id, todayUtc, { days: 4, focusMinutes: 25, target: 25 });
    const insufSum = await (
      await fetch(`${baseUrl}/api/streak/summary`, {
        headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      })
    ).json();
    assert.equal(insufSum.adaptiveTarget.status, "insufficient_data");
    assert.equal(insufSum.adaptiveTarget.shadowEligibleToday, false);
    assert.equal(insufSum.adaptiveTarget.shadowEvaluatedToday, false);

    const insufEnsure = await (
      await fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      })
    ).json();
    assert.equal(insufEnsure.created, false);
    assert.equal(insufEnsure.recommendationRecord, null);
    assert.equal(insufEnsure.shadowCount, 0);
    assert.equal((await adaptiveRecommendationRepository.listShadowsForUser(userA.id)).length, 0);

    // 2. Stable day (>= 5 active days, mixed outcomes so baseline holds): records shadows with ZERO user-facing rec
    await testDb.delete(schema.dailyStats).where(eq(schema.dailyStats.userId, userA.id));
    await testDb.delete(schema.streaks).where(eq(schema.streaks.userId, userA.id));
    const baseUtc = new Date(`${todayUtc}T00:00:00.000Z`);
    await streakRepository.createForUser(userA.id, {
      dailyTargetMinutes: 25,
      minTargetMinutes: 20,
      maxTargetMinutes: 90,
      adaptiveTargetEnabled: true,
    });
    for (let i = 1; i <= 6; i++) {
      const d = new Date(baseUtc.getTime() - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      await dailyStatsRepository.upsert(userA.id, d, {
        focusMinutes: i === 1 ? 22 : 28,
        sessionCount: 1,
        totalPlanned: 1,
        effectivePlanned: 1,
        tasksCompleted: 1,
        dailyTargetMinutes: 25,
        completionRate: 1.0,
        state: "green",
        resultType: "success",
        usedFreeze: 0,
      });
    }

    const stableSumBefore = await (
      await fetch(`${baseUrl}/api/streak/summary`, {
        headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      })
    ).json();
    assert.equal(stableSumBefore.adaptiveTarget.status, "stable");
    assert.equal(stableSumBefore.adaptiveTarget.shadowEligibleToday, true);
    assert.equal(stableSumBefore.adaptiveTarget.shadowEvaluatedToday, false);

    // Concurrent evaluation attempts on a stable day: strictly 1 set of shadows, 0 user-facing recs
    const [st1, st2] = await Promise.all([
      fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      }),
      fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      }),
    ]);
    assert.equal(st1.status, 200);
    assert.equal(st2.status, 200);
    const st1Json = await st1.json();
    const st2Json = await st2.json();
    assert.equal(st1Json.created, false);
    assert.equal(st2Json.created, false);
    assert.equal(st1Json.recommendationRecord, null);
    assert.equal(st1Json.recommendation.status, "stable");
    assert.equal(st1Json.recommendation.shadowEvaluatedToday, true);
    assert.equal(st2Json.recommendation.shadowEvaluatedToday, true);
    assert.deepEqual([st1Json.shadowCount, st2Json.shadowCount].sort((a, b) => a - b), [0, 2]);
    assert.equal((await adaptiveRecommendationRepository.listRecentForUser(userA.id)).length, 0);

    const stableShadows = await adaptiveRecommendationRepository.listShadowsForUser(userA.id);
    assert.equal(stableShadows.length, 2);
    assert.equal(stableShadows[0].baselineRecommendationId, null);

    // Repeated request & summary on same product day -> shadowEvaluatedToday=true, shadowCount=0
    const stableSumAfter = await (
      await fetch(`${baseUrl}/api/streak/summary`, {
        headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      })
    ).json();
    assert.equal(stableSumAfter.adaptiveTarget.shadowEvaluatedToday, true);

    const stableRepeat = await (
      await fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      })
    ).json();
    assert.equal(stableRepeat.shadowCount, 0);
    assert.equal((await adaptiveRecommendationRepository.listShadowsForUser(userA.id)).length, 2);

    // 3. Cooldown day: baseline suppressed by recent dismissal, yet shadow evaluation records cleanly
    await testDb.delete(schema.adaptiveShadowRecommendations).where(eq(schema.adaptiveShadowRecommendations.userId, userA.id));
    await testDb.delete(schema.adaptiveRecommendations).where(eq(schema.adaptiveRecommendations.userId, userA.id));
    await testDb.delete(schema.dailyStats).where(eq(schema.dailyStats.userId, userA.id));
    await testDb.delete(schema.streaks).where(eq(schema.streaks.userId, userA.id));
    await seedConsistentHistory(userA.id, todayUtc, { days: 6, focusMinutes: 40, target: 25 });

    const yesterdayUtc = new Date(baseUtc.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await testDb.insert(schema.adaptiveRecommendations).values({
      userId: userA.id,
      productDate: yesterdayUtc,
      direction: "increase",
      reasonCode: "increase_consistency",
      previousTargetMinutes: 25,
      proposedTargetMinutes: 30,
      status: "dismissed",
      confidence: "0.86",
      contextSnapshot: {},
      decisionAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
      decisionSource: "user_action",
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    const cooldownSum = await (
      await fetch(`${baseUrl}/api/streak/summary`, {
        headers: { Cookie: sessionA.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      })
    ).json();
    assert.equal(cooldownSum.adaptiveTarget.status, "cooldown");
    assert.equal(cooldownSum.adaptiveTarget.shadowEligibleToday, true);
    assert.equal(cooldownSum.adaptiveTarget.shadowEvaluatedToday, false);

    const cooldownEnsure = await (
      await fetch(`${baseUrl}/api/streak/adaptive-target`, {
        method: "POST",
        headers: authedHeaders(sessionA),
      })
    ).json();
    assert.equal(cooldownEnsure.created, false);
    assert.equal(cooldownEnsure.recommendationRecord, null);
    assert.equal(cooldownEnsure.shadowCount, 2);
    assert.equal(cooldownEnsure.recommendation.status, "cooldown");
    assert.equal(cooldownEnsure.recommendation.shadowEvaluatedToday, true);

    // 4. Different product days & different user timezones
    const nextDayInstant = new Date(baseUtc.getTime() + 25 * 60 * 60 * 1000);
    await dailyStatsRepository.upsert(userA.id, todayUtc, {
      focusMinutes: 25,
      sessionCount: 1,
      totalPlanned: 1,
      effectivePlanned: 1,
      tasksCompleted: 1,
      dailyTargetMinutes: 25,
      completionRate: 1.0,
      state: "green",
      resultType: "success",
      usedFreeze: 0,
    });
    const nextDayRes = await streakService.ensureAdaptiveRecommendation(userA.id, nextDayInstant, "UTC");
    assert.equal(nextDayRes.shadowCount, 2);
    assert.equal(nextDayRes.adaptiveTarget.shadowEvaluatedToday, true);

    // Different timezone where instant falls on a distinct product date (e.g. Pacific/Auckland vs America/Los_Angeles)
    const boundaryInstant = new Date("2026-12-20T05:00:00.000Z"); // 2026-12-19 in LA, 2026-12-20 in Auckland
    await testDb.delete(schema.adaptiveShadowRecommendations).where(eq(schema.adaptiveShadowRecommendations.userId, userB.id));
    await testDb.delete(schema.dailyStats).where(eq(schema.dailyStats.userId, userB.id));
    await testDb.delete(schema.streaks).where(eq(schema.streaks.userId, userB.id));
    await seedConsistentHistory(userB.id, "2026-12-19", { days: 6, focusMinutes: 25, target: 25 });

    const laRes = await streakService.ensureAdaptiveRecommendation(userB.id, boundaryInstant, "America/Los_Angeles");
    assert.equal(laRes.shadowCount, 2);
    const aklRes = await streakService.ensureAdaptiveRecommendation(userB.id, boundaryInstant, "Pacific/Auckland");
    // Auckland is on 2026-12-20 (different product date) and has 5 active days in [Dec 6..Dec 19]
    assert.equal(aklRes.shadowCount, 2);
    const tzShadows = await adaptiveRecommendationRepository.listShadowsForUser(userB.id);
    assert.deepEqual(
      Array.from(new Set(tzShadows.map((s) => s.productDate))).sort(),
      ["2026-12-19", "2026-12-20"]
    );

    // 5. Disabled adaptive recommendations: blocks both production & shadow creation
    await streakService.updateTargetSettings(userB.id, { adaptiveTargetEnabled: false });
    const disabledRes = await streakService.ensureAdaptiveRecommendation(
      userB.id,
      new Date("2026-12-21T12:00:00.000Z"),
      "UTC"
    );
    assert.equal(disabledRes.created, false);
    assert.equal(disabledRes.shadowCount, 0);
    assert.equal(disabledRes.adaptiveTarget.status, "disabled");
    assert.equal(disabledRes.adaptiveTarget.shadowEligibleToday, false);
    assert.equal(disabledRes.adaptiveTarget.shadowEvaluatedToday, false);
  });
});
