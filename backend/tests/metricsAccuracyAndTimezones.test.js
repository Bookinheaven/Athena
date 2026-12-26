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

const scratchDbName = `app_m0b_test_${Date.now()}`;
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
const sessionRepository = (await import("../repositories/sessionRepository.js")).default;
const dailyStatsRepository = (await import("../repositories/dailyStatsRepository.js")).default;
const scheduleBlockRepository = (await import("../repositories/scheduleBlockRepository.js")).default;
const scheduleService = (await import("../services/scheduleService.js")).default;
const transformSessionForDashboard = (await import("../utils/transformSessionForDashboard.js")).default;
const generateInsights = (await import("../utils/generateInsights.js")).default;
const streakService = (await import("../services/streakService.js")).default;
const routineRepository = (await import("../repositories/routineRepository.js")).default;
const routineOccurrenceRepository = (await import("../repositories/routineOccurrenceRepository.js")).default;
const taskOccurrenceRepository = (await import("../repositories/taskOccurrenceRepository.js")).default;

describe("M0-B — Data Accuracy, Semantic Corrections & Schedule Timezone (PostgreSQL)", () => {
  let db;
  let userA;
  let userB;
  let taskA;
  let taskIST;
  let taskLA;
  let istUser;
  let laUser;
  let noTzUser;

  before(async () => {
    db = dbModule.getDrizzleDb();
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    userA = await userRepository.create({
      username: "m0b_alice",
      email: "m0b_alice@example.com",
      password: "Password123!",
      fullName: "M0B Alice",
      isEmailVerified: true,
      timezone: "UTC",
    });
    userB = await userRepository.create({
      username: "m0b_bob",
      email: "m0b_bob@example.com",
      password: "Password123!",
      fullName: "M0B Bob",
      isEmailVerified: true,
      timezone: "UTC",
    });
    istUser = await userRepository.create({
      username: "m0b_ist",
      email: "m0b_ist@example.com",
      password: "Password123!",
      fullName: "M0B IST",
      isEmailVerified: true,
      timezone: "Asia/Kolkata",
    });
    laUser = await userRepository.create({
      username: "m0b_la",
      email: "m0b_la@example.com",
      password: "Password123!",
      fullName: "M0B LA",
      isEmailVerified: true,
      timezone: "America/Los_Angeles",
    });
    noTzUser = await userRepository.create({
      username: "m0b_notz",
      email: "m0b_notz@example.com",
      password: "Password123!",
      fullName: "M0B NoTz",
      isEmailVerified: true,
      timezone: "",
    });

    taskA = await taskRepository.create(userA.id, {
      title: "Deep Work Task",
      priority: "high",
      estimatedMinutes: 60,
    });
    taskIST = await taskRepository.create(istUser.id, {
      title: "IST Task",
      priority: "medium",
    });
    taskLA = await taskRepository.create(laUser.id, {
      title: "LA Task",
      priority: "medium",
    });
  });

  after(async () => {
    await dbModule.closePgPool().catch(() => null);
    await bootstrapAdminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [scratchDbName]
    );
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`);
    await bootstrapAdminPool.end();
  });

  async function seedSessionWithSegments({
    userId,
    title,
    startedAt = new Date("2026-12-20T10:00:00.000Z"),
    status = "completed",
    completionType = "completed",
    sessionTaskOutcome = null,
    plannedDurationSeconds = 1500,
    totalFocusSeconds = 0,
    totalBreakSeconds = 0,
    pauseCount = 0,
    segments = [],
    attachTaskId = null,
  }) {
    const [row] = await db
      .insert(schema.sessions)
      .values({
        userId,
        clientSessionId: `m0b-${crypto.randomUUID().slice(0, 10)}`,
        title,
        sessionType: attachTaskId ? "task" : "quick",
        status,
        completionType,
        sessionTaskOutcome,
        startedAt,
        endedAt: status === "completed" ? new Date(startedAt.getTime() + 1800_000) : null,
        plannedDurationSeconds,
        durationSeconds: totalFocusSeconds + totalBreakSeconds,
        totalFocusSeconds,
        totalBreakSeconds,
        totalFocusMinutes: Math.floor(totalFocusSeconds / 60),
        totalBreakMinutes: Math.floor(totalBreakSeconds / 60),
        pauseCount,
      })
      .returning();

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      await db.insert(schema.sessionSegments).values({
        sessionId: row.id,
        segmentIndex: i,
        type: seg.type,
        durationSeconds: seg.durationSeconds,
        totalDurationSeconds: seg.totalDurationSeconds,
        startedAt,
        completedAt: seg.completed ? new Date(startedAt.getTime() + seg.durationSeconds * 1000) : null,
      });
    }

    if (attachTaskId) {
      await db.insert(schema.sessionTasks).values({
        sessionId: row.id,
        taskId: attachTaskId,
        sortOrder: 0,
        snapshotTitle: "Snapshot Title",
        snapshotPriority: "high",
      });
    }

    return row;
  }

  it("uses actual elapsed segment duration (not planned) across completed, partial/abandoned, skipped breaks, paused, multi-segment, and zero-segment sessions", async () => {
    // 1. Fully completed multi-segment with skipped break
    const sMulti = await seedSessionWithSegments({
      userId: userA.id,
      title: "Multi-Segment Completed",
      completionType: "completed",
      sessionTaskOutcome: "completed",
      totalFocusSeconds: 3000,
      totalBreakSeconds: 0,
      pauseCount: 2,
      attachTaskId: taskA.id,
      segments: [
        { type: "focus", durationSeconds: 1500, totalDurationSeconds: 1500, completed: true },
        { type: "break", durationSeconds: 0, totalDurationSeconds: 300, completed: false },
        { type: "focus", durationSeconds: 1500, totalDurationSeconds: 1500, completed: true },
      ],
    });

    // 2. Abandoned session WITH explicit not_completed outcome (elapsed 420s of 1500s planned)
    const sAbandoned = await seedSessionWithSegments({
      userId: userA.id,
      title: "Abandoned Explicit Not Completed",
      completionType: "abandoned",
      sessionTaskOutcome: "not_completed",
      totalFocusSeconds: 420,
      totalBreakSeconds: 60,
      attachTaskId: taskA.id,
      segments: [
        { type: "focus", durationSeconds: 420, totalDurationSeconds: 1500, completed: false },
        { type: "break", durationSeconds: 60, totalDurationSeconds: 300, completed: false },
      ],
    });

    // 2b. Abandoned session WITHOUT explicit task outcome -> must NOT infer 0 completed (null)
    const sAbandonedNoOutcome = await seedSessionWithSegments({
      userId: userA.id,
      title: "Abandoned No Outcome",
      completionType: "abandoned",
      sessionTaskOutcome: null,
      totalFocusSeconds: 300,
      totalBreakSeconds: 0,
      attachTaskId: taskA.id,
      segments: [
        { type: "focus", durationSeconds: 300, totalDurationSeconds: 1500, completed: false },
      ],
    });

    // 2c. Skipped session WITHOUT explicit task outcome -> null
    const sSkippedNoOutcome = await seedSessionWithSegments({
      userId: userA.id,
      title: "Skipped No Outcome",
      completionType: "skipped",
      sessionTaskOutcome: null,
      totalFocusSeconds: 0,
      totalBreakSeconds: 0,
      attachTaskId: taskA.id,
      segments: [
        { type: "focus", durationSeconds: 0, totalDurationSeconds: 1500, completed: false },
      ],
    });

    // 3. Multi-task session with partially_completed outcome -> null (per-task counts unknown)
    const taskA2 = await taskRepository.create(userA.id, { title: "Second Task For Multi" });
    const sPartialTask = await seedSessionWithSegments({
      userId: userA.id,
      title: "Partial Multi-Task Outcome",
      completionType: "completed",
      sessionTaskOutcome: "partially_completed",
      totalFocusSeconds: 900,
      totalBreakSeconds: 180,
      attachTaskId: taskA.id,
      segments: [
        { type: "focus", durationSeconds: 900, totalDurationSeconds: 1500, completed: true },
        { type: "break", durationSeconds: 180, totalDurationSeconds: 300, completed: true },
      ],
    });
    await db.insert(schema.sessionTasks).values({
      sessionId: sPartialTask.id,
      taskId: taskA2.id,
      sortOrder: 1,
      snapshotTitle: "Second Task Snapshot",
      snapshotPriority: "medium",
    });

    // 4. Completed with missing/unavailable task outcome (null)
    const sUnknownOutcome = await seedSessionWithSegments({
      userId: userA.id,
      title: "Unknown Task Outcome",
      completionType: "completed",
      sessionTaskOutcome: null,
      totalFocusSeconds: 600,
      totalBreakSeconds: 0,
      attachTaskId: taskA.id,
      segments: [
        { type: "focus", durationSeconds: 600, totalDurationSeconds: 1500, completed: true },
      ],
    });

    // 5. Session with zero segment rows (falls back to sessions.total_focus_seconds, not planned)
    const sNoSegs = await seedSessionWithSegments({
      userId: userA.id,
      title: "Zero Segment Rows",
      completionType: "abandoned",
      plannedDurationSeconds: 3600,
      totalFocusSeconds: 300,
      totalBreakSeconds: 45,
      segments: [],
    });

    const summaries = await sessionRepository.findUserSessionDashboardSummaries(userA.id);
    const byId = new Map(summaries.map((s) => [s.id, s]));

    assert.equal(byId.get(sMulti.id).actualFocusDuration, 3000);
    assert.equal(byId.get(sMulti.id).actualBreakDuration, 0);
    assert.equal(byId.get(sMulti.id).plannedFocusDuration, 3000);
    assert.equal(byId.get(sMulti.id).plannedBreakDuration, 300);
    assert.equal(byId.get(sMulti.id).todosCompleted, 1);
    assert.equal(byId.get(sMulti.id).todosTotal, 1);
    assert.equal(byId.get(sMulti.id).todoCompletionStatus, "completed");

    assert.equal(byId.get(sAbandoned.id).actualFocusDuration, 420);
    assert.equal(byId.get(sAbandoned.id).actualBreakDuration, 60);
    assert.equal(byId.get(sAbandoned.id).plannedFocusDuration, 1500);
    assert.equal(byId.get(sAbandoned.id).todosCompleted, 0);
    assert.equal(byId.get(sAbandoned.id).todosTotal, 1);
    assert.equal(byId.get(sAbandoned.id).todoCompletionStatus, "not_completed");

    assert.equal(byId.get(sAbandonedNoOutcome.id).todosCompleted, null);
    assert.equal(byId.get(sAbandonedNoOutcome.id).todosTotal, 1);
    assert.equal(byId.get(sAbandonedNoOutcome.id).todoCompletionStatus, "abandoned");

    assert.equal(byId.get(sSkippedNoOutcome.id).todosCompleted, null);
    assert.equal(byId.get(sSkippedNoOutcome.id).todosTotal, 1);
    assert.equal(byId.get(sSkippedNoOutcome.id).todoCompletionStatus, "skipped");

    assert.equal(byId.get(sPartialTask.id).actualFocusDuration, 900);
    assert.equal(byId.get(sPartialTask.id).actualBreakDuration, 180);
    assert.equal(byId.get(sPartialTask.id).todosCompleted, null);
    assert.equal(byId.get(sPartialTask.id).todosTotal, 2);
    assert.equal(byId.get(sPartialTask.id).todoCompletionStatus, "partially_completed");

    assert.equal(byId.get(sUnknownOutcome.id).actualFocusDuration, 600);
    assert.equal(byId.get(sUnknownOutcome.id).todosCompleted, null);
    assert.equal(byId.get(sUnknownOutcome.id).todosTotal, 1);
    assert.equal(byId.get(sUnknownOutcome.id).todoCompletionStatus, "unknown");

    assert.equal(byId.get(sNoSegs.id).actualFocusDuration, 300);
    assert.equal(byId.get(sNoSegs.id).actualBreakDuration, 45);
    assert.equal(byId.get(sNoSegs.id).todosCompleted, 0);
    assert.equal(byId.get(sNoSegs.id).todosTotal, 0);
    assert.equal(byId.get(sNoSegs.id).todoCompletionStatus, "none");

    // Hydrated session.todos status is never hardcoded to "Completed" or inferred from termination
    const hydratedAbandoned = await sessionRepository.findByClientSessionId(userA.id, sAbandoned.clientSessionId);
    assert.equal(hydratedAbandoned.todos[0].status, "Not Completed");
    const hydratedAbandonedUnknown = await sessionRepository.findByClientSessionId(userA.id, sAbandonedNoOutcome.clientSessionId);
    assert.equal(hydratedAbandonedUnknown.todos[0].status, "Unknown");
    const hydratedUnknown = await sessionRepository.findByClientSessionId(userA.id, sUnknownOutcome.clientSessionId);
    assert.equal(hydratedUnknown.todos[0].status, "Unknown");
    const hydratedPartial = await sessionRepository.findByClientSessionId(userA.id, sPartialTask.clientSessionId);
    assert.equal(hydratedPartial.todos[0].status, "Partially Completed");
    const hydratedCompleted = await sessionRepository.findByClientSessionId(userA.id, sMulti.clientSessionId);
    assert.equal(hydratedCompleted.todos[0].status, "Completed");

    // transformSessionForDashboard uses actual duration, never totalDuration, and returns null on abandoned without explicit outcome
    const transformed = transformSessionForDashboard({
      id: "legacy-1",
      completionType: "abandoned",
      sessionTaskOutcome: null,
      sessionSegments: [
        { type: "focus", duration: 180, totalDuration: 1500, completedAt: null },
        { type: "break", duration: 0, totalDuration: 300, completedAt: null },
      ],
      todos: [{ id: "t1", status: "Completed" }],
    });
    assert.equal(transformed.actualFocusDuration, 180);
    assert.equal(transformed.actualBreakDuration, 0);
    assert.equal(transformed.plannedFocusDuration, 1500);
    assert.equal(transformed.todosCompleted, null);
    assert.equal(transformed.todoCompletionStatus, "abandoned");

    // generateInsights avgTodosCompleted excludes ALL null/unknown outcomes (partial, abandoned-no-outcome, skipped-no-outcome, unknown)
    const insights = await generateInsights(userA.id, summaries, {
      timezone: "UTC",
      asOfDate: new Date("2026-12-20T23:59:00.000Z"),
    });
    // Known numeric sessions: sMulti(1), sAbandoned(0), sNoSegs(0) -> avg = 1/3 = 0.333... -> "0.3"
    assert.equal(insights.kpis.avgTodosCompleted, "0.3");
  });

  it("aligns generateInsights focusTrends strictly to the 7-day rolling window", async () => {
    const asOf = new Date("2026-12-20T12:00:00.000Z"); // Sun Dec 20; window is Mon Dec 14 .. Sun Dec 20
    const sessions = [
      {
        _isDashboardSummary: true,
        id: "old",
        startedAt: new Date("2026-12-13T10:00:00.000Z"), // Sun Dec 13 (8th day ago -> EXCLUDED!)
        createdAt: new Date("2026-12-13T10:00:00.000Z"),
        endedAt: new Date("2026-12-13T10:30:00.000Z"),
        status: "completed",
        completionType: "completed",
        actualFocusDuration: 1800,
        actualBreakDuration: 0,
        todosCompleted: 0,
      },
      {
        _isDashboardSummary: true,
        id: "start-boundary",
        startedAt: new Date("2026-12-14T00:00:00.000Z"), // Mon Dec 14 (start boundary -> INCLUDED!)
        createdAt: new Date("2026-12-14T00:00:00.000Z"),
        endedAt: new Date("2026-12-14T00:25:00.000Z"),
        status: "completed",
        completionType: "completed",
        actualFocusDuration: 1500,
        actualBreakDuration: 0,
        todosCompleted: 0,
      },
      {
        _isDashboardSummary: true,
        id: "end-boundary",
        startedAt: new Date("2026-12-20T11:00:00.000Z"), // Sun Dec 20 (end boundary -> INCLUDED!)
        createdAt: new Date("2026-12-20T11:00:00.000Z"),
        endedAt: new Date("2026-12-20T11:40:00.000Z"),
        status: "completed",
        completionType: "completed",
        actualFocusDuration: 2400,
        actualBreakDuration: 0,
        todosCompleted: 0,
      },
    ];

    const insights = await generateInsights(userA.id, sessions, {
      timezone: "UTC",
      asOfDate: asOf,
    });
    assert.deepEqual(insights.focusTrends.find((d) => d.day === "Mon"), { day: "Mon", focusTime: 25 });
    assert.deepEqual(insights.focusTrends.find((d) => d.day === "Sun"), { day: "Sun", focusTime: 40 });
    assert.deepEqual(insights.focusTrends.find((d) => d.day === "Wed"), { day: "Wed", focusTime: 0 });
    // Matches dailyComparison.thisWeek identically
    for (const dayEntry of insights.focusTrends) {
      const cmp = insights.dailyComparison.find((d) => d.day === dayEntry.day);
      assert.equal(dayEntry.focusTime, cmp.thisWeek);
    }
  });

  it("distinguishes combined daily_stats.totalPlanned from task-only tasksPlanned across tasks/routines combinations", async () => {
    // Raw dailyStatsRepository must NOT alias totalPlanned as tasksPlanned
    const saved = await dailyStatsRepository.upsert(userB.id, "2026-12-10", {
      totalPlanned: 3,
      effectivePlanned: 3,
      tasksCompleted: 1,
      focusMinutes: 30,
      sessionCount: 1,
      state: "green",
      resultType: "success",
    });
    assert.equal(saved.totalPlanned, 3);
    assert.equal(saved.commitmentsPlanned, 3);
    assert.equal(saved.tasksPlanned, undefined);

    // Seed monthly scenarios for userB: tasks only, routines only, both, zero, archived routine
    const routineActive = await routineRepository.create(userB.id, {
      title: "Daily Routine",
      recurrenceType: "daily",
      recurrenceDays: [1, 2, 3, 4, 5, 6, 7],
      startProductDate: "2026-12-01",
      estimatedMinutes: 15,
      steps: [{ title: "S1", sortOrder: 0 }],
    });
    const taskB = await taskRepository.create(userB.id, {
      title: "Task B",
      plannedProductDate: "2026-12-11",
    });

    // Dec 11: tasks only (1 task, 0 routines)
    await taskOccurrenceRepository.upsert(userB.id, taskB.id, "2026-12-11", {
      taskSnapshot: { title: "Task B", priority: "medium" },
      outcome: "completed",
    });
    await dailyStatsRepository.upsert(userB.id, "2026-12-11", {
      totalPlanned: 1, effectivePlanned: 1, tasksCompleted: 1, state: "green", resultType: "success",
    });

    // Dec 12: routines only (0 tasks, 1 active routine)
    await routineOccurrenceRepository.createOccurrenceWithSteps(
      userB.id,
      { routineId: routineActive.id, productDate: "2026-12-12", snapshotTitle: "Daily Routine" },
      [{ title: "S1", sortOrder: 0 }]
    );
    await dailyStatsRepository.upsert(userB.id, "2026-12-12", {
      totalPlanned: 1, effectivePlanned: 1, tasksCompleted: 0, state: "red", resultType: "failed",
    });

    // Dec 13: both (1 task + 1 active routine = 2 total)
    await taskOccurrenceRepository.upsert(userB.id, taskB.id, "2026-12-13", {
      taskSnapshot: { title: "Task B", priority: "medium" },
      outcome: "completed",
    });
    await routineOccurrenceRepository.createOccurrenceWithSteps(
      userB.id,
      { routineId: routineActive.id, productDate: "2026-12-13", snapshotTitle: "Daily Routine" },
      [{ title: "S1", sortOrder: 0 }]
    );
    await dailyStatsRepository.upsert(userB.id, "2026-12-13", {
      totalPlanned: 2, effectivePlanned: 2, tasksCompleted: 1, state: "yellow", resultType: "partial",
    });

    // Dec 14: zero planned commitments
    await dailyStatsRepository.upsert(userB.id, "2026-12-14", {
      totalPlanned: 0, effectivePlanned: 0, tasksCompleted: 0, state: "neutral", resultType: "neutral",
    });

    const monthly = await streakService.getMonthlyStats(userB.id, 2026, 12, "UTC");
    const byDate = new Map(monthly.map((m) => [m.productDate, m]));

    assert.equal(byDate.get("2026-12-11").tasksPlanned, 1);
    assert.equal(byDate.get("2026-12-11").routinesPlanned, 0);
    assert.equal(byDate.get("2026-12-11").commitmentsPlanned, 1);

    assert.equal(byDate.get("2026-12-12").tasksPlanned, 0);
    assert.equal(byDate.get("2026-12-12").routinesPlanned, 1);
    assert.equal(byDate.get("2026-12-12").commitmentsPlanned, 1);

    assert.equal(byDate.get("2026-12-13").tasksPlanned, 1);
    assert.equal(byDate.get("2026-12-13").routinesPlanned, 1);
    assert.equal(byDate.get("2026-12-13").commitmentsPlanned, 2);

    assert.equal(byDate.get("2026-12-14").tasksPlanned, 0);
    assert.equal(byDate.get("2026-12-14").routinesPlanned, 0);
    assert.equal(byDate.get("2026-12-14").commitmentsPlanned, 0);
  });

  it("derives omitted schedule block date from user IANA timezone (IST, LA, explicit, invalid/missing, DST)", async () => {
    // 2026-12-20T20:00:00Z = 2026-12-21 01:30 IST (next day ahead of UTC)
    const istBlock = await scheduleService.createScheduleBlock(istUser.id, {
      taskId: taskIST.id,
      startTime: "2026-12-20T20:00:00.000Z",
      endTime: "2026-12-20T20:45:00.000Z",
    });
    assert.equal(istBlock.productDate, "2026-12-21");

    // 2026-12-21T02:00:00Z = 2026-12-20 18:00 PST (previous day behind UTC)
    const laBlock = await scheduleService.createScheduleBlock(laUser.id, {
      taskId: taskLA.id,
      startTime: "2026-12-21T02:00:00.000Z",
      endTime: "2026-12-21T03:00:00.000Z",
    });
    assert.equal(laBlock.productDate, "2026-12-20");

    // Explicit date preserved verbatim
    const explicitBlock = await scheduleService.createScheduleBlock(
      istUser.id,
      {
        taskId: taskIST.id,
        date: "2026-12-25",
        startTime: "2026-12-20T20:00:00.000Z",
        endTime: "2026-12-20T20:30:00.000Z",
      },
      "Asia/Kolkata"
    );
    assert.equal(explicitBlock.productDate, "2026-12-25");

    // Invalid timezone falls back safely to user's saved timezone (or UTC when missing)
    const badTzBlock = await scheduleService.createScheduleBlock(
      istUser.id,
      {
        taskId: taskIST.id,
        startTime: "2026-12-20T20:00:00.000Z",
        endTime: "2026-12-20T20:30:00.000Z",
      },
      "Not/A_Zone"
    );
    assert.equal(badTzBlock.productDate, "2026-12-21");

    const taskNoTz = await taskRepository.create(noTzUser.id, { title: "NoTZ Task" });
    const noTzBlock = await scheduleService.createScheduleBlock(
      noTzUser.id,
      {
        taskId: taskNoTz.id,
        startTime: "2026-12-20T20:00:00.000Z",
        endTime: "2026-12-20T20:30:00.000Z",
      },
      "invalid-tz"
    );
    assert.equal(noTzBlock.productDate, "2026-12-20");

    // DST transition: 2026-11-01T07:30:00Z = 2026-11-01 00:30 PDT (still Nov 1);
    // 2026-07-01T06:30:00Z = 2026-06-30 23:30 PDT (UTC-7 -> Jun 30) vs standard UTC-8!
    const dstBlock = await scheduleService.createScheduleBlock(laUser.id, {
      taskId: taskLA.id,
      startTime: "2026-07-01T06:30:00.000Z",
      endTime: "2026-07-01T07:00:00.000Z",
    });
    assert.equal(dstBlock.productDate, "2026-06-30");
  });

  it("removes unscoped scheduleBlockRepository lookups and enforces SQL-level ownership on *ForUser methods", async () => {
    assert.equal(scheduleBlockRepository.findById, undefined);
    assert.equal(scheduleBlockRepository.findByTaskId, undefined);

    const blkA = await scheduleBlockRepository.create(userA.id, {
      taskId: taskA.id,
      date: "2026-12-21",
      startTime: "2026-12-21T09:00:00.000Z",
      endTime: "2026-12-21T09:30:00.000Z",
      durationMinutes: 30,
    });

    assert.equal((await scheduleBlockRepository.findByIdForUser(userA.id, blkA.id))?.id, blkA.id);
    assert.equal(await scheduleBlockRepository.findByIdForUser(userB.id, blkA.id), null);
    assert.equal(await scheduleBlockRepository.findByIdForUser(null, blkA.id), null);

    assert.equal((await scheduleBlockRepository.findByTaskIdForUser(userA.id, taskA.id)).length, 1);
    assert.deepEqual(await scheduleBlockRepository.findByTaskIdForUser(userB.id, taskA.id), []);
    assert.deepEqual(await scheduleBlockRepository.findByTaskIdForUser(null, taskA.id), []);
  });
});
