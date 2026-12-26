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

const scratchDbName = `app_m2_4_1_hier_test_${Date.now()}`;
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

const dbModule = await import("../db/index.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const goalRepository = (await import("../repositories/goalRepository.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const taskOccurrenceRepository = (await import("../repositories/taskOccurrenceRepository.js")).default;
const scheduleBlockRepository = (await import("../repositories/scheduleBlockRepository.js")).default;
const {
  default: taskBreakdownRequestRepository,
  computeBreakdownRequestHash,
} = await import("../repositories/taskBreakdownRequestRepository.js");

let testPool;
let testDb;

async function createTestUser(tag) {
  const s = crypto.randomUUID().slice(0, 6);
  return userRepository.create({
    username: `hier_${tag}_${s}`,
    email: `hier_${tag}_${s}@example.com`,
    password: "Password123!",
    fullName: `Hierarchy ${tag}`,
    isEmailVerified: true,
    timezone: "UTC",
  });
}

describe("Milestone 2.4.1 — One-Level Task Hierarchy Schema, Triggers & Concurrency (PostgreSQL)", () => {
  before(async () => {
    testPool = dbModule.getPgPool();
    testDb = dbModule.getDrizzleDb();
    await migrate(testDb, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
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

  it("supports creating child tasks, inherits goalId, preserves occurrences/blocks on reparent/detach, and enforces DB constraints", async () => {
    const userA = await createTestUser("a1");
    const userB = await createTestUser("b1");
    const goal = await goalRepository.create(userA.id, { title: "Ship M2.4" });

    const root = await taskRepository.create(userA.id, {
      title: "Root Task",
      goalId: goal.id,
      estimatedMinutes: 90,
    });
    const root2 = await taskRepository.create(userA.id, {
      title: "Second Root",
    });

    // 1. Create child under root task (inherits goalId)
    const child1 = await taskRepository.createChildTask(userA.id, root.id, {
      title: "Subtask 1",
      estimatedMinutes: 30,
      orderIndex: 1,
    });
    const child2 = await taskRepository.createChildTask(userA.id, root.id, {
      title: "Subtask 2",
      status: "cancelled",
      orderIndex: 2,
    });
    assert.equal(child1.parentTaskId, root.id);
    assert.equal(child1.goalId, goal.id);

    // Query methods
    const children = await taskRepository.findChildrenByParentId(userA.id, root.id);
    assert.equal(children.length, 2);
    assert.equal(await taskRepository.countActiveChildren(userA.id, root.id), 1);

    const hierarchyFromRoot = await taskRepository.findTaskHierarchy(userA.id, root.id);
    assert.equal(hierarchyFromRoot.parent.id, root.id);
    assert.equal(hierarchyFromRoot.children.length, 2);

    const hierarchyFromChild = await taskRepository.findTaskHierarchy(userA.id, child1.id);
    assert.equal(hierarchyFromChild.parent.id, root.id);
    assert.equal(hierarchyFromChild.task.id, child1.id);
    assert.equal(hierarchyFromChild.children.length, 2);

    // 2. Reject creating grandchild via repository AND direct SQL
    await assert.rejects(
      () => taskRepository.createChildTask(userA.id, child1.id, { title: "Grandchild" }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () =>
        testPool.query(
          `INSERT INTO tasks (id, user_id, parent_task_id, title) VALUES (gen_random_uuid(), $1, $2, 'SQL Grandchild')`,
          [userA.id, child1.id]
        ),
      (err) => err.code === "23514"
    );

    // 3. Reject reparenting a task that already has children via repository AND direct SQL
    await assert.rejects(
      () => taskRepository.updateParentTaskId(userA.id, root.id, root2.id),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () =>
        testPool.query(`UPDATE tasks SET parent_task_id = $1 WHERE id = $2`, [
          root2.id,
          root.id,
        ]),
      (err) => err.code === "23514"
    );

    // 4. Reject self-parenting via repository AND direct SQL
    await assert.rejects(
      () => taskRepository.updateParentTaskId(userA.id, root2.id, root2.id),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () =>
        testPool.query(`UPDATE tasks SET parent_task_id = id WHERE id = $1`, [root2.id]),
      (err) => err.code === "23514"
    );

    // 5. Reject cross-user parent assignment via repository AND direct SQL
    await assert.rejects(
      () => taskRepository.createChildTask(userB.id, root.id, { title: "Foreign Child" }),
      (err) => err.statusCode === 404
    );
    await assert.rejects(
      () =>
        testPool.query(
          `INSERT INTO tasks (id, user_id, parent_task_id, title) VALUES (gen_random_uuid(), $1, $2, 'SQL Foreign Child')`,
          [userB.id, root.id]
        ),
      (err) => err.code === "23503"
    );

    // 6. Reject adding child to completed or cancelled parent
    const doneRoot = await taskRepository.create(userA.id, {
      title: "Done Root",
      status: "completed",
    });
    const cancelledRoot = await taskRepository.create(userA.id, {
      title: "Cancelled Root",
      status: "cancelled",
    });
    await assert.rejects(
      () => taskRepository.createChildTask(userA.id, doneRoot.id, { title: "Bad Child" }),
      (err) => err.statusCode === 400
    );
    await assert.rejects(
      () => taskRepository.createChildTask(userA.id, cancelledRoot.id, { title: "Bad Child 2" }),
      (err) => err.statusCode === 400
    );

    // 7. Reparenting and detaching preserve existing occurrences & schedule blocks
    const occ = await taskOccurrenceRepository.upsert(userA.id, child1.id, "2026-12-16", {
      outcome: "pending",
      taskSnapshot: { title: child1.title, priority: "medium", estimatedMinutes: 30 },
    });
    const block = await scheduleBlockRepository.create(userA.id, {
      taskId: child1.id,
      productDate: "2026-12-16",
      startTime: "2026-12-16T09:00:00.000Z",
      endTime: "2026-12-16T09:30:00.000Z",
    });

    const moved = await taskRepository.updateParentTaskId(userA.id, child1.id, root2.id);
    assert.equal(moved.parentTaskId, root2.id);
    const detached = await taskRepository.updateParentTaskId(userA.id, child1.id, null);
    assert.equal(detached.parentTaskId, null);

    assert.ok(await taskOccurrenceRepository.findById(occ.id));
    assert.ok(await scheduleBlockRepository.findByIdForUser(userA.id, block.id));

    // 8. Parent deletion blocked with ON DELETE RESTRICT while child2 still attached
    await assert.rejects(
      () => taskRepository.delete(userA.id, root.id),
      (err) => err.statusCode === 409
    );
    await assert.rejects(
      () => testPool.query(`DELETE FROM tasks WHERE id = $1`, [root.id]),
      (err) => err.code === "23503"
    );
    // Detach remaining child2 -> deleting root now succeeds
    await taskRepository.updateParentTaskId(userA.id, child2.id, null);
    const deletedRoot = await taskRepository.delete(userA.id, root.id);
    assert.equal(deletedRoot.id, root.id);
  });

  it("enforces task_occurrences exclusion check constraints and TaskBreakdownRequestRepository idempotency", async () => {
    const userA = await createTestUser("idemA");
    const userB = await createTestUser("idemB");
    const parent = await taskRepository.create(userA.id, { title: "Break Me" });
    await taskOccurrenceRepository.upsert(userA.id, parent.id, "2026-12-16", {
      outcome: "pending",
      taskSnapshot: { title: parent.title, priority: "medium", estimatedMinutes: null },
    });

    // Invalid exclusion combinations fail DB check constraint
    await assert.rejects(
      () =>
        testPool.query(
          `UPDATE task_occurrences SET excluded_from_streak = true, exclusion_reason = NULL WHERE task_id = $1`,
          [parent.id]
        ),
      (err) => err.code === "23514"
    );
    await assert.rejects(
      () =>
        testPool.query(
          `UPDATE task_occurrences SET excluded_from_streak = false, exclusion_reason = 'decomposed_children' WHERE task_id = $1`,
          [parent.id]
        ),
      (err) => err.code === "23514"
    );
    await testPool.query(
      `UPDATE task_occurrences SET excluded_from_streak = true, exclusion_reason = 'decomposed_children' WHERE task_id = $1`,
      [parent.id]
    );

    // Idempotency repository verification
    const payload1 = {
      subtasks: [
        { title: "Step 1", estimatedMinutes: 25, plannedDate: "2026-12-16" },
        { title: "Step 2", estimatedMinutes: 25, plannedDate: "2026-12-17" },
      ],
      dismissFriction: true,
    };
    const hash1 = computeBreakdownRequestHash(payload1);
    const snapshot = { createdChildIds: ["c1", "c2"] };

    const first = await taskBreakdownRequestRepository.persistIdempotencyResult({
      userId: userA.id,
      parentTaskId: parent.id,
      idempotencyKey: "req-abc-123",
      requestHash: hash1,
      responseSnapshot: snapshot,
    });
    assert.equal(first.created, true);
    assert.deepEqual(first.record.responseSnapshot, snapshot);

    // Duplicate same key + matching hash succeeds idempotently
    const retry = await taskBreakdownRequestRepository.persistIdempotencyResult({
      userId: userA.id,
      parentTaskId: parent.id,
      idempotencyKey: "req-abc-123",
      requestHash: hash1,
      responseSnapshot: { createdChildIds: ["should-not-overwrite"] },
    });
    assert.equal(retry.created, false);
    assert.deepEqual(retry.record.responseSnapshot, snapshot);

    // Same key + different payload rejects with 409
    const differentHash = computeBreakdownRequestHash({
      subtasks: [{ title: "Different Step" }],
    });
    await assert.rejects(
      () =>
        taskBreakdownRequestRepository.persistIdempotencyResult({
          userId: userA.id,
          parentTaskId: parent.id,
          idempotencyKey: "req-abc-123",
          requestHash: differentHash,
          responseSnapshot: {},
        }),
      (err) => err.statusCode === 409
    );

    // Cross-user task_breakdown_requests row rejected by fk_task_breakdown_parent_owner
    await assert.rejects(
      () =>
        testPool.query(
          `INSERT INTO task_breakdown_requests (user_id, parent_task_id, idempotency_key, request_hash, expires_at)
           VALUES ($1, $2, 'foreign-key', $3, NOW() + interval '1 day')`,
          [userB.id, parent.id, hash1]
        ),
      (err) => err.code === "23503"
    );
  });

  it("prevents depth-2 corruption under concurrent child insertion vs parent reparenting transactions", async () => {
    const user = await createTestUser("race");

    // Case A: Tx1 inserts child C under P (holding FOR SHARE on P); Tx2 attempts UPDATE P SET parent_task_id = R
    {
      const R = await taskRepository.create(user.id, { title: "Root R1" });
      const P = await taskRepository.create(user.id, { title: "Parent P1" });

      const c1 = await testPool.connect();
      const c2 = await testPool.connect();
      try {
        await c1.query("BEGIN");
        await c1.query(
          `INSERT INTO tasks (id, user_id, parent_task_id, title) VALUES (gen_random_uuid(), $1, $2, 'Concurrent Child')`,
          [user.id, P.id]
        );

        // Start Tx2 while Tx1 holds FOR SHARE on P
        await c2.query("BEGIN");
        const tx2Promise = c2
          .query(`UPDATE tasks SET parent_task_id = $1 WHERE id = $2`, [R.id, P.id])
          .catch((err) => err);

        // Give PostgreSQL a brief moment for Tx2 to enqueue behind Tx1's FOR SHARE lock on P
        await new Promise((r) => setTimeout(r, 40));
        await c1.query("COMMIT");

        const tx2Result = await tx2Promise;
        assert.equal(tx2Result.code, "23514", "Tx2 must fail single-level check once Tx1 commits child");
        await c2.query("ROLLBACK");

        const pAfter = await taskRepository.findById(user.id, P.id);
        assert.equal(pAfter.parentTaskId, null);
        const pChildren = await taskRepository.findChildrenByParentId(user.id, P.id);
        assert.equal(pChildren.length, 1);
      } finally {
        c1.release();
        c2.release();
      }
    }

    // Case B: Tx1 updates P SET parent_task_id = R FIRST; Tx2 concurrently inserts child C under P
    {
      const R = await taskRepository.create(user.id, { title: "Root R2" });
      const P = await taskRepository.create(user.id, { title: "Parent P2" });

      const c1 = await testPool.connect();
      const c2 = await testPool.connect();
      try {
        await c1.query("BEGIN");
        await c1.query(`UPDATE tasks SET parent_task_id = $1 WHERE id = $2`, [R.id, P.id]);

        await c2.query("BEGIN");
        const tx2Promise = c2
          .query(
            `INSERT INTO tasks (id, user_id, parent_task_id, title) VALUES (gen_random_uuid(), $1, $2, 'Late Child')`,
            [user.id, P.id]
          )
          .catch((err) => err);

        await new Promise((r) => setTimeout(r, 40));
        await c1.query("COMMIT");

        const tx2Result = await tx2Promise;
        assert.equal(
          tx2Result.code,
          "23514",
          "Tx2 must re-read committed parent_task_id = R via FOR SHARE and reject grandchild"
        );
        await c2.query("ROLLBACK");

        const pChildren = await taskRepository.findChildrenByParentId(user.id, P.id);
        assert.equal(pChildren.length, 0);
      } finally {
        c1.release();
        c2.release();
      }
    }

    // Case C: Parallel burst race verifying zero depth-2 rows ever exist in DB
    for (let i = 0; i < 6; i++) {
      const root = await taskRepository.create(user.id, { title: `BurstRoot_${i}` });
      const mid = await taskRepository.create(user.id, { title: `BurstMid_${i}` });
      await Promise.allSettled([
        taskRepository.updateParentTaskId(user.id, mid.id, root.id),
        taskRepository.createChildTask(user.id, mid.id, { title: `BurstChild_${i}` }),
      ]);
    }
    const depthCheck = await testPool.query(`
      SELECT c.id
      FROM tasks c
      JOIN tasks p ON p.id = c.parent_task_id
      WHERE p.parent_task_id IS NOT NULL
    `);
    assert.equal(depthCheck.rows.length, 0, "Zero depth-2 tasks must ever exist");
  });

  it("handles simultaneous mutual reparenting cleanly without committing cycles, concurrent children safely, and rolls back failed trigger transactions", async () => {
    const user = await createTestUser("mutual");

    // 1. Simultaneous mutual reparenting via service repository (sorted lock order -> zero deadlock)
    const A = await taskRepository.create(user.id, { title: "Task A" });
    const B = await taskRepository.create(user.id, { title: "Task B" });

    const [abRes, baRes] = await Promise.allSettled([
      taskRepository.updateParentTaskId(user.id, A.id, B.id),
      taskRepository.updateParentTaskId(user.id, B.id, A.id),
    ]);
    const succeeded = [abRes, baRes].filter((r) => r.status === "fulfilled");
    const rejected = [abRes, baRes].filter((r) => r.status === "rejected");
    assert.equal(succeeded.length, 1);
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason?.statusCode, 400);

    // Verify no cycle exists
    const cycleRows = await testPool.query(`
      SELECT t1.id
      FROM tasks t1
      JOIN tasks t2 ON t1.parent_task_id = t2.id
      WHERE t2.parent_task_id = t1.id OR t1.parent_task_id = t1.id
    `);
    assert.equal(cycleRows.rows.length, 0);

    // 2. Concurrent child insertions under the same parent
    const parent = await taskRepository.create(user.id, { title: "Shared Parent" });
    const parallelChildren = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        taskRepository.createChildTask(user.id, parent.id, {
          title: `Parallel Child ${idx}`,
          orderIndex: idx,
        })
      )
    );
    assert.equal(parallelChildren.length, 6);
    assert.equal((await taskRepository.findChildrenByParentId(user.id, parent.id)).length, 6);

    // 3. Transaction rollback behavior after trigger failure leaves zero partial writes
    const client = await testPool.connect();
    const sentinelTitle = `RollbackSentinel_${crypto.randomUUID().slice(0, 6)}`;
    try {
      await client.query("BEGIN");
      await client.query(`INSERT INTO tasks (user_id, title) VALUES ($1, $2)`, [
        user.id,
        sentinelTitle,
      ]);
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO tasks (user_id, parent_task_id, title) VALUES ($1, $2, 'Invalid Grandchild')`,
            [user.id, parallelChildren[0].id]
          ),
        (err) => err.code === "23514"
      );
      await client.query("ROLLBACK");
    } finally {
      client.release();
    }

    const sentinelCheck = await testPool.query(`SELECT id FROM tasks WHERE title = $1`, [
      sentinelTitle,
    ]);
    assert.equal(sentinelCheck.rows.length, 0, "Rolled-back transaction must leave no partial writes");
  });
});
