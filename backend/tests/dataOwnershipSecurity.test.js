import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_m0a_test_${Date.now()}`;
const baseUrlObj = new URL(
  process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://postgres:postgres@localhost:5432/app_dev"
);
const adminUrlObj = new URL(baseUrlObj.toString());
adminUrlObj.pathname = "/postgres";
const scratchUrlObj = new URL(baseUrlObj.toString());
scratchUrlObj.pathname = `/${scratchDbName}`;
const scratchDbUrl = scratchUrlObj.toString();

const bootstrapAdminPool = new pg.Pool({
  connectionString: adminUrlObj.toString(),
  max: 1,
  connectionTimeoutMillis: 5000,
});
await bootstrapAdminPool.query(`CREATE DATABASE "${scratchDbName}"`);

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = scratchDbUrl;
process.env.DIRECT_URL = scratchDbUrl;
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.SESSION_HMAC_SECRET =
  process.env.SESSION_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const dbModule = await import("../db/index.js");
const { createApp } = await import("../app.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const { createSessionAuthService } = await import("../services/sessionAuthService.js");
const { deriveSessionCsrfToken } = await import("../infrastructure/security/sessionCrypto.js");
const { getSessionCookieName } = await import("../config/sessionCookies.js");

const userRepository = (await import("../repositories/userRepository.js")).default;
const goalRepository = (await import("../repositories/goalRepository.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const taskOccurrenceRepository = (await import("../repositories/taskOccurrenceRepository.js")).default;
const notesRepository = (await import("../repositories/notesRepository.js")).default;
const scheduleBlockRepository = (await import("../repositories/scheduleBlockRepository.js")).default;
const routineRepository = (await import("../repositories/routineRepository.js")).default;
const routineOccurrenceRepository = (await import("../repositories/routineOccurrenceRepository.js")).default;
const scheduleService = (await import("../services/scheduleService.js")).default;
const sessionService = (await import("../services/sessionService.js")).default;

const TEST_PREFIX = `test_m0a_${crypto.randomUUID().slice(0, 8)}`;

async function requestJson(baseUrl, pathname, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

describe("M0-A — Data Ownership & Security Hardening (PostgreSQL + Redis)", () => {
  let pool;
  let db;
  let redisClient;
  let server;
  let baseUrl;
  let userA;
  let userB;
  let authA;
  let authB;

  let goalA;
  let taskA;
  let taskANoHistory;
  let occA;
  let blockA;
  let blockACompleted;
  let routineA;
  let routineOccA;

  const origSessionStoreClient = sessionStoreDefault.getClient;
  const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
  const cookieName = getSessionCookieName(process.env);

  async function mintSession(user) {
    const authSessionRepo = new AuthSessionRepository({ getDb: () => db });
    const sessionAuthService = createSessionAuthService({
      sessionStore: sessionStoreDefault,
      authSessionRepository: authSessionRepo,
      hmacSecret: process.env.SESSION_HMAC_SECRET,
    });
    const created = await sessionAuthService.createSession({
      userId: user.id,
      authVersion: user.authVersion || 1,
      clientType: "web",
      rememberMe: false,
      userAgent: "TestAgent/1.0",
    });
    const csrf = deriveSessionCsrfToken(created.sessionId, process.env.SESSION_HMAC_SECRET);
    return {
      headers: {
        Cookie: `${cookieName}=${created.token}`,
        "X-CSRF-Token": csrf,
        Origin: "http://localhost:5173",
        "x-account-id": user.id,
      },
    };
  }

  before(async () => {
    pool = dbModule.getPgPool();
    db = dbModule.getDrizzleDb();
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    redisClient = await createRedisAdapter(process.env.REDIS_URL);
    sessionStoreDefault.getClient = () => redisClient;
    sessionStoreDefault.keyPrefix = TEST_PREFIX;

    const app = createApp({
      getRedisClient: () => redisClient,
      redisKeyPrefix: TEST_PREFIX,
      env: { ...process.env, ALLOWED_ORIGINS: "http://localhost:5173" },
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;

    userA = await userRepository.create({
      username: `m0a_a_${TEST_PREFIX.slice(-6)}`,
      email: `m0a_a_${TEST_PREFIX}@example.com`,
      password: "Password123!",
      fullName: "M0A User A",
      isEmailVerified: true,
    });
    userB = await userRepository.create({
      username: `m0a_b_${TEST_PREFIX.slice(-6)}`,
      email: `m0a_b_${TEST_PREFIX}@example.com`,
      password: "Password123!",
      fullName: "M0A User B",
      isEmailVerified: true,
    });

    authA = await mintSession(userA);
    authB = await mintSession(userB);

    goalA = await goalRepository.create(userA.id, {
      title: "User A Private Goal",
      description: "Secret goal",
    });

    taskA = await taskRepository.create(userA.id, {
      title: "User A Private Task",
      goalId: goalA.id,
      priority: "high",
      estimatedMinutes: 30,
      plannedProductDate: "2026-12-21",
    });

    taskANoHistory = await taskRepository.create(userA.id, {
      title: "User A Disposable Task",
      goalId: goalA.id,
      priority: "low",
      estimatedMinutes: 15,
    });

    occA = await taskOccurrenceRepository.upsert(userA.id, taskA.id, "2026-12-21", {
      taskSnapshot: {
        title: "User A Private Snapshot",
        priority: "high",
        estimatedMinutes: 30,
      },
      outcome: "pending",
      notes: "Confidential occurrence note",
    });

    const start = new Date("2026-12-21T09:00:00.000Z");
    const end = new Date("2026-12-21T09:30:00.000Z");
    blockA = await scheduleBlockRepository.create(userA.id, {
      taskId: taskA.id,
      date: "2026-12-21",
      startTime: start,
      endTime: end,
      durationMinutes: 30,
      status: "scheduled",
    });

    blockACompleted = await scheduleBlockRepository.create(userA.id, {
      taskId: taskA.id,
      date: "2026-12-21",
      startTime: new Date("2026-12-21T10:00:00.000Z"),
      endTime: new Date("2026-12-21T10:30:00.000Z"),
      durationMinutes: 30,
      status: "completed",
    });

    routineA = await routineRepository.create(userA.id, {
      title: "User A Morning Routine",
      recurrenceType: "daily",
      recurrenceDays: [1, 2, 3, 4, 5, 6, 7],
      startProductDate: "2026-12-01",
      estimatedMinutes: 20,
      steps: [{ title: "Step 1", sortOrder: 0 }],
    });

    routineOccA = await routineOccurrenceRepository.createOccurrenceWithSteps(
      userA.id,
      {
        routineId: routineA.id,
        productDate: "2026-12-21",
        snapshotTitle: routineA.title,
        snapshotGoalId: null,
      },
      [{ title: "Step 1", sortOrder: 0 }]
    );
    assert.ok(routineOccA?.id, "Fixture routine occurrence should be created");
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;

    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (redisClient?.close) {
      await redisClient.close().catch(() => null);
    }
    await dbModule.closePgPool().catch(() => null);
    await bootstrapAdminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [scratchDbName]
    );
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`);
    await bootstrapAdminPool.end();
  });

  it("Task Occurrence IDOR: enforces user ownership on repository & HTTP endpoint", async () => {
    // Unauthenticated request rejected
    const unauth = await requestJson(baseUrl, `/api/task-occurrences?taskId=${taskA.id}`);
    assert.equal(unauth.status, 401);

    // Owner retrieves own occurrence data
    const ownRes = await requestJson(baseUrl, `/api/task-occurrences?taskId=${taskA.id}`, {
      headers: authA.headers,
    });
    assert.equal(ownRes.status, 200);
    assert.equal(ownRes.data.occurrences.length, 1);
    assert.equal(ownRes.data.occurrences[0].id, occA.id);
    assert.equal(ownRes.data.occurrences[0].notes, "Confidential occurrence note");

    // Cross-user access blocked even with forged userId query param
    const crossRes = await requestJson(
      baseUrl,
      `/api/task-occurrences?taskId=${taskA.id}&userId=${userA.id}`,
      { headers: authB.headers }
    );
    assert.equal(crossRes.status, 200);
    assert.deepEqual(crossRes.data.occurrences, []);

    // Repository layer rejects missing userId and cross-user access
    const repoCross = await taskOccurrenceRepository.findByTaskId(userB.id, taskA.id);
    assert.deepEqual(repoCross, []);
    const repoNoUser = await taskOccurrenceRepository.findByTaskId(null, taskA.id);
    assert.deepEqual(repoNoUser, []);
    const repoMissingTask = await taskOccurrenceRepository.findByTaskId(
      userA.id,
      "00000000-0000-0000-0000-000000000000"
    );
    assert.deepEqual(repoMissingTask, []);
    const repoInvalidTask = await taskOccurrenceRepository.findByTaskId(userA.id, "not-a-uuid");
    assert.deepEqual(repoInvalidTask, []);
  });

  it("Notes ownership: enforces repository, HTTP, composite FK, and column-level ON DELETE SET NULL", async () => {
    const richHtml = '<p><strong>Plan</strong></p><img src="data:image/png;base64,iVBORw0KGgo=" alt="dot" />';

    // User A creates note linked to own goal and task, preserving HTML + base64 image
    const createdA = await requestJson(baseUrl, "/api/notes", {
      method: "POST",
      headers: authA.headers,
      body: {
        title: "Owned Note",
        content: richHtml,
        goalId: goalA.id,
        taskId: taskA.id,
      },
    });
    assert.equal(createdA.status, 201);
    assert.equal(createdA.data.goalId, goalA.id);
    assert.equal(createdA.data.taskId, taskA.id);
    assert.equal(createdA.data.content, richHtml);

    // Nullable task/goal associations preserved
    const standalone = await requestJson(baseUrl, "/api/notes", {
      method: "POST",
      headers: authB.headers,
      body: { title: "Standalone B", content: "<p>Hello</p>", goalId: null, taskId: null },
    });
    assert.equal(standalone.status, 201);
    assert.equal(standalone.data.goalId, null);
    assert.equal(standalone.data.taskId, null);

    // Mismatched x-account-id still rejected
    const mismatch = await requestJson(baseUrl, "/api/notes", {
      method: "POST",
      headers: { ...authB.headers, "x-account-id": userA.id },
      body: { title: "Bad", content: "x" },
    });
    assert.equal(mismatch.status, 409);

    // User B cannot create note referencing User A's task or goal
    const crossTaskCreate = await requestJson(baseUrl, "/api/notes", {
      method: "POST",
      headers: authB.headers,
      body: { title: "Steal task", content: "x", taskId: taskA.id },
    });
    assert.equal(crossTaskCreate.status, 404);

    const crossGoalCreate = await requestJson(baseUrl, "/api/notes", {
      method: "POST",
      headers: authB.headers,
      body: { title: "Steal goal", content: "x", goalId: goalA.id },
    });
    assert.equal(crossGoalCreate.status, 404);

    // User B cannot update own note to reference User A's task or goal
    const crossTaskUpdate = await requestJson(baseUrl, `/api/notes/${standalone.data.id}`, {
      method: "PATCH",
      headers: authB.headers,
      body: { taskId: taskA.id },
    });
    assert.equal(crossTaskUpdate.status, 404);

    const crossGoalUpdate = await requestJson(baseUrl, `/api/notes/${standalone.data.id}`, {
      method: "PATCH",
      headers: authB.headers,
      body: { goalId: goalA.id },
    });
    assert.equal(crossGoalUpdate.status, 404);

    // Unchanged note content preserved
    const reloadedB = await notesRepository.findById(userB.id, standalone.data.id);
    assert.equal(reloadedB.taskId, null);
    assert.equal(reloadedB.goalId, null);
    assert.equal(reloadedB.content, "<p>Hello</p>");

    // Missing userId never falls back to unscoped query
    assert.equal(await notesRepository.findById(null, createdA.data.id), null);
    assert.equal(await notesRepository.update(null, createdA.data.id, { title: "Hijack" }), null);
    assert.equal(await notesRepository.delete(null, createdA.data.id), null);

    // Composite DB FKs reject cross-user SQL inserts directly (SQLSTATE 23503)
    await assert.rejects(
      pool.query(
        `INSERT INTO notes (user_id, task_id, content) VALUES ($1, $2, 'direct-sql-task')`,
        [userB.id, taskA.id]
      ),
      (err) => err.code === "23503"
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO notes (user_id, goal_id, content) VALUES ($1, $2, 'direct-sql-goal')`,
        [userB.id, goalA.id]
      ),
      (err) => err.code === "23503"
    );

    // Deleting a referenced task/goal sets ONLY task_id/goal_id to NULL, preserving user_id & note
    const tempGoal = await goalRepository.create(userA.id, { title: "Temp Goal" });
    const tempNote = await notesRepository.create(userA.id, {
      title: "Keep Me",
      content: richHtml,
      goalId: tempGoal.id,
      taskId: taskANoHistory.id,
    });
    await taskRepository.delete(userA.id, taskANoHistory.id);
    const afterTaskDel = await notesRepository.findById(userA.id, tempNote.id);
    assert.ok(afterTaskDel);
    assert.equal(afterTaskDel.userId, userA.id);
    assert.equal(afterTaskDel.taskId, null);
    assert.equal(afterTaskDel.goalId, tempGoal.id);
    assert.equal(afterTaskDel.content, richHtml);

    await goalRepository.delete(userA.id, tempGoal.id);
    const afterGoalDel = await notesRepository.findById(userA.id, tempNote.id);
    assert.ok(afterGoalDel);
    assert.equal(afterGoalDel.userId, userA.id);
    assert.equal(afterGoalDel.goalId, null);
    assert.equal(afterGoalDel.content, richHtml);
  });

  it("Session start: enforces explicit schedule-block ownership without status leakage", async () => {
    const basePayload = {
      sessionSegments: [
        { type: "focus", durationSeconds: 0, totalDurationSeconds: 1800 },
      ],
      plannedDuration: 1800,
    };

    // User B cannot start session on User A's scheduled OR completed block (both return 404 generic error)
    await assert.rejects(
      sessionService.start(userB.id, {
        ...basePayload,
        sessionId: `m0a-cross-${crypto.randomUUID().slice(0, 8)}`,
        scheduleBlockId: blockA.id,
      }),
      (err) => err.statusCode === 404 && err.message === "ScheduleBlock not found or access denied"
    );
    await assert.rejects(
      sessionService.start(userB.id, {
        ...basePayload,
        sessionId: `m0a-cross-done-${crypto.randomUUID().slice(0, 8)}`,
        scheduleBlockId: blockACompleted.id,
      }),
      (err) => err.statusCode === 404 && err.message === "ScheduleBlock not found or access denied"
    );

    // Missing and invalid schedule block IDs return 404
    await assert.rejects(
      sessionService.start(userA.id, {
        ...basePayload,
        sessionId: `m0a-miss-${crypto.randomUUID().slice(0, 8)}`,
        scheduleBlockId: "00000000-0000-0000-0000-000000000000",
      }),
      (err) => err.statusCode === 404 && err.message === "ScheduleBlock not found or access denied"
    );
    await assert.rejects(
      sessionService.start(userA.id, {
        ...basePayload,
        sessionId: `m0a-bad-${crypto.randomUUID().slice(0, 8)}`,
        scheduleBlockId: "invalid-block-id",
      }),
      (err) => err.statusCode === 404 && err.message === "ScheduleBlock not found or access denied"
    );

    // Owner CAN start session on own scheduled block
    const ownSession = await sessionService.start(userA.id, {
      ...basePayload,
      sessionId: `m0a-own-${crypto.randomUUID().slice(0, 8)}`,
      scheduleBlockId: blockA.id,
    });
    assert.ok(ownSession?.id);
    assert.equal(ownSession.userId, userA.id);
    assert.equal(ownSession.scheduleBlockId, blockA.id);
  });

  it("Routine occurrence repository: requires explicit (userId, occurrenceId) contract", async () => {
    // Valid owner call returns occurrence with steps
    const own = await routineOccurrenceRepository.findById(userA.id, routineOccA.id);
    assert.ok(own);
    assert.equal(own.id, routineOccA.id);
    assert.equal(own.userId, userA.id);
    assert.equal(own.steps.length, 1);

    // Non-owner returns null
    assert.equal(await routineOccurrenceRepository.findById(userB.id, routineOccA.id), null);

    // Ambiguous single-arg and swapped-order calls return null (never unscoped)
    assert.equal(await routineOccurrenceRepository.findById(routineOccA.id), null);
    assert.equal(await routineOccurrenceRepository.findById(routineOccA.id, userA.id), null);
    assert.equal(await routineOccurrenceRepository.findById(null, routineOccA.id), null);

    // skip / unskip still return hydrated occurrence for owner, null for non-owner
    assert.equal(await routineOccurrenceRepository.skipOccurrence(userB.id, routineOccA.id), null);
    const skipped = await routineOccurrenceRepository.skipOccurrence(userA.id, routineOccA.id);
    assert.equal(skipped?.status, "skipped");
    const unskipped = await routineOccurrenceRepository.unskipOccurrence(userA.id, routineOccA.id);
    assert.equal(unskipped?.status, "pending");

    // scheduleService enforces userId via findById(userId, routineOccurrenceId)
    await assert.rejects(
      scheduleService.createScheduleBlock(userB.id, {
        routineOccurrenceId: routineOccA.id,
        date: "2026-12-21",
        startTime: "2026-12-21T11:00:00.000Z",
        endTime: "2026-12-21T11:20:00.000Z",
      }),
      (err) => err.statusCode === 404
    );
  });
});
