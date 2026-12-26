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

const scratchDbName = `app_m1t2_test_${Date.now()}`;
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

const TEST_PREFIX = `test_m1t2_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const sessionService = (await import("../services/sessionService.js")).default;
const { getProductDate, productDateToStart, productDateToEnd } = await import("../utils/dateUtils.js");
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

describe("Milestone 1 Task 2 — Timezone-Correct Today Session Insights & Focus Segments", () => {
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
    title = "Focus Run",
    startedAt,
    endedAt = null,
    createdAt = null,
    durationSeconds = 1500,
    segments = [],
    distractions = "",
  }) {
    const [sess] = await testDb
      .insert(schema.sessions)
      .values({
        clientSessionId: `sess_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        title,
        sessionType: "quick",
        status: endedAt ? "completed" : "active",
        completionType: endedAt ? "completed" : null,
        startedAt,
        endedAt,
        plannedDurationSeconds: 1500,
        durationSeconds,
        createdAt: createdAt || startedAt,
        updatedAt: endedAt || startedAt,
      })
      .returning();

    if (segments.length > 0) {
      await testDb.insert(schema.sessionSegments).values(
        segments.map((seg, idx) => ({
          sessionId: sess.id,
          segmentIndex: idx,
          type: seg.type,
          durationSeconds: seg.durationSeconds ?? (seg.type === "break" ? 300 : 1500),
          totalDurationSeconds: seg.totalDurationSeconds ?? (seg.type === "break" ? 300 : 1500),
          startedAt,
          completedAt: endedAt,
        }))
      );
    }

    if (distractions) {
      await testDb.insert(schema.sessionFeedback).values({
        sessionId: sess.id,
        moodRating: 4,
        focusRating: 4,
        distractionsNotes: distractions,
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
      username: "utc_user",
      email: "utc_user@example.com",
      password: "StrongPassword1!",
      fullName: "UTC User",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "UTC",
    });
    istUser = await userRepository.create({
      username: "ist_user",
      email: "ist_user@example.com",
      password: "StrongPassword1!",
      fullName: "IST User",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "Asia/Kolkata",
    });
    laUser = await userRepository.create({
      username: "la_user",
      email: "la_user@example.com",
      password: "StrongPassword1!",
      fullName: "LA User",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
      timezone: "America/Los_Angeles",
    });
  });

  it("handles empty daily session history cleanly", async () => {
    const empty = await sessionService.getTodaysInsights(utcUser.id, {
      timezone: "UTC",
      asOfDate: new Date("2026-12-16T12:00:00.000Z"),
    });
    assert.deepEqual(empty, {
      sessions: 0,
      focus_blocks: 0,
      longest_focus: 0,
      distractions: [],
    });

    const sessionUtc = await loginAs("utc_user@example.com");
    const httpRes = await fetch(`${baseUrl}/api/session/today`, {
      headers: { Cookie: sessionUtc.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
    });
    assert.equal(httpRes.status, 200);
    const body = await httpRes.json();
    assert.deepEqual(body, {
      insights: {
        sessions: 0,
        focus_blocks: 0,
        longest_focus: 0,
        distractions: [],
      },
    });
  });

  it("counts only focus segments (excluding break segments, supporting multi-focus and no-focus sessions)", async () => {
    const asOf = new Date("2026-12-16T12:00:00.000Z");

    // 1. Focus segment followed by break segment -> 1 focus block (not 2)
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T08:00:00.000Z"),
      endedAt: new Date("2026-12-16T08:30:00.000Z"),
      durationSeconds: 1500,
      segments: [{ type: "focus" }, { type: "break" }],
      distractions: "  Slack notifications ",
    });

    // 2. Multiple focus segments + breaks in a single session -> 3 focus blocks
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T10:00:00.000Z"),
      endedAt: new Date("2026-12-16T11:25:00.000Z"),
      durationSeconds: 4500,
      segments: [
        { type: "focus" },
        { type: "break" },
        { type: "focus" },
        { type: "break" },
        { type: "focus" },
      ],
      distractions: "   ",
    });

    // 3. Session with no focus segments (break-only) -> 0 focus blocks added
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T11:30:00.000Z"),
      endedAt: new Date("2026-12-16T11:35:00.000Z"),
      durationSeconds: 0,
      segments: [{ type: "break" }],
    });

    const insights = await sessionService.getTodaysInsights(utcUser.id, {
      timezone: "UTC",
      asOfDate: asOf,
    });

    assert.deepEqual(insights, {
      sessions: 3,
      focus_blocks: 4, // 1 + 3 + 0
      longest_focus: 4500,
      distractions: ["Slack notifications"],
    });
  });

  it("attributes sessions accurately across UTC, Asia/Kolkata, and America/Los_Angeles boundaries", async () => {
    // Same UTC instant: 2026-12-16T02:00:00.000Z
    // - UTC:                 2026-12-16 (02:00 UTC)
    // - Asia/Kolkata:        2026-12-16 (07:30 IST; day starts 2026-12-15T18:30:00.000Z)
    // - America/Los_Angeles: 2026-12-15 (18:00 PST; day is 2026-12-15T08:00:00Z .. 2026-12-16T07:59:59.999Z)
    const instant = new Date("2026-12-16T02:00:00.000Z");

    // UTC user: session on 2026-12-15T23:59:59.999Z belongs to Dec 15; 2026-12-16T00:00:00.000Z belongs to Dec 16
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-15T23:59:59.999Z"),
      endedAt: new Date("2026-12-16T00:20:00.000Z"),
      durationSeconds: 1200,
      segments: [{ type: "focus" }],
    });
    await seedSession({
      userId: utcUser.id,
      startedAt: new Date("2026-12-16T00:00:00.000Z"),
      endedAt: new Date("2026-12-16T00:30:00.000Z"),
      durationSeconds: 1800,
      segments: [{ type: "focus" }, { type: "break" }],
    });
    const utcInsights = await sessionService.getTodaysInsights(utcUser.id, {
      timezone: "UTC",
      asOfDate: instant,
    });
    assert.deepEqual(utcInsights, {
      sessions: 1,
      focus_blocks: 1,
      longest_focus: 1800,
      distractions: [],
    });

    // Asia/Kolkata user:
    // - 2026-12-15T18:29:59.999Z = 2026-12-15 23:59:59.999 IST (yesterday!)
    // - 2026-12-15T18:30:00.000Z = 2026-12-16 00:00:00.000 IST (today!)
    // - 2026-12-16T01:00:00.000Z = 2026-12-16 06:30:00.000 IST (today!)
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-15T18:29:59.999Z"),
      endedAt: new Date("2026-12-15T18:50:00.000Z"),
      durationSeconds: 3000,
      segments: [{ type: "focus" }, { type: "focus" }],
    });
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-15T18:30:00.000Z"),
      endedAt: new Date("2026-12-15T18:55:00.000Z"),
      durationSeconds: 1500,
      segments: [{ type: "focus" }, { type: "break" }],
    });
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-16T01:00:00.000Z"),
      endedAt: new Date("2026-12-16T01:35:00.000Z"),
      durationSeconds: 2100,
      segments: [{ type: "focus" }, { type: "focus" }],
    });
    const istInsights = await sessionService.getTodaysInsights(istUser.id, {
      timezone: "Asia/Kolkata",
      asOfDate: instant,
    });
    assert.deepEqual(istInsights, {
      sessions: 2,
      focus_blocks: 3, // 1 + 2 (yesterday's 23:59:59.999 IST excluded)
      longest_focus: 2100,
      distractions: [],
    });

    // America/Los_Angeles user at 2026-12-16T02:00:00.000Z (local date = 2026-12-15):
    // - 2026-12-15T07:59:59.999Z = 2026-12-14 23:59:59.999 PST (yesterday!)
    // - 2026-12-15T08:00:00.000Z = 2026-12-15 00:00:00.000 PST (today!)
    // - 2026-12-16T01:30:00.000Z = 2026-12-15 17:30:00.000 PST (today, even though UTC is Dec 16!)
    await seedSession({
      userId: laUser.id,
      startedAt: new Date("2026-12-15T07:59:59.999Z"),
      endedAt: new Date("2026-12-15T08:25:00.000Z"),
      durationSeconds: 9999,
      segments: [{ type: "focus" }],
    });
    await seedSession({
      userId: laUser.id,
      startedAt: new Date("2026-12-15T08:00:00.000Z"),
      endedAt: new Date("2026-12-15T08:25:00.000Z"),
      durationSeconds: 1500,
      segments: [{ type: "focus" }],
    });
    await seedSession({
      userId: laUser.id,
      startedAt: new Date("2026-12-16T01:30:00.000Z"),
      endedAt: new Date("2026-12-16T01:55:00.000Z"),
      durationSeconds: 1500,
      segments: [{ type: "focus" }, { type: "break" }],
    });
    const laInsights = await sessionService.getTodaysInsights(laUser.id, {
      timezone: "America/Los_Angeles",
      asOfDate: instant,
    });
    assert.deepEqual(laInsights, {
      sessions: 2,
      focus_blocks: 2,
      longest_focus: 1500,
      distractions: [],
    });
  });

  it("handles sessions starting close to local midnight and spanning midnight without double counting", async () => {
    // Asia/Kolkata:
    // Local 2026-12-15 23:55:00 IST = 2026-12-15T18:25:00.000Z
    // Local 2026-12-16 00:25:00 IST = 2026-12-15T18:55:00.000Z
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-15T18:25:00.000Z"),
      endedAt: new Date("2026-12-15T18:55:00.000Z"),
      createdAt: new Date("2026-12-15T18:25:00.000Z"),
      durationSeconds: 1800,
      segments: [{ type: "focus" }, { type: "break" }],
    });

    // Session starting 10 seconds before local midnight on 2026-12-15 (23:59:50 IST = 18:29:50Z)
    await seedSession({
      userId: istUser.id,
      startedAt: new Date("2026-12-15T18:29:50.000Z"),
      endedAt: new Date("2026-12-15T18:45:00.000Z"),
      createdAt: new Date("2026-12-15T18:29:50.000Z"),
      durationSeconds: 900,
      segments: [{ type: "focus" }],
    });

    // Evaluated on 2026-12-15 (23:59:55 IST = 18:29:55Z): both sessions belong to Dec 15
    const dec15Insights = await sessionService.getTodaysInsights(istUser.id, {
      timezone: "Asia/Kolkata",
      asOfDate: new Date("2026-12-15T18:29:55.000Z"),
    });
    assert.deepEqual(dec15Insights, {
      sessions: 2,
      focus_blocks: 2,
      longest_focus: 1800,
      distractions: [],
    });

    // Evaluated on 2026-12-16 (00:30:00 IST = 19:00:00Z): neither midnight-spanning Dec 15 session leaks into Dec 16
    const dec16Insights = await sessionService.getTodaysInsights(istUser.id, {
      timezone: "Asia/Kolkata",
      asOfDate: new Date("2026-12-15T19:00:00.000Z"),
    });
    assert.deepEqual(dec16Insights, {
      sessions: 0,
      focus_blocks: 0,
      longest_focus: 0,
      distractions: [],
    });
  });

  it("propagates req.timezone through GET /api/session/today without duplicate user timezone DB queries", async () => {
    const now = new Date();
    const istToday = getProductDate(now, "Asia/Kolkata");
    const istStart = productDateToStart(istToday, "Asia/Kolkata");
    const istEnd = productDateToEnd(istToday, "Asia/Kolkata");

    // Seed a session right at the start of today in Asia/Kolkata (which may be prior UTC calendar day)
    // and one right before end of today in Asia/Kolkata.
    await seedSession({
      userId: istUser.id,
      startedAt: new Date(istStart.getTime() + 1000),
      endedAt: new Date(istStart.getTime() + 1501000),
      durationSeconds: 1500,
      segments: [{ type: "focus" }, { type: "break" }],
      distractions: "Phone",
    });
    await seedSession({
      userId: istUser.id,
      startedAt: new Date(istEnd.getTime() - 1000),
      endedAt: new Date(istEnd.getTime() + 60000),
      durationSeconds: 1200,
      segments: [{ type: "focus" }, { type: "focus" }, { type: "break" }],
    });

    const sessionIst = await loginAs("ist_user@example.com");

    // Spy on userRepository.findById calls: auth middleware calls it once per request,
    // SessionService.getTodaysInsights must NOT call it a second time when req.timezone is provided.
    const origFindById = userRepository.findById.bind(userRepository);
    let userLookupCount = 0;
    userRepository.findById = async (...args) => {
      userLookupCount += 1;
      return origFindById(...args);
    };

    try {
      const res = await fetch(`${baseUrl}/api/session/today`, {
        headers: { Cookie: sessionIst.cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
      });
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, {
        insights: {
          sessions: 2,
          focus_blocks: 3, // 1 + 2 (breaks excluded)
          longest_focus: 1500,
          distractions: ["Phone"],
        },
      });
      assert.equal(userLookupCount, 1, "Auth resolves user once; service must not re-query user timezone");
    } finally {
      userRepository.findById = origFindById;
    }
  });
});
