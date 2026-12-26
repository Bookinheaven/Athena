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

const scratchDbName = `app_m2_2_test_${Date.now()}`;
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

const TEST_PREFIX = `test_m2_2_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const taskOccurrenceRepository = (await import("../repositories/taskOccurrenceRepository.js")).default;
const taskOccurrenceService = (await import("../services/taskOccurrenceService.js")).default;
const scheduleBlockRepository = (await import("../repositories/scheduleBlockRepository.js")).default;
const streakRepository = (await import("../repositories/streakRepository.js")).default;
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

describe("Milestone 2.2 — Task Estimation, Completion Timestamps & Focus Duration Preference (PostgreSQL)", () => {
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
    return {
      sidCookie: cookies.get("app_sid"),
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
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;
    otpStoreModule.default.getClient = origOtpClient;
    otpStoreModule.default.keyPrefix = origOtpPrefix;

    if (server) await new Promise((resolve) => server.close(resolve));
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

  it("validates task estimatedMinutes bounds, supports NULL estimates, and enforces DB constraints", async () => {
    const user = await userRepository.create({
      username: `m22_est_${crypto.randomUUID().slice(0, 6)}`,
      email: `m22_est_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M22 Estimator",
      isEmailVerified: true,
      timezone: "UTC",
    });
    const session = await loginAs(user.email);

    // Reject out-of-range & non-integer estimates via API
    for (const invalid of [0, -15, 1441, 12.5, "abc"]) {
      const badRes = await fetch(`${baseUrl}/api/task`, {
        method: "POST",
        headers: authedHeaders(session),
        body: JSON.stringify({ title: "Invalid Est", estimatedMinutes: invalid }),
      });
      assert.equal(badRes.status, 400, `Expected 400 for estimatedMinutes=${String(invalid)}`);
    }

    // NULL / omitted estimate remains valid
    const nullTaskRes = await fetch(`${baseUrl}/api/task`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({ title: "Backlog Without Estimate", plannedDate: "2026-12-16" }),
    });
    assert.equal(nullTaskRes.status, 201);
    const nullTask = await nullTaskRes.json();
    assert.equal(nullTask.estimatedMinutes, null);

    // Minimum (1) and maximum (1440) boundaries succeed
    const minRes = await fetch(`${baseUrl}/api/task`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({ title: "Quick Ping", estimatedMinutes: 1 }),
    });
    assert.equal(minRes.status, 201);
    assert.equal((await minRes.json()).estimatedMinutes, 1);

    const maxRes = await fetch(`${baseUrl}/api/task`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({ title: "Deep Day", estimatedMinutes: 1440 }),
    });
    assert.equal(maxRes.status, 201);
    const maxTask = await maxRes.json();
    assert.equal(maxTask.estimatedMinutes, 1440);

    // Edit to valid value then clear back to null
    const patchRes = await fetch(`${baseUrl}/api/task/${nullTask.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ estimatedMinutes: 45 }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal((await patchRes.json()).estimatedMinutes, 45);

    const clearRes = await fetch(`${baseUrl}/api/task/${nullTask.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ estimatedMinutes: null }),
    });
    assert.equal(clearRes.status, 200);
    assert.equal((await clearRes.json()).estimatedMinutes, null);

    // Direct DB CHECK constraints enforce boundaries even outside application code
    await assert.rejects(() =>
      testPool.query(
        `INSERT INTO tasks (id, user_id, title, estimated_minutes) VALUES (gen_random_uuid(), $1, 'Bad', 0)`,
        [user.id]
      )
    );
    await assert.rejects(() =>
      testPool.query(
        `INSERT INTO tasks (id, user_id, title, estimated_minutes) VALUES (gen_random_uuid(), $1, 'Bad2', 1441)`,
        [user.id]
      )
    );
  });

  it("snapshots estimates onto occurrences, updates only pending occurrences, keeps resolved history immutable across edits & rollover, and keeps schedule blocks independent", async () => {
    const user = await userRepository.create({
      username: `m22_snap_${crypto.randomUUID().slice(0, 6)}`,
      email: `m22_snap_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M22 Snapshots",
      isEmailVerified: true,
      timezone: "UTC",
    });
    const session = await loginAs(user.email);

    // Reference UTC dates relative to execution day so the test behaves identically on any calendar date
    const addUtcDays = (baseDateStr, days) => {
      const [y, m, d] = baseDateStr.split("-").map(Number);
      return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
    };
    const day1 = new Date().toISOString().slice(0, 10);
    const day2 = addUtcDays(day1, 1);
    const day3 = addUtcDays(day1, 2);
    const day4 = addUtcDays(day1, 3);

    // 1. Create task planned on Day 1 (today UTC) with estimate 30m
    const createRes = await fetch(`${baseUrl}/api/task`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({
        title: "Write Architecture Doc",
        estimatedMinutes: 30,
        plannedDate: day1,
      }),
    });
    assert.equal(createRes.status, 201);
    const task = await createRes.json();

    const occDay1Initial = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      task.id,
      day1
    );
    assert.equal(occDay1Initial.snapshotEstimatedMinutes, 30);
    assert.equal(occDay1Initial.outcome, "pending");

    // 2. Schedule block on Day 1 can have an independent duration (60m != 30m estimate)
    const blockRes = await fetch(`${baseUrl}/api/schedule-block`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({
        taskId: task.id,
        date: day1,
        startTime: `${day1}T09:00:00.000Z`,
        endTime: `${day1}T10:00:00.000Z`,
      }),
    });
    assert.equal(blockRes.status, 201);
    const createdBlock = await blockRes.json();
    assert.equal(createdBlock.durationMinutes, 60);

    // 3. Edit estimate while Day 1 occurrence is STILL pending -> Day 1 pending occurrence updates to 45m, block stays 60m
    const editPendingRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ estimatedMinutes: 45 }),
    });
    assert.equal(editPendingRes.status, 200);

    const occDay1Updated = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      task.id,
      day1
    );
    assert.equal(occDay1Updated.snapshotEstimatedMinutes, 45);
    const blockCheck = await scheduleBlockRepository.findByIdForUser(user.id, createdBlock.id);
    assert.equal(blockCheck.durationMinutes, 60);

    // 4. Rollover Day 1 -> Day 2 (Day 1 becomes 'rescheduled', Day 2 becomes 'pending' with 45m)
    const rollover1 = await fetch(`${baseUrl}/api/task-occurrences/rollover`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({
        fromProductDate: day1,
        toProductDate: day2,
        taskIds: [task.id],
      }),
    });
    assert.equal(rollover1.status, 200);

    // 5. Mark Day 2 partially_completed, and create a Day 3 pending occurrence
    const occDay2 = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      task.id,
      day2
    );
    assert.equal(occDay2.snapshotEstimatedMinutes, 45);
    await taskOccurrenceService.recordOutcome(user.id, occDay2.id, {
      outcome: "partially_completed",
    });

    await taskOccurrenceService.ensureOccurrence(
      user.id,
      { taskId: task.id, date: day3, productDate: day3, outcome: "pending" },
      "UTC"
    );

    // 6. Now edit live task estimate from 45m -> 90m:
    // - Resolved historical Day 1 ('rescheduled') & Day 2 ('partially_completed') MUST stay 45m!
    // - Pending Day 3 MUST update to 90m!
    const editAfterHistoryRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ estimatedMinutes: 90 }),
    });
    assert.equal(editAfterHistoryRes.status, 200);

    const day1After = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(user.id, task.id, day1);
    const day2After = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(user.id, task.id, day2);
    const day3After = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(user.id, task.id, day3);

    assert.equal(day1After.snapshotEstimatedMinutes, 45, "Rescheduled occurrence estimate must remain immutable");
    assert.equal(day2After.snapshotEstimatedMinutes, 45, "Resolved partial occurrence estimate must remain immutable");
    assert.equal(day3After.snapshotEstimatedMinutes, 90, "Pending occurrence must track live estimate update");

    // 7. Reschedule Day 3 ('pending' 90m) -> Day 4, then edit live estimate to 120m:
    // Day 3 ('rescheduled') stays 90m, Day 4 ('pending') tracks 120m
    await taskOccurrenceService.reschedule(user.id, day3After.id, day4, "UTC");
    await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ estimatedMinutes: 120 }),
    });
    const day3PostResched = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(user.id, task.id, day3);
    const day4Pending = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(user.id, task.id, day4);
    assert.equal(day3PostResched.outcome, "rescheduled");
    assert.equal(day3PostResched.snapshotEstimatedMinutes, 90);
    assert.equal(day4Pending.outcome, "pending");
    assert.equal(day4Pending.snapshotEstimatedMinutes, 120);
  });

  it("manages tasks.completedAt strictly on completion/reopening transitions including concurrent updates", async () => {
    const user = await userRepository.create({
      username: `m22_comp_${crypto.randomUUID().slice(0, 6)}`,
      email: `m22_comp_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M22 Completion",
      isEmailVerified: true,
      timezone: "UTC",
    });
    const session = await loginAs(user.email);

    const createRes = await fetch(`${baseUrl}/api/task`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({ title: "Transition Task" }),
    });
    const task = await createRes.json();
    assert.equal(task.completedAt, null);

    // Arbitrary title edit leaves completedAt null
    const renameRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ title: "Transition Task Renamed" }),
    });
    assert.equal((await renameRes.json()).completedAt, null);

    // Transition todo -> completed sets completedAt
    const compRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "completed" }),
    });
    const completedTask = await compRes.json();
    assert.equal(completedTask.status, "completed");
    assert.ok(completedTask.completedAt, "completedAt must be set on completion");
    const firstCompletedAt = new Date(completedTask.completedAt).toISOString();

    await new Promise((r) => setTimeout(r, 25));

    // Arbitrary metadata-only edits WITHOUT status while already completed MUST preserve original completedAt
    const metaOnlyRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({
        title: "Metadata Only While Completed",
        priority: "high",
        estimatedMinutes: 50,
      }),
    });
    assert.equal(metaOnlyRes.status, 200);
    const metaOnlyTask = await metaOnlyRes.json();
    assert.equal(metaOnlyTask.status, "completed");
    assert.equal(new Date(metaOnlyTask.completedAt).toISOString(), firstCompletedAt);

    // Concurrent completion requests while already completed MUST preserve original firstCompletedAt
    await new Promise((r) => setTimeout(r, 25));
    const alreadyDoneConcurrent = await Promise.all([
      fetch(`${baseUrl}/api/task/${task.id}`, {
        method: "PATCH",
        headers: authedHeaders(session),
        body: JSON.stringify({ status: "completed" }),
      }),
      fetch(`${baseUrl}/api/task/${task.id}`, {
        method: "PATCH",
        headers: authedHeaders(session),
        body: JSON.stringify({ status: "completed", title: "Concurrent Repeat Done" }),
      }),
    ]);
    assert.equal(alreadyDoneConcurrent[0].status, 200);
    assert.equal(alreadyDoneConcurrent[1].status, 200);
    const afterConcurrentDup = await taskRepository.findById(user.id, task.id);
    assert.equal(new Date(afterConcurrentDup.completedAt).toISOString(), firstCompletedAt);

    // Create a resolved historical occurrence on yesterday ("2026-12-15") while completed
    const histOcc = await taskOccurrenceService.ensureOccurrence(
      user.id,
      { taskId: task.id, date: "2026-12-15", productDate: "2026-12-15", outcome: "pending" },
      "UTC"
    );
    const resolvedHistOcc = await taskOccurrenceService.recordOutcome(user.id, histOcc.id, {
      outcome: "completed",
      completedAt: new Date("2026-12-15T18:00:00.000Z"),
    });
    const histOccCompletedAt = new Date(resolvedHistOcc.completedAt).toISOString();

    // Reopening clears tasks.completedAt without mutating yesterday's resolved occurrence timestamp
    const reopenRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "todo" }),
    });
    const reopenedTask = await reopenRes.json();
    assert.equal(reopenedTask.status, "todo");
    assert.equal(reopenedTask.completedAt, null);

    const histOccAfterReopen = await taskOccurrenceRepository.findById(histOcc.id);
    assert.equal(histOccAfterReopen.outcome, "completed");
    assert.equal(new Date(histOccAfterReopen.completedAt).toISOString(), histOccCompletedAt);

    // Simultaneous fresh completion race from todo -> completed settles on one non-null timestamp
    const [r1, r2, r3] = await Promise.all([
      fetch(`${baseUrl}/api/task/${task.id}`, {
        method: "PATCH",
        headers: authedHeaders(session),
        body: JSON.stringify({ status: "completed" }),
      }),
      fetch(`${baseUrl}/api/task/${task.id}`, {
        method: "PATCH",
        headers: authedHeaders(session),
        body: JSON.stringify({ status: "completed" }),
      }),
      fetch(`${baseUrl}/api/task/${task.id}`, {
        method: "PATCH",
        headers: authedHeaders(session),
        body: JSON.stringify({ title: "Concurrent Title Update", estimatedMinutes: 25 }),
      }),
    ]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(r3.status, 200);
    const r1Body = await r1.json();
    const r2Body = await r2.json();

    const finalTask = await taskRepository.findById(user.id, task.id);
    assert.equal(finalTask.status, "completed");
    assert.ok(finalTask.completedAt);
    assert.equal(new Date(r1Body.completedAt).toISOString(), new Date(finalTask.completedAt).toISOString());
    assert.equal(new Date(r2Body.completedAt).toISOString(), new Date(finalTask.completedAt).toISOString());
    assert.equal(finalTask.estimatedMinutes, 25);

    // Historical occurrence timestamp remains independent even after task re-completion
    const histOccAfterRecomplete = await taskOccurrenceRepository.findById(histOcc.id);
    assert.equal(histOccAfterRecomplete.outcome, "completed");
    assert.equal(new Date(histOccAfterRecomplete.completedAt).toISOString(), histOccCompletedAt);

    // Transition completed -> cancelled clears completedAt
    const cancelRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "cancelled" }),
    });
    assert.equal((await cancelRes.json()).completedAt, null);

    // Completed or cancelled tasks cannot be rescheduled without reopening first
    const lockedCancelRes = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ plannedDate: "2026-12-20" }),
    });
    assert.equal(lockedCancelRes.status, 400);

    // Reopen + schedule together succeeds, then complete and verify schedule change is blocked
    const reopenWithSchedule = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "todo", plannedDate: "2026-12-16" }),
    });
    assert.equal(reopenWithSchedule.status, 200);
    await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "completed" }),
    });

    const lockedCompletedMove = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ plannedDate: "2026-12-18" }),
    });
    assert.equal(lockedCompletedMove.status, 400);

    // Metadata edit on completed task omitting or matching plannedDate succeeds cleanly
    const completedMetaEdit = await fetch(`${baseUrl}/api/task/${task.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ title: "Completed Unreschedulable", plannedDate: "2026-12-16" }),
    });
    assert.equal(completedMetaEdit.status, 200);
    const afterMetaEdit = await completedMetaEdit.json();
    assert.equal(afterMetaEdit.plannedProductDate, "2026-12-16");
    assert.equal(afterMetaEdit.status, "completed");
  });

  it("persists user focusDurationSeconds (300..14400, default 1500), leaves daily target untouched, and preserves schedule/routine precedence", async () => {
    const user = await userRepository.create({
      username: `m22_pref_${crypto.randomUUID().slice(0, 6)}`,
      email: `m22_pref_${crypto.randomUUID().slice(0, 6)}@example.com`,
      password: "Password123!",
      fullName: "M22 Preferences",
      isEmailVerified: true,
      timezone: "UTC",
    });
    await streakRepository.createForUser(user.id, { dailyTargetMinutes: 25 });
    const session = await loginAs(user.email);

    // 1. Default 1500s present in /api/user/settings/session and /api/auth/me
    const getSessRes = await fetch(`${baseUrl}/api/user/settings/session`, {
      headers: authedHeaders(session),
    });
    assert.equal(getSessRes.status, 200);
    assert.equal((await getSessRes.json()).settings.focusDuration, 1500);

    const meRes = await fetch(`${baseUrl}/api/auth/me`, {
      headers: authedHeaders(session),
    });
    assert.equal((await meRes.json()).user.settings.session.focusDuration, 1500);

    // 2. Reject invalid focusDuration values
    for (const invalid of [299, 14401, 1500.5, -100, "bad"]) {
      const badPref = await fetch(`${baseUrl}/api/user/settings/session`, {
        method: "PATCH",
        headers: authedHeaders(session),
        body: JSON.stringify({ focusDuration: invalid }),
      });
      assert.equal(badPref.status, 400, `Expected 400 for focusDuration=${String(invalid)}`);
    }

    // Direct DB check constraint validation
    await assert.rejects(() =>
      testPool.query(`UPDATE users SET focus_duration_seconds = 100 WHERE id = $1`, [user.id])
    );

    // 3. Persist valid preference (2700s = 45m) and confirm dailyTargetMinutes remains untouched (25m)
    const updRes = await fetch(`${baseUrl}/api/user/settings/session`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ focusDuration: 2700 }),
    });
    assert.equal(updRes.status, 200);
    assert.equal((await updRes.json()).settings.focusDuration, 2700);

    const streakRow = await streakRepository.findByUserId(user.id);
    assert.equal(streakRow.dailyTargetMinutes, 25, "Daily target must never derive from focusDuration preference");

    // 4. Schedule block duration takes precedence over user preference (2700s) when starting session
    const task = await taskRepository.create(user.id, {
      title: "Scheduled Work",
      estimatedMinutes: 90,
    });
    const block = await scheduleBlockRepository.create(user.id, {
      taskId: task.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T10:00:00.000Z",
      endTime: "2026-12-16T10:35:00.000Z", // 35 minutes = 2100s
    });

    const startRes = await fetch(`${baseUrl}/api/session`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({
        sessionId: `m22_prec_${crypto.randomUUID().slice(0, 8)}`,
        title: "Scheduled Focus",
        scheduleBlockId: block.id,
        plannedDuration: 2700,
        sessionSegments: [{ type: "focus", totalDuration: 2100 }],
      }),
    });
    assert.equal(startRes.status, 201);
    assert.equal((await startRes.json()).session.plannedDuration, 2100);

    // 5. Reset session settings restores 1500s default
    const resetRes = await fetch(`${baseUrl}/api/user/settings/session/reset`, {
      method: "POST",
      headers: authedHeaders(session),
    });
    assert.equal(resetRes.status, 200);
    assert.equal((await resetRes.json()).settings.focusDuration, 1500);
  });
});
