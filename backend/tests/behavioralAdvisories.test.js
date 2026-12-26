import { describe, it, before, after } from "node:test";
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

const scratchDbName = `app_m2_3_adv_test_${Date.now()}`;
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

const TEST_PREFIX = `test_m2_3_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const taskOccurrenceRepository = (await import("../repositories/taskOccurrenceRepository.js")).default;
const scheduleBlockRepository = (await import("../repositories/scheduleBlockRepository.js")).default;
const dailyStatsRepository = (await import("../repositories/dailyStatsRepository.js")).default;
const behavioralAdvisoryService = (await import("../services/behavioralAdvisoryService.js")).default;
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const otpStoreModule = await import("../infrastructure/redis/otpStore.js");

let testPool;
let testDb;
let redisClient;
let server;
let baseUrl = "";

const origSessionStoreClient = sessionStoreDefault.getClient;
const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
const origOtpClient = otpStoreModule.default.getClient;
const origOtpPrefix = otpStoreModule.default.keyPrefix;

function parseSetCookieHeader(rawSetCookies = []) {
  const map = new Map();
  for (const line of rawSetCookies) {
    const [nv] = line.split(";").map((p) => p.trim());
    const eqIdx = nv.indexOf("=");
    if (eqIdx === -1) continue;
    map.set(nv.slice(0, eqIdx), nv.slice(idxOrEnd(eqIdx, nv)));
  }
  return map;
}

function idxOrEnd(eqIdx, nv) {
  return eqIdx + 1 <= nv.length ? eqIdx + 1 : nv.length;
}

async function loginAs(email, password = "Password123!") {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: ALLOWED_WEB_ORIGIN,
    },
    body: JSON.stringify({ usernameOrEmail: email, password, rememberMe: false }),
  });
  assert.equal(res.status, 200, `Expected 200 login for ${email}`);
  const json = await res.json();
  const cookies = parseSetCookieHeader(res.headers.getSetCookie?.() || []);
  return {
    sidCookie: cookies.get("app_sid"),
    csrfToken: json.csrfToken,
    user: json.user,
  };
}

function authedHeaders(session, extra = {}) {
  return {
    "Content-Type": "application/json",
    Origin: ALLOWED_WEB_ORIGIN,
    Cookie: `app_sid=${session.sidCookie}`,
    "X-CSRF-Token": session.csrfToken,
    ...extra,
  };
}

async function createUserAndLogin(tag, timezone = "UTC") {
  const suffix = crypto.randomUUID().slice(0, 6);
  const user = await userRepository.create({
    username: `adv_${tag}_${suffix}`,
    email: `adv_${tag}_${suffix}@example.com`,
    password: "Password123!",
    fullName: `Advisory ${tag}`,
    isEmailVerified: true,
    timezone,
  });
  const session = await loginAs(user.email);
  return { user, session };
}

async function addRescheduledOccurrences(userId, taskId, dates) {
  for (const d of dates) {
    await taskOccurrenceRepository.upsert(userId, taskId, d, {
      date: new Date(`${d}T00:00:00.000Z`),
      outcome: "rescheduled",
      snapshotTitle: "Rescheduled Task",
      snapshotPriority: "medium",
    });
  }
}

async function seedActiveCapacityHistory(userId, endDayMinusOneDates, focusMinutes = 60) {
  for (const d of endDayMinusOneDates) {
    await dailyStatsRepository.upsert(userId, d, {
      date: new Date(`${d}T00:00:00.000Z`),
      focusMinutes,
      totalPlanned: 1,
      effectivePlanned: 1,
      completed: 1,
      state: "green",
      resultType: "success",
      streakCount: 1,
    });
  }
}

describe("Milestone 2.3 — Persistent Behavioral Advisories (PostgreSQL)", () => {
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

  it("enforces schema constraints, partial unique indexes, auth, CSRF, and cross-user ownership", async () => {
    const { user: userA, session: sessA } = await createUserAndLogin("secA");
    const { user: userB, session: sessB } = await createUserAndLogin("secB");
    const taskA = await taskRepository.create(userA.id, { title: "User A Task" });

    // Unauthenticated rejected
    const unauth = await fetch(`${baseUrl}/api/advisories`);
    assert.equal(unauth.status, 401);

    // Missing CSRF token rejected
    const noCsrf = await fetch(`${baseUrl}/api/task/${taskA.id}/friction/dismiss`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_WEB_ORIGIN,
        Cookie: `app_sid=${sessA.sidCookie}`,
      },
    });
    assert.equal(noCsrf.status, 403);

    // Invalid taskId format & foreign taskId rejected
    const invalidIdRes = await fetch(`${baseUrl}/api/task/not-a-uuid/friction/dismiss`, {
      method: "POST",
      headers: authedHeaders(sessA),
    });
    assert.equal(invalidIdRes.status, 400);

    const foreignDismissRes = await fetch(`${baseUrl}/api/task/${taskA.id}/friction/dismiss`, {
      method: "POST",
      headers: authedHeaders(sessB),
    });
    assert.equal(foreignDismissRes.status, 404);

    const foreignListRes = await fetch(`${baseUrl}/api/advisories?taskId=${taskA.id}`, {
      headers: authedHeaders(sessB),
    });
    assert.equal(foreignListRes.status, 404);

    // DB check & composite FK guards at PostgreSQL level
    await assert.rejects(() =>
      testPool.query(
        `INSERT INTO behavioral_advisories (user_id, advisory_type, task_id, product_date, status)
         VALUES ($1, 'task_friction', NULL, '2026-12-16', 'dismissed')`,
        [userA.id]
      )
    );
    await assert.rejects(() =>
      testPool.query(
        `INSERT INTO behavioral_advisories (user_id, advisory_type, task_id, product_date, status)
         VALUES ($1, 'capacity_overload', $2, '2026-12-16', 'dismissed')`,
        [userA.id, taskA.id]
      )
    );
    await assert.rejects(() =>
      testPool.query(
        `INSERT INTO behavioral_advisories (user_id, advisory_type, task_id, status, cooldown_until)
         VALUES ($1, 'task_friction', $2, 'snoozed', NULL)`,
        [userA.id, taskA.id]
      )
    );
    // Cross-user task_id rejected by fk_behavioral_adv_task_owner
    await assert.rejects(() =>
      testPool.query(
        `INSERT INTO behavioral_advisories (user_id, advisory_type, task_id, status)
         VALUES ($1, 'task_friction', $2, 'dismissed')`,
        [userB.id, taskA.id]
      )
    );
  });

  it("persists task-friction dismissal across reloads, keeps unchanged advisories suppressed idempotently, and resurfaces on escalation or cooldown expiry", async () => {
    const { user, session } = await createUserAndLogin("fric");
    const task = await taskRepository.create(user.id, { title: "Friction Task" });
    await addRescheduledOccurrences(user.id, task.id, [
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
    ]);

    // 1. Triggered and unsuppressed initially
    const initialRes = await fetch(`${baseUrl}/api/task/${task.id}/friction`, {
      headers: authedHeaders(session),
    });
    assert.equal(initialRes.status, 200);
    const initialData = (await initialRes.json()).friction;
    assert.equal(initialData.trigger, true);
    assert.equal(initialData.isSuppressed, false);
    assert.equal(initialData.rescheduleCount, 3);

    // 2. Dismiss via API
    const dismissRes = await fetch(`${baseUrl}/api/task/${task.id}/friction/dismiss`, {
      method: "POST",
      headers: authedHeaders(session),
    });
    assert.equal(dismissRes.status, 200);
    const dismissBody = await dismissRes.json();
    assert.equal(dismissBody.isSuppressed, true);
    assert.equal(dismissBody.suppressionReason, "dismissed_cooldown");
    assert.equal(dismissBody.advisory.dismissalCount, 1);
    assert.equal(dismissBody.advisory.triggerSnapshot.rescheduleCount, 3);
    assert.ok(dismissBody.dismissedUntil);

    // 3. Repeated dismissal on unchanged state stays idempotent (count remains 1)
    const repeatRes = await fetch(`${baseUrl}/api/task/${task.id}/friction/dismiss`, {
      method: "POST",
      headers: authedHeaders(session),
    });
    assert.equal(repeatRes.status, 200);
    const repeatBody = await repeatRes.json();
    assert.equal(repeatBody.advisory.dismissalCount, 1);
    assert.equal(repeatBody.advisory.cooldownUntil, dismissBody.advisory.cooldownUntil);

    // 4. Reload / retrieval reflects persisted suppression while keeping trigger detection true
    const afterReload = await fetch(`${baseUrl}/api/task/${task.id}/friction`, {
      headers: authedHeaders(session),
    });
    const reloadData = (await afterReload.json()).friction;
    assert.equal(reloadData.trigger, true);
    assert.equal(reloadData.isSuppressed, true);
    assert.equal(reloadData.suppressionReason, "dismissed_cooldown");

    const listRes = await fetch(
      `${baseUrl}/api/advisories?type=task_friction&taskId=${task.id}`,
      { headers: authedHeaders(session) }
    );
    assert.equal(listRes.status, 200);
    assert.equal((await listRes.json()).advisories.length, 1);

    // 5. +1 minor reschedule remains suppressed during 3-day cooldown
    await addRescheduledOccurrences(user.id, task.id, ["2026-12-13"]);
    const afterOneMore = await (
      await fetch(`${baseUrl}/api/task/${task.id}/friction`, {
        headers: authedHeaders(session),
      })
    ).json();
    assert.equal(afterOneMore.friction.rescheduleCount, 4);
    assert.equal(afterOneMore.friction.isSuppressed, true);

    // 6. +2 reschedules total beyond dismissed snapshot (3 -> 5) resurfaces immediately
    await addRescheduledOccurrences(user.id, task.id, ["2026-12-14"]);
    const escalated = await (
      await fetch(`${baseUrl}/api/task/${task.id}/friction`, {
        headers: authedHeaders(session),
      })
    ).json();
    assert.equal(escalated.friction.trigger, true);
    assert.equal(escalated.friction.rescheduleCount, 5);
    assert.equal(escalated.friction.isSuppressed, false);
    assert.equal(escalated.friction.suppressionReason, "reschedule_escalated");

    // 7. Re-dismissing after escalation updates snapshot and increments dismissalCount to 2
    const reDismiss = await (
      await fetch(`${baseUrl}/api/task/${task.id}/friction/dismiss`, {
        method: "POST",
        headers: authedHeaders(session),
      })
    ).json();
    assert.equal(reDismiss.advisory.dismissalCount, 2);
    assert.equal(reDismiss.advisory.triggerSnapshot.rescheduleCount, 5);

    // 8. Expired cooldown resurfaces (evaluate with future `now`)
    const futureNow = new Date(Date.now() + 4 * 24 * 60 * 60 * 1000);
    const expiredEval = await behavioralAdvisoryService.getTaskFrictionWithSuppression(
      user.id,
      task.id,
      { now: futureNow }
    );
    assert.equal(expiredEval.trigger, true);
    assert.equal(expiredEval.isSuppressed, false);
    assert.equal(expiredEval.suppressionReason, "cooldown_expired");

    // 9. Snooze support & expiry
    const snoozeRes = await fetch(`${baseUrl}/api/advisories/task-friction/${task.id}/snooze`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify({ durationMinutes: 60 }),
    });
    assert.equal(snoozeRes.status, 200);
    const snoozeBody = await snoozeRes.json();
    assert.equal(snoozeBody.advisory.status, "snoozed");
    assert.equal(snoozeBody.suppressionReason, "snoozed");
    const afterSnoozeEval = await behavioralAdvisoryService.getTaskFrictionWithSuppression(
      user.id,
      task.id,
      { now: new Date(Date.now() + 61 * 60 * 1000) }
    );
    assert.equal(afterSnoozeEval.isSuppressed, false);
    assert.equal(afterSnoozeEval.suppressionReason, "cooldown_expired");
  });

  it("persists date-scoped capacity dismissal across reloads, isolates dates/users/timezones, and resurfaces on material workload increase", async () => {
    const { user: userA, session: sessA } = await createUserAndLogin("capA", "Asia/Kolkata");
    const { user: userB, session: sessB } = await createUserAndLogin("capB", "America/Los_Angeles");

    const historyDates = ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"];
    await seedActiveCapacityHistory(userA.id, historyDates, 60);
    await seedActiveCapacityHistory(userB.id, historyDates, 60);

    const taskA = await taskRepository.create(userA.id, { title: "Deep Work A" });
    const taskB = await taskRepository.create(userB.id, { title: "Deep Work B" });

    // Schedule 100m on 2026-12-16 for User A (capacity 60m -> 1.67x overloaded)
    await scheduleBlockRepository.create(userA.id, {
      taskId: taskA.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T09:00:00.000Z",
      endTime: "2026-12-16T10:40:00.000Z", // 100m
    });
    // Also schedule 100m on 2026-12-17 for User A
    await scheduleBlockRepository.create(userA.id, {
      taskId: taskA.id,
      productDate: "2026-12-17",
      startTime: "2026-12-17T09:00:00.000Z",
      endTime: "2026-12-17T10:40:00.000Z",
    });
    // Schedule 100m on 2026-12-16 for User B
    await scheduleBlockRepository.create(userB.id, {
      taskId: taskB.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T16:00:00.000Z",
      endTime: "2026-12-16T17:40:00.000Z",
    });

    const capA16Before = await (
      await fetch(`${baseUrl}/api/schedule-block/capacity?date=2026-12-16`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(capA16Before.isOverloaded, true);
    assert.equal(capA16Before.scheduledMinutes, 100);
    assert.equal(capA16Before.isSuppressed, false);

    // Dismiss User A's 2026-12-16 capacity alert
    const dismissA16 = await fetch(`${baseUrl}/api/schedule-block/capacity/dismiss`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ date: "2026-12-16" }),
    });
    assert.equal(dismissA16.status, 200);
    const dismissBody = await dismissA16.json();
    assert.equal(dismissBody.advisory.productDate, "2026-12-16");
    assert.equal(dismissBody.advisory.triggerSnapshot.scheduledMinutes, 100);

    // Reload: 2026-12-16 suppressed for User A; blocks untouched; 2026-12-17 & User B 2026-12-16 remain unsuppressed
    const capA16Reload = await (
      await fetch(`${baseUrl}/api/schedule-block/capacity?date=2026-12-16`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(capA16Reload.isOverloaded, true);
    assert.equal(capA16Reload.isSuppressed, true);
    assert.equal(capA16Reload.suppressionReason, "dismissed_for_date");

    const blocksA16 = await scheduleBlockRepository.findByUserAndDate(userA.id, "2026-12-16");
    assert.equal(blocksA16.length, 1);
    assert.equal(blocksA16[0].durationMinutes, 100);

    const capA17 = await (
      await fetch(`${baseUrl}/api/schedule-block/capacity?date=2026-12-17`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(capA17.isOverloaded, true);
    assert.equal(capA17.isSuppressed, false);

    const capB16 = await (
      await fetch(`${baseUrl}/api/schedule-block/capacity?date=2026-12-16`, {
        headers: authedHeaders(sessB),
      })
    ).json();
    assert.equal(capB16.isOverloaded, true);
    assert.equal(capB16.isSuppressed, false);

    // Timezone boundary check: ISO instant 2026-12-16T20:00:00.000Z is 2026-12-17 in Asia/Kolkata and 2026-12-16 in America/Los_Angeles
    const tzDismissIST = await (
      await fetch(`${baseUrl}/api/schedule-block/capacity/dismiss`, {
        method: "POST",
        headers: authedHeaders(sessA),
        body: JSON.stringify({ date: "2026-12-16T20:00:00.000Z" }),
      })
    ).json();
    assert.equal(tzDismissIST.advisory.productDate, "2026-12-17");

    // Small +15m addition (100m -> 115m) stays suppressed on 2026-12-16 for User A
    await scheduleBlockRepository.create(userA.id, {
      taskId: taskA.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T11:00:00.000Z",
      endTime: "2026-12-16T11:15:00.000Z", // +15m
    });
    const capMinorAdd = await (
      await fetch(`${baseUrl}/api/schedule-block/capacity?date=2026-12-16`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(capMinorAdd.scheduledMinutes, 115);
    assert.equal(capMinorAdd.isSuppressed, true);

    // Material +30m further addition (total 145m vs 100m dismissed: >= +30m and >= +20%) resurfaces
    await scheduleBlockRepository.create(userA.id, {
      taskId: taskA.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T12:00:00.000Z",
      endTime: "2026-12-16T12:30:00.000Z", // +30m -> 145m
    });
    const capEscalated = await (
      await fetch(`${baseUrl}/api/schedule-block/capacity?date=2026-12-16`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(capEscalated.scheduledMinutes, 145);
    assert.equal(capEscalated.isOverloaded, true);
    assert.equal(capEscalated.isSuppressed, false);
    assert.equal(capEscalated.suppressionReason, "workload_escalated");

    // Capacity snooze expires after requested duration
    const capSnooze = await fetch(`${baseUrl}/api/advisories/capacity-overload/snooze`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ date: "2026-12-16", durationMinutes: 30 }),
    });
    assert.equal(capSnooze.status, 200);
    const postSnooze = await behavioralAdvisoryService.getCapacityAlertWithSuppression(
      userA.id,
      "2026-12-16",
      "Asia/Kolkata",
      { now: new Date(Date.now() + 31 * 60 * 1000) }
    );
    assert.equal(postSnooze.isSuppressed, false);
    assert.equal(postSnooze.suppressionReason, "snooze_expired");
  });

  it("handles concurrent dismissal requests atomically without duplicate rows or count inflation", async () => {
    const { user, session } = await createUserAndLogin("conc");
    const task = await taskRepository.create(user.id, { title: "Concurrent Friction" });
    await addRescheduledOccurrences(user.id, task.id, [
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
    ]);

    const taskResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${baseUrl}/api/task/${task.id}/friction/dismiss`, {
          method: "POST",
          headers: authedHeaders(session),
        })
      )
    );
    for (const r of taskResults) assert.equal(r.status, 200);

    const taskAdvisories = await behavioralAdvisoryService.getSuppressionState(user.id, {
      type: "task_friction",
      taskId: task.id,
    });
    assert.equal(taskAdvisories.length, 1);
    assert.equal(taskAdvisories[0].dismissalCount, 1);

    await seedActiveCapacityHistory(
      user.id,
      ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"],
      60
    );
    await scheduleBlockRepository.create(user.id, {
      taskId: task.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T09:00:00.000Z",
      endTime: "2026-12-16T10:40:00.000Z", // 100m > 1.3 * 60m
    });

    const capResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${baseUrl}/api/schedule-block/capacity/dismiss`, {
          method: "POST",
          headers: authedHeaders(session),
          body: JSON.stringify({ date: "2026-12-16" }),
        })
      )
    );
    for (const r of capResults) assert.equal(r.status, 200);

    const capAdvisories = await behavioralAdvisoryService.getSuppressionState(user.id, {
      type: "capacity_overload",
      date: "2026-12-16",
    });
    assert.equal(capAdvisories.length, 1);
    assert.equal(capAdvisories[0].dismissalCount, 1);
  });
});
