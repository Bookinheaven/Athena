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

const scratchDbName = `app_m2_4_2_life_test_${Date.now()}`;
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

const TEST_PREFIX = `test_m2_4_2_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const goalRepository = (await import("../repositories/goalRepository.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const taskOccurrenceRepository = (await import("../repositories/taskOccurrenceRepository.js")).default;
const scheduleBlockRepository = (await import("../repositories/scheduleBlockRepository.js")).default;
const sessionRepository = (await import("../repositories/sessionRepository.js")).default;
const streakRepository = (await import("../repositories/streakRepository.js")).default;
const TaskService = (await import("../services/taskService.js")).default;
const TaskOccurrenceService = (await import("../services/taskOccurrenceService.js")).default;
const streakService = (await import("../services/streakService.js")).default;
const { getProductDate } = await import("../utils/dateUtils.js");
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
    map.set(nv.slice(0, idxOrEnd(eqIdx, nv) - 1), nv.slice(eqIdx + 1));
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
  assert.equal(res.status, 200);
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
  const s = crypto.randomUUID().slice(0, 6);
  const user = await userRepository.create({
    username: `m242_${tag}_${s}`,
    email: `m242_${tag}_${s}@example.com`,
    password: "Password123!",
    fullName: `M242 ${tag}`,
    isEmailVerified: true,
    timezone,
  });
  await streakRepository.createForUser(user.id, { dailyTargetMinutes: 25 });
  const session = await loginAs(user.email);
  return { user, session };
}

describe("Milestone 2.4.2 — Task Hierarchy Lifecycle, Streak Parity, Goal Rollup & Breakdown API (PostgreSQL)", () => {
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

  it("enforces hierarchy depth, ownership isolation, estimate coverage rules, and M2.1 focus attribution/shared deduplication", async () => {
    const { user: userA, session: sessA } = await createUserAndLogin("estA");
    const { session: sessB } = await createUserAndLogin("estB");

    // Create parent (estimate 120m)
    const pRes = await fetch(`${baseUrl}/api/task`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ title: "Parent Feature", estimatedMinutes: 120 }),
    });
    assert.equal(pRes.status, 201);
    const parent = await pRes.json();

    // Unauthenticated & foreign isolation checks
    assert.equal((await fetch(`${baseUrl}/api/task/${parent.id}/hierarchy`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/task/${parent.id}/hierarchy`, {
          headers: authedHeaders(sessB),
        })
      ).status,
      404
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/task/${parent.id}/subtasks`, {
          method: "POST",
          headers: authedHeaders(sessB),
          body: JSON.stringify({ title: "Foreign Subtask" }),
        })
      ).status,
      404
    );

    // 1. Add Child 1 (40m) and Child 2 (NULL) -> partial coverage falls back to parent 120m
    const c1Res = await fetch(`${baseUrl}/api/task/${parent.id}/subtasks`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ title: "Step 1", estimatedMinutes: 40 }),
    });
    assert.equal(c1Res.status, 201);
    const c1 = await c1Res.json();

    const c2Res = await fetch(`${baseUrl}/api/task/${parent.id}/subtasks`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ title: "Step 2" }),
    });
    assert.equal(c2Res.status, 201);
    const c2 = await c2Res.json();

    // Grandchild rejected via API
    const gcRes = await fetch(`${baseUrl}/api/task/${c1.id}/subtasks`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ title: "Grandchild" }),
    });
    assert.equal(gcRes.status, 400);

    const hierRes1 = await fetch(`${baseUrl}/api/task/${parent.id}/hierarchy`, {
      headers: authedHeaders(sessA),
    });
    let hier = await hierRes1.json();
    assert.equal(hierRes1.status, 200, `Unexpected hierarchy error: ${JSON.stringify(hier)}`);
    assert.equal(hier.hasChildren, true);
    assert.equal(hier.knownChildEstimatedMinutes, 40);
    assert.equal(hier.effectiveEstimatedMinutes, 120); // partial fallback to parent
    assert.equal(hier.estimateCoverage.status, "partial_children");
    assert.equal(hier.estimateCoverage.isComplete, false);

    // 2. Complete child estimates (Step 2 = 50m) -> effective switches to 90m (sum, never 120+90)
    await fetch(`${baseUrl}/api/task/${c2.id}`, {
      method: "PATCH",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ estimatedMinutes: 50 }),
    });
    hier = await (
      await fetch(`${baseUrl}/api/task/${parent.id}/hierarchy`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(hier.knownChildEstimatedMinutes, 90);
    assert.equal(hier.effectiveEstimatedMinutes, 90);
    assert.equal(hier.estimateCoverage.isComplete, true);

    // 3. Add cancelled child with estimate 60m -> excluded from active estimate coverage & sum
    await fetch(`${baseUrl}/api/task/${parent.id}/subtasks`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ title: "Cancelled Step", estimatedMinutes: 60, status: "cancelled" }),
    });
    hier = await (
      await fetch(`${baseUrl}/api/task/${parent.id}/hierarchy`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(hier.knownChildEstimatedMinutes, 90);
    assert.equal(hier.effectiveEstimatedMinutes, 90);
    assert.equal(hier.subtaskSummary.cancelledCount, 1);

    // 4. Parent without estimate and partial children -> effectiveEstimatedMinutes = NULL
    const pNull = await (
      await fetch(`${baseUrl}/api/task`, {
        method: "POST",
        headers: authedHeaders(sessA),
        body: JSON.stringify({ title: "Unestimated Parent" }),
      })
    ).json();
    await fetch(`${baseUrl}/api/task/${pNull.id}/subtasks`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ title: "Sub Est", estimatedMinutes: 25 }),
    });
    await fetch(`${baseUrl}/api/task/${pNull.id}/subtasks`, {
      method: "POST",
      headers: authedHeaders(sessA),
      body: JSON.stringify({ title: "Sub Unest" }),
    });
    const nullHier = await (
      await fetch(`${baseUrl}/api/task/${pNull.id}/hierarchy`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(nullHier.knownChildEstimatedMinutes, 25);
    assert.equal(nullHier.effectiveEstimatedMinutes, null);

    // 5. Focus conservation & shared-session deduplication
    // Session 1: dedicated to parent (600s)
    const s1 = await sessionRepository.create(userA.id, {
      sessionId: `hier_s1_${crypto.randomUUID().slice(0, 6)}`,
      title: "Direct Parent Session",
      plannedDuration: 600,
      taskIds: [parent.id],
      sessionSegments: [{ type: "focus", totalDuration: 600, duration: 600 }],
    });
    await sessionRepository.update(userA.id, s1.sessionId, {
      status: "completed",
      sessionSegments: [{ type: "focus", totalDuration: 600, duration: 600 }],
    });

    // Session 2: dedicated to c1 (900s)
    const s2 = await sessionRepository.create(userA.id, {
      sessionId: `hier_s2_${crypto.randomUUID().slice(0, 6)}`,
      title: "Child C1 Session",
      plannedDuration: 900,
      taskIds: [c1.id],
      sessionSegments: [{ type: "focus", totalDuration: 900, duration: 900 }],
    });
    await sessionRepository.update(userA.id, s2.sessionId, {
      status: "completed",
      sessionSegments: [{ type: "focus", totalDuration: 900, duration: 900 }],
    });

    // Session 3: shared across parent + c1 + c2 WITHOUT explicit allocation (1200s) -> counted ONCE in sharedFocusSeconds
    const s3 = await sessionRepository.create(userA.id, {
      sessionId: `hier_s3_${crypto.randomUUID().slice(0, 6)}`,
      title: "Shared Hierarchy Session",
      plannedDuration: 1200,
      taskIds: [parent.id, c1.id, c2.id],
      sessionSegments: [{ type: "focus", totalDuration: 1200, duration: 1200 }],
    });
    await sessionRepository.update(userA.id, s3.sessionId, {
      status: "completed",
      sessionSegments: [{ type: "focus", totalDuration: 1200, duration: 1200 }],
    });

    const focusHier = await (
      await fetch(`${baseUrl}/api/task/${parent.id}/hierarchy`, {
        headers: authedHeaders(sessA),
      })
    ).json();
    assert.equal(focusHier.focusSummary.directFocusSeconds, 600);
    assert.equal(focusHier.focusSummary.childrenFocusSeconds, 900);
    assert.equal(focusHier.focusSummary.totalAttributedFocusSeconds, 1500);
    assert.equal(focusHier.focusSummary.sharedFocusSeconds, 1200);
    assert.equal(focusHier.focusSummary.sharedSessionsCount, 1);
  });

  it("enforces parent completion/cancellation guards, explicit cascades, detachment/reparenting, and goal leaf progress", async () => {
    const { user, session } = await createUserAndLogin("life");
    const today = getProductDate(new Date(), "UTC");

    const goal = await goalRepository.create(user.id, { title: "Launch Goal" });
    const standalone = await TaskService.createTask(
      user.id,
      { title: "Standalone Leaf", goalId: goal.id, status: "completed" },
      "UTC"
    );
    assert.equal((await goalRepository.findById(user.id, goal.id)).progress, 100);

    // Create parent under goal -> goal now has 2 leaves (1 done, 1 open -> 50%)
    const parent = await TaskService.createTask(
      user.id,
      { title: "Parent Work", goalId: goal.id, plannedDate: today },
      "UTC"
    );
    assert.equal((await goalRepository.findById(user.id, goal.id)).progress, 50);

    // Create 2 children under parent -> parent excluded as container, leaves = [standalone(done), c1(todo), c2(todo)] -> 1/3 = 33%
    const c1 = await TaskService.createChildTask(
      user.id,
      parent.id,
      { title: "Child 1", plannedDate: today },
      "UTC"
    );
    const c2 = await TaskService.createChildTask(
      user.id,
      parent.id,
      { title: "Child 2" },
      "UTC"
    );
    assert.equal((await goalRepository.findById(user.id, goal.id)).progress, 33);

    // Completing c1 leaves parent open (2/3 = 67%), completing c2 signals readyToCompleteParent = true without auto-completing parent
    await fetch(`${baseUrl}/api/task/${c1.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "completed" }),
    });
    const c2DoneRes = await (
      await fetch(`${baseUrl}/api/task/${c2.id}`, {
        method: "PATCH",
        headers: authedHeaders(session),
        body: JSON.stringify({ status: "completed" }),
      })
    ).json();
    assert.equal(c2DoneRes.readyToCompleteParent, true);
    assert.equal((await taskRepository.findById(user.id, parent.id)).status, "todo");
    assert.equal((await goalRepository.findById(user.id, goal.id)).progress, 100);

    // Reopen c2 -> parent cannot be completed directly (409 UNFINISHED_SUBTASKS)
    await fetch(`${baseUrl}/api/task/${c2.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "todo" }),
    });
    const c1CompletedAtBefore = (await taskRepository.findById(user.id, c1.id)).completedAt;
    await new Promise((r) => setTimeout(r, 20));

    const blockedComplete = await fetch(`${baseUrl}/api/task/${parent.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "completed" }),
    });
    assert.equal(blockedComplete.status, 409);
    const blockedBody = await blockedComplete.json();
    assert.equal(blockedBody.code, "UNFINISHED_SUBTASKS");
    assert.equal(blockedBody.unfinishedChildrenCount, 1);

    // Explicit confirmCompleteChildren completes c2 & parent, preserving c1's earlier completedAt!
    const confirmedComplete = await fetch(`${baseUrl}/api/task/${parent.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "completed", confirmCompleteChildren: true }),
    });
    assert.equal(confirmedComplete.status, 200);
    assert.equal((await taskRepository.findById(user.id, c2.id)).status, "completed");
    assert.equal(
      new Date((await taskRepository.findById(user.id, c1.id)).completedAt).toISOString(),
      new Date(c1CompletedAtBefore).toISOString()
    );

    // Cancellation cascade test on separate hierarchy (preserves completed child)
    const p2 = await TaskService.createTask(user.id, { title: "Cancel Parent", goalId: goal.id }, "UTC");
    const cDone = await TaskService.createChildTask(
      user.id,
      p2.id,
      { title: "Already Done Child" },
      "UTC"
    );
    await TaskService.updateTask(user.id, cDone.id, { status: "completed" }, "UTC");
    const cDoneTimestamp = (await taskRepository.findById(user.id, cDone.id)).completedAt;
    const cActive = await TaskService.createChildTask(
      user.id,
      p2.id,
      { title: "Active Child", plannedDate: today },
      "UTC"
    );

    const blockedCancel = await fetch(`${baseUrl}/api/task/${p2.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "cancelled" }),
    });
    assert.equal(blockedCancel.status, 409);

    const confirmedCancel = await fetch(`${baseUrl}/api/task/${p2.id}`, {
      method: "PATCH",
      headers: authedHeaders(session),
      body: JSON.stringify({ status: "cancelled", cascadeCancel: true }),
    });
    assert.equal(confirmedCancel.status, 200);
    assert.equal((await taskRepository.findById(user.id, p2.id)).status, "cancelled");
    assert.equal((await taskRepository.findById(user.id, cActive.id)).status, "cancelled");
    assert.equal((await taskRepository.findById(user.id, cDone.id)).status, "completed");
    assert.equal(
      new Date((await taskRepository.findById(user.id, cDone.id)).completedAt).toISOString(),
      new Date(cDoneTimestamp).toISOString()
    );
  });

  it("reconciles parent streak exclusions across unscheduled, scheduled, cancelled, detached, rescheduled children and keeps summary parity", async () => {
    const { user, session } = await createUserAndLogin("stpar");
    const today = getProductDate(new Date(), "UTC");
    const tomorrowDt = new Date(`${today}T00:00:00.000Z`);
    tomorrowDt.setUTCDate(tomorrowDt.getUTCDate() + 1);
    const tomorrow = tomorrowDt.toISOString().slice(0, 10);
    const yesterdayDt = new Date(`${today}T00:00:00.000Z`);
    yesterdayDt.setUTCDate(yesterdayDt.getUTCDate() - 1);
    const yesterday = yesterdayDt.toISOString().slice(0, 10);

    // Parent has historical rescheduled occurrence yesterday AND pending occurrence today
    const parent = await TaskService.createTask(
      user.id,
      { title: "Parent Today", plannedDate: today },
      "UTC"
    );
    await taskOccurrenceRepository.upsert(user.id, parent.id, yesterday, {
      outcome: "rescheduled",
      rescheduledToDate: today,
      taskSnapshot: { title: parent.title, priority: "medium", estimatedMinutes: null },
    });

    // 1. Add UNSCHEDULED child -> today's pending parent occurrence MUST NOT be excluded
    const cUnsched = await TaskService.createChildTask(
      user.id,
      parent.id,
      { title: "Unscheduled Child" },
      "UTC"
    );
    let parentOccToday = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      parent.id,
      today
    );
    assert.equal(parentOccToday.excludedFromStreak, false);

    // 2. Schedule child on tomorrow (another date) -> parent has scheduled active child, so today pending excluded
    await TaskService.updateTask(
      user.id,
      cUnsched.id,
      { plannedDate: tomorrow },
      "UTC"
    );
    parentOccToday = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      parent.id,
      today
    );
    assert.equal(parentOccToday.excludedFromStreak, true);
    assert.equal(parentOccToday.exclusionReason, "decomposed_children");

    // 3. Unschedule child -> restored automatically!
    await TaskService.updateTask(user.id, cUnsched.id, { plannedDate: null }, "UTC");
    parentOccToday = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      parent.id,
      today
    );
    assert.equal(parentOccToday.excludedFromStreak, false);
    assert.equal(parentOccToday.exclusionReason, null);

    // 4. Add scheduled child on Today -> parent excluded, child counts on Today!
    const cToday = await TaskService.createChildTask(
      user.id,
      parent.id,
      { title: "Today Child", plannedDate: today },
      "UTC"
    );
    parentOccToday = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      parent.id,
      today
    );
    assert.equal(parentOccToday.excludedFromStreak, true);

    // Complete cToday -> Today becomes 1/1 = 100% green in BOTH processDailyStreak and GET /api/streak/summary!
    await TaskService.updateTask(user.id, cToday.id, { status: "completed" }, "UTC");
    const summaryRes = await (
      await fetch(`${baseUrl}/api/streak/summary`, {
        headers: authedHeaders(session),
      })
    ).json();
    const processed = await streakService.processDailyStreak(user.id, new Date(), "UTC");
    assert.equal(summaryRes.tasksEffectivePlanned, 1);
    assert.equal(summaryRes.tasksCompleted, 1);
    assert.equal(summaryRes.state, "green");
    assert.equal(processed.tasksEffectivePlanned, summaryRes.tasksEffectivePlanned);
    assert.equal(processed.tasksCompleted, summaryRes.tasksCompleted);
    assert.equal(processed.state, summaryRes.state);

    // 5. Historical yesterday occurrence on parent remains untouched ('rescheduled') even after child rollover/detach
    await TaskOccurrenceService.reschedule(user.id, (await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(user.id, cToday.id, today)).id, tomorrow, "UTC");
    const yesterdayOcc = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      parent.id,
      yesterday
    );
    assert.equal(yesterdayOcc.outcome, "rescheduled");

    // 6. Detach cToday & cancel cUnsched -> parent becomes standalone again and restores today pending occurrence
    await TaskService.updateTask(user.id, cToday.id, { parentTaskId: null }, "UTC");
    await TaskService.updateTask(user.id, cUnsched.id, { status: "cancelled" }, "UTC");
    parentOccToday = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      parent.id,
      today
    );
    assert.equal(parentOccToday.excludedFromStreak, false);
  });

  it("executes idempotent breakdown retries, rejects payload mismatches, handles concurrent bursts & expired keys safely", async () => {
    const { user, session } = await createUserAndLogin("brk");
    const today = getProductDate(new Date(), "UTC");
    const yesterdayDt = new Date(`${today}T00:00:00.000Z`);
    yesterdayDt.setUTCDate(yesterdayDt.getUTCDate() - 1);
    const yesterday = yesterdayDt.toISOString().slice(0, 10);

    const parent = await TaskService.createTask(
      user.id,
      { title: "Friction Heavy Task", plannedDate: today, estimatedMinutes: 90 },
      "UTC"
    );
    // Seed 3 historical reschedules so friction advisory triggers
    for (let i = 1; i <= 3; i++) {
      const dt = new Date(`${yesterday}T00:00:00.000Z`);
      dt.setUTCDate(dt.getUTCDate() - i);
      await taskOccurrenceRepository.upsert(user.id, parent.id, dt.toISOString().slice(0, 10), {
        outcome: "rescheduled",
        rescheduledToDate: today,
        taskSnapshot: { title: parent.title, priority: "medium", estimatedMinutes: 90 },
      });
    }

    const body = {
      subtasks: [
        { title: "Sub A", estimatedMinutes: 30, plannedDate: today },
        { title: "Sub B", estimatedMinutes: 60 },
      ],
      dismissFriction: true,
    };

    // Missing Idempotency-Key -> 400
    const missingKeyRes = await fetch(`${baseUrl}/api/task/${parent.id}/breakdown`, {
      method: "POST",
      headers: authedHeaders(session),
      body: JSON.stringify(body),
    });
    assert.equal(missingKeyRes.status, 400);

    // 1. Concurrent 5-way burst with same Idempotency-Key -> strictly 2 children created, 1 primary (201) or replay (200)
    const burstKey = `brk-burst-${crypto.randomUUID()}`;
    const burstResponses = await Promise.all(
      Array.from({ length: 5 }, () =>
        fetch(`${baseUrl}/api/task/${parent.id}/breakdown`, {
          method: "POST",
          headers: authedHeaders(session, { "Idempotency-Key": burstKey }),
          body: JSON.stringify(body),
        })
      )
    );
    const statuses = burstResponses.map((r) => r.status).sort();
    assert.equal(statuses.filter((s) => s === 201).length, 1);
    assert.equal(statuses.filter((s) => s === 200).length, 4);

    const childrenInDb = await taskRepository.findChildrenByParentId(user.id, parent.id);
    assert.equal(childrenInDb.length, 2);

    // Friction advisory was dismissed cleanly inside same tx
    const frictionAfter = await TaskService.getTaskFriction(user.id, parent.id);
    assert.equal(frictionAfter.trigger, true);
    assert.equal(frictionAfter.rescheduleCount, 3); // historical occurrences preserved
    assert.equal(frictionAfter.isSuppressed, true);

    // Parent today occurrence excluded because Sub A is scheduled on Today
    const pOcc = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
      user.id,
      parent.id,
      today
    );
    assert.equal(pOcc.excludedFromStreak, true);

    // 2. Reuse same Idempotency-Key with DIFFERENT payload -> 409 Conflict
    const conflictRes = await fetch(`${baseUrl}/api/task/${parent.id}/breakdown`, {
      method: "POST",
      headers: authedHeaders(session, { "Idempotency-Key": burstKey }),
      body: JSON.stringify({
        subtasks: [{ title: "Different Subtask" }],
      }),
    });
    assert.equal(conflictRes.status, 409);

    // 3. Expired key must NOT be silently reused or re-executed, even concurrently
    await testPool.query(
      `UPDATE task_breakdown_requests SET expires_at = NOW() - interval '1 minute' WHERE idempotency_key = $1`,
      [burstKey]
    );
    const expiredRetries = await Promise.all(
      Array.from({ length: 3 }, () =>
        fetch(`${baseUrl}/api/task/${parent.id}/breakdown`, {
          method: "POST",
          headers: authedHeaders(session, { "Idempotency-Key": burstKey }),
          body: JSON.stringify(body),
        })
      )
    );
    for (const r of expiredRetries) {
      assert.equal(r.status, 409);
      const rJson = await r.json();
      assert.equal(rJson.code, "IDEMPOTENCY_KEY_EXPIRED");
    }
    assert.equal((await taskRepository.findChildrenByParentId(user.id, parent.id)).length, 2);
  });
});
