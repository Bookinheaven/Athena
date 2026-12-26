import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import fs from "fs";
import http from "node:http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq, sql } from "drizzle-orm";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_m2_1_test_${Date.now()}`;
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

const TEST_PREFIX = `test_m2_1_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const scheduleBlockRepository = (await import("../repositories/scheduleBlockRepository.js")).default;
const sessionRepository = (await import("../repositories/sessionRepository.js")).default;
const dailyStatsRepository = (await import("../repositories/dailyStatsRepository.js")).default;
const adaptiveRecommendationRepository = (await import("../repositories/adaptiveRecommendationRepository.js")).default;
const streakRepository = (await import("../repositories/streakRepository.js")).default;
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

describe("Milestone 2.1 — Focus Accounting, Task Attribution & Telemetry Integrity (PostgreSQL)", () => {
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
    const json = await res.json();
    const cookies = parseSetCookieHeader(res.headers.getSetCookie?.() || []);
    const token = cookies.get("app_sid");
    return {
      sidCookie: token,
      csrfToken: json.csrfToken,
      user: json.user,
    };
  }

  function authedHeaders(session) {
    return {
      "Content-Type": "application/json",
      Origin: ALLOWED_WEB_ORIGIN,
      Cookie: `app_sid=${session.sidCookie}`,
      "X-CSRF-Token": session.csrfToken,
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
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;
    otpStoreModule.default.getClient = origOtpClient;
    otpStoreModule.default.keyPrefix = origOtpPrefix;

    if (server) await new Promise((resolve) => server.close(resolve));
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

  it("enforces segment-based focus/break accounting, pause exclusion, checkpoint idempotency, real task snapshots, and daily_stats focus-only updates", async () => {
    const user = await userRepository.create({
      username: `m21_acct_${crypto.randomUUID().slice(0, 6)}`,
      email: `m21_acct_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M21 Accounting",
      isEmailVerified: true,
      timezone: "UTC",
    });
    const sessionAuth = await loginAs(user.email);

    const task = await taskRepository.create(user.id, {
      title: "Refactor Telemetry Pipeline",
      priority: "high",
    });

    const clientSessionId = `m21_multi_${crypto.randomUUID().slice(0, 8)}`;

    // 1. Start session: intentionally pass legacy bogus segment counts in totalFocusMinutes/totalBreakMinutes
    const startRes = await fetch(`${baseUrl}/api/session`, {
      method: "POST",
      headers: authedHeaders(sessionAuth),
      body: JSON.stringify({
        sessionId: clientSessionId,
        title: "Deep Work Block",
        sessionType: "task",
        plannedDuration: 3300,
        taskIds: [task.id, task.id], // duplicate id must deduplicate cleanly
        totalFocusMinutes: 2,
        totalBreakMinutes: 1,
        sessionSegments: [
          { type: "focus", totalDuration: 1500, duration: 0 },
          { type: "break", totalDuration: 300, duration: 0 },
          { type: "focus", totalDuration: 1500, duration: 0 },
        ],
      }),
    });
    assert.equal(startRes.status, 201);
    const created = (await startRes.json()).session;

    assert.equal(created.totalFocusSeconds, 0);
    assert.equal(created.totalBreakSeconds, 0);
    assert.equal(created.totalFocusMinutes, 0);
    assert.equal(created.totalBreakMinutes, 0);
    assert.equal(created.duration, 0);
    assert.equal(created.tasks.length, 1);
    assert.equal(created.tasks[0].snapshotTitle, "Refactor Telemetry Pipeline");
    assert.equal(created.tasks[0].snapshotPriority, "high");

    // 2. Checkpoint mid-session with focus1=1500, break=300, focus2=600, plus a 180s manual pause
    const cpPayload = {
      checkpointRevision: 1,
      duration: 2400,
      sessionSegments: [
        { type: "focus", duration: 1500, totalDuration: 1500, completedAt: "2026-12-16T08:25:00.000Z" },
        { type: "break", duration: 300, totalDuration: 300, completedAt: "2026-12-16T08:30:00.000Z" },
        { type: "focus", duration: 600, totalDuration: 1500 },
      ],
      pauseEvents: [
        {
          id: "pause_1",
          startTime: "2026-12-16T08:10:00.000Z",
          endTime: "2026-12-16T08:13:00.000Z",
          duration: 180,
          reason: "Quick Stretch",
        },
      ],
      sessionStats: {
        pauseCount: 1,
        totalPauseDuration: 180,
        focusSegmentsCompleted: 1,
        breakSegmentsCompleted: 1,
        interruptions: 1,
      },
    };
    const cp1 = await fetch(`${baseUrl}/api/session/${clientSessionId}/progress`, {
      method: "PATCH",
      headers: authedHeaders(sessionAuth),
      body: JSON.stringify(cpPayload),
    });
    assert.equal(cp1.status, 200);
    const cp1Session = (await cp1.json()).session;
    assert.equal(cp1Session.totalFocusSeconds, 2100);
    assert.equal(cp1Session.totalBreakSeconds, 300);
    assert.equal(cp1Session.totalFocusMinutes, 35);
    assert.equal(cp1Session.totalBreakMinutes, 5);
    assert.equal(cp1Session.duration, 2400);
    assert.equal(cp1Session.sessionStats.totalPauseDuration, 180);

    // 3. Repeated identical checkpoint must NOT double-count
    const cpRepeat = await fetch(`${baseUrl}/api/session/${clientSessionId}/progress`, {
      method: "PATCH",
      headers: authedHeaders(sessionAuth),
      body: JSON.stringify(cpPayload),
    });
    assert.equal(cpRepeat.status, 200);
    const cpRepeatSession = (await cpRepeat.json()).session;
    assert.equal(cpRepeatSession.totalFocusSeconds, 2100);
    assert.equal(cpRepeatSession.totalBreakSeconds, 300);

    // 4. Terminal update finishing focus2 (900s -> 1500s) + concurrent & sequential retries
    const completeBody = JSON.stringify({
      status: "completed",
      duration: 3300,
      sessionSegments: [
        { segmentIndex: 0, type: "focus", duration: 1500, completedAt: "2026-12-16T08:25:00.000Z" },
        { segmentIndex: 1, type: "break", duration: 300, completedAt: "2026-12-16T08:30:00.000Z" },
        { segmentIndex: 2, type: "focus", duration: 1500, completedAt: "2026-12-16T08:55:00.000Z" },
      ],
      sessionStats: {
        pauseCount: 1,
        totalPauseDuration: 180,
        focusSegmentsCompleted: 2,
        breakSegmentsCompleted: 1,
        interruptions: 1,
      },
    });
    const [termA, termB] = await Promise.all([
      fetch(`${baseUrl}/api/session/${clientSessionId}`, {
        method: "PATCH",
        headers: authedHeaders(sessionAuth),
        body: completeBody,
      }),
      fetch(`${baseUrl}/api/session/${clientSessionId}`, {
        method: "PATCH",
        headers: authedHeaders(sessionAuth),
        body: completeBody,
      }),
    ]);
    assert.equal(termA.status, 200);
    assert.equal(termB.status, 200);

    // Sequential retry
    const termRetry = await fetch(`${baseUrl}/api/session/${clientSessionId}`, {
      method: "PATCH",
      headers: authedHeaders(sessionAuth),
      body: completeBody,
    });
    assert.equal(termRetry.status, 200);
    const finalSession = (await termRetry.json()).session;

    // 3000s = 50m focus, 300s = 5m break, 180s pause excluded from focus & break
    assert.equal(finalSession.totalFocusSeconds, 3000);
    assert.equal(finalSession.totalBreakSeconds, 300);
    assert.equal(finalSession.totalFocusMinutes, 50);
    assert.equal(finalSession.totalBreakMinutes, 5);
    assert.equal(finalSession.duration, 3300);

    const todayUtc = getProductDate(new Date(), "UTC");
    const todayStat = await dailyStatsRepository.findByUserAndDate(user.id, todayUtc);
    assert.equal(todayStat.focusMinutes, 50, "daily_stats must record 50 focus minutes, excluding 5m break and preventing retry double-counting");
    assert.equal(todayStat.sessionCount, 1);

    const taskFocus = await sessionRepository.getFocusSecondsForTask(user.id, task.id);
    assert.equal(taskFocus, 3000, "Task attribution must include only 3000 focus seconds, excluding 300 break seconds");
  });

  it("handles terminal update without earlier checkpoint and abandon with single partial segment", async () => {
    const user = await userRepository.create({
      username: `m21_nocp_${crypto.randomUUID().slice(0, 6)}`,
      email: `m21_nocp_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M21 No Checkpoint",
      isEmailVerified: true,
      timezone: "UTC",
    });
    const sessionAuth = await loginAs(user.email);

    // A. Terminal completed WITHOUT prior checkpoint
    const s1 = `m21_s1_${crypto.randomUUID().slice(0, 8)}`;
    await fetch(`${baseUrl}/api/session`, {
      method: "POST",
      headers: authedHeaders(sessionAuth),
      body: JSON.stringify({
        sessionId: s1,
        title: "No Checkpoint Session",
        plannedDuration: 1800,
        sessionSegments: [
          { type: "focus", totalDuration: 1500, duration: 0 },
          { type: "break", totalDuration: 300, duration: 0 },
        ],
      }),
    });

    const end1 = await fetch(`${baseUrl}/api/session/${s1}`, {
      method: "PATCH",
      headers: authedHeaders(sessionAuth),
      body: JSON.stringify({
        status: "completed",
        duration: 1800,
        sessionSegments: [
          { segmentIndex: 0, type: "focus", duration: 1500, completedAt: new Date().toISOString() },
          { segmentIndex: 1, type: "break", duration: 300, completedAt: new Date().toISOString() },
        ],
      }),
    });
    assert.equal(end1.status, 200);
    const end1Session = (await end1.json()).session;
    assert.equal(end1Session.totalFocusSeconds, 1500);
    assert.equal(end1Session.totalBreakSeconds, 300);
    assert.equal(end1Session.totalFocusMinutes, 25);
    assert.equal(end1Session.totalBreakMinutes, 5);

    // B. Abandon WITHOUT prior checkpoint (segment object only)
    const s2 = `m21_s2_${crypto.randomUUID().slice(0, 8)}`;
    await fetch(`${baseUrl}/api/session`, {
      method: "POST",
      headers: authedHeaders(sessionAuth),
      body: JSON.stringify({
        sessionId: s2,
        title: "Early Stop Session",
        plannedDuration: 1500,
        sessionSegments: [{ type: "focus", totalDuration: 1500, duration: 0 }],
      }),
    });

    const end2 = await fetch(`${baseUrl}/api/session/${s2}`, {
      method: "PATCH",
      headers: authedHeaders(sessionAuth),
      body: JSON.stringify({
        status: "abandoned",
        segment: { segmentIndex: 0, duration: 420 },
      }),
    });
    assert.equal(end2.status, 200);
    const end2Session = (await end2.json()).session;
    assert.equal(end2Session.totalFocusSeconds, 420);
    assert.equal(end2Session.totalBreakSeconds, 0);
    assert.equal(end2Session.totalFocusMinutes, 7);
    assert.equal(end2Session.duration, 420);

    const todayStat = await dailyStatsRepository.findByUserAndDate(
      user.id,
      getProductDate(new Date(), "UTC")
    );
    assert.equal(todayStat.focusMinutes, 32); // 25 + 7
    assert.equal(todayStat.sessionCount, 2);
  });

  it("conserves task attribution across dual schedule+task links, unallocated multi-task sharing, explicit allocation, and active vs completed exclusion", async () => {
    const user = await userRepository.create({
      username: `m21_attr_${crypto.randomUUID().slice(0, 6)}`,
      email: `m21_attr_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M21 Attribution",
      isEmailVerified: true,
      timezone: "UTC",
    });

    const taskA = await taskRepository.create(user.id, { title: "Task Alpha", priority: "high" });
    const taskB = await taskRepository.create(user.id, { title: "Task Beta", priority: "low" });
    const taskC = await taskRepository.create(user.id, { title: "Task Gamma", priority: "medium" });

    // 1. Single task linked via BOTH schedule_blocks.task_id AND session_tasks
    const blockA = await scheduleBlockRepository.create(user.id, {
      taskId: taskA.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T09:00:00.000Z",
      endTime: "2026-12-16T09:25:00.000Z",
    });
    const dualId = `m21_dual_${crypto.randomUUID().slice(0, 8)}`;
    await sessionRepository.create(
      user.id,
      {
        sessionId: dualId,
        title: "Dual Link",
        sessionType: "task",
        taskIds: [taskA.id],
        sessionSegments: [
          { type: "focus", totalDuration: 1200, duration: 0 },
          { type: "break", totalDuration: 300, duration: 0 },
        ],
      },
      blockA
    );
    await sessionRepository.update(user.id, dualId, {
      status: "completed",
      sessionSegments: [
        { segmentIndex: 0, type: "focus", duration: 1200 },
        { segmentIndex: 1, type: "break", duration: 300 },
      ],
    });

    // 2. Multi-task session (Task A + Task B) WITHOUT explicit allocation
    const sharedId = `m21_shared_${crypto.randomUUID().slice(0, 8)}`;
    await sessionRepository.create(user.id, {
      sessionId: sharedId,
      title: "Shared Two Tasks",
      sessionType: "task",
      taskIds: [taskA.id, taskB.id],
      sessionSegments: [
        { type: "focus", totalDuration: 1800, duration: 0 },
        { type: "break", totalDuration: 300, duration: 0 },
      ],
    });
    await sessionRepository.update(user.id, sharedId, {
      status: "completed",
      sessionSegments: [
        { segmentIndex: 0, type: "focus", duration: 1800 },
        { segmentIndex: 1, type: "break", duration: 300 },
      ],
    });

    const breakABefore = await sessionRepository.getTaskFocusBreakdown(user.id, taskA.id);
    const breakBBefore = await sessionRepository.getTaskFocusBreakdown(user.id, taskB.id);
    assert.equal(breakABefore.attributedFocusSeconds, 1200, "Dual link must credit 100% once (1200s), not 2400s");
    assert.equal(breakABefore.sharedFocusSeconds, 1800, "Unknown multi-task session preserved as sharedFocusSeconds");
    assert.equal(breakABefore.sharedSessionsCount, 1);
    assert.equal(breakBBefore.attributedFocusSeconds, 0, "Multi-task without allocation must NOT invent a 50/50 split");
    assert.equal(breakBBefore.sharedFocusSeconds, 1800);

    // Conservation check before explicit allocation
    assert.ok(
      breakABefore.attributedFocusSeconds + breakBBefore.attributedFocusSeconds <= 1200 + 1800
    );

    // 3. Explicit allocation must enforce conservation (reject > 1800) and update cleanly when valid
    await assert.rejects(
      () =>
        sessionRepository.allocateTaskFocus(
          user.id,
          sharedId,
          [
            { taskId: taskA.id, allocatedFocusSeconds: 1200, allocationSource: "explicit_user" },
            { taskId: taskB.id, allocatedFocusSeconds: 700, allocationSource: "explicit_user" },
          ],
          "explicit_user"
        ),
      (err) => err.statusCode === 400
    );

    await sessionRepository.allocateTaskFocus(
      user.id,
      sharedId,
      [
        { taskId: taskA.id, allocatedFocusSeconds: 1100, allocationSource: "explicit_user" },
        { taskId: taskB.id, allocatedFocusSeconds: 700, allocationSource: "explicit_user" },
      ],
      "explicit_user"
    );

    const breakAAfter = await sessionRepository.getTaskFocusBreakdown(user.id, taskA.id);
    const breakBAfter = await sessionRepository.getTaskFocusBreakdown(user.id, taskB.id);
    assert.equal(breakAAfter.attributedFocusSeconds, 1200 + 1100);
    assert.equal(breakAAfter.sharedFocusSeconds, 0);
    assert.equal(breakBAfter.attributedFocusSeconds, 700);
    assert.equal(breakBAfter.sharedFocusSeconds, 0);
    assert.equal(
      breakAAfter.attributedFocusSeconds + breakBAfter.attributedFocusSeconds,
      1200 + 1800
    );

    // 4. Active session must NOT enter completed-task analytics until completed
    const activeId = `m21_act_${crypto.randomUUID().slice(0, 8)}`;
    await sessionRepository.create(user.id, {
      sessionId: activeId,
      title: "Active Work on Gamma",
      sessionType: "task",
      taskIds: [taskC.id],
      sessionSegments: [{ type: "focus", totalDuration: 1500, duration: 0 }],
    });
    await sessionRepository.checkpoint(user.id, activeId, {
      checkpointRevision: 1,
      sessionSegments: [{ type: "focus", duration: 900 }],
    });

    assert.equal(await sessionRepository.getFocusSecondsForTask(user.id, taskC.id), 0);
    assert.equal(
      await sessionRepository.getFocusSecondsForTask(user.id, taskC.id, { includeActive: true }),
      900
    );

    await sessionRepository.update(user.id, activeId, {
      status: "completed",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
    });
    assert.equal(await sessionRepository.getFocusSecondsForTask(user.id, taskC.id), 1500);
  });

  it("backfills legacy sessions cleanly in migration 0006 without inventing unknown focus time", async () => {
    const user = await userRepository.create({
      username: `m21_mig_${crypto.randomUUID().slice(0, 6)}`,
      email: `m21_mig_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M21 Migration",
      isEmailVerified: true,
      timezone: "UTC",
    });

    const realTask = await taskRepository.create(user.id, {
      title: "Migrate Legacy Records",
      priority: "high",
    });

    // Pattern 1: Legacy session WITH focus+break segments (pre-0006 state)
    const [segSess] = await testDb
      .insert(schema.sessions)
      .values({
        clientSessionId: `leg_seg_${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        title: "Legacy Segmented",
        sessionType: "task",
        status: "completed",
        completionType: "completed",
        durationSeconds: 1800,
        totalFocusSeconds: 0,
        totalBreakSeconds: 0,
        totalFocusMinutes: 25,
        totalBreakMinutes: 5,
      })
      .returning();
    await testDb.insert(schema.sessionSegments).values([
      { sessionId: segSess.id, segmentIndex: 0, type: "focus", durationSeconds: 1450, totalDurationSeconds: 1500 },
      { sessionId: segSess.id, segmentIndex: 1, type: "break", durationSeconds: 300, totalDurationSeconds: 300 },
    ]);

    // Pattern 2: Segmentless completed session WITH trustworthy focus-only aggregate
    const [trustSess] = await testDb
      .insert(schema.sessions)
      .values({
        clientSessionId: `leg_trust_${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        title: "Legacy Segmentless Trustworthy",
        sessionType: "task",
        status: "completed",
        completionType: "completed",
        durationSeconds: 900,
        totalFocusSeconds: 0,
        totalBreakSeconds: 0,
        totalFocusMinutes: 15,
        totalBreakMinutes: 0,
      })
      .returning();

    // Pattern 3: Incomplete legacy session (duration_seconds = 1800, NO segments, NO focus/break split)
    const [unknownSess] = await testDb
      .insert(schema.sessions)
      .values({
        clientSessionId: `leg_unk_${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        title: "Legacy Incomplete Split",
        sessionType: "task",
        status: "completed",
        completionType: "completed",
        durationSeconds: 1800,
        totalFocusSeconds: 0,
        totalBreakSeconds: 0,
        totalFocusMinutes: 0,
        totalBreakMinutes: 0,
      })
      .returning();
    // Placeholder session_task snapshot on unknownSess to verify snapshot backfill too
    await testDb.insert(schema.sessionTasks).values({
      sessionId: unknownSess.id,
      taskId: realTask.id,
      sortOrder: 0,
      snapshotTitle: "Task",
      snapshotPriority: "medium",
    });

    // Pattern 4: Legacy row affected by old POST segment-count bug (duration=0, totalFocusMinutes=2)
    const [bogusSess] = await testDb
      .insert(schema.sessions)
      .values({
        clientSessionId: `leg_bogus_${crypto.randomUUID().slice(0, 8)}`,
        userId: user.id,
        title: "Legacy Buggy Count",
        sessionType: "quick",
        status: "completed",
        completionType: "abandoned",
        durationSeconds: 0,
        totalFocusSeconds: 0,
        totalBreakSeconds: 0,
        totalFocusMinutes: 2,
        totalBreakMinutes: 1,
      })
      .returning();

    // Execute the exact UPDATE backfill statements from 0006_focus_accounting_and_telemetry.sql
    const migSql = fs.readFileSync(
      path.resolve(__dirname, "../db/migrations/0006_focus_accounting_and_telemetry.sql"),
      "utf8"
    );
    const statements = migSql
      .split("--> statement-breakpoint")
      .map((s) => s.trim())
      .filter((s) => s.startsWith("UPDATE "));
    assert.equal(statements.length, 4);
    for (const stmt of statements) {
      await testPool.query(stmt);
    }

    const [p1] = await testDb.select().from(schema.sessions).where(eq(schema.sessions.id, segSess.id));
    assert.equal(p1.totalFocusSeconds, 1450);
    assert.equal(p1.totalBreakSeconds, 300);
    assert.equal(p1.totalFocusMinutes, 24);
    assert.equal(p1.totalBreakMinutes, 5);

    const [p2] = await testDb.select().from(schema.sessions).where(eq(schema.sessions.id, trustSess.id));
    assert.equal(p2.totalFocusSeconds, 900);
    assert.equal(p2.totalBreakSeconds, 0);

    const [p3] = await testDb.select().from(schema.sessions).where(eq(schema.sessions.id, unknownSess.id));
    assert.equal(p3.totalFocusSeconds, 0, "Incomplete legacy duration_seconds must NEVER become total_focus_seconds");
    assert.equal(p3.durationSeconds, 1800, "Historical duration_seconds must remain preserved");

    const [p4] = await testDb.select().from(schema.sessions).where(eq(schema.sessions.id, bogusSess.id));
    assert.equal(p4.totalFocusSeconds, 0);
    assert.equal(p4.totalFocusMinutes, 0);
    assert.equal(p4.totalBreakMinutes, 0);

    const [snapRow] = await testDb
      .select()
      .from(schema.sessionTasks)
      .where(eq(schema.sessionTasks.sessionId, unknownSess.id));
    assert.equal(snapRow.snapshotTitle, "Migrate Legacy Records");
    assert.equal(snapRow.snapshotPriority, "high");

    const unknownBreakdown = await sessionRepository.getTaskFocusBreakdown(user.id, realTask.id);
    assert.equal(unknownBreakdown.attributedFocusSeconds, 0);
    assert.equal(unknownBreakdown.unverifiedLegacySessionsCount, 1);
  });

  it("computes shadow telemetry getBoundedExecutionSummary across UTC, Asia/Kolkata, and America/Los_Angeles using focus-only duration and excluding skipped blocks", async () => {
    const createUserWithTz = async (tag, timezone) =>
      userRepository.create({
        username: `m21_${tag}_${crypto.randomUUID().slice(0, 6)}`,
        email: `m21_${tag}_${crypto.randomUUID().slice(0, 6)}@example.com`,
        password: "Password123!",
        fullName: `TZ ${tag}`,
        isEmailVerified: true,
        timezone,
      });

    const [utcUser, istUser, laUser] = await Promise.all([
      createUserWithTz("utc", "UTC"),
      createUserWithTz("ist", "Asia/Kolkata"),
      createUserWithTz("la", "America/Los_Angeles"),
    ]);

    // Window under test: product dates 2026-12-01 .. 2026-12-07
    // Critical UTC timestamp: 2026-12-08T03:00:00Z
    // - In UTC: 2026-12-08 03:00 -> OUTSIDE [2026-12-01, 2026-12-07]
    // - In Asia/Kolkata (UTC+5:30): 2026-12-08 08:30 -> OUTSIDE [2026-12-01, 2026-12-07]
    // - In America/Los_Angeles (UTC-8): 2026-12-07 19:00 -> INSIDE [2026-12-01, 2026-12-07]!
    // Critical UTC timestamp 2: 2026-11-30T20:00:00Z
    // - In UTC: 2026-11-30 20:00 -> OUTSIDE [2026-12-01, 2026-12-07]
    // - In Asia/Kolkata (UTC+5:30): 2026-12-01 01:30 -> INSIDE [2026-12-01, 2026-12-07]!
    // - In America/Los_Angeles (UTC-8): 2026-11-30 12:00 -> OUTSIDE [2026-12-01, 2026-12-07]
    const seedBoundarySessions = async (uid) => {
      await testDb.insert(schema.sessions).values([
        {
          clientSessionId: `tz_late_${uid}_${crypto.randomUUID().slice(0, 6)}`,
          userId: uid,
          title: "Dec 8 03:00Z Session",
          status: "completed",
          completionType: "completed",
          startedAt: new Date("2026-12-08T03:00:00.000Z"),
          endedAt: new Date("2026-12-08T03:30:00.000Z"),
          plannedDurationSeconds: 1800,
          durationSeconds: 1800, // 1500 focus + 300 break
          totalFocusSeconds: 1500,
          totalBreakSeconds: 300,
          totalFocusMinutes: 25,
          totalBreakMinutes: 5,
        },
        {
          clientSessionId: `tz_early_${uid}_${crypto.randomUUID().slice(0, 6)}`,
          userId: uid,
          title: "Nov 30 20:00Z Session",
          status: "completed",
          completionType: "completed",
          startedAt: new Date("2026-11-30T20:00:00.000Z"),
          endedAt: new Date("2026-11-30T20:20:00.000Z"),
          plannedDurationSeconds: 1200,
          durationSeconds: 1200, // 900 focus + 300 break
          totalFocusSeconds: 900,
          totalBreakSeconds: 300,
          totalFocusMinutes: 15,
          totalBreakMinutes: 5,
        },
      ]);
    };

    await Promise.all([
      seedBoundarySessions(utcUser.id),
      seedBoundarySessions(istUser.id),
      seedBoundarySessions(laUser.id),
    ]);

    // Schedule blocks on UTC user: 1 scheduled (60m), 1 completed (45m), 1 skipped (120m -> excluded!)
    const tUtc = await taskRepository.create(utcUser.id, { title: "Block Task" });
    await scheduleBlockRepository.create(utcUser.id, {
      taskId: tUtc.id,
      productDate: "2026-12-03",
      startTime: "2026-12-03T10:00:00.000Z",
      endTime: "2026-12-03T11:00:00.000Z",
      status: "scheduled",
    });
    await scheduleBlockRepository.create(utcUser.id, {
      taskId: tUtc.id,
      productDate: "2026-12-04",
      startTime: "2026-12-04T10:00:00.000Z",
      endTime: "2026-12-04T10:45:00.000Z",
      status: "completed",
    });
    await scheduleBlockRepository.create(utcUser.id, {
      taskId: tUtc.id,
      productDate: "2026-12-05",
      startTime: "2026-12-05T10:00:00.000Z",
      endTime: "2026-12-05T12:00:00.000Z",
      status: "skipped",
    });

    const [sumUtc, sumIst, sumLa] = await Promise.all([
      adaptiveRecommendationRepository.getBoundedExecutionSummary(utcUser.id, "2026-12-01", "2026-12-07"),
      adaptiveRecommendationRepository.getBoundedExecutionSummary(istUser.id, "2026-12-01", "2026-12-07"),
      adaptiveRecommendationRepository.getBoundedExecutionSummary(laUser.id, "2026-12-01", "2026-12-07"),
    ]);

    assert.equal(sumUtc.sessionSummary7d.totalSessions, 0);
    assert.equal(sumUtc.sessionSummary7d.totalFocusSeconds, 0);
    assert.equal(sumUtc.scheduleSummary7d.scheduledMinutes, 105, "Skipped 120m block must be excluded (60+45=105)");

    assert.equal(sumIst.sessionSummary7d.totalSessions, 1);
    assert.equal(sumIst.sessionSummary7d.totalFocusSeconds, 900, "Asia/Kolkata must capture Nov 30 20:00Z using focus-only seconds (900, not 1200)");

    assert.equal(sumLa.sessionSummary7d.totalSessions, 1);
    assert.equal(sumLa.sessionSummary7d.totalFocusSeconds, 1500, "America/Los_Angeles must capture Dec 8 03:00Z using focus-only seconds (1500, not 1800)");

    // Existing recommendation behavior preserved when ensureAdaptiveRecommendation runs on consistent LA history
    await streakRepository.createForUser(laUser.id, {
      dailyTargetMinutes: 25,
      minTargetMinutes: 20,
      maxTargetMinutes: 90,
      adaptiveTargetEnabled: true,
    });
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]) {
      await dailyStatsRepository.upsert(laUser.id, d, {
        focusMinutes: 35,
        sessionCount: 1,
        dailyTargetMinutes: 25,
        state: "green",
        resultType: "success",
        usedFreeze: 0,
        completionRate: 1,
      });
    }
    const ensured = await streakService.ensureAdaptiveRecommendation(
      laUser.id,
      new Date("2026-12-08T18:00:00.000Z"),
      "America/Los_Angeles"
    );
    assert.equal(ensured.created, true);
    assert.equal(ensured.recommendation.direction, "increase");
    assert.equal(ensured.recommendation.proposedTargetMinutes, 30);
    assert.equal(ensured.shadowCount, 2);
  });
});
