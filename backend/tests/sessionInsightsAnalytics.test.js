import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "node:http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_m1t3_test_${Date.now()}`;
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

const TEST_PREFIX = `test_m1t3_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const sessionService = (await import("../services/sessionService.js")).default;
const generateInsights = (await import("../utils/generateInsights.js")).default;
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

function assertInsightsShapeConsistency(insights) {
  const expectedTopKeys = [
    "completionRate",
    "dailyComparison",
    "focusMoodData",
    "focusTrends",
    "focusVsBreakData",
    "kpis",
    "moodTrend",
    "productivityScore",
    "sessionsByDay",
    "topDistractions",
  ];
  assert.deepEqual(Object.keys(insights).sort(), expectedTopKeys);
  assert.equal(typeof insights.productivityScore, "number");

  const expectedKpiKeys = [
    "avgFocus",
    "avgMood",
    "avgSessionLength",
    "avgSessions",
    "avgTodosCompleted",
    "sessionsCompleted",
    "sessionsStarted",
    "totalFocusTime",
  ];
  assert.deepEqual(Object.keys(insights.kpis).sort(), expectedKpiKeys);
  assert.equal(typeof insights.kpis.totalFocusTime, "number");
  assert.equal(typeof insights.kpis.sessionsStarted, "number");
  assert.equal(typeof insights.kpis.sessionsCompleted, "number");
  assert.equal(typeof insights.kpis.avgSessions, "string");
  assert.equal(typeof insights.kpis.avgMood, "string");
  assert.equal(typeof insights.kpis.avgFocus, "string");
  assert.equal(typeof insights.kpis.avgSessionLength, "number");
  assert.equal(typeof insights.kpis.avgTodosCompleted, "string");

  assert.equal(insights.focusVsBreakData.length, 2);
  assert.equal(insights.focusMoodData.length, 2);
  assert.equal(insights.focusTrends.length, 7);
  assert.equal(insights.dailyComparison.length, 7);
  assert.equal(insights.moodTrend.length, 7);
  assert.equal(insights.sessionsByDay.length, 7);
  assert.equal(insights.completionRate.length, 2);
  assert.ok(Array.isArray(insights.topDistractions));
}

describe("Milestone 1 Task 3 — Analytics Timezone, Completion Semantics & Response Consistency", () => {
  let testPool;
  let testDb;
  let redisClient;
  let server;
  let baseUrl;
  let utcUser;
  let istUser;
  let laUser;

  const origSessionStoreClient = sessionStoreDefault.getClient;
  const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
  const origOtpClient = otpStoreModule.default.getClient;
  const origOtpPrefix = otpStoreModule.default.keyPrefix;

  async function seedSession({
    userId,
    title = "Focus Session",
    startedAt,
    endedAt = null,
    status = "completed",
    completionType = "completed",
    plannedDurationSeconds = 1500,
    durationSeconds = 1500,
    focusSeconds = 1500,
    breakSeconds = 0,
    moodRating = null,
    focusRating = null,
    distractionsNotes = "",
  }) {
    const [sess] = await testDb
      .insert(schema.sessions)
      .values({
        clientSessionId: `sess_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        title,
        sessionType: "quick",
        status,
        completionType,
        startedAt,
        endedAt,
        plannedDurationSeconds,
        durationSeconds,
        createdAt: startedAt,
        updatedAt: endedAt || startedAt,
      })
      .returning();

    const segs = [
      {
        sessionId: sess.id,
        segmentIndex: 0,
        type: "focus",
        durationSeconds: focusSeconds,
        totalDurationSeconds: focusSeconds,
        startedAt,
        completedAt: endedAt,
      },
    ];
    if (breakSeconds > 0) {
      segs.push({
        sessionId: sess.id,
        segmentIndex: 1,
        type: "break",
        durationSeconds: breakSeconds,
        totalDurationSeconds: breakSeconds,
        startedAt,
        completedAt: endedAt,
      });
    }
    await testDb.insert(schema.sessionSegments).values(segs);

    if (moodRating !== null || focusRating !== null || distractionsNotes) {
      await testDb.insert(schema.sessionFeedback).values({
        sessionId: sess.id,
        moodRating,
        focusRating,
        distractionsNotes,
      });
    }

    return sess;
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
    const cookies = parseSetCookieHeader(res.headers.getSetCookie());
    const cookieHeader = Array.from(cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
    return { cookieHeader };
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
    await testDb.delete(schema.sessionFeedback);
    await testDb.delete(schema.sessionSegments);
    await testDb.delete(schema.sessions);
    await testDb.delete(schema.authSessions);
    await testDb.delete(schema.users);

    utcUser = await userRepository.create({
      username: "ins_utc",
      email: "ins_utc@example.com",
      password: "StrongPassword1!",
      fullName: "UTC Analytics",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "UTC",
    });
    istUser = await userRepository.create({
      username: "ins_ist",
      email: "ins_ist@example.com",
      password: "StrongPassword1!",
      fullName: "IST Analytics",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "Asia/Kolkata",
    });
    laUser = await userRepository.create({
      username: "ins_la",
      email: "ins_la@example.com",
      password: "StrongPassword1!",
      fullName: "LA Analytics",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "America/Los_Angeles",
    });
  });

  it("returns consistent schema for empty session history via service and HTTP", async () => {
    const emptyRes = await sessionService.getInsights(utcUser.id, {
      timezone: "UTC",
      asOfDate: new Date("2026-12-16T12:00:00.000Z"),
    });
    assertInsightsShapeConsistency(emptyRes.insights);
    assert.equal(emptyRes.insights.productivityScore, 0);
    assert.equal(emptyRes.insights.kpis.totalFocusTime, 0);
    assert.equal(emptyRes.insights.kpis.sessionsCompleted, 0);
    assert.equal(emptyRes.insights.kpis.sessionsStarted, 0);
    assert.equal(emptyRes.insights.kpis.avgSessions, "0.0");
    assert.equal(emptyRes.recentSessions.length, 0);

    const sessionUtc = await loginAs("ins_utc@example.com");
    const httpRes = await fetch(`${baseUrl}/api/session/insights`, {
      headers: { Cookie: sessionUtc.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
    });
    assert.equal(httpRes.status, 200);
    const httpBody = await httpRes.json();
    assertInsightsShapeConsistency(httpBody.insights);
    assert.equal(httpBody.insights.productivityScore, 0);
    assert.deepEqual(httpBody.recentSessions, []);
  });

  it("uses authoritative completionType semantics (shorter, longer, interrupted/abandoned, skipped, active)", async () => {
    const asOf = new Date("2026-12-16T12:00:00.000Z");

    // 1. Completed shorter than planned (900s < 1500s) -> COMPLETED
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T08:00:00.000Z"),
      endedAt: new Date("2026-12-16T08:15:00.000Z"),
      status: "completed",
      completionType: "completed",
      plannedDurationSeconds: 1500,
      durationSeconds: 900,
      focusSeconds: 900,
      moodRating: 4,
      focusRating: 5,
      distractionsNotes: "Phone",
    });

    // 2. Completed exceeding planned duration (2100s > 1500s, includes 300s break) -> COMPLETED
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T09:00:00.000Z"),
      endedAt: new Date("2026-12-16T09:35:00.000Z"),
      status: "completed",
      completionType: "completed",
      plannedDurationSeconds: 1500,
      durationSeconds: 2100,
      focusSeconds: 1800,
      breakSeconds: 300,
      moodRating: 5,
      focusRating: 4,
    });

    // 3. Interrupted / abandoned even though duration == plannedDuration (1500s == 1500s) -> INCOMPLETE
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T10:00:00.000Z"),
      endedAt: new Date("2026-12-16T10:25:00.000Z"),
      status: "completed",
      completionType: "abandoned",
      plannedDurationSeconds: 1500,
      durationSeconds: 1500,
      focusSeconds: 1500,
    });

    // 4. Skipped session -> INCOMPLETE
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T11:00:00.000Z"),
      endedAt: new Date("2026-12-16T11:01:00.000Z"),
      status: "completed",
      completionType: "skipped",
      plannedDurationSeconds: 1500,
      durationSeconds: 0,
      focusSeconds: 0,
    });

    // 5. Active (not yet ended) session -> NOT completed, NOT counted in sessionsStarted
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T11:30:00.000Z"),
      endedAt: null,
      status: "active",
      completionType: null,
      plannedDurationSeconds: 1500,
      durationSeconds: 300,
      focusSeconds: 300,
    });

    const { insights, recentSessions } = await sessionService.getInsights(utcUser.id, {
      timezone: "UTC",
      asOfDate: asOf,
    });

    assertInsightsShapeConsistency(insights);
    assert.equal(recentSessions.length, 5);
    assert.equal(insights.kpis.sessionsCompleted, 2); // Shorter + Longer completed
    assert.equal(insights.kpis.sessionsStarted, 4);   // 4 terminal sessions (active excluded)
    assert.equal(insights.kpis.avgSessions, "50.0");  // 2 / 4 * 100
    assert.equal(insights.kpis.totalFocusTime, 4500); // 900 + 1800 + 1500 + 0 + 300
    assert.equal(insights.kpis.avgMood, "4.5");
    assert.equal(insights.kpis.avgFocus, "4.5");
    assert.deepEqual(insights.completionRate, [
      { name: "Completed", value: 2 },
      { name: "Incomplete", value: 3 },
    ]);
    assert.deepEqual(insights.topDistractions, [["phone", 1]]);
  });

  it("maps weekday distributions and week boundaries accurately across UTC, Asia/Kolkata, and America/Los_Angeles", async () => {
    // Reference instant: 2026-12-16T02:00:00.000Z (Wednesday in UTC & IST; Tuesday in LA!)
    // - UTC:                 2026-12-16 (Wed). thisWeek = Dec 10..16, lastWeek = Dec 3..9
    // - Asia/Kolkata (+5:30):2026-12-16 (Wed, 07:30 IST). Dec 15 18:30Z = Dec 16 00:00 IST (Wed)
    // - America/LA (-08:00): 2026-12-15 (Tue, 18:00 PST). thisWeek = Dec 9..15, lastWeek = Dec 2..8
    const instant = new Date("2026-12-16T02:00:00.000Z");

    // --- 1. UTC User: Tuesday Dec 15 (thisWeek) vs previous Tuesday Dec 8 (lastWeek) ---
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-15T23:59:59.000Z"), // Tue Dec 15 in UTC
      endedAt: new Date("2026-12-16T00:25:00.000Z"),
      focusSeconds: 1800, // 30m
      moodRating: 5,
      focusRating: 5,
    });
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-08T12:00:00.000Z"), // Tue Dec 8 in UTC (lastWeek: Dec 3..9)
      endedAt: new Date("2026-12-08T12:20:00.000Z"),
      focusSeconds: 1200, // 20m
    });

    const utcRes = await sessionService.getInsights(utcUser.id, {
      timezone: "UTC",
      asOfDate: instant,
    });
    assert.deepEqual(
      utcRes.insights.dailyComparison.find((d) => d.day === "Tue"),
      { day: "Tue", thisWeek: 30, lastWeek: 20 }
    );
    assert.deepEqual(
      utcRes.insights.sessionsByDay.find((d) => d.day === "Tue"),
      { day: "Tue", sessions: 1 }
    );
    assert.deepEqual(
      utcRes.insights.moodTrend.find((d) => d.day === "Tue"),
      { day: "Tue", mood: 5, focus: 5 }
    );

    // --- 2. Asia/Kolkata User: across local midnight (18:29:59Z Tue vs 18:30:00Z Wed) and week boundary (Dec 9 vs Dec 10 IST) ---
    // 2026-12-15T18:29:00.000Z = 2026-12-15 23:59 IST (Tuesday, thisWeek)
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-15T18:29:00.000Z"),
      endedAt: new Date("2026-12-15T18:49:00.000Z"),
      focusSeconds: 1200, // 20m -> Tue thisWeek
      moodRating: 3,
      focusRating: 4,
    });
    // 2026-12-15T18:30:00.000Z = 2026-12-16 00:00 IST (Wednesday, thisWeek)
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-15T18:30:00.000Z"),
      endedAt: new Date("2026-12-15T19:15:00.000Z"),
      focusSeconds: 2700, // 45m -> Wed thisWeek
      moodRating: 5,
      focusRating: 5,
    });
    // Week boundary in IST:
    // 2026-12-09T18:29:00.000Z = 2026-12-09 23:59 IST (Wednesday, lastWeek [Dec 3..9])
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-09T18:29:00.000Z"),
      endedAt: new Date("2026-12-09T18:59:00.000Z"),
      focusSeconds: 1800, // 30m -> Wed lastWeek
    });
    // 2026-12-09T18:30:00.000Z = 2026-12-10 00:00 IST (Thursday, thisWeek [Dec 10..16])
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-09T18:30:00.000Z"),
      endedAt: new Date("2026-12-09T18:55:00.000Z"),
      focusSeconds: 1500, // 25m -> Thu thisWeek
    });

    const istRes = await sessionService.getInsights(istUser.id, {
      timezone: "Asia/Kolkata",
      asOfDate: instant,
    });
    assert.deepEqual(
      istRes.insights.dailyComparison.find((d) => d.day === "Tue"),
      { day: "Tue", thisWeek: 20, lastWeek: 0 }
    );
    assert.deepEqual(
      istRes.insights.dailyComparison.find((d) => d.day === "Wed"),
      { day: "Wed", thisWeek: 45, lastWeek: 30 }
    );
    assert.deepEqual(
      istRes.insights.dailyComparison.find((d) => d.day === "Thu"),
      { day: "Thu", thisWeek: 25, lastWeek: 0 }
    );
    assert.deepEqual(
      istRes.insights.focusTrends.find((d) => d.day === "Wed"),
      { day: "Wed", focusTime: 45 } // Aligned to 7-day thisWeek window (excludes lastWeek 30m)
    );
    assert.deepEqual(
      istRes.insights.moodTrend.find((d) => d.day === "Wed"),
      { day: "Wed", mood: 5, focus: 5 }
    );

    // --- 3. America/Los_Angeles User: at 2026-12-16T02:00:00Z, local day is Tue Dec 15 ---
    // 2026-12-16T01:00:00.000Z = 2026-12-15 17:00 PST (Tuesday thisWeek)
    await seedSession({
      userId: laUser.id,
      startedAt: new Date("2026-12-16T01:00:00.000Z"),
      endedAt: new Date("2026-12-16T01:40:00.000Z"),
      focusSeconds: 2400, // 40m -> Tue thisWeek
      moodRating: 4,
      focusRating: 4,
    });
    // 2026-12-15T07:59:00.000Z = 2026-12-14 23:59 PST (Monday thisWeek)
    await seedSession({
      userId: laUser.id,
      startedAt: new Date("2026-12-15T07:59:00.000Z"),
      endedAt: new Date("2026-12-15T08:19:00.000Z"),
      focusSeconds: 900, // 15m -> Mon thisWeek
    });
    // 2026-12-09T07:59:00.000Z = 2026-12-08 23:59 PST (Tuesday lastWeek [Dec 2..8])
    await seedSession({
      userId: laUser.id,
      startedAt: new Date("2026-12-09T07:59:00.000Z"),
      endedAt: new Date("2026-12-09T08:29:00.000Z"),
      focusSeconds: 1800, // 30m -> Tue lastWeek
    });

    const laRes = await sessionService.getInsights(laUser.id, {
      timezone: "America/Los_Angeles",
      asOfDate: instant,
    });
    assert.deepEqual(
      laRes.insights.dailyComparison.find((d) => d.day === "Mon"),
      { day: "Mon", thisWeek: 15, lastWeek: 0 }
    );
    assert.deepEqual(
      laRes.insights.dailyComparison.find((d) => d.day === "Tue"),
      { day: "Tue", thisWeek: 40, lastWeek: 30 }
    );
    assert.deepEqual(
      laRes.insights.sessionsByDay.find((d) => d.day === "Tue"),
      { day: "Tue", sessions: 1 }
    );
    assert.deepEqual(
      laRes.insights.sessionsByDay.find((d) => d.day === "Wed"),
      { day: "Wed", sessions: 0 }
    );
  });

  it("propagates req.timezone via GET /api/session/insights with zero duplicate user lookups", async () => {
    await seedSession({
      userId: istUser.id,
      startedAt: new Date(),
      endedAt: new Date(),
      durationSeconds: 1500,
      focusSeconds: 1500,
    });

    const sessionIst = await loginAs("ins_ist@example.com");
    const origFindById = userRepository.findById.bind(userRepository);
    let userLookupCount = 0;
    userRepository.findById = async (...args) => {
      userLookupCount += 1;
      return origFindById(...args);
    };

    try {
      const httpRes = await fetch(`${baseUrl}/api/session/insights?limit=10`, {
        headers: { Cookie: sessionIst.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      });
      assert.equal(httpRes.status, 200);
      const body = await httpRes.json();
      assertInsightsShapeConsistency(body.insights);
      assert.equal(body.recentSessions.length, 1);
      assert.equal(body.insights.kpis.sessionsCompleted, 1);
      assert.equal(userLookupCount, 1, "Auth resolves user once; insights service must not re-query user");
    } finally {
      userRepository.findById = origFindById;
    }
  });

  it("produces deterministic results independent of server process TZ environment", async () => {
    const sample = [
      {
        _isDashboardSummary: true,
        id: "s1",
        startedAt: new Date("2026-12-15T18:30:00.000Z"), // 2026-12-16 00:00 IST (Wed), 2026-12-15 10:30 PST (Tue)
        createdAt: new Date("2026-12-15T18:30:00.000Z"),
        endedAt: new Date("2026-12-15T18:55:00.000Z"),
        status: "completed",
        completionType: "completed",
        isDone: true,
        actualFocusDuration: 1500,
        actualBreakDuration: 0,
        feedbackMood: 4,
        feedbackFocus: 5,
        feedbackDistractions: "",
        todosCompleted: 1,
      },
    ];

    const istView = await generateInsights(istUser.id, sample, {
      timezone: "Asia/Kolkata",
      asOfDate: new Date("2026-12-16T02:00:00.000Z"),
    });
    const laView = await generateInsights(laUser.id, sample, {
      timezone: "America/Los_Angeles",
      asOfDate: new Date("2026-12-16T02:00:00.000Z"),
    });

    assert.equal(istView.focusTrends.find((d) => d.day === "Wed").focusTime, 25);
    assert.equal(istView.focusTrends.find((d) => d.day === "Tue").focusTime, 0);
    assert.equal(laView.focusTrends.find((d) => d.day === "Tue").focusTime, 25);
    assert.equal(laView.focusTrends.find((d) => d.day === "Wed").focusTime, 0);
  });
});
