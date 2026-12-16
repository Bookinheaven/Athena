import { and, desc, eq, sql } from "drizzle-orm";
import { getDrizzleDb } from "../db/index.js";
import { behavioralAdvisories } from "../db/schema/behavioralAdvisories.js";
import { ADVISORY_TYPES } from "../utils/advisorySuppression.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeUuid(val) {
  if (!val) return null;
  const s = String(val).trim();
  return UUID_REGEX.test(s) ? s : null;
}

function toDomainAdvisory(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    advisoryType: row.advisoryType,
    taskId: row.taskId ?? null,
    productDate: row.productDate ? String(row.productDate).slice(0, 10) : null,
    status: row.status,
    triggerSnapshot: row.triggerSnapshot || {},
    cooldownUntil: row.cooldownUntil
      ? new Date(row.cooldownUntil).toISOString()
      : null,
    dismissedAt: row.dismissedAt ? new Date(row.dismissedAt).toISOString() : null,
    dismissalCount: Number(row.dismissalCount || 0),
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
  };
}

class BehavioralAdvisoryRepository {
  async findByTask(userId, taskId, dbClient = null) {
    const cleanUserId = normalizeUuid(userId);
    const cleanTaskId = normalizeUuid(taskId);
    if (!cleanUserId || !cleanTaskId) return null;

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(behavioralAdvisories)
      .where(
        and(
          eq(behavioralAdvisories.userId, cleanUserId),
          eq(behavioralAdvisories.advisoryType, ADVISORY_TYPES.TASK_FRICTION),
          eq(behavioralAdvisories.taskId, cleanTaskId)
        )
      )
      .limit(1);

    return toDomainAdvisory(rows[0]);
  }

  async findByProductDate(userId, productDate, dbClient = null) {
    const cleanUserId = normalizeUuid(userId);
    if (!cleanUserId || !productDate) return null;

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(behavioralAdvisories)
      .where(
        and(
          eq(behavioralAdvisories.userId, cleanUserId),
          eq(behavioralAdvisories.advisoryType, ADVISORY_TYPES.CAPACITY_OVERLOAD),
          eq(behavioralAdvisories.productDate, String(productDate).slice(0, 10))
        )
      )
      .limit(1);

    return toDomainAdvisory(rows[0]);
  }

  async listByUser(userId, filters = {}) {
    const cleanUserId = normalizeUuid(userId);
    if (!cleanUserId) return [];

    const conditions = [eq(behavioralAdvisories.userId, cleanUserId)];
    if (filters.advisoryType) {
      conditions.push(eq(behavioralAdvisories.advisoryType, filters.advisoryType));
    }
    if (filters.taskId) {
      const cleanTaskId = normalizeUuid(filters.taskId);
      if (!cleanTaskId) return [];
      conditions.push(eq(behavioralAdvisories.taskId, cleanTaskId));
    }
    if (filters.productDate) {
      conditions.push(
        eq(behavioralAdvisories.productDate, String(filters.productDate).slice(0, 10))
      );
    }
    if (filters.status) {
      conditions.push(eq(behavioralAdvisories.status, filters.status));
    }

    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(behavioralAdvisories)
      .where(and(...conditions))
      .orderBy(desc(behavioralAdvisories.updatedAt));

    return rows.map(toDomainAdvisory);
  }

  /**
   * Concurrency-safe, idempotent upsert for a persistent advisory suppression.
   *
   * First attempts an atomic INSERT ... ON CONFLICT DO NOTHING so concurrent first-time
   * dismissals serialize cleanly on the partial unique index without 23505 failures.
   * When the row already exists, acquires a FOR UPDATE lock inside the transaction and
   * calls `shouldRefreshExisting(existingDomain)` so duplicate double-clicks or retries
   * do not double-increment `dismissal_count` or unexpectedly shift `cooldown_until`.
   */
  async upsertSuppression({
    userId,
    advisoryType,
    taskId = null,
    productDate = null,
    status,
    triggerSnapshot = {},
    cooldownUntil = null,
    now = new Date(),
    shouldRefreshExisting = () => true,
    dbClient = null,
  }) {
    const cleanUserId = normalizeUuid(userId);
    const cleanTaskId = taskId ? normalizeUuid(taskId) : null;
    if (!cleanUserId) {
      throw new Error("Invalid userId for behavioral advisory");
    }

    const db = getDrizzleDb();
    const nowDate = now instanceof Date ? now : new Date(now);
    const cooldownDate = cooldownUntil ? new Date(cooldownUntil) : null;

    const execute = async (tx) => {
      let insertedRows;

      if (advisoryType === ADVISORY_TYPES.TASK_FRICTION) {
        insertedRows = await tx
          .insert(behavioralAdvisories)
          .values({
            userId: cleanUserId,
            advisoryType,
            taskId: cleanTaskId,
            productDate: null,
            status,
            triggerSnapshot,
            cooldownUntil: cooldownDate,
            dismissedAt: nowDate,
            dismissalCount: 1,
            createdAt: nowDate,
            updatedAt: nowDate,
          })
          .onConflictDoNothing({
            target: [behavioralAdvisories.userId, behavioralAdvisories.taskId],
            where: sql`advisory_type = 'task_friction'`,
          })
          .returning();
      } else {
        insertedRows = await tx
          .insert(behavioralAdvisories)
          .values({
            userId: cleanUserId,
            advisoryType,
            taskId: null,
            productDate: String(productDate).slice(0, 10),
            status,
            triggerSnapshot,
            cooldownUntil: cooldownDate,
            dismissedAt: nowDate,
            dismissalCount: 1,
            createdAt: nowDate,
            updatedAt: nowDate,
          })
          .onConflictDoNothing({
            target: [
              behavioralAdvisories.userId,
              behavioralAdvisories.productDate,
            ],
            where: sql`advisory_type = 'capacity_overload'`,
          })
          .returning();
      }

      if (insertedRows.length > 0) {
        return toDomainAdvisory(insertedRows[0]);
      }

      const scopeCondition =
        advisoryType === ADVISORY_TYPES.TASK_FRICTION
          ? and(
              eq(behavioralAdvisories.userId, cleanUserId),
              eq(behavioralAdvisories.advisoryType, ADVISORY_TYPES.TASK_FRICTION),
              eq(behavioralAdvisories.taskId, cleanTaskId)
            )
          : and(
              eq(behavioralAdvisories.userId, cleanUserId),
              eq(
                behavioralAdvisories.advisoryType,
                ADVISORY_TYPES.CAPACITY_OVERLOAD
              ),
              eq(behavioralAdvisories.productDate, String(productDate).slice(0, 10))
            );

      const lockedRows = await tx
        .select()
        .from(behavioralAdvisories)
        .where(scopeCondition)
        .for("update")
        .limit(1);

      const existing = toDomainAdvisory(lockedRows[0]);
      if (!existing) {
        throw new Error("Failed to locate existing behavioral advisory row");
      }

      if (!shouldRefreshExisting(existing)) {
        return existing;
      }

      const updatedRows = await tx
        .update(behavioralAdvisories)
        .set({
          status,
          triggerSnapshot,
          cooldownUntil: cooldownDate,
          dismissedAt: nowDate,
          dismissalCount: sql`${behavioralAdvisories.dismissalCount} + 1`,
          updatedAt: nowDate,
        })
        .where(eq(behavioralAdvisories.id, existing.id))
        .returning();

      return toDomainAdvisory(updatedRows[0]);
    };

    if (dbClient) {
      return execute(dbClient);
    }
    return db.transaction(execute);
  }
}

export { BehavioralAdvisoryRepository, normalizeUuid };
export default new BehavioralAdvisoryRepository();
