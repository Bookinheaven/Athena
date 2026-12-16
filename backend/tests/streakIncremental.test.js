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

const scratchDbName = `app_p4d2_test_${Date.now()}`;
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
const { default: streakService } = await import("../services/streakService.js");
const { default: streakRepository } = await import("../repositories/streakRepository.js");
const { default: dailyStatsRepository } = await import("../repositories/dailyStatsRepository.js");
const { default: taskOccurrenceRepository } = await import("../repositories/taskOccurrenceRepository.js");
const { default: routineOccurrenceRepository } = await import("../repositories/routineOccurrenceRepository.js");
const { default: taskOccurrenceService } = await import("../services/taskOccurrenceService.js");
const { default: userRepository } = await import("../repositories/userRepository.js");
const { default: userService } = await import("../services/userService.js");
const { getProductDate } = await import("../utils/dateUtils.js");

function instrumentPoolQueries(pool) {
  const executed = [];
  const origQuery = pool.query.bind(pool);
  const origConnect = pool.connect.bind(pool);
  const patchedClients = new Set();
  let active = true;

  const recordQuery = (args) => {
    if (!active) return;
    const sqlText = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
    executed.push(sqlText.trim());
  };

  pool.query = (...args) => {
    recordQuery(args);
    return origQuery(...args);
  };

  pool.connect = (...args) => {
    // Callback mode (used internally by pg-pool.query): pass through since pool.query already records it
    if (typeof args[0] === "function") {
      return origConnect(...args);
    }
    return origConnect(...args).then((client) => {
      if (!patchedClients.has(client)) {
        patchedClients.add(client);
        const origClientQuery = client.query.bind(client);
        client.query = (...cArgs) => {
          recordQuery(cArgs);
          return origClientQuery(...cArgs);
        };
        client._p4d2RestoreQuery = () => {
          client.query = origClientQuery;
        };
      }
      return client;
    });
  };

  const isWriteSql = (sqlText) =>
    /^(INSERT|UPDATE|DELETE|TRUNCATE|ALTER|CREATE|DROP)\b/i.test(sqlText);

  return {
    get totalCount() {
      return executed.length;
    },
    get queries() {
      return executed;
    },
    get writeQueries() {
      return executed.filter(isWriteSql);
    },
    get readQueries() {
      return executed.filter((q) => !isWriteSql(q));
    },
    reset() {
      executed.length = 0;
    },
    restore() {
      active = false;
      pool.query = origQuery;
      pool.connect = origConnect;
      for (const c of patchedClients) {
        c._p4d2RestoreQuery?.();
      }
      patchedClients.clear();
    },
  };
}

function addDaysProductDate(pDate, deltaDays) {
  const dt = new Date(`${pDate}T00:00:00.000Z`);
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

/**
 * Independent full-history oracle reproducing pre-4D.2 full-replay semantics:
 * Reads ALL historical task_occurrences, routine_occurrences, and daily_stats < todayProductDate,
 * projects unfinalized past occurrences as 'missed', evaluates day-by-day from chronological day 0
 * to todayProductDate, and returns expected { currentStreak, longestStreak, lastCountedDate, dailyByDate, todayEval }.
 */
async function runFullHistoryOracle(pool, userId, todayProductDate, initialLongestStreak = 0, defaultTarget = 25) {
  const [taskRes, routineRes, statRes] = await Promise.all([
    pool.query(
      `SELECT id, product_date, outcome FROM task_occurrences WHERE user_id = $1 AND product_date <= $2::date ORDER BY product_date ASC`,
      [userId, todayProductDate]
    ),
    pool.query(
      `SELECT ro.id, ro.product_date, ro.status, r.status AS routine_status
       FROM routine_occurrences ro
       LEFT JOIN routines r ON ro.routine_id = r.id
       WHERE ro.user_id = $1 AND ro.product_date <= $2::date
       ORDER BY ro.product_date ASC`,
      [userId, todayProductDate]
    ),
    pool.query(
      `SELECT product_date, daily_target_minutes FROM daily_stats WHERE user_id = $1 AND product_date < $2::date ORDER BY product_date ASC`,
      [userId, todayProductDate]
    ),
  ]);

  const toDateStr = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

  const pastTasks = [];
  const todayTasks = [];
  for (const r of taskRes.rows) {
    const pDate = toDateStr(r.product_date);
    const mapped = {
      id: r.id,
      productDate: pDate,
      outcome: pDate < todayProductDate && r.outcome === "pending" ? "missed" : r.outcome,
    };
    if (pDate < todayProductDate) pastTasks.push(mapped);
    else if (pDate === todayProductDate) todayTasks.push(mapped);
  }

  const pastRoutines = [];
  const todayRoutines = [];
  for (const r of routineRes.rows) {
    const pDate = toDateStr(r.product_date);
    const status =
      pDate < todayProductDate && (r.status === "pending" || r.status === "in_progress")
        ? "missed"
        : r.status;
    const mapped = {
      id: r.id,
      productDate: pDate,
      status,
      routineStatus: r.routine_status || null,
    };
    if (pDate < todayProductDate) pastRoutines.push(mapped);
    else if (pDate === todayProductDate) todayRoutines.push(mapped);
  }

  const pastStats = statRes.rows.map((r) => ({
    productDate: toDateStr(r.product_date),
    dailyTargetMinutes: r.daily_target_minutes ?? defaultTarget,
  }));

  return streakService.replayStreakTimeline({
    pastTaskOccurrences: pastTasks,
    pastRoutineOccurrences: pastRoutines,
    pastStats,
    todayTaskOccurrences: todayTasks,
    todayRoutineOccurrences: todayRoutines,
    todayProductDate,
    startingRunningStreak: 0,
    initialLongestStreak,
    startingLastCountedDate: null,
    defaultDailyTargetMinutes: defaultTarget,
  });
}

describe("Phase 4D.2 — Incremental Streak Engine, Concurrency, Read Separation & Bounded Scaling", () => {
  let pool;
  let db;
  let userOracle;
  let userReadOnly;
  let userConcA;
  let userConcB;
  let userTz;

  before(async () => {
    pool = dbModule.getPgPool();
    db = dbModule.getDrizzleDb();
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    const mkUser = async (suffix, tz = "UTC") => {
      const tag = `${suffix}_${String(Date.now()).slice(-6)}`;
      const u = await userRepository.create({
        username: `p4_${tag}`.slice(0, 20),
        email: `p4_${tag}@test.local`,
        password: "StrongPassword1!",
        fullName: `Phase 4D.2 User ${suffix}`,
        isEmailVerified: true,
        role: "user",
        timezone: tz,
      });
      await streakRepository.createForUser(u.id);
      return u;
    };

    userOracle = await mkUser("oracle");
    userReadOnly = await mkUser("readonly");
    userConcA = await mkUser("conca");
    userConcB = await mkUser("concb");
    userTz = await mkUser("tz", "America/Los_Angeles");
  });

  after(async () => {
    try {
      await dbModule.closeDbConnections();
    } catch {}
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}" WITH (FORCE)`);
    await bootstrapAdminPool.end();
  });

  async function seedUserHistory(userId, startDate, dayCount, patternFn) {
    const [task] = await db
      .insert(schema.tasks)
      .values({
        userId,
        title: "Seeded Daily Habit Task",
        priority: "medium",
      })
      .returning();

    const [routine] = await db
      .insert(schema.routines)
      .values({
        userId,
        title: "Seeded Routine",
        recurrenceType: "daily",
        startProductDate: startDate,
        status: "active",
      })
      .returning();

    const taskOccValues = [];
    const routineOccValues = [];
    const statValues = [];

    let running = 0;
    let longest = 0;
    let lastGreen = null;

    for (let i = 0; i < dayCount; i++) {
      const pDate = addDaysProductDate(startDate, i);
      const spec = patternFn(i, pDate);

      if (spec.tasks) {
        for (const outcome of spec.tasks) {
          taskOccValues.push({
            userId,
            taskId: task.id,
            productDate: pDate,
            outcome,
            snapshotTitle: "Seeded Task",
            snapshotPriority: "medium",
          });
        }
      }
      if (spec.routines) {
        for (const status of spec.routines) {
          routineOccValues.push({
            userId,
            routineId: routine.id,
            productDate: pDate,
            status,
            totalSteps: 1,
            completedSteps: status === "completed" ? 1 : 0,
            snapshotTitle: "Seeded Routine",
          });
        }
      }

      if (spec.prepopulateStats) {
        const evalRes = streakService.evaluateCommitmentsArray(
          (spec.tasks || []).map((o) => ({ outcome: o })),
          (spec.routines || []).map((s) => ({ status: s })),
          false
        );
        if (evalRes.state === "green") {
          running += 1;
          lastGreen = pDate;
          if (running > longest) longest = running;
        } else if (evalRes.state === "yellow" || evalRes.state === "red") {
          running = 0;
        }
        statValues.push({
          userId,
          productDate: pDate,
          focusMinutes: 25,
          sessionCount: 1,
          totalPlanned: evalRes.totalPlanned,
          effectivePlanned: evalRes.effectivePlanned,
          tasksCompleted: evalRes.tasksCompleted,
          tasksPartiallyCompleted: evalRes.tasksPartiallyCompleted,
          tasksRescheduled: evalRes.tasksRescheduled,
          tasksMissed: evalRes.tasksMissed,
          tasksCancelled: evalRes.tasksCancelled,
          dailyTargetMinutes: 25,
          completionRate: evalRes.completionRate.toFixed(4),
          state: evalRes.state,
          resultType: evalRes.resultType,
          streakCount: running,
          usedFreeze: 0,
        });
      }
    }

    // Batch insert via PostgreSQL parameters (chunked at 500 rows cleanly)
    for (let i = 0; i < taskOccValues.length; i += 500) {
      await db.insert(schema.taskOccurrences).values(taskOccValues.slice(i, i + 500));
    }
    for (let i = 0; i < routineOccValues.length; i += 500) {
      await db.insert(schema.routineOccurrences).values(routineOccValues.slice(i, i + 500));
    }
    for (let i = 0; i < statValues.length; i += 500) {
      await db.insert(schema.dailyStats).values(statValues.slice(i, i + 500));
    }

    if (statValues.length > 0) {
      const lastDate = addDaysProductDate(startDate, dayCount - 1);
      await streakRepository.update(userId, {
        currentStreak: running,
        longestStreak: longest,
        lastProcessedDate: lastDate,
        lastCountedDate: lastGreen,
      });
    }

    return { task, routine, running, longest, lastGreen };
  }

  it("matches full-history oracle across chains, thresholds, mixed routines, retroactive edits & idempotency", async () => {
    const startDate = "2026-10-01";
    // Create 6 distinct base days:
    // d0 (Oct 1): 1/1 completed -> green (streak 1)
    // d1 (Oct 2): 4/5 completed -> 80% green (streak 2)
    // d2 (Oct 3): cancelled + skipped routine -> neutral (streak stays 2)
    // d3 (Oct 4): partial (0.5) + completed (1.0) = 1.5/2 = 0.75 -> yellow -> breaks streak to 0!
    // d4 (Oct 5): 1/1 completed -> green (streak 1)
    // d5 (Oct 6): 1/1 pending (in past when today is Oct 7) -> transitions to missed/red on rollover
    const tasks = [];
    for (let i = 0; i < 6; i++) {
      const [t] = await db
        .insert(schema.tasks)
        .values({ userId: userOracle.id, title: `Oracle T${i}`, priority: "medium" })
        .returning();
      tasks.push(t);
    }

    const [activeRoutine] = await db
      .insert(schema.routines)
      .values({
        userId: userOracle.id,
        title: "Active Routine",
        recurrenceType: "daily",
        startProductDate: startDate,
        status: "active",
      })
      .returning();

    const [archivedRoutine] = await db
      .insert(schema.routines)
      .values({
        userId: userOracle.id,
        title: "Archived Routine",
        recurrenceType: "daily",
        startProductDate: startDate,
        status: "archived",
      })
      .returning();

    const d0 = "2026-10-01";
    const d1 = "2026-10-02";
    const d2 = "2026-10-03";
    const d3 = "2026-10-04";
    const d4 = "2026-10-05";
    const d5 = "2026-10-06";
    const d6 = "2026-10-07";

    // d0: 1 completed
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[0].id, d0, { outcome: "completed" });
    // d1: 4 completed + 1 missed = 80% + 1 archived pending routine (must be excluded)
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[0].id, d1, { outcome: "completed" });
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[1].id, d1, { outcome: "completed" });
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[2].id, d1, { outcome: "completed" });
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[3].id, d1, { outcome: "completed" });
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[4].id, d1, { outcome: "missed" });
    await db.insert(schema.routineOccurrences).values({
      userId: userOracle.id,
      routineId: archivedRoutine.id,
      productDate: d1,
      status: "missed",
      totalSteps: 1,
      completedSteps: 0,
      snapshotTitle: "Archived",
    });

    // d2: cancelled task + skipped routine -> neutral
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[0].id, d2, { outcome: "cancelled" });
    await db.insert(schema.routineOccurrences).values({
      userId: userOracle.id,
      routineId: activeRoutine.id,
      productDate: d2,
      status: "skipped",
      totalSteps: 1,
      completedSteps: 0,
      snapshotTitle: "Active",
    });

    // d3: 1 completed + 1 partially_completed -> 1.5/2 = 0.75 (yellow)
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[0].id, d3, { outcome: "completed" });
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[1].id, d3, { outcome: "partially_completed" });

    // d4: 1 active completed routine -> green
    await db.insert(schema.routineOccurrences).values({
      userId: userOracle.id,
      routineId: activeRoutine.id,
      productDate: d4,
      status: "completed",
      totalSteps: 1,
      completedSteps: 1,
      snapshotTitle: "Active",
    });

    // d5: 1 pending task (will rollover to missed when evaluating d6)
    const occD5 = await taskOccurrenceRepository.upsert(userOracle.id, tasks[0].id, d5, { outcome: "pending" });

    // Step A: First incremental evaluation on d5 (today = d5)
    let res = await streakService.processDailyStreak(userOracle.id, new Date(`${d5}T12:00:00.000Z`), "UTC");
    let oracle = await runFullHistoryOracle(pool, userOracle.id, d5);
    assert.equal(res.currentStreak, oracle.currentStreak);
    assert.equal(res.currentStreak, 1); // d4=1, d5 is still pending/neutral today
    assert.equal(res.longestStreak, 2); // d0..d1

    // Step B: Cross midnight to d6; d5 transitions pending->missed/red, breaking streak to 0!
    // Today d6 has 1 completed task -> currentStreak becomes 1!
    await taskOccurrenceRepository.upsert(userOracle.id, tasks[1].id, d6, { outcome: "completed" });
    res = await streakService.processDailyStreak(userOracle.id, new Date(`${d6}T12:00:00.000Z`), "UTC");
    oracle = await runFullHistoryOracle(pool, userOracle.id, d6, res.longestStreak);
    assert.equal(res.currentStreak, oracle.currentStreak);
    assert.equal(res.currentStreak, 1); // d5 broke, d6=green => 1

    const d5Stat = await dailyStatsRepository.findByUserAndDate(userOracle.id, d5);
    assert.equal(d5Stat.state, "red");
    assert.equal(d5Stat.streakCount, 0);

    // Step C: Retroactive completion of d5 missed task & d3 partially_completed -> completed!
    // First fix d5 -> now d4 (1) + d5 (2) + d6 (3) => currentStreak = 3!
    await taskOccurrenceRepository.update(occD5.id, { outcome: "completed" });
    res = await streakService.processDailyStreak(userOracle.id, new Date(`${d6}T14:00:00.000Z`), "UTC", {
      affectedDate: d5,
    });
    oracle = await runFullHistoryOracle(pool, userOracle.id, d6, res.longestStreak);
    assert.equal(res.currentStreak, oracle.currentStreak);
    assert.equal(res.currentStreak, 3);
    assert.equal(res.longestStreak, 3);

    // Now fix d3's partial task to completed -> d0(1), d1(2), d2(neutral:2), d3(3), d4(4), d5(5), d6(6) => streak = 6!
    const d3Occs = await taskOccurrenceRepository.findByUserAndDate(userOracle.id, d3);
    const partialD3 = d3Occs.find((o) => o.outcome === "partially_completed");
    await taskOccurrenceRepository.update(partialD3.id, { outcome: "completed" });
    res = await streakService.processDailyStreak(userOracle.id, new Date(`${d6}T15:00:00.000Z`), "UTC", {
      affectedDate: d3,
    });
    oracle = await runFullHistoryOracle(pool, userOracle.id, d6, res.longestStreak);
    assert.equal(res.currentStreak, 6);
    assert.equal(res.currentStreak, oracle.currentStreak);
    assert.equal(res.longestStreak, 6);

    // Step D: Retroactive uncompletion on d1 -> d1 becomes yellow (3/5), resetting running streak before d3..d6!
    // Expected: d0=1, d1=0, d2=0, d3=1, d4=2, d5=3, d6=4 => currentStreak=4!
    const d1Occs = await taskOccurrenceRepository.findByUserAndDate(userOracle.id, d1);
    const compD1 = d1Occs.find((o) => o.outcome === "completed");
    await taskOccurrenceRepository.update(compD1.id, { outcome: "pending" });
    res = await streakService.processDailyStreak(userOracle.id, new Date(`${d6}T16:00:00.000Z`), "UTC", {
      affectedDate: d1,
    });
    oracle = await runFullHistoryOracle(pool, userOracle.id, d6, res.longestStreak);
    assert.equal(res.currentStreak, 4);
    assert.equal(res.currentStreak, oracle.currentStreak);

    // Verify EVERY daily_stats row in PG matches oracle
    const allStats = await dailyStatsRepository.findByUserAndDateRange(userOracle.id, d0, d6);
    const byDate = new Map(allStats.map((s) => [s.productDate, s]));
    for (const u of oracle.pastDayUpdates) {
      assert.equal(byDate.get(u.productDate).state, u.statPayload.state, `State mismatch on ${u.productDate}`);
      assert.equal(byDate.get(u.productDate).streakCount, u.statPayload.streakCount, `Streak mismatch on ${u.productDate}`);
    }
    assert.equal(byDate.get(d6).streakCount, oracle.currentStreak);

    // Step E: Repeated idempotent call on d6 produces exact same state & 0 past daily_stats upserts
    const spy = instrumentPoolQueries(pool);
    try {
      const idemRes = await streakService.processDailyStreak(userOracle.id, new Date(`${d6}T17:00:00.000Z`), "UTC");
      assert.equal(idemRes.currentStreak, 4);
      const dailyStatWrites = spy.writeQueries.filter((q) => q.includes('"daily_stats"') || q.includes("daily_stats"));
      assert.equal(dailyStatWrites.length, 0, "Idempotent rerun with unchanged data should issue 0 daily_stats writes");
    } finally {
      spy.restore();
    }
  });

  it("enforces strictly read-only GET paths (0 DB writes) including across midnight rollover", async () => {
    const startDate = "2026-11-01";
    await seedUserHistory(userReadOnly.id, startDate, 5, (i) => ({
      tasks: i < 4 ? ["completed"] : ["pending"], // Day 5 pending
      prepopulateStats: i < 4, // processed up through Day 4!
    }));

    const day5 = "2026-11-05";
    const day6 = "2026-11-06";

    // Process Day 5 while it's Day 5 -> streak stays 4, lastProcessedDate = day5
    await streakService.processDailyStreak(userReadOnly.id, new Date(`${day5}T18:00:00.000Z`), "UTC");

    const spy = instrumentPoolQueries(pool);
    try {
      // 1. Same-day summary read -> 0 SQL writes
      spy.reset();
      const sameDaySummary = await streakService.getSummaryData(
        userReadOnly.id,
        new Date(`${day5}T19:00:00.000Z`),
        "UTC"
      );
      assert.equal(sameDaySummary.currentStreak, 4);
      assert.equal(spy.writeQueries.length, 0, "getSummaryData same-day must execute 0 write queries");

      // 2. Next morning (day6) summary read before any write -> projects broken streak (0) in memory with 0 SQL writes!
      spy.reset();
      const nextMorningSummary = await streakService.getSummaryData(
        userReadOnly.id,
        new Date(`${day6}T08:00:00.000Z`),
        "UTC"
      );
      assert.equal(nextMorningSummary.currentStreak, 0);
      assert.equal(spy.writeQueries.length, 0, "getSummaryData across midnight must execute 0 write queries");

      // Confirm DB still retains day5's untouched persisted state before write
      const persistedStreak = await streakRepository.findByUserId(userReadOnly.id);
      assert.equal(persistedStreak.lastProcessedDate, day5);

      // 3. getSpecificField -> 0 SQL writes (both present and absent streak row)
      spy.reset();
      const fieldVal = await streakService.getSpecificField(userReadOnly.id, "longestStreak");
      assert.equal(fieldVal.longestStreak, 4);
      const missingUserField = await streakService.getSpecificField(
        "00000000-0000-4000-8000-000000000999",
        "currentStreak"
      );
      assert.equal(missingUserField.currentStreak, 0);
      assert.equal(spy.writeQueries.length, 0, "getSpecificField must execute 0 write queries");

      // 4. getMonthlyStats -> 0 SQL writes
      spy.reset();
      const monthly = await streakService.getMonthlyStats(userReadOnly.id, 2026, 11, "UTC");
      assert.ok(monthly.length >= 4);
      assert.equal(spy.writeQueries.length, 0, "getMonthlyStats must execute 0 write queries");

      // 5. taskOccurrenceService.getOccurrences -> 0 SQL writes & projects virtual missed for past date
      spy.reset();
      const pastOccs = await taskOccurrenceService.getOccurrences(
        userReadOnly.id,
        { date: day5 },
        "UTC"
      );
      assert.equal(pastOccs.length, 1);
      assert.equal(pastOccs[0].outcome, "missed");
      assert.equal(spy.writeQueries.length, 0, "getOccurrences must execute 0 write queries");
    } finally {
      spy.restore();
    }
  });

  it("serializes concurrent per-user processing via PostgreSQL advisory locks without duplicate increments", async () => {
    const startDate = "2026-11-10";
    await seedUserHistory(userConcA.id, startDate, 3, () => ({
      tasks: ["completed"],
      prepopulateStats: true,
    }));
    await seedUserHistory(userConcB.id, startDate, 2, () => ({
      tasks: ["completed"],
      prepopulateStats: true,
    }));

    const dayA = "2026-11-13";
    const dayB = "2026-11-12";

    const [tA] = await db
      .insert(schema.tasks)
      .values({ userId: userConcA.id, title: "Concurrent Task A" })
      .returning();
    const [tB] = await db
      .insert(schema.tasks)
      .values({ userId: userConcB.id, title: "Concurrent Task B" })
      .returning();

    await taskOccurrenceRepository.upsert(userConcA.id, tA.id, dayA, { outcome: "completed" });
    await taskOccurrenceRepository.upsert(userConcB.id, tB.id, dayB, { outcome: "completed" });

    // Launch 8 parallel invocations for userConcA + interleaved userConcB requests
    const concurrentRuns = await Promise.all([
      ...Array.from({ length: 8 }, () =>
        streakService.processDailyStreak(userConcA.id, new Date(`${dayA}T12:00:00.000Z`), "UTC")
      ),
      ...Array.from({ length: 4 }, () =>
        streakService.processDailyStreak(userConcB.id, new Date(`${dayB}T12:00:00.000Z`), "UTC")
      ),
    ]);

    for (const r of concurrentRuns.slice(0, 8)) {
      assert.equal(r.currentStreak, 4); // Exactly 3 + 1 = 4, never 5..11!
    }
    for (const r of concurrentRuns.slice(8)) {
      assert.equal(r.currentStreak, 3); // Exactly 2 + 1 = 3
    }

    const finalA = await streakRepository.findByUserId(userConcA.id);
    const finalB = await streakRepository.findByUserId(userConcB.id);
    assert.equal(finalA.currentStreak, 4);
    assert.equal(finalA.longestStreak, 4);
    assert.equal(finalB.currentStreak, 3);
  });

  it("handles timezone boundaries, DST transitions, and timezone preference changes accurately", async () => {
    // At 2026-03-08T07:30:00Z:
    // - In America/Los_Angeles (PST before 2am? 07:30Z is 23:30 on Mar 7 PST? Wait: LA is UTC-8, so 07:30Z IS Mar 7 23:30 PST)
    // - At 2026-03-08T08:30:00Z, LA is Mar 8 00:30 PST (spring forward at 2am local).
    // - In Asia/Tokyo (UTC+9), 2026-03-08T16:00:00Z is already 2026-03-09 01:00 JST!
    const utcInstantBeforeLaMidnight = new Date("2026-03-08T07:30:00.000Z"); // LA: 2026-03-07, Tokyo: 2026-03-08
    assert.equal(getProductDate(utcInstantBeforeLaMidnight, "America/Los_Angeles"), "2026-03-07");
    assert.equal(getProductDate(utcInstantBeforeLaMidnight, "Asia/Tokyo"), "2026-03-08");
    assert.equal(getProductDate(utcInstantBeforeLaMidnight, "UTC"), "2026-03-08");
    assert.equal(getProductDate(utcInstantBeforeLaMidnight, "Invalid/Zone"), "2026-03-08");

    // DST fall-back in America/New_York (2026-11-01): 23:45 local -> 2026-11-02T04:45:00Z is Nov 1 23:45 EST
    assert.equal(getProductDate(new Date("2026-11-02T04:45:00.000Z"), "America/New_York"), "2026-11-01");

    // Create task for userTz on Mar 7 in America/Los_Angeles and mark completed
    const [task] = await db
      .insert(schema.tasks)
      .values({ userId: userTz.id, title: "TZ Boundary Task" })
      .returning();

    await taskOccurrenceRepository.upsert(userTz.id, task.id, "2026-03-07", { outcome: "completed" });
    const resLA = await streakService.processDailyStreak(
      userTz.id,
      utcInstantBeforeLaMidnight,
      "America/Los_Angeles"
    );
    assert.equal(resLA.currentStreak, 1);

    // Verify userService.updateSettings triggers reconciliation cleanly without throwing when changing timezone
    const updatedTz = await userService.updateSettings(userTz.id, "timezone", {
      timezone: "Asia/Tokyo",
    });
    assert.equal(updatedTz, "Asia/Tokyo");
    const afterTzStreak = await streakRepository.findByUserId(userTz.id);
    assert.ok(afterTzStreak.lastProcessedDate, "Timezone change should reconcile lastProcessedDate");
  });

  it("scales in O(1) bounded DB work across 30, 365, and 1,000 seeded historical days", async () => {
    const benchmarkRows = [];
    let bench1000UserId = null;

    for (const days of [30, 365, 1000]) {
      const tag = `${days}_${String(Date.now()).slice(-6)}`;
      const benchUser = await userRepository.create({
        username: `b_${tag}`.slice(0, 20),
        email: `b_${tag}@test.local`,
        password: "StrongPassword1!",
        fullName: `Bench User ${days}`,
        isEmailVerified: true,
        role: "user",
        timezone: "UTC",
      });
      if (days === 1000) bench1000UserId = benchUser.id;
      await streakRepository.createForUser(benchUser.id);

      const startDate = addDaysProductDate("2026-12-04", -days);
      const seeded = await seedUserHistory(benchUser.id, startDate, days, (i) => ({
        tasks: i % 10 === 9 ? ["missed"] : ["completed"],
        prepopulateStats: true,
      }));

      const todayStr = "2026-12-04";
      const yesterdayStr = "2026-12-03";
      await taskOccurrenceRepository.upsert(benchUser.id, seeded.task.id, todayStr, {
        outcome: "completed",
      });

      const spy = instrumentPoolQueries(pool);
      try {
        // 1. Morning rollover (yesterday was lastProcessedDate, today is first action) -> bounded [yesterday, today]
        spy.reset();
        const tRoll0 = performance.now();
        await streakService.processDailyStreak(benchUser.id, new Date(`${todayStr}T09:00:00.000Z`), "UTC");
        const rolloverMs = performance.now() - tRoll0;
        const rolloverQueries = spy.totalCount;

        // 2. Ordinary same-day completion update -> strictly O(1) (0 past days queried/written)
        await taskOccurrenceRepository.upsert(benchUser.id, seeded.task.id, todayStr, {
          outcome: "partially_completed",
        });
        spy.reset();
        const tSame0 = performance.now();
        await streakService.processDailyStreak(benchUser.id, new Date(`${todayStr}T14:00:00.000Z`), "UTC", {
          affectedDate: todayStr,
        });
        const sameDayMs = performance.now() - tSame0;
        const sameDayQueries = spy.totalCount;

        // 3. Dashboard GET summary read -> 0 SQL writes & bounded queries
        spy.reset();
        const tRead0 = performance.now();
        await streakService.getSummaryData(benchUser.id, new Date(`${todayStr}T15:00:00.000Z`), "UTC");
        const readMs = performance.now() - tRead0;
        const readQueries = spy.totalCount;
        assert.equal(spy.writeQueries.length, 0);

        // 4. Verify bounded query never executes legacy unbounded past query (no full-table < today_date without lower bound)
        const unboundedPastSelects = spy.readQueries.filter(
          (q) => q.includes("task_occurrences") && q.includes(" < ") && !q.includes(" >= ")
        );
        assert.equal(unboundedPastSelects.length, 0);

        // Verify exact counts stay small & constant independent of 30 vs 365 vs 1000
        assert.ok(rolloverQueries <= 22, `Expected bounded rollover queries <= 22 for ${days}d, got ${rolloverQueries}`);
        assert.ok(sameDayQueries <= 18, `Expected bounded same-day queries <= 18 for ${days}d, got ${sameDayQueries}`);
        assert.ok(readQueries <= 14, `Expected bounded summary read queries <= 14 for ${days}d, got ${readQueries}`);

        // Verify correctness matches oracle even at 1000 days!
        const oracle = await runFullHistoryOracle(pool, benchUser.id, todayStr, seeded.longest);
        const persisted = await streakRepository.findByUserId(benchUser.id);
        assert.equal(persisted.currentStreak, oracle.currentStreak);
        assert.equal(persisted.lastProcessedDate, todayStr);

        // Record for diagnostic inspection
        benchmarkRows.push({
          days,
          rolloverQueries,
          rolloverMs: Number(rolloverMs.toFixed(2)),
          sameDayQueries,
          sameDayMs: Number(sameDayMs.toFixed(2)),
          readQueries,
          readMs: Number(readMs.toFixed(2)),
          yesterdayStr,
        });
      } finally {
        spy.restore();
      }
    }

    // Check EXPLAIN (ANALYZE, BUFFERS) on bounded range & checkpoint queries with 1,000 rows populated
    await pool.query("ANALYZE task_occurrences; ANALYZE routine_occurrences; ANALYZE daily_stats;");
    const [explainTask, explainStats] = await Promise.all([
      pool.query(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
         SELECT id, product_date, outcome FROM task_occurrences
         WHERE user_id = $1 AND product_date >= '2026-12-03'::date AND product_date <= '2026-12-04'::date`,
        [bench1000UserId]
      ),
      pool.query(
        `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
         SELECT product_date, streak_count, state FROM daily_stats
         WHERE user_id = $1 AND product_date < '2026-12-03'::date
         ORDER BY product_date DESC LIMIT 1`,
        [bench1000UserId]
      ),
    ]);
    const explainTaskText = explainTask.rows.map((r) => r["QUERY PLAN"]).join("\n");
    const explainStatsText = explainStats.rows.map((r) => r["QUERY PLAN"]).join("\n");
    assert.ok(explainTaskText.length > 0 && explainStatsText.length > 0);
    console.log("PHASE_4D2_BENCHMARK_JSON=" + JSON.stringify(benchmarkRows));
    console.log("PHASE_4D2_EXPLAIN_TASK=\n" + explainTaskText);
    console.log("PHASE_4D2_EXPLAIN_STATS=\n" + explainStatsText);
  });
});
