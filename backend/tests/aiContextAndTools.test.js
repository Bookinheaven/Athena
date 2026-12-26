import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_m2_b2_test_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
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

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const scheduleBlockRepository = (
  await import("../repositories/scheduleBlockRepository.js")
).default;
const routineRepository = (await import("../repositories/routineRepository.js")).default;
const routineOccurrenceRepository = (
  await import("../repositories/routineOccurrenceRepository.js")
).default;
const { parseAiConfig } = await import("../config/aiConfig.js");
const {
  AI_ERROR_CODES,
  isAiProviderError,
  TOOL_LIMITS,
  createDomainTools,
  createContextAssembler,
  AI_CONTEXT_ALLOWLIST,
  isSensitiveKey,
  createMockProvider,
  createAiService,
} = await import("../services/ai/index.js");

const UNIT_USER_ID = "11111111-1111-4111-8111-111111111111";

function collectAllowlistKeys(spec, acc = []) {
  if (!spec || typeof spec !== "object") return acc;
  for (const [k, v] of Object.entries(spec)) {
    acc.push(k);
    if (v && typeof v === "object") {
      if (v.allow) collectAllowlistKeys(v.allow, acc);
      if (v.items?.allow) collectAllowlistKeys(v.items.allow, acc);
    }
  }
  return acc;
}

describe("M2 Batch 2 — Domain Tools Unit Validation, Timezones & Privacy", () => {
  it("keeps every AI_CONTEXT_ALLOWLIST key free of sensitive-key collisions", () => {
    const keys = collectAllowlistKeys(AI_CONTEXT_ALLOWLIST);
    for (const key of keys) {
      assert.equal(
        isSensitiveKey(key),
        false,
        `Allowlist key '${key}' unexpectedly matched isSensitiveKey()`
      );
    }
  });

  it("rejects model-supplied userId, SQL, unknown filters, and out-of-range limits", async () => {
    const tools = createDomainTools({
      taskRepository: {
        getOverviewCountsForDate: async () => ({}),
        findUnfinishedBounded: async () => ({ totalMatching: 0, tasks: [] }),
        findByIds: async () => [],
      },
      scheduleBlockRepository: { findByUserAndDate: async () => [] },
      routineOccurrenceRepository: { findByUserAndDate: async () => [] },
      sessionRepository: { findUserSessionsInDateRange: async () => [] },
      dailyStatsRepository: { findByUserAndDate: async () => null },
      streakRepository: { findByUserId: async () => null },
    });

    const authCtx = {
      userId: UNIT_USER_ID,
      timezone: "UTC",
      todayProductDate: "2026-12-25",
      now: new Date("2026-12-25T10:00:00Z"),
    };

    // Missing/invalid authenticated userId fails
    await assert.rejects(
      () => tools.getTodayOverview({ userId: "not-a-uuid", timezone: "UTC" }, {}),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );

    // Model-supplied userId / SQL / filters strictly rejected
    await assert.rejects(
      () => tools.getTodayOverview(authCtx, { userId: "other-user" }),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    await assert.rejects(
      () => tools.getUnfinishedTasks(authCtx, { sql: "SELECT * FROM users" }),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    await assert.rejects(
      () => tools.getUnfinishedTasks(authCtx, { limit: TOOL_LIMITS.maxTasks + 1 }),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    await assert.rejects(
      () => tools.getTodaySchedule(authCtx, { limit: 0 }),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    await assert.rejects(
      () => tools.getFocusSummary(authCtx, { rangeDays: 30 }),
      (err) => isAiProviderError(err) && err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
  });

  it("handles missing stats as null, unknown routine status honestly, and IST/DST day boundaries", async () => {
    const tools = createDomainTools({
      taskRepository: {
        getOverviewCountsForDate: async () => ({
          plannedTasksToday: 0,
          completedTasksToday: 0,
          unfinishedTasksToday: 0,
          overdueTasks: 0,
          totalUnfinishedTasks: 0,
        }),
        findUnfinishedBounded: async () => ({ totalMatching: 0, tasks: [] }),
        findByIds: async () => [],
      },
      scheduleBlockRepository: { findByUserAndDate: async () => [] },
      routineOccurrenceRepository: {
        findByUserAndDate: async () => [
          {
            id: "occ-1",
            snapshotTitle: "Morning Review",
            status: "completed",
            completedSteps: 2,
            totalSteps: 2,
            estimatedMinutes: 15,
            targetTime: "08:00:00",
          },
          {
            id: "occ-2",
            snapshotTitle: "Evening Wind Down",
            status: "weird_legacy_state",
            completedSteps: 0,
            totalSteps: 1,
          },
        ],
      },
      sessionRepository: {
        findUserSessionsInDateRange: async (_uid, startUtc, endUtc) => {
          // Record exact DST range check
          assert.ok(endUtc.getTime() > startUtc.getTime());
          return [];
        },
      },
      dailyStatsRepository: { findByUserAndDate: async () => null },
      streakRepository: { findByUserId: async () => null },
    });

    // 2026-12-20T19:00:00Z is already 2026-12-21 00:30 IST
    const istOverview = await tools.getTodayOverview({
      userId: UNIT_USER_ID,
      timezone: "Asia/Kolkata",
      now: new Date("2026-12-20T19:00:00.000Z"),
    });
    assert.equal(istOverview.productDate, "2026-12-21");
    assert.equal(istOverview.timezone, "Asia/Kolkata");
    assert.equal(istOverview.focusMinutesToday, null);
    assert.equal(istOverview.dailyTargetMinutes, null);
    assert.equal(istOverview.currentStreak, null);
    assert.equal(istOverview.routines[0].status, "completed");
    assert.equal(istOverview.routines[1].status, "unknown");

    // DST spring-forward day in America/New_York (2026-03-08 is a 23-hour day)
    const dstSummary = await tools.getFocusSummary(
      {
        userId: UNIT_USER_ID,
        timezone: "America/New_York",
        now: new Date("2026-03-08T16:00:00.000Z"),
      },
      { rangeDays: 1 }
    );
    assert.equal(dstSummary.queryWindow.startDate, "2026-03-08");
    assert.equal(dstSummary.queryWindow.endDate, "2026-03-08");
    assert.equal(dstSummary.totals.avgMood, null);
    assert.equal(dstSummary.totals.productivityScore, null);
  });

  it("enforces sensitive-field exclusion, description omission, and bounded byte budget", async () => {
    const manyTasks = Array.from({ length: 40 }, (_, i) => ({
      id: `task-${i}`,
      title: `Task ${i} ${"x".repeat(160)}`,
      description: "SUPER PRIVATE DESCRIPTION SHOULD NEVER APPEAR",
      status: "todo",
      priority: i % 3 === 0 ? "high" : "medium",
      estimatedMinutes: 30,
      dueDate: "2026-12-25",
      plannedProductDate: "2026-12-25",
      parentTaskId: null,
      password: "leak-attempt-password",
    }));

    const assembler = createContextAssembler({
      userRepository: {
        findById: async () => ({
          id: UNIT_USER_ID,
          email: "alice-secret@example.com",
          passwordHash: "$2b$12$secretHash",
          settings: { timezone: "UTC" },
        }),
      },
      domainTools: createDomainTools({
        taskRepository: {
          getOverviewCountsForDate: async () => ({
            plannedTasksToday: 40,
            completedTasksToday: 0,
            unfinishedTasksToday: 40,
            overdueTasks: 0,
            totalUnfinishedTasks: 40,
          }),
          findUnfinishedBounded: async (_uid, { limit }) => ({
            totalMatching: manyTasks.length,
            tasks: manyTasks.slice(0, limit),
          }),
          findByIds: async () => [],
        },
        scheduleBlockRepository: { findByUserAndDate: async () => [] },
        routineOccurrenceRepository: { findByUserAndDate: async () => [] },
        sessionRepository: { findUserSessionsInDateRange: async () => [] },
        dailyStatsRepository: { findByUserAndDate: async () => null },
        streakRepository: { findByUserId: async () => null },
      }),
      nowFn: () => new Date("2026-12-25T12:00:00.000Z"),
    });

    const assembled = await assembler.assembleAskAthenaContext({ userId: UNIT_USER_ID });
    const serialized = JSON.stringify(assembled.context);

    assert.ok(assembled.meta.byteLength <= 8192);
    assert.equal(assembled.meta.anyToolTruncated, true);
    assert.equal(serialized.includes("SUPER PRIVATE DESCRIPTION"), false);
    assert.equal(serialized.includes("alice-secret@example.com"), false);
    assert.equal(serialized.includes("$2b$12$secretHash"), false);
    assert.equal(serialized.includes("leak-attempt-password"), false);
    assert.equal(assembled.context.factsMeta.source, "athena_authenticated_context");
    assert.equal(assembled.context.factsMeta.factual, true);
  });

  it("enforces rateLimiter BEFORE invoking contextAssembler and rejects client-supplied context", async () => {
    let contextCalls = 0;
    const mockAssembler = {
      async assembleAskAthenaContext() {
        contextCalls += 1;
        return {
          context: { factsMeta: { source: "athena_authenticated_context", factual: true } },
          allowlist: AI_CONTEXT_ALLOWLIST,
          limits: { maxDepth: 5, maxTotalBytes: 8192 },
          meta: { source: "athena_authenticated_context", factual: true, timezone: "UTC" },
        };
      },
    };
    const blockingLimiter = {
      async consume() {
        return { success: false, limit: 15, remaining: 0, reset: Date.now() + 60000, retryAfterSec: 60 };
      },
    };
    const mockGuard = {
      async acquire() {
        return { acquired: true, async release() {} };
      },
    };

    const service = createAiService({
      aiConfig: parseAiConfig({ AI_PROVIDER: "mock" }),
      provider: createMockProvider(),
      consentResolver: async () => ({ consented: true, source: "user_settings" }),
      contextAssembler: mockAssembler,
      rateLimiter: blockingLimiter,
      concurrencyGuard: mockGuard,
    });

    // Rate-limited request must NOT run context DB queries
    await assert.rejects(
      () => service.executeStructured({ userId: UNIT_USER_ID, userPrompt: "Hi" }),
      (err) => err.code === AI_ERROR_CODES.AI_RATE_LIMITED && err.statusCode === 429
    );
    assert.equal(contextCalls, 0);

    // Client-supplied context must be rejected when server contextAssembler is active
    await assert.rejects(
      () =>
        service.executeStructured({
          userId: UNIT_USER_ID,
          userPrompt: "Hi",
          context: { forged: true },
        }),
      (err) => err.code === AI_ERROR_CODES.AI_INVALID_REQUEST
    );
    assert.equal(contextCalls, 0);
  });
});

describe("M2 Batch 2 — PostgreSQL Cross-User Isolation & Actual Focus Semantics", () => {
  let userA;
  let userB;
  let tools;
  let assembler;
  const TEST_NOW = new Date("2026-12-20T19:00:00.000Z"); // 2026-12-21 00:30 in Asia/Kolkata

  before(async () => {
    const db = dbModule.getDrizzleDb();
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    userA = await userRepository.create({
      username: "m2b2_alice",
      email: "m2b2_alice@example.com",
      password: "StrongPassword1!",
      fullName: "Alice M2B2",
      isEmailVerified: true,
      timezone: "Asia/Kolkata",
    });
    userB = await userRepository.create({
      username: "m2b2_bob",
      email: "m2b2_bob@example.com",
      password: "StrongPassword1!",
      fullName: "Bob M2B2",
      isEmailVerified: true,
      timezone: "UTC",
    });

    // Alice tasks: 1 overdue, 1 planned today (unfinished), 1 completed today, 1 cancelled
    const taskOverdue = await taskRepository.create(userA.id, {
      title: "Alice Overdue Task",
      description: "Alice private description",
      status: "todo",
      priority: "high",
      dueDate: "2026-12-19",
      estimatedMinutes: 45,
    });
    const taskToday = await taskRepository.create(userA.id, {
      title: "Alice Today Task",
      status: "todo",
      priority: "medium",
      customPlannedDate: "2026-12-21",
      dueDate: "2026-12-21",
      estimatedMinutes: 30,
    });
    await taskRepository.create(userA.id, {
      title: "Alice Done Task",
      status: "completed",
      priority: "low",
      customPlannedDate: "2026-12-21",
    });
    await taskRepository.create(userA.id, {
      title: "Alice Cancelled Task",
      status: "cancelled",
      priority: "low",
      customPlannedDate: "2026-12-21",
    });

    // Bob private task (must NEVER appear for Alice)
    await taskRepository.create(userB.id, {
      title: "Bob Secret Task",
      status: "todo",
      priority: "high",
      customPlannedDate: "2026-12-21",
      dueDate: "2026-12-18",
    });

    // Alice schedule block (2026-12-21 09:00–09:45 IST = 03:30–04:15 UTC)
    await scheduleBlockRepository.create(userA.id, {
      taskId: taskToday.id,
      productDate: "2026-12-21",
      startTime: new Date("2026-12-21T03:30:00.000Z"),
      endTime: new Date("2026-12-21T04:15:00.000Z"),
      durationMinutes: 45,
      status: "scheduled",
    });
    // Bob schedule block
    const bobTask = (await taskRepository.findByUserId(userB.id))[0];
    await scheduleBlockRepository.create(userB.id, {
      taskId: bobTask.id,
      productDate: "2026-12-21",
      startTime: new Date("2026-12-21T10:00:00.000Z"),
      endTime: new Date("2026-12-21T11:00:00.000Z"),
      durationMinutes: 60,
      status: "scheduled",
    });

    // Alice routine occurrence on 2026-12-21
    const aliceRoutine = await routineRepository.create(
      userA.id,
      {
        title: "Alice Morning Routine",
        recurrenceType: "daily",
        recurrenceDays: [1, 2, 3, 4, 5, 6, 7],
        startProductDate: "2026-12-21",
        estimatedMinutes: 20,
      },
      [{ title: "Plan", sortOrder: 0, estimatedMinutes: 20 }]
    );
    const createdOcc = await routineOccurrenceRepository.createOccurrenceWithSteps(
      userA.id,
      {
        routineId: aliceRoutine.id,
        productDate: "2026-12-21",
        status: "pending",
        totalSteps: 1,
        completedSteps: 0,
        snapshotTitle: "Alice Morning Routine",
        estimatedMinutes: 20,
      },
      [{ title: "Plan", sortOrder: 0, status: "pending" }]
    );
    await db
      .update(schema.routineOccurrences)
      .set({ status: "completed", completedSteps: 1, completedAt: new Date("2026-12-20T18:50:00.000Z") })
      .where((await import("drizzle-orm")).eq(schema.routineOccurrences.id, createdOcc.id));

    // Alice abandoned/partial session: planned 1500s, actual elapsed 420s, outcome partially_completed -> todosCompleted MUST be null
    const [sessionRow] = await db
      .insert(schema.sessions)
      .values({
        userId: userA.id,
        clientSessionId: `m2b2_sess_${crypto.randomUUID().slice(0, 8)}`,
        title: "Alice Partial Session",
        status: "completed",
        completionType: "abandoned",
        sessionTaskOutcome: "partially_completed",
        startedAt: new Date("2026-12-20T18:45:00.000Z"), // 2026-12-21 00:15 IST
        endedAt: new Date("2026-12-20T18:52:00.000Z"),
        plannedDurationSeconds: 1500,
        durationSeconds: 420,
        totalFocusSeconds: 420,
        totalBreakSeconds: 60,
      })
      .returning();

    await db.insert(schema.sessionSegments).values([
      {
        sessionId: sessionRow.id,
        segmentIndex: 0,
        type: "focus",
        totalDurationSeconds: 1500,
        durationSeconds: 420,
        startedAt: new Date("2026-12-20T18:45:00.000Z"),
      },
      {
        sessionId: sessionRow.id,
        segmentIndex: 1,
        type: "break",
        totalDurationSeconds: 300,
        durationSeconds: 60,
        startedAt: new Date("2026-12-20T18:52:00.000Z"),
      },
    ]);
    await db.insert(schema.sessionTasks).values({
      sessionId: sessionRow.id,
      taskId: taskOverdue.id,
      snapshotTitle: taskOverdue.title,
    });

    // Bob session (must NEVER appear for Alice)
    await db.insert(schema.sessions).values({
      userId: userB.id,
      clientSessionId: `m2b2_bob_${crypto.randomUUID().slice(0, 8)}`,
      title: "Bob Private Session",
      status: "completed",
      completionType: "completed",
      startedAt: new Date("2026-12-20T18:40:00.000Z"),
      endedAt: new Date("2026-12-20T19:00:00.000Z"),
      plannedDurationSeconds: 1200,
      durationSeconds: 1200,
      totalFocusSeconds: 1200,
      totalBreakSeconds: 0,
    });

    tools = createDomainTools();
    assembler = createContextAssembler({
      userRepository,
      domainTools: tools,
      nowFn: () => TEST_NOW,
    });
  });

  after(async () => {
    await dbModule.closePgPool().catch(() => null);
    await bootstrapAdminPool
      .query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [scratchDbName]
      )
      .catch(() => null);
    await bootstrapAdminPool
      .query(`DROP DATABASE IF EXISTS "${scratchDbName}"`)
      .catch(() => null);
    await bootstrapAdminPool.end().catch(() => null);
  });

  it("isolates User A and User B across all 4 domain tools and assembled context", async () => {
    const assembledA = await assembler.assembleAskAthenaContext({ userId: userA.id });
    const serializedA = JSON.stringify(assembledA.context);

    // IST timezone boundary verified
    assert.equal(assembledA.meta.timezone, "Asia/Kolkata");
    assert.equal(assembledA.meta.productDate, "2026-12-21");

    // Counts reflect Alice's actual data only
    assert.deepEqual(assembledA.context.todayOverview.counts, {
      plannedTasksToday: 2, // Today Task + Done Task (cancelled excluded)
      completedTasksToday: 1,
      unfinishedTasksToday: 1,
      overdueTasks: 1,
      totalUnfinishedTasks: 2,
      scheduledBlocksToday: 1,
      routinesPlannedToday: 1,
      routinesCompletedToday: 1,
    });

    // Unfinished tasks sorted overdue-first and omit completed/cancelled/Bob
    assert.deepEqual(
      assembledA.context.unfinishedTasks.tasks.map((t) => t.title),
      ["Alice Overdue Task", "Alice Today Task"]
    );
    assert.equal(assembledA.context.todaySchedule.remainingScheduledMinutes, 45);
    assert.equal(assembledA.context.todaySchedule.blocks[0].title, "Alice Today Task");
    assert.equal(assembledA.context.todaySchedule.blocks[0].startTime, "09:00");
    assert.equal(assembledA.context.todaySchedule.blocks[0].endTime, "09:45");

    // Actual vs planned focus duration strictly separated; partial outcome todosCompleted = null
    const focusA = assembledA.context.focusSummary;
    assert.equal(focusA.totals.sessionsCount, 1);
    assert.equal(focusA.totals.sessionsCompleted, 0);
    assert.equal(focusA.totals.actualFocusSeconds, 420);
    assert.equal(focusA.totals.actualBreakSeconds, 60);
    assert.equal(focusA.totals.plannedFocusSeconds, 1500);
    assert.equal(focusA.recentSessions[0].todosCompleted, null);
    assert.equal(focusA.recentSessions[0].todoCompletionStatus, "partially_completed");

    // Zero leakage of Bob's records, Alice's email, or task description
    assert.equal(serializedA.includes("Bob"), false);
    assert.equal(serializedA.includes("m2b2_alice@example.com"), false);
    assert.equal(serializedA.includes("Alice private description"), false);

    // User B sees strictly Bob's own data in UTC
    const overviewB = await tools.getTodayOverview({
      userId: userB.id,
      timezone: "UTC",
      now: TEST_NOW,
    });
    assert.equal(overviewB.productDate, "2026-12-20");
    assert.equal(overviewB.counts.totalUnfinishedTasks, 1);
    assert.equal(overviewB.counts.overdueTasks, 1);
    assert.equal(overviewB.counts.routinesPlannedToday, 0);
  });

  it("bounds SQL task retrieval, preserves parent-child hierarchy, and enforces overdue/today ordering at scale", async () => {
    const db = dbModule.getDrizzleDb();
    const scaleUser = await userRepository.create({
      username: "m2b2_scale",
      email: "m2b2_scale@example.com",
      password: "StrongPassword1!",
      fullName: "Scale User",
      isEmailVerified: true,
      timezone: "UTC",
    });

    // Seed parent + child hierarchy (child overdue)
    const parentTask = await taskRepository.create(scaleUser.id, {
      title: "Scale Parent Project",
      status: "todo",
      priority: "medium",
      customPlannedDate: "2026-12-21",
    });
    const childOverdue = await taskRepository.create(scaleUser.id, {
      title: "Scale Overdue Child",
      status: "in-progress",
      priority: "high",
      parentTaskId: parentTask.id,
      dueDate: "2026-12-10",
    });

    // Seed 60 bulk backlog tasks + 10 completed + 5 cancelled tasks
    const bulkRows = [];
    for (let i = 0; i < 60; i += 1) {
      bulkRows.push({
        userId: scaleUser.id,
        title: `Bulk Backlog ${String(i).padStart(2, "0")}`,
        description: "Should never be projected",
        status: "todo",
        priority: i < 10 ? "high" : "low",
        dueDate: i < 5 ? "2026-12-25" : null,
        plannedProductDate: i === 55 ? "2026-12-21" : null,
      });
    }
    for (let i = 0; i < 10; i += 1) {
      bulkRows.push({
        userId: scaleUser.id,
        title: `Bulk Completed ${i}`,
        status: "completed",
        priority: "high",
        plannedProductDate: "2026-12-21",
        completedAt: new Date("2026-12-21T01:00:00Z"),
      });
    }
    for (let i = 0; i < 5; i += 1) {
      bulkRows.push({
        userId: scaleUser.id,
        title: `Bulk Cancelled ${i}`,
        status: "cancelled",
        priority: "high",
        plannedProductDate: "2026-12-21",
      });
    }
    await db.insert(schema.tasks).values(bulkRows);

    // Total unfinished = 1 parent + 1 child + 60 backlog = 62 (10 completed + 5 cancelled excluded)
    const counts = await taskRepository.getOverviewCountsForDate(scaleUser.id, "2026-12-21");
    assert.deepEqual(counts, {
      plannedTasksToday: 12, // parent + backlog 55 + 10 completed (5 cancelled excluded)
      completedTasksToday: 10,
      unfinishedTasksToday: 2, // parent + backlog 55
      overdueTasks: 1, // childOverdue only
      totalUnfinishedTasks: 62,
    });

    // SQL-bounded slice: request limit 5 (out of 62 unfinished)
    const sliced = await taskRepository.findUnfinishedBounded(scaleUser.id, {
      todayProductDate: "2026-12-21",
      limit: 5,
    });
    assert.equal(sliced.totalMatching, 62);
    assert.equal(sliced.tasks.length, 5);
    assert.equal(sliced.tasks[0].id, childOverdue.id); // overdue first
    assert.equal(sliced.tasks[0].parentTaskId, parentTask.id); // hierarchy preserved
    assert.equal(sliced.tasks[1].id, parentTask.id); // planned today medium beats planned today low
    assert.equal(sliced.tasks[2].title, "Bulk Backlog 55"); // planned today low beats unscheduled high
    assert.equal("description" in sliced.tasks[0], false); // description never selected

    // Overdue-only filter returns strictly 1 row
    const overdueOnly = await tools.getUnfinishedTasks(
      { userId: scaleUser.id, timezone: "UTC", todayProductDate: "2026-12-21", now: TEST_NOW },
      { includeOverdueOnly: true, limit: 15 }
    );
    assert.equal(overdueOnly.totalMatching, 1);
    assert.equal(overdueOnly.returnedCount, 1);
    assert.equal(overdueOnly.truncated, false);
    assert.equal(overdueOnly.tasks[0].id, childOverdue.id);
    assert.equal(overdueOnly.tasks[0].isSubtask, true);
    assert.equal(overdueOnly.tasks[0].parentTaskId, parentTask.id);

    // Verify tool never falls back to unbounded findByUserId
    const spyTools = createDomainTools({
      taskRepository: {
        findByUserId: async () => {
          throw new Error("Unbounded findByUserId must never be called!");
        },
        getOverviewCountsForDate: (uid, dt) => taskRepository.getOverviewCountsForDate(uid, dt),
        findUnfinishedBounded: (uid, opts) => taskRepository.findUnfinishedBounded(uid, opts),
        findByIds: (uid, ids) => taskRepository.findByIds(uid, ids),
      },
    });
    const safeRes = await spyTools.getUnfinishedTasks(
      { userId: scaleUser.id, timezone: "UTC", todayProductDate: "2026-12-21", now: TEST_NOW },
      { limit: 10 }
    );
    assert.equal(safeRes.totalMatching, 62);
    assert.equal(safeRes.returnedCount, 10);
    assert.equal(safeRes.truncated, true);

    const safeOverview = await spyTools.getTodayOverview(
      { userId: scaleUser.id, timezone: "UTC", todayProductDate: "2026-12-21", now: TEST_NOW },
      {}
    );
    assert.equal(safeOverview.counts.totalUnfinishedTasks, 62);
  });
});
