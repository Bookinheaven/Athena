import { eq, and, desc } from "drizzle-orm";
import { getDrizzleDb } from "../db/index.js";
import { notes } from "../db/schema/notes.js";
import { goals } from "../db/schema/goals.js";
import { tasks } from "../db/schema/tasks.js";
import { normalizeUserId } from "./userRepository.js";
import { normalizeGoalId } from "./goalRepository.js";
import { normalizeTaskId } from "./taskRepository.js";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createOwnershipError(message, statusCode = 404) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

async function resolveOwnedReference(db, table, userId, rawId, normalizeFn, label) {
  if (rawId === undefined || rawId === null || rawId === "") {
    return null;
  }
  const cleanId = normalizeFn(rawId);
  if (!cleanId) {
    throw createOwnershipError(`Referenced ${label} not found or access denied`, 400);
  }
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, cleanId), eq(table.userId, userId)))
    .limit(1);
  if (!rows.length) {
    throw createOwnershipError(`Referenced ${label} not found or access denied`, 404);
  }
  return cleanId;
}

export function normalizeNoteId(id) {
  if (!id) return null;
  const str = typeof id === "string" ? id.trim() : id.toString().trim();
  if (UUID_REGEX.test(str)) return str;
  return null;
}

export function toDomainNote(row) {
  if (!row) return null;
  return {
    id: row.id,
    _id: row.id,
    userId: row.userId,
    user: row.userId,
    goalId: row.goalId,
    goal: row.goalId,
    taskId: row.taskId,
    task: row.taskId,
    title: row.title || "",
    content: row.content || "",
    isPinned: Boolean(row.isPinned),
    pinned: Boolean(row.isPinned),
    tags: Array.isArray(row.tags) ? row.tags : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

class NotesRepository {
  async findByUserId(userId) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return [];
    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(notes)
      .where(eq(notes.userId, cleanUserId))
      .orderBy(desc(notes.updatedAt));
    return rows.map(toDomainNote);
  }

  async findById(userId, noteId) {
    const cleanUserId = normalizeUserId(userId);
    const cleanNoteId = normalizeNoteId(noteId);
    if (!cleanUserId || !cleanNoteId) return null;

    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(notes)
      .where(and(eq(notes.id, cleanNoteId), eq(notes.userId, cleanUserId)))
      .limit(1);
    return toDomainNote(rows[0]);
  }

  async findByTaskId(userId, taskId) {
    const cleanUserId = normalizeUserId(userId);
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanUserId || !cleanTaskId) return [];

    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(notes)
      .where(and(eq(notes.userId, cleanUserId), eq(notes.taskId, cleanTaskId)))
      .orderBy(desc(notes.updatedAt));
    return rows.map(toDomainNote);
  }

  async findByGoalId(userId, goalId) {
    const cleanUserId = normalizeUserId(userId);
    const cleanGoalId = normalizeGoalId(goalId);
    if (!cleanUserId || !cleanGoalId) return [];

    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(notes)
      .where(and(eq(notes.userId, cleanUserId), eq(notes.goalId, cleanGoalId)))
      .orderBy(desc(notes.updatedAt));
    return rows.map(toDomainNote);
  }

  async create(userId, data) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) throw new Error("Valid userId required to create note");

    const db = getDrizzleDb();
    const rawGoal = data.goal !== undefined ? data.goal : data.goalId;
    const rawTask = data.task !== undefined ? data.task : data.taskId;
    const cleanGoalId = await resolveOwnedReference(
      db,
      goals,
      cleanUserId,
      rawGoal,
      normalizeGoalId,
      "goal"
    );
    const cleanTaskId = await resolveOwnedReference(
      db,
      tasks,
      cleanUserId,
      rawTask,
      normalizeTaskId,
      "task"
    );

    const rows = await db
      .insert(notes)
      .values({
        userId: cleanUserId,
        goalId: cleanGoalId,
        taskId: cleanTaskId,
        title: (data.title || "").trim().slice(0, 200),
        content: data.content || "",
        isPinned: Boolean(data.isPinned ?? data.pinned),
        tags: Array.isArray(data.tags) ? data.tags.filter(t => typeof t === "string") : [],
      })
      .returning();
    return toDomainNote(rows[0]);
  }

  async update(userId, noteId, data) {
    const cleanUserId = normalizeUserId(userId);
    const cleanNoteId = normalizeNoteId(noteId);
    if (!cleanUserId || !cleanNoteId) return null;

    const db = getDrizzleDb();
    const fieldsToSet = {
      updatedAt: new Date(),
    };

    if (data.title !== undefined) fieldsToSet.title = (data.title || "").trim().slice(0, 200);
    if (data.content !== undefined) fieldsToSet.content = data.content || "";
    if (data.isPinned !== undefined || data.pinned !== undefined) {
      fieldsToSet.isPinned = Boolean(data.isPinned ?? data.pinned);
    }
    if (data.goal !== undefined || data.goalId !== undefined) {
      const g = data.goal !== undefined ? data.goal : data.goalId;
      fieldsToSet.goalId = await resolveOwnedReference(
        db,
        goals,
        cleanUserId,
        g,
        normalizeGoalId,
        "goal"
      );
    }
    if (data.task !== undefined || data.taskId !== undefined) {
      const t = data.task !== undefined ? data.task : data.taskId;
      fieldsToSet.taskId = await resolveOwnedReference(
        db,
        tasks,
        cleanUserId,
        t,
        normalizeTaskId,
        "task"
      );
    }
    if (data.tags !== undefined) {
      fieldsToSet.tags = Array.isArray(data.tags) ? data.tags.filter(t => typeof t === "string") : [];
    }

    const rows = await db
      .update(notes)
      .set(fieldsToSet)
      .where(and(eq(notes.id, cleanNoteId), eq(notes.userId, cleanUserId)))
      .returning();
    return toDomainNote(rows[0]);
  }

  async delete(userId, noteId) {
    const cleanUserId = normalizeUserId(userId);
    const cleanNoteId = normalizeNoteId(noteId);
    if (!cleanUserId || !cleanNoteId) return null;

    const db = getDrizzleDb();
    const rows = await db
      .delete(notes)
      .where(and(eq(notes.id, cleanNoteId), eq(notes.userId, cleanUserId)))
      .returning();
    return toDomainNote(rows[0]);
  }
}

export const notesRepository = new NotesRepository();
export default notesRepository;
