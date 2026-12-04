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

const scratchDbName = `app_p4d1_test_${Date.now()}`;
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
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const dbModule = await import("../db/index.js");
const schema = await import("../db/schema/index.js");
const { default: sessionRepository, parsePaginationParams } = await import(
  "../repositories/sessionRepository.js"
);
const { default: userRepository } = await import("../repositories/userRepository.js");
const { default: generateInsights } = await import("../utils/generateInsights.js");
const { default: SessionService } = await import("../services/sessionService.js");

function instrumentPoolQueries(pool) {
  const executed = [];
  const origQuery = pool.query.bind(pool);
  pool.query = async (...args) => {
    const sqlText = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
    executed.push(sqlText);
    return origQuery(...args);
  };
  return {
    get count() {
      return executed.length;
    },
    get queries() {
      return executed;
    },
    reset() {
      executed.length = 0;
    },
    restore() {
      pool.query = origQuery;
    },
  };
}

describe("Phase 4D.1 — Session Repository Batch Hydration, Pagination & Insights Optimization", () => {
  let pool;
  let db;
  let userA;
  let userB;
  let userEqualTs;
  let emptyUser;

  let taskA1;
  let taskA2;
  let scheduleBlockFallback;
  let scheduleBlockWithSnapshot;
  let routineOcc;
  let routineStepOcc;
  const userASessionIds = [];
  const equalTsSessionIds = [];

  before(async () => {
    pool = dbModule.getPgPool();
    db = dbModule.getDrizzleDb();
    await migrate(db, { migrationsFolder: path.resolve(__dirname, "../db/migrations") });

    userA = await userRepository.create({
      username: "opt_user_a",
      email: "opt_a@example.com",
      password: "StrongPassword1!",
      fullName: "Optimization User A",
      isEmailVerified: true,
    });
    userB = await userRepository.create({
      username: "opt_user_b",
      email: "opt_b@example.com",
      password: "StrongPassword1!",
      fullName: "Optimization User B",
      isEmailVerified: true,
    });
    userEqualTs = await userRepository.create({
      username: "opt_user_eq",
      email: "opt_eq@example.com",
      password: "StrongPassword1!",
      fullName: "Equal Timestamp User",
      isEmailVerified: true,
    });
    emptyUser = await userRepository.create({
      username: "opt_user_empty",
      email: "opt_empty@example.com",
      password: "StrongPassword1!",
      fullName: "Empty User",
      isEmailVerified: true,
    });

    const [t1] = await db
      .insert(schema.tasks)
      .values({ userId: userA.id, title: "Write design doc", priority: "high" })
      .returning();
    const [t2] = await db
      .insert(schema.tasks)
      .values({ userId: userA.id, title: "Run benchmarks", priority: "medium" })
      .returning();
    taskA1 = t1;
    taskA2 = t2;

    const baseDay = new Date("2026-11-30T09:00:00.000Z");
    const [sbFallback] = await db
      .insert(schema.scheduleBlocks)
      .values({
        userId: userA.id,
        taskId: taskA1.id,
        productDate: "2026-11-30",
        startTime: new Date("2026-11-30T09:00:00.000Z"),
        endTime: new Date("2026-11-30T10:15:00.000Z"),
        durationMinutes: 75,
      })
      .returning();
    const [sbWithSnapshot] = await db
      .insert(schema.scheduleBlocks)
      .values({
        userId: userA.id,
        taskId: taskA2.id,
        productDate: "2026-11-30",
        startTime: new Date("2026-11-30T11:00:00.000Z"),
        endTime: new Date("2026-11-30T12:00:00.000Z"),
        durationMinutes: 60,
      })
      .returning();
    scheduleBlockFallback = sbFallback;
    scheduleBlockWithSnapshot = sbWithSnapshot;

    const [routineDef] = await db
      .insert(schema.routines)
      .values({
        userId: userA.id,
        title: "Morning Deep Work",
        startProductDate: "2026-11-30",
        recurrenceType: "daily",
      })
      .returning();
    const [rOcc] = await db
      .insert(schema.routineOccurrences)
      .values({
        userId: userA.id,
        routineId: routineDef.id,
        productDate: "2026-11-30",
        snapshotTitle: "Morning Deep Work Snapshot",
      })
      .returning();
    const [rStep] = await db
      .insert(schema.routineStepOccurrences)
      .values({
        occurrenceId: rOcc.id,
        title: "Step 1 — Outline Goals",
        sortOrder: 0,
      })
      .returning();
    routineOcc = rOcc;
    routineStepOcc = rStep;

    // Seed 25 sessions for User A (first with full children & fallbacks, last with no children)
    const now = Date.now();
    for (let i = 0; i < 25; i++) {
      const ts = new Date(now - i * 3600 * 1000);
      const isRich = i < 20;
      const useFallback = i % 5 === 0;
      const useSnapshot = i % 5 === 1;

      const [sess] = await db
        .insert(schema.sessions)
        .values({
          clientSessionId: `client_a_${i}`,
          userId: userA.id,
          scheduleBlockId: useFallback
            ? scheduleBlockFallback.id
            : useSnapshot
              ? scheduleBlockWithSnapshot.id
              : null,
          routineOccurrenceId: i === 0 ? routineOcc.id : null,
          routineStepOccurrenceId: i === 0 ? routineStepOcc.id : null,
          title: `Session A-${i}`,
          sessionType: i % 2 === 0 ? "task" : "quick",
          status: "completed",
          completionType: i % 3 === 0 ? "abandoned" : "completed",
          startedAt: ts,
          endedAt: new Date(ts.getTime() + 1500 * 1000),
          plannedDurationSeconds: 1500,
          durationSeconds: i % 2 === 0 ? 1500 : 900,
          totalFocusMinutes: 25,
          totalBreakMinutes: 5,
          snapshotScheduleDate: useFallback || useSnapshot ? "2026-11-30" : null,
          snapshotScheduleStartTime: useSnapshot ? new Date("2026-11-30T11:00:00.000Z") : null,
          snapshotScheduleEndTime: useSnapshot ? new Date("2026-11-30T11:45:00.000Z") : null,
          snapshotScheduleDurationMinutes: useFallback ? 0 : useSnapshot ? 45 : null,
          createdAt: ts,
          updatedAt: ts,
        })
        .returning();
      userASessionIds.push(sess.id);

      if (isRich) {
        // Insert tasks in reverse sortOrder to verify ascending sort_order batching
        await db.insert(schema.sessionTasks).values([
          {
            sessionId: sess.id,
            taskId: taskA2.id,
            sortOrder: 2,
            snapshotTitle: "Second Task",
            snapshotPriority: "low",
          },
          {
            sessionId: sess.id,
            taskId: taskA1.id,
            sortOrder: 0,
            snapshotTitle: "First Task",
            snapshotPriority: "high",
          },
        ]);

        // Insert segments in reverse segmentIndex order
        await db.insert(schema.sessionSegments).values([
          {
            sessionId: sess.id,
            segmentIndex: 1,
            type: "break",
            durationSeconds: 300,
            totalDurationSeconds: 300,
            startedAt: new Date(ts.getTime() + 1500 * 1000),
            completedAt: new Date(ts.getTime() + 1800 * 1000),
          },
          {
            sessionId: sess.id,
            segmentIndex: 0,
            type: "focus",
            durationSeconds: 1500,
            totalDurationSeconds: 1500,
            startedAt: ts,
            completedAt: new Date(ts.getTime() + 1500 * 1000),
          },
        ]);

        // Insert pause events in reverse startTime order
        await db.insert(schema.sessionPauseEvents).values([
          {
            sessionId: sess.id,
            clientPauseId: `p2_${i}`,
            startTime: new Date(ts.getTime() + 700 * 1000),
            endTime: new Date(ts.getTime() + 760 * 1000),
            durationSeconds: 60,
            reason: "Late Pause",
          },
          {
            sessionId: sess.id,
            clientPauseId: `p1_${i}`,
            startTime: new Date(ts.getTime() + 200 * 1000),
            endTime: new Date(ts.getTime() + 230 * 1000),
            durationSeconds: 30,
            reason: "Early Pause",
          },
        ]);

        if (i % 2 === 0) {
          await db.insert(schema.sessionFeedback).values({
            sessionId: sess.id,
            moodRating: 4,
            focusRating: 5,
            distractionsNotes: i % 4 === 0 ? "Slack" : "Phone",
          });
        }
      }
    }

    // Seed 5 sessions for User B (isolation check)
    for (let j = 0; j < 5; j++) {
      await db.insert(schema.sessions).values({
        clientSessionId: `client_b_${j}`,
        userId: userB.id,
        title: `Private B-${j}`,
        sessionType: "quick",
        status: "completed",
        startedAt: baseDay,
        createdAt: baseDay,
        updatedAt: baseDay,
      });
    }

    // Seed 12 sessions for userEqualTs with IDENTICAL started_at and created_at
    const equalTs = new Date("2026-11-29T14:00:00.000Z");
    for (let k = 0; k < 12; k++) {
      const [eqRow] = await db
        .insert(schema.sessions)
        .values({
          clientSessionId: `client_eq_${k}`,
          userId: userEqualTs.id,
          title: `Equal TS ${k}`,
          sessionType: "quick",
          status: "completed",
          startedAt: equalTs,
          createdAt: equalTs,
          updatedAt: equalTs,
        })
        .returning();
      equalTsSessionIds.push(eqRow.id);
    }
  });

  after(async () => {
    await dbModule.closePgPool();
    await bootstrapAdminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [scratchDbName]
    );
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`);
    await bootstrapAdminPool.end();
  });

  it("hydrates single & multiple sessions accurately with child ordering, schedule-block fallback, and empty-child handling", async () => {
    // Rich session with routine link + scheduleBlock fallback (snapshotDuration=0 -> 75 from schedule_blocks)
    const rich = await sessionRepository.findById(userASessionIds[0]);
    assert.ok(rich);
    assert.equal(rich.routineTitle, "Morning Deep Work Snapshot");
    assert.equal(rich.routineStepTitle, "Step 1 — Outline Goals");
    assert.equal(rich.scheduleSnapshot.durationMinutes, 75);
    assert.equal(rich.tasks.length, 2);
    assert.deepEqual(
      rich.tasks.map((t) => t.sortOrder),
      [0, 2]
    );
    assert.deepEqual(
      rich.sessionSegments.map((s) => s.segmentIndex),
      [0, 1]
    );
    assert.deepEqual(
      rich.pauseEvents.map((p) => p.reason),
      ["Early Pause", "Late Pause"]
    );
    assert.equal(rich.sessionFeedback?.moodRating, 4);

    // Non-fallback snapshot (snapshotDuration=45 preserved instead of block's 60)
    const withSnap = await sessionRepository.findById(userASessionIds[1]);
    assert.equal(withSnap.scheduleSnapshot.durationMinutes, 45);

    // Session with no children
    const barren = await sessionRepository.findById(userASessionIds[24]);
    assert.deepEqual(barren.tasks, []);
    assert.deepEqual(barren.sessionSegments, []);
    assert.deepEqual(barren.pauseEvents, []);
    assert.equal(barren.feedback, null);
    assert.equal(barren.routineTitle, null);

    // Empty result emits 0 child queries
    const tracker = instrumentPoolQueries(pool);
    try {
      const emptySessions = await sessionRepository.findUserSessions(emptyUser.id);
      assert.deepEqual(emptySessions, []);
      assert.equal(tracker.count, 1, "empty findUserSessions must execute only the header select");

      tracker.reset();
      const emptyHistory = await sessionRepository.findHistory(emptyUser.id, { page: 1, limit: 20 });
      assert.deepEqual(emptyHistory.sessions, []);
      assert.equal(emptyHistory.pagination.total, 0);
      assert.equal(tracker.count, 2, "empty findHistory must execute only sessions + count queries");
    } finally {
      tracker.restore();
    }
  });

  it("keeps SQL query count O(1) constant across increasing page sizes (no per-session N+1)", async () => {
    const tracker = instrumentPoolQueries(pool);
    try {
      tracker.reset();
      const p1 = await sessionRepository.findHistory(userA.id, { page: 1, limit: 1 });
      const q1 = tracker.count;
      assert.equal(p1.sessions.length, 1);

      tracker.reset();
      const p5 = await sessionRepository.findHistory(userA.id, { page: 1, limit: 5 });
      const q5 = tracker.count;
      assert.equal(p5.sessions.length, 5);

      tracker.reset();
      const p25 = await sessionRepository.findHistory(userA.id, { page: 1, limit: 25 });
      const q25 = tracker.count;
      assert.equal(p25.sessions.length, 25);

      // Previously p25 executed ~130+ queries; batched findHistory runs <= 9 queries total!
      console.log(`[Phase 4D.1] findHistory query counts -> limit=1: ${q1}, limit=5: ${q5}, limit=25: ${q25}`);
      assert.ok(q1 <= 9, `limit=1 ran ${q1} queries`);
      assert.ok(q5 <= 9, `limit=5 ran ${q5} queries`);
      assert.ok(q25 <= 9, `limit=25 ran ${q25} queries`);
      assert.equal(q25, q5, "25-session page must execute the exact same query count as 5-session page");

      // Chunking safety: smaller batchSize splits into bounded chunks instead of huge IN lists
      tracker.reset();
      const chunkedAll = await sessionRepository.findUserSessions(userA.id, { batchSize: 10 });
      assert.equal(chunkedAll.length, 25);
      // 25 sessions -> 3 batches (10, 10, 5) * 4 child tables + 1 header + optional lookups > 9
      assert.ok(tracker.count >= 13);
    } finally {
      tracker.restore();
    }
  });

  it("guarantees deterministic equal-timestamp pagination, input bounds, date range filtering, and user isolation", async () => {
    // Equal-timestamp pagination: 12 items across pages of 5 must yield zero duplicates and all 12 IDs
    const pg1 = await sessionRepository.findHistory(userEqualTs.id, { page: 1, limit: 5 });
    const pg2 = await sessionRepository.findHistory(userEqualTs.id, { page: 2, limit: 5 });
    const pg3 = await sessionRepository.findHistory(userEqualTs.id, { page: 3, limit: 5 });

    assert.equal(pg1.sessions.length, 5);
    assert.equal(pg2.sessions.length, 5);
    assert.equal(pg3.sessions.length, 2);
    assert.equal(pg1.pagination.hasNextPage, true);
    assert.equal(pg3.pagination.hasNextPage, false);

    const combinedIds = [
      ...pg1.sessions.map((s) => s.id),
      ...pg2.sessions.map((s) => s.id),
      ...pg3.sessions.map((s) => s.id),
    ];
    assert.equal(new Set(combinedIds).size, 12);
    assert.deepEqual(new Set(combinedIds), new Set(equalTsSessionIds));

    // User isolation: User B only sees their 5 sessions
    const userBPage = await SessionService.sessions(userB.id, { page: 1, limit: 50 });
    assert.equal(userBPage.sessions.length, 5);
    assert.ok(userBPage.sessions.every((s) => s.userId === userB.id));
    assert.equal(userBPage.pagination.total, 5);

    // Date-range filtering with batched hydration
    const startRange = new Date(Date.now() - 4.5 * 3600 * 1000);
    const endRange = new Date(Date.now() + 1000);
    const ranged = await sessionRepository.findUserSessionsInDateRange(
      userA.id,
      startRange,
      endRange
    );
    assert.equal(ranged.length, 5);

    // Pagination input clamping
    assert.deepEqual(parsePaginationParams({ page: "-5", limit: "999" }), {
      page: 1,
      limit: 100,
      skip: 0,
    });
    assert.deepEqual(parsePaginationParams({ page: "abc", limit: "0" }), {
      page: 1,
      limit: 20,
      skip: 0,
    });
  });

  it("computes generateInsights identically using lightweight batch summaries with minimal SQL queries", async () => {
    const tracker = instrumentPoolQueries(pool);
    let baselineInsights;
    let optimizedInsights;

    try {
      const fullHydrated = await sessionRepository.findUserSessions(userA.id);
      baselineInsights = await generateInsights(userA.id, fullHydrated);

      tracker.reset();
      const lightSummaries = await sessionRepository.findUserSessionDashboardSummaries(userA.id);
      const summaryQueryCount = tracker.count;
      optimizedInsights = await generateInsights(userA.id, lightSummaries);

      assert.equal(lightSummaries.length, 25);
      console.log(`[Phase 4D.1] findUserSessionDashboardSummaries query count -> ${summaryQueryCount} queries for ${lightSummaries.length} sessions`);
      // 1 header query + 3 grouped aggregate/feedback queries = 4 queries total!
      assert.equal(summaryQueryCount, 4);
      assert.deepEqual(optimizedInsights, baselineInsights);
    } finally {
      tracker.restore();
    }
  });

  it("captures valid PostgreSQL EXPLAIN (ANALYZE, BUFFERS) plans for paginated and batched child queries", async () => {
    const pageExplain = await pool.query(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT id, title, created_at FROM sessions
       WHERE user_id = $1
       ORDER BY started_at DESC, created_at DESC, id DESC
       LIMIT 20 OFFSET 0`,
      [userA.id]
    );
    assert.ok(pageExplain.rows.length > 0);
    console.log("[Phase 4D.1] EXPLAIN sessions page:\n" + pageExplain.rows.map((r) => r["QUERY PLAN"]).join("\n"));

    const childBatchExplain = await pool.query(
      `EXPLAIN (ANALYZE, BUFFERS)
       SELECT * FROM session_segments
       WHERE session_id = ANY($1::uuid[])
       ORDER BY segment_index ASC`,
      [userASessionIds.slice(0, 20)]
    );
    assert.ok(childBatchExplain.rows.length > 0);
    console.log("[Phase 4D.1] EXPLAIN child batch:\n" + childBatchExplain.rows.map((r) => r["QUERY PLAN"]).join("\n"));
  });
});
