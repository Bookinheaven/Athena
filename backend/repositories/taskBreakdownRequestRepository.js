import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { getDrizzleDb } from "../db/index.js";
import { taskBreakdownRequests } from "../db/schema/taskBreakdownRequests.js";
import { normalizeUserId } from "./userRepository.js";
import { normalizeTaskId } from "./taskRepository.js";

function createHttpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.status = statusCode;
  return err;
}

export function normalizeIdempotencyKey(rawKey) {
  if (typeof rawKey !== "string") {
    throw createHttpError("Idempotency-Key header is required", 400);
  }
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed.length > 128) {
    throw createHttpError(
      "Idempotency-Key must be a non-empty string up to 128 characters",
      400
    );
  }
  return trimmed;
}

export function canonicalizeBreakdownPayload(payload = {}) {
  const rawSubtasks = Array.isArray(payload.subtasks) ? payload.subtasks : [];
  const normalizedSubtasks = rawSubtasks.map((s) => ({
    title: typeof s?.title === "string" ? s.title.trim() : "",
    estimatedMinutes:
      s?.estimatedMinutes === undefined || s?.estimatedMinutes === null || s?.estimatedMinutes === ""
        ? null
        : Number(s.estimatedMinutes),
    plannedDate: s?.plannedDate ? String(s.plannedDate).slice(0, 10) : null,
    priority: s?.priority || "medium",
  }));

  return {
    subtasks: normalizedSubtasks,
    dismissFriction:
      payload.dismissFriction === undefined ? true : Boolean(payload.dismissFriction),
  };
}

export function computeBreakdownRequestHash(payload = {}) {
  const canonical = canonicalizeBreakdownPayload(payload);
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
}

function toDomainRecord(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    parentTaskId: row.parentTaskId,
    idempotencyKey: row.idempotencyKey,
    requestHash: row.requestHash,
    responseSnapshot: row.responseSnapshot || {},
    expiresAt: row.expiresAt ? new Date(row.expiresAt).toISOString() : null,
    createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
  };
}

class TaskBreakdownRequestRepository {
  async findByIdempotencyKey(
    userId,
    parentTaskId,
    idempotencyKey,
    options = {}
  ) {
    const cleanUserId = normalizeUserId(userId);
    const cleanParentId = normalizeTaskId(parentTaskId);
    if (!cleanUserId || !cleanParentId) return null;

    const cleanKey = normalizeIdempotencyKey(idempotencyKey);
    const db = options.dbClient || getDrizzleDb();

    let query = db
      .select()
      .from(taskBreakdownRequests)
      .where(
        and(
          eq(taskBreakdownRequests.userId, cleanUserId),
          eq(taskBreakdownRequests.parentTaskId, cleanParentId),
          eq(taskBreakdownRequests.idempotencyKey, cleanKey)
        )
      )
      .limit(1);

    if (options.forUpdate && options.dbClient) {
      query = query.for("update");
    }

    const rows = await query;
    return toDomainRecord(rows[0]);
  }

  verifyMatchingRequestHash(existingRecord, requestHash) {
    if (!existingRecord) return false;
    if (existingRecord.requestHash !== requestHash) {
      throw createHttpError(
        "Idempotency-Key already used with a different breakdown payload",
        409
      );
    }
    return true;
  }

  async persistIdempotencyResult(
    {
      userId,
      parentTaskId,
      idempotencyKey,
      requestHash,
      responseSnapshot = {},
      ttlHours = 24,
      now = new Date(),
    },
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    const cleanParentId = normalizeTaskId(parentTaskId);
    if (!cleanUserId || !cleanParentId) {
      throw createHttpError("Valid userId and parentTaskId are required", 400);
    }

    const cleanKey = normalizeIdempotencyKey(idempotencyKey);
    if (typeof requestHash !== "string" || requestHash.length !== 64) {
      throw createHttpError("Invalid SHA-256 requestHash", 400);
    }

    const nowDate = now instanceof Date ? now : new Date(now);
    const expiresAt = new Date(
      nowDate.getTime() + Number(ttlHours) * 60 * 60 * 1000
    );
    const db = dbClient || getDrizzleDb();

    const inserted = await db
      .insert(taskBreakdownRequests)
      .values({
        userId: cleanUserId,
        parentTaskId: cleanParentId,
        idempotencyKey: cleanKey,
        requestHash,
        responseSnapshot,
        expiresAt,
        createdAt: nowDate,
      })
      .onConflictDoNothing({
        target: [
          taskBreakdownRequests.userId,
          taskBreakdownRequests.parentTaskId,
          taskBreakdownRequests.idempotencyKey,
        ],
      })
      .returning();

    if (inserted.length > 0) {
      return { record: toDomainRecord(inserted[0]), created: true };
    }

    const existing = await this.findByIdempotencyKey(
      cleanUserId,
      cleanParentId,
      cleanKey,
      { dbClient: db }
    );
    this.verifyMatchingRequestHash(existing, requestHash);
    return { record: existing, created: false };
  }
}

export { TaskBreakdownRequestRepository };
export default new TaskBreakdownRequestRepository();
