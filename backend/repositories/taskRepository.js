import { eq, and, asc, ne, sql, inArray, isNotNull, lt } from "drizzle-orm";
import { getDrizzleDb, getPgPool } from "../db/index.js";
import { tasks } from "../db/schema/tasks.js";
import { normalizeUserId } from "./userRepository.js";
import { normalizeGoalId } from "./goalRepository.js";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeTaskId(id) {
  if (!id) return null;
  const str = typeof id === "string" ? id.trim() : id.toString().trim();
  if (UUID_REGEX.test(str)) return str;
  return null;
}

export function normalizeEstimatedMinutes(val) {
  if (val === undefined) return undefined;
  if (val === null || val === "") return null;
  let num;
  if (typeof val === "number") {
    num = val;
  } else if (typeof val === "string") {
    const trimmed = val.trim();
    if (!/^\d+$/.test(trimmed)) {
      const err = new Error("estimatedMinutes must be an integer between 1 and 1440");
      err.statusCode = 400;
      throw err;
    }
    num = Number.parseInt(trimmed, 10);
  } else {
    const err = new Error("estimatedMinutes must be an integer between 1 and 1440");
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isInteger(num) || num < 1 || num > 1440) {
    const err = new Error("estimatedMinutes must be an integer between 1 and 1440");
    err.statusCode = 400;
    throw err;
  }
  return num;
}

export function toDomainTask(row) {
  if (!row) return null;
  const pDate = row.plannedProductDate instanceof Date
    ? row.plannedProductDate.toISOString().slice(0, 10)
    : (row.plannedProductDate ? String(row.plannedProductDate).slice(0, 10) : null);
  const dDate = row.dueDate instanceof Date
    ? row.dueDate.toISOString().slice(0, 10)
    : (row.dueDate ? String(row.dueDate).slice(0, 10) : null);

  return {
    id: row.id,
    _id: row.id,
    user: row.userId,
    userId: row.userId,
    goal: row.goalId,
    goalId: row.goalId,
    parentTaskId: row.parentTaskId ?? null,
    title: row.title,
    description: row.description || "",
    status: row.status || "todo",
    priority: row.priority || "medium",
    order: row.orderIndex ?? 0,
    orderIndex: row.orderIndex ?? 0,
    dueDate: dDate,
    plannedDate: pDate ? new Date(`${pDate}T00:00:00.000Z`) : null,
    customPlannedDate: pDate,
    plannedProductDate: pDate,
    estimatedMinutes: row.estimatedMinutes ?? null,
    completedAt: row.completedAt ?? null,
    tags: Array.isArray(row.tags) ? row.tags : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function formatPgDate(val) {
  if (!val) return null;
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function createHttpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.status = statusCode;
  return err;
}

function translatePgHierarchyError(err, context = "update") {
  const pgErr = err?.cause || err;
  const code = pgErr?.code;
  const constraint = pgErr?.constraint || "";
  const msg = pgErr?.message || err?.message || "";

  if (code === "23503") {
    if (context === "delete" || constraint.includes("fk_tasks_parent_owner")) {
      if (context === "delete") {
        return createHttpError(
          "Cannot delete a parent task while it has child tasks",
          409
        );
      }
      return createHttpError("Parent task not found or access denied", 404);
    }
    return createHttpError(
      "Referenced resource constraint prevented this operation",
      409
    );
  }

  if (code === "23514") {
    return createHttpError(
      msg || "Task hierarchy constraint violation",
      400
    );
  }

  if (code === "22P02") {
    return createHttpError("Invalid UUID or input format", 400);
  }

  return err;
}

class TaskRepository {
  async findById(userId, taskId, dbClient = null) {
    const cleanTaskId = normalizeTaskId(taskId || userId);
    const cleanUserId = taskId ? normalizeUserId(userId) : null;
    if (!cleanTaskId) return null;

    const db = dbClient || getDrizzleDb();
    const condition = cleanUserId
      ? and(eq(tasks.id, cleanTaskId), eq(tasks.userId, cleanUserId))
      : eq(tasks.id, cleanTaskId);

    const rows = await db.select().from(tasks).where(condition).limit(1);
    return toDomainTask(rows[0]);
  }

  async findByUserId(userId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return [];
    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(tasks)
      .where(eq(tasks.userId, cleanUserId))
      .orderBy(asc(tasks.orderIndex));
    return rows.map(toDomainTask);
  }

  /**
   * Computes exact daily task counts strictly in PostgreSQL without fetching task rows.
   * Uses the user's product date (YYYY-MM-DD) for planned-today and overdue semantics.
   */
  async getOverviewCountsForDate(userId, productDate, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const pDate = formatPgDate(productDate);
    if (!cleanUserId || !pDate) {
      return {
        plannedTasksToday: 0,
        completedTasksToday: 0,
        unfinishedTasksToday: 0,
        overdueTasks: 0,
        totalUnfinishedTasks: 0,
      };
    }

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select({
        plannedTasksToday: sql`COUNT(*) FILTER (WHERE ${tasks.status} <> 'cancelled' AND ${tasks.plannedProductDate} = ${pDate})::int`,
        completedTasksToday: sql`COUNT(*) FILTER (WHERE ${tasks.status} = 'completed' AND ${tasks.plannedProductDate} = ${pDate})::int`,
        unfinishedTasksToday: sql`COUNT(*) FILTER (WHERE ${tasks.status} IN ('todo', 'in-progress') AND ${tasks.plannedProductDate} = ${pDate})::int`,
        overdueTasks: sql`COUNT(*) FILTER (WHERE ${tasks.status} IN ('todo', 'in-progress') AND ${tasks.dueDate} IS NOT NULL AND ${tasks.dueDate} < ${pDate})::int`,
        totalUnfinishedTasks: sql`COUNT(*) FILTER (WHERE ${tasks.status} IN ('todo', 'in-progress'))::int`,
      })
      .from(tasks)
      .where(eq(tasks.userId, cleanUserId));

    const row = rows[0];
    return {
      plannedTasksToday: Number(row?.plannedTasksToday || 0),
      completedTasksToday: Number(row?.completedTasksToday || 0),
      unfinishedTasksToday: Number(row?.unfinishedTasksToday || 0),
      overdueTasks: Number(row?.overdueTasks || 0),
      totalUnfinishedTasks: Number(row?.totalUnfinishedTasks || 0),
    };
  }

  /**
   * Returns a SQL-filtered, deterministically ordered, hard-bounded slice of unfinished
   * tasks (excluding completed and cancelled) with exact `totalMatching` count.
   * Projects only non-sensitive scheduling/hierarchy columns (omits description & tags).
   */
  async findUnfinishedBounded(
    userId,
    { todayProductDate, limit = 15, includeOverdueOnly = false } = {},
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    const pDate = formatPgDate(todayProductDate);
    if (!cleanUserId || !pDate) {
      return { totalMatching: 0, tasks: [] };
    }

    const parsedLimit = Number.isInteger(limit) ? limit : 15;
    const boundedLimit = Math.min(25, Math.max(1, parsedLimit));

    const conditions = [
      eq(tasks.userId, cleanUserId),
      inArray(tasks.status, ["todo", "in-progress"]),
    ];
    if (includeOverdueOnly) {
      conditions.push(isNotNull(tasks.dueDate), lt(tasks.dueDate, pDate));
    }
    const whereClause = and(...conditions);

    const db = dbClient || getDrizzleDb();
    const [countRows, rows] = await Promise.all([
      db
        .select({ totalMatching: sql`COUNT(*)::int` })
        .from(tasks)
        .where(whereClause),
      db
        .select({
          id: tasks.id,
          title: tasks.title,
          status: tasks.status,
          priority: tasks.priority,
          estimatedMinutes: tasks.estimatedMinutes,
          dueDate: tasks.dueDate,
          plannedProductDate: tasks.plannedProductDate,
          parentTaskId: tasks.parentTaskId,
        })
        .from(tasks)
        .where(whereClause)
        .orderBy(
          sql`CASE WHEN ${tasks.dueDate} IS NOT NULL AND ${tasks.dueDate} < ${pDate} THEN 0 ELSE 1 END ASC`,
          sql`CASE WHEN ${tasks.plannedProductDate} = ${pDate} THEN 0 ELSE 1 END ASC`,
          sql`CASE ${tasks.priority} WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END ASC`,
          sql`${tasks.dueDate} ASC NULLS LAST`,
          asc(tasks.title),
          asc(tasks.id)
        )
        .limit(boundedLimit),
    ]);

    return {
      totalMatching: Number(countRows[0]?.totalMatching || 0),
      tasks: rows.map((row) => {
        const dDate =
          row.dueDate instanceof Date
            ? row.dueDate.toISOString().slice(0, 10)
            : row.dueDate
              ? String(row.dueDate).slice(0, 10)
              : null;
        const planned =
          row.plannedProductDate instanceof Date
            ? row.plannedProductDate.toISOString().slice(0, 10)
            : row.plannedProductDate
              ? String(row.plannedProductDate).slice(0, 10)
              : null;
        return {
          id: row.id,
          _id: row.id,
          title: row.title,
          status: row.status || "todo",
          priority: row.priority || "medium",
          estimatedMinutes: row.estimatedMinutes ?? null,
          dueDate: dDate,
          plannedProductDate: planned,
          customPlannedDate: planned,
          parentTaskId: row.parentTaskId ?? null,
        };
      }),
    };
  }

  async findByGoalId(goalId, dbClient = null) {
    const cleanGoalId = normalizeGoalId(goalId);
    if (!cleanGoalId) return [];
    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(tasks)
      .where(eq(tasks.goalId, cleanGoalId));
    return rows.map(toDomainTask);
  }

  async findParentIdsWithActiveChildren(taskIds = [], dbClient = null) {
    const cleanIds = Array.from(new Set(taskIds.map(normalizeTaskId).filter(Boolean)));
    if (cleanIds.length === 0) return new Set();

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .selectDistinct({ parentTaskId: tasks.parentTaskId })
      .from(tasks)
      .where(and(inArray(tasks.parentTaskId, cleanIds), ne(tasks.status, "cancelled")));

    return new Set(rows.map((r) => r.parentTaskId).filter(Boolean));
  }

  async findByIds(userId, taskIds, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId || !Array.isArray(taskIds) || taskIds.length === 0) return [];
    const cleanTaskIds = taskIds.map(normalizeTaskId).filter(Boolean);
    if (cleanTaskIds.length === 0) return [];

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, cleanUserId), inArray(tasks.id, cleanTaskIds)));
    return rows.map(toDomainTask);
  }

  async findChildrenByParentId(userId, parentTaskId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanParentId = normalizeTaskId(parentTaskId);
    if (!cleanUserId || !cleanParentId) return [];

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, cleanUserId), eq(tasks.parentTaskId, cleanParentId)))
      .orderBy(asc(tasks.orderIndex), asc(tasks.createdAt));
    return rows.map(toDomainTask);
  }

  async countActiveChildren(userId, parentTaskId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanParentId = normalizeTaskId(parentTaskId);
    if (!cleanUserId || !cleanParentId) return 0;

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select({ count: sql`count(*)` })
      .from(tasks)
      .where(
        and(
          eq(tasks.userId, cleanUserId),
          eq(tasks.parentTaskId, cleanParentId),
          ne(tasks.status, "cancelled")
        )
      );
    return Number(rows[0]?.count || 0);
  }

  async findTaskHierarchy(userId, taskId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanUserId || !cleanTaskId) return null;

    const db = dbClient || getDrizzleDb();
    const targetRows = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, cleanTaskId), eq(tasks.userId, cleanUserId)))
      .limit(1);

    const task = toDomainTask(targetRows[0]);
    if (!task) return null;

    if (!task.parentTaskId) {
      const children = await this.findChildrenByParentId(cleanUserId, task.id, db);
      return { parent: task, task, children };
    }

    const [parentRows, children] = await Promise.all([
      db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, task.parentTaskId), eq(tasks.userId, cleanUserId)))
        .limit(1),
      this.findChildrenByParentId(cleanUserId, task.parentTaskId, db),
    ]);

    return {
      parent: toDomainTask(parentRows[0]),
      task,
      children,
    };
  }

  /**
   * Acquires row-level FOR UPDATE locks on a set of user-owned task IDs in
   * deterministic ascending UUID order to prevent lock-order deadlocks.
   */
  async lockTasksInOrder(tx, userId, taskIds) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId || !Array.isArray(taskIds)) return [];

    const sortedIds = Array.from(
      new Set(taskIds.map(normalizeTaskId).filter(Boolean))
    ).sort((a, b) => a.localeCompare(b));

    if (sortedIds.length === 0) return [];

    const rows = await tx
      .select()
      .from(tasks)
      .where(and(eq(tasks.userId, cleanUserId), inArray(tasks.id, sortedIds)))
      .orderBy(asc(tasks.id))
      .for("update");

    return rows.map(toDomainTask);
  }

  async create(userId, data, dbClient = null) {
    if (data?.parentTaskId !== undefined && data?.parentTaskId !== null) {
      return this.createChildTask(userId, data.parentTaskId, data, dbClient);
    }
    return this._insertTaskRow(userId, null, data, dbClient);
  }

  async _insertTaskRow(userId, parentTaskId = null, data = {}, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) throw new Error("Valid userId required to create task");

    const cleanGoalId =
      data.goal || data.goalId ? normalizeGoalId(data.goal || data.goalId) : null;
    const pDate = formatPgDate(data.customPlannedDate || data.plannedDate);
    const dDate = formatPgDate(data.dueDate);

    const validStatuses = ["todo", "in-progress", "completed", "cancelled"];
    const validPriorities = ["low", "medium", "high"];
    const resolvedStatus = validStatuses.includes(data.status) ? data.status : "todo";
    const resolvedEstimatedMinutes = normalizeEstimatedMinutes(data.estimatedMinutes);
    const resolvedCompletedAt =
      resolvedStatus === "completed"
        ? data.completedAt
          ? new Date(data.completedAt)
          : new Date()
        : null;

    const db = dbClient || getDrizzleDb();
    try {
      const rows = await db
        .insert(tasks)
        .values({
          userId: cleanUserId,
          goalId: cleanGoalId,
          parentTaskId,
          title: (data.title || "").trim().slice(0, 200),
          description: data.description || "",
          status: resolvedStatus,
          priority: validPriorities.includes(data.priority) ? data.priority : "medium",
          orderIndex: typeof data.order === "number" ? data.order : (data.orderIndex ?? 0),
          dueDate: dDate,
          plannedProductDate: pDate,
          estimatedMinutes: resolvedEstimatedMinutes ?? null,
          completedAt: resolvedCompletedAt,
          tags: Array.isArray(data.tags) ? data.tags.filter((t) => typeof t === "string") : [],
        })
        .returning();
      return toDomainTask(rows[0]);
    } catch (err) {
      throw translatePgHierarchyError(err, "insert");
    }
  }

  async createChildTask(userId, parentTaskId, childData = {}, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) throw createHttpError("Valid userId required to create child task", 400);

    const cleanParentId = normalizeTaskId(parentTaskId);
    if (!cleanParentId) throw createHttpError("Invalid parentTaskId format", 400);

    const execute = async (tx) => {
      const locked = await this.lockTasksInOrder(tx, cleanUserId, [cleanParentId]);
      const parent = locked[0];
      if (!parent) {
        throw createHttpError("Parent task not found or access denied", 404);
      }
      if (parent.parentTaskId !== null) {
        throw createHttpError(
          "Task hierarchy depth cannot exceed 1: parent task is already a child",
          400
        );
      }
      if (parent.status === "completed" || parent.status === "cancelled") {
        throw createHttpError(
          "Completed or cancelled tasks cannot receive new children",
          400
        );
      }

      const payload = { ...childData };
      if (payload.goal === undefined && payload.goalId === undefined) {
        payload.goalId = parent.goalId ?? null;
      }

      return this._insertTaskRow(cleanUserId, cleanParentId, payload, tx);
    };

    if (dbClient) {
      return execute(dbClient);
    }
    return getDrizzleDb().transaction(execute);
  }

  async updateParentTaskId(userId, taskId, newParentTaskId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanUserId || !cleanTaskId) {
      throw createHttpError("Invalid userId or taskId format", 400);
    }

    let cleanNewParentId = null;
    if (newParentTaskId !== null && newParentTaskId !== undefined) {
      cleanNewParentId = normalizeTaskId(newParentTaskId);
      if (!cleanNewParentId) {
        throw createHttpError("Invalid parentTaskId format", 400);
      }
      if (cleanNewParentId === cleanTaskId) {
        throw createHttpError("A task cannot be its own parent", 400);
      }
    }

    const execute = async (tx) => {
      const idsToLock = cleanNewParentId ? [cleanTaskId, cleanNewParentId] : [cleanTaskId];
      const locked = await this.lockTasksInOrder(tx, cleanUserId, idsToLock);
      const lockedMap = new Map(locked.map((t) => [t.id, t]));

      const targetTask = lockedMap.get(cleanTaskId);
      if (!targetTask) {
        throw createHttpError("Task not found or access denied", 404);
      }

      if (cleanNewParentId) {
        const prospectiveParent = lockedMap.get(cleanNewParentId);
        if (!prospectiveParent) {
          throw createHttpError("Parent task not found or access denied", 404);
        }
        if (prospectiveParent.parentTaskId !== null) {
          throw createHttpError(
            "Task hierarchy depth cannot exceed 1: parent task is already a child",
            400
          );
        }
        if (
          prospectiveParent.status === "completed" ||
          prospectiveParent.status === "cancelled"
        ) {
          throw createHttpError(
            "Completed or cancelled tasks cannot receive new children",
            400
          );
        }

        const existingChild = await tx
          .select({ id: tasks.id })
          .from(tasks)
          .where(and(eq(tasks.userId, cleanUserId), eq(tasks.parentTaskId, cleanTaskId)))
          .limit(1);
        if (existingChild.length > 0) {
          throw createHttpError(
            "Cannot assign parent to a task that already has children",
            400
          );
        }
      }

      try {
        const rows = await tx
          .update(tasks)
          .set({
            parentTaskId: cleanNewParentId,
            updatedAt: new Date(),
          })
          .where(and(eq(tasks.id, cleanTaskId), eq(tasks.userId, cleanUserId)))
          .returning();
        return toDomainTask(rows[0]);
      } catch (err) {
        throw translatePgHierarchyError(err, "update");
      }
    };

    if (dbClient) {
      return execute(dbClient);
    }
    return getDrizzleDb().transaction(execute);
  }

  async update(userId, taskId, data, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanTaskId) return null;

    const db = dbClient || getDrizzleDb();
    const fieldsToSet = {
      updatedAt: new Date(),
    };

    if (data.title !== undefined) fieldsToSet.title = data.title.trim().slice(0, 200);
    if (data.description !== undefined) fieldsToSet.description = data.description;
    if (data.status !== undefined && ["todo", "in-progress", "completed", "cancelled"].includes(data.status)) {
      fieldsToSet.status = data.status;
      if (data.status === "completed") {
        fieldsToSet.completedAt = sql`CASE WHEN ${tasks.status} = 'completed' THEN COALESCE(${tasks.completedAt}, NOW()) ELSE NOW() END`;
      } else {
        fieldsToSet.completedAt = null;
      }
    }
    if (data.priority !== undefined && ["low", "medium", "high"].includes(data.priority)) {
      fieldsToSet.priority = data.priority;
    }
    if (data.estimatedMinutes !== undefined) {
      fieldsToSet.estimatedMinutes = normalizeEstimatedMinutes(data.estimatedMinutes);
    }
    if (data.order !== undefined || data.orderIndex !== undefined) {
      fieldsToSet.orderIndex = Number(data.order ?? data.orderIndex) || 0;
    }
    if (data.goal !== undefined || data.goalId !== undefined) {
      const g = data.goal !== undefined ? data.goal : data.goalId;
      fieldsToSet.goalId = g ? normalizeGoalId(g) : null;
    }
    if (data.customPlannedDate !== undefined || data.plannedDate !== undefined) {
      const p = data.customPlannedDate !== undefined ? data.customPlannedDate : data.plannedDate;
      fieldsToSet.plannedProductDate = formatPgDate(p);
    }
    if (data.dueDate !== undefined) {
      fieldsToSet.dueDate = formatPgDate(data.dueDate);
    }
    if (data.tags !== undefined) {
      fieldsToSet.tags = Array.isArray(data.tags) ? data.tags.filter(t => typeof t === "string") : [];
    }

    const condition = cleanUserId
      ? and(eq(tasks.id, cleanTaskId), eq(tasks.userId, cleanUserId))
      : eq(tasks.id, cleanTaskId);

    const rows = await db
      .update(tasks)
      .set(fieldsToSet)
      .where(condition)
      .returning();
    return toDomainTask(rows[0]);
  }

  async delete(userId, taskId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanTaskId) return null;

    const db = dbClient || getDrizzleDb();
    const condition = cleanUserId
      ? and(eq(tasks.id, cleanTaskId), eq(tasks.userId, cleanUserId))
      : eq(tasks.id, cleanTaskId);

    try {
      const rows = await db.delete(tasks).where(condition).returning();
      return toDomainTask(rows[0]);
    } catch (err) {
      throw translatePgHierarchyError(err, "delete");
    }
  }

  async reorder(userId, updates) {
    if (!Array.isArray(updates) || updates.length === 0) return;
    const cleanUserId = normalizeUserId(userId);
    const pool = getPgPool();
    const client = await pool.connect();

    // Sort by taskId to enforce consistent lock acquisition order and prevent deadlocks
    const validUpdates = updates
      .map((u) => ({ taskId: normalizeTaskId(u.taskId), order: Number(u.order) || 0 }))
      .filter((u) => !!u.taskId)
      .sort((a, b) => a.taskId.localeCompare(b.taskId));

    try {
      await client.query("BEGIN");
      for (const u of validUpdates) {
        await client.query(
          "UPDATE tasks SET order_index = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
          [u.order, u.taskId, cleanUserId]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
}

export const taskRepository = new TaskRepository();
export default taskRepository;
