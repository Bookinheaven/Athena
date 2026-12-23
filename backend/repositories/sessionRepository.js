import { eq, and, or, desc, asc, sql, inArray, gte, lte, lt } from "drizzle-orm";
import { productDateToStart, productDateToEnd, normalizeTimezone } from "../utils/dateUtils.js";
import { getDrizzleDb, getPgPool } from "../db/index.js";
import { sessions } from "../db/schema/sessions.js";
import { sessionTasks } from "../db/schema/sessionTasks.js";
import { sessionSegments } from "../db/schema/sessionSegments.js";
import { sessionPauseEvents } from "../db/schema/sessionPauseEvents.js";
import { sessionFeedback } from "../db/schema/sessionFeedback.js";
import { scheduleBlocks } from "../db/schema/scheduleBlocks.js";
import { routineOccurrences } from "../db/schema/routineOccurrences.js";
import { routineStepOccurrences } from "../db/schema/routineStepOccurrences.js";
import { normalizeUserId } from "./userRepository.js";
import { normalizeTaskId } from "./taskRepository.js";
import { normalizeBlockId } from "./scheduleBlockRepository.js";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const DEFAULT_HYDRATION_BATCH_SIZE = 50;
export const MAX_HYDRATION_BATCH_SIZE = 100;
export const DEFAULT_HISTORY_LIMIT = 20;
export const DEFAULT_SESSIONS_PAGE_LIMIT = 50;
export const MAX_HISTORY_LIMIT = 100;

export function normalizeSessionId(id) {
  if (!id) return null;
  const str = typeof id === "string" ? id.trim() : id.toString().trim();
  if (UUID_REGEX.test(str)) return str;
  return null;
}

function chunkArray(items, chunkSize) {
  const cleanSize = Math.max(1, Math.min(MAX_HYDRATION_BATCH_SIZE, Number(chunkSize) || DEFAULT_HYDRATION_BATCH_SIZE));
  const chunks = [];
  for (let i = 0; i < items.length; i += cleanSize) {
    chunks.push(items.slice(i, i + cleanSize));
  }
  return chunks;
}

export function parsePaginationParams(
  query = {},
  { defaultLimit = DEFAULT_HISTORY_LIMIT, maxLimit = MAX_HISTORY_LIMIT } = {}
) {
  const parsedPage = Number.parseInt(query?.page, 10);
  const page = Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const parsedLimit = Number.parseInt(query?.limit, 10);
  const effectiveDefault = Math.min(maxLimit, Math.max(1, defaultLimit));
  const limit =
    Number.isFinite(parsedLimit) && parsedLimit >= 1
      ? Math.min(maxLimit, parsedLimit)
      : effectiveDefault;

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

function groupRowsBySessionId(rows) {
  const grouped = new Map();
  for (const row of rows) {
    const sid = row.sessionId;
    if (!sid) continue;
    let bucket = grouped.get(sid);
    if (!bucket) {
      bucket = [];
      grouped.set(sid, bucket);
    }
    bucket.push(row);
  }
  return grouped;
}

function assembleHydratedSession(
  sessionRow,
  {
    tasksBySession,
    segmentsBySession,
    pausesBySession,
    feedbackBySession,
    scheduleBlocksById,
    routineStepsById,
    routineOccurrencesById,
  }
) {
  const sId = sessionRow.id;
  const tasksRows = tasksBySession.get(sId) || [];
  const segmentsRows = segmentsBySession.get(sId) || [];
  const pausesRows = pausesBySession.get(sId) || [];
  const fb = feedbackBySession.get(sId) || null;

  const clientSessionId = sessionRow.clientSessionId || sessionRow.client_session_id;
  const scheduleBlockId = sessionRow.scheduleBlockId || sessionRow.schedule_block_id;
  const routineOccurrenceId =
    sessionRow.routineOccurrenceId || sessionRow.routine_occurrence_id || null;
  const routineStepOccurrenceId =
    sessionRow.routineStepOccurrenceId || sessionRow.routine_step_occurrence_id || null;
  const rawSchedDate = sessionRow.snapshotScheduleDate || sessionRow.snapshot_schedule_date;
  const pDate = rawSchedDate instanceof Date
    ? rawSchedDate.toISOString().slice(0, 10)
    : (rawSchedDate ? String(rawSchedDate).slice(0, 10) : null);

  const hasSnapshot = Boolean(
    scheduleBlockId ||
    sessionRow.snapshotScheduleDate ||
    sessionRow.snapshot_schedule_date ||
    sessionRow.snapshotScheduleStartTime ||
    sessionRow.snapshot_schedule_start_time ||
    sessionRow.snapshotScheduleDurationMinutes !== undefined ||
    sessionRow.snapshot_schedule_duration_minutes !== undefined
  );

  let durationMinutes =
    sessionRow.snapshotScheduleDurationMinutes ??
    sessionRow.snapshot_schedule_duration_minutes ??
    null;
  let startTime =
    sessionRow.snapshotScheduleStartTime || sessionRow.snapshot_schedule_start_time || null;
  let endTime =
    sessionRow.snapshotScheduleEndTime || sessionRow.snapshot_schedule_end_time || null;

  if (scheduleBlockId && (!durationMinutes || durationMinutes === 0)) {
    const blk = scheduleBlocksById.get(scheduleBlockId);
    if (blk) {
      durationMinutes = blk.durationMinutes ?? durationMinutes ?? 0;
      if (!startTime) startTime = blk.startTime;
      if (!endTime) endTime = blk.endTime;
    }
  }

  const scheduleSnapshot = hasSnapshot
    ? {
        scheduleBlockId: scheduleBlockId || null,
        date: pDate,
        startTime,
        endTime,
        durationMinutes: durationMinutes ?? 0,
      }
    : null;

  const feedbackObj = fb
    ? {
        mood: fb.moodRating,
        focus: fb.focusRating,
        moodRating: fb.moodRating,
        focusRating: fb.focusRating,
        distractions: fb.distractionsNotes || "",
        distractionsNotes: fb.distractionsNotes || "",
        submittedAt: fb.submittedAt,
      }
    : null;

  const routineTitle = routineOccurrenceId
    ? routineOccurrencesById.get(routineOccurrenceId)?.snapshotTitle ?? null
    : null;
  const routineStepTitle = routineStepOccurrenceId
    ? routineStepsById.get(routineStepOccurrenceId)?.title ?? null
    : null;

  return {
    id: sessionRow.id,
    _id: sessionRow.id,
    sessionId: clientSessionId,
    clientSessionId,
    userId: sessionRow.userId || sessionRow.user_id,
    scheduleBlockId,
    routineOccurrenceId,
    routineStepOccurrenceId,
    routineTitle,
    routineStepTitle,
    scheduleSnapshot,
    title: sessionRow.title,
    sessionType: sessionRow.sessionType || sessionRow.session_type,
    status: sessionRow.status,
    completionType: sessionRow.completionType || sessionRow.completion_type || null,
    sessionTaskOutcome: sessionRow.sessionTaskOutcome || sessionRow.session_task_outcome || null,
    startedAt: sessionRow.startedAt || sessionRow.started_at,
    endedAt: sessionRow.endedAt || sessionRow.ended_at,
    checkpointRevision: sessionRow.checkpointRevision ?? sessionRow.checkpoint_revision ?? 0,
    plannedDuration: sessionRow.plannedDurationSeconds ?? sessionRow.planned_duration_seconds ?? 1500,
    duration: sessionRow.durationSeconds ?? sessionRow.duration_seconds ?? 0,
    totalFocusSeconds: sessionRow.totalFocusSeconds ?? sessionRow.total_focus_seconds ?? 0,
    totalBreakSeconds: sessionRow.totalBreakSeconds ?? sessionRow.total_break_seconds ?? 0,
    totalFocusMinutes: sessionRow.totalFocusMinutes ?? sessionRow.total_focus_minutes ?? 0,
    totalBreakMinutes: sessionRow.totalBreakMinutes ?? sessionRow.total_break_minutes ?? 0,
    createdAt: sessionRow.createdAt || sessionRow.created_at,
    updatedAt: sessionRow.updatedAt || sessionRow.updated_at,
    sessionStats: {
      pauseCount: sessionRow.pauseCount ?? sessionRow.pause_count ?? pausesRows.length,
      totalPauseDuration:
        sessionRow.totalPauseDurationSeconds ?? sessionRow.total_pause_duration_seconds ?? 0,
      focusSegmentsCompleted:
        sessionRow.focusSegmentsCompleted ?? sessionRow.focus_segments_completed ?? 0,
      breakSegmentsCompleted:
        sessionRow.breakSegmentsCompleted ?? sessionRow.break_segments_completed ?? 0,
      interruptions: sessionRow.interruptions ?? 0,
    },
    taskIds: tasksRows.map((t) => t.taskId),
    tasks: tasksRows.map((t) => ({
      taskId: t.taskId,
      sortOrder: t.sortOrder,
      snapshotTitle: t.snapshotTitle,
      snapshotPriority: t.snapshotPriority,
      allocatedFocusSeconds: t.allocatedFocusSeconds ?? null,
      allocationSource: t.allocationSource ?? null,
    })),
    todos: tasksRows.map((t) => {
      const completionType = sessionRow.completionType || sessionRow.completion_type || null;
      const taskOutcome = sessionRow.sessionTaskOutcome || sessionRow.session_task_outcome || null;
      let todoStatus = "Unknown";
      if (taskOutcome === "completed" && completionType === "completed") {
        todoStatus = "Completed";
      } else if (taskOutcome === "partially_completed") {
        todoStatus = "Partially Completed";
      } else if (taskOutcome === "not_completed") {
        todoStatus = "Not Completed";
      }
      return {
        id: t.taskId,
        taskId: t.taskId,
        title: t.snapshotTitle,
        status: todoStatus,
      };
    }),
    sessionSegments: segmentsRows.map((s) => ({
      segmentIndex: s.segmentIndex,
      type: s.type,
      duration: s.durationSeconds ?? 0,
      totalDuration: s.totalDurationSeconds ?? (s.type === "break" ? 300 : 1500),
      startedAt: s.startedAt,
      completedAt: s.completedAt,
    })),
    pauseEvents: pausesRows.map((p) => ({
      id: p.clientPauseId,
      clientPauseId: p.clientPauseId,
      startTime: p.startTime,
      endTime: p.endTime,
      duration: p.durationSeconds ?? 0,
      reason: p.reason || "Manual Pause",
    })),
    sessionFeedback: feedbackObj,
    feedback: feedbackObj,
  };
}

/**
 * Batch-hydrates an array of session header rows using bounded `inArray` child queries
 * instead of per-session sequential queries.
 */
async function hydrateSessions(db, sessionRows = [], options = {}) {
  if (!Array.isArray(sessionRows) || sessionRows.length === 0) {
    return [];
  }

  const batchSize = options.batchSize || DEFAULT_HYDRATION_BATCH_SIZE;
  const sessionIds = sessionRows.map((r) => r?.id).filter(Boolean);
  if (sessionIds.length === 0) {
    return [];
  }

  const allTasks = [];
  const allSegments = [];
  const allPauses = [];
  const allFeedback = [];

  for (const chunkIds of chunkArray(sessionIds, batchSize)) {
    const [tasksRows, segmentsRows, pausesRows, feedbackRows] = await Promise.all([
      db
        .select()
        .from(sessionTasks)
        .where(inArray(sessionTasks.sessionId, chunkIds))
        .orderBy(asc(sessionTasks.sortOrder)),
      db
        .select()
        .from(sessionSegments)
        .where(inArray(sessionSegments.sessionId, chunkIds))
        .orderBy(asc(sessionSegments.segmentIndex)),
      db
        .select()
        .from(sessionPauseEvents)
        .where(inArray(sessionPauseEvents.sessionId, chunkIds))
        .orderBy(asc(sessionPauseEvents.startTime)),
      db
        .select()
        .from(sessionFeedback)
        .where(inArray(sessionFeedback.sessionId, chunkIds))
        .orderBy(asc(sessionFeedback.id)),
    ]);

    if (tasksRows?.length) allTasks.push(...tasksRows);
    if (segmentsRows?.length) allSegments.push(...segmentsRows);
    if (pausesRows?.length) allPauses.push(...pausesRows);
    if (feedbackRows?.length) allFeedback.push(...feedbackRows);
  }

  const fallbackScheduleBlockIds = new Set();
  const routineStepIds = new Set();
  const routineOccIds = new Set();

  for (const row of sessionRows) {
    const sbId = row.scheduleBlockId || row.schedule_block_id;
    const durationMinutes =
      row.snapshotScheduleDurationMinutes ?? row.snapshot_schedule_duration_minutes ?? null;
    if (sbId && (!durationMinutes || durationMinutes === 0)) {
      fallbackScheduleBlockIds.add(sbId);
    }

    const stepId = row.routineStepOccurrenceId || row.routine_step_occurrence_id || null;
    if (stepId) routineStepIds.add(stepId);

    const occId = row.routineOccurrenceId || row.routine_occurrence_id || null;
    if (occId) routineOccIds.add(occId);
  }

  const scheduleBlocksById = new Map();
  if (fallbackScheduleBlockIds.size > 0) {
    for (const chunkIds of chunkArray(Array.from(fallbackScheduleBlockIds), batchSize)) {
      const rows = await db
        .select()
        .from(scheduleBlocks)
        .where(inArray(scheduleBlocks.id, chunkIds));
      for (const blk of rows || []) {
        scheduleBlocksById.set(blk.id, blk);
      }
    }
  }

  const routineStepsById = new Map();
  if (routineStepIds.size > 0) {
    for (const chunkIds of chunkArray(Array.from(routineStepIds), batchSize)) {
      try {
        const rows = await db
          .select({ id: routineStepOccurrences.id, title: routineStepOccurrences.title })
          .from(routineStepOccurrences)
          .where(inArray(routineStepOccurrences.id, chunkIds));
        for (const stepRow of rows || []) {
          routineStepsById.set(stepRow.id, stepRow);
        }
      } catch (_) {}
    }
  }

  const routineOccurrencesById = new Map();
  if (routineOccIds.size > 0) {
    for (const chunkIds of chunkArray(Array.from(routineOccIds), batchSize)) {
      try {
        const rows = await db
          .select({
            id: routineOccurrences.id,
            snapshotTitle: routineOccurrences.snapshotTitle,
          })
          .from(routineOccurrences)
          .where(inArray(routineOccurrences.id, chunkIds));
        for (const occRow of rows || []) {
          routineOccurrencesById.set(occRow.id, occRow);
        }
      } catch (_) {}
    }
  }

  const tasksBySession = groupRowsBySessionId(allTasks);
  const segmentsBySession = groupRowsBySessionId(allSegments);
  const pausesBySession = groupRowsBySessionId(allPauses);
  const feedbackBySession = new Map();
  for (const fb of allFeedback) {
    if (fb?.sessionId && !feedbackBySession.has(fb.sessionId)) {
      feedbackBySession.set(fb.sessionId, fb);
    }
  }

  return sessionRows.map((row) =>
    assembleHydratedSession(row, {
      tasksBySession,
      segmentsBySession,
      pausesBySession,
      feedbackBySession,
      scheduleBlocksById,
      routineStepsById,
      routineOccurrencesById,
    })
  );
}

/**
 * Hydrates a single session header row via the shared batch hydrator.
 */
async function hydrateSession(db, sessionRow) {
  if (!sessionRow) return null;
  const hydrated = await hydrateSessions(db, [sessionRow]);
  return hydrated[0] || null;
}

function dedupeTaskIds(taskIds) {
  if (!Array.isArray(taskIds)) return [];
  const unique = [];
  const seen = new Set();
  for (const rawId of taskIds) {
    const cleanId = normalizeTaskId(rawId);
    if (cleanId && !seen.has(cleanId)) {
      seen.add(cleanId);
      unique.push(cleanId);
    }
  }
  return unique;
}

async function mergeSessionSegmentsInTx(client, sessionId, payload) {
  if (Array.isArray(payload?.sessionSegments)) {
    for (let idx = 0; idx < payload.sessionSegments.length; idx++) {
      const incoming = payload.sessionSegments[idx];
      if (!incoming) continue;
      const segIndex = Number.isInteger(incoming.segmentIndex) ? incoming.segmentIndex : idx;
      const dur = Math.max(0, Math.floor(Number(incoming.duration) || 0));
      const completedAt = incoming.completedAt ? new Date(incoming.completedAt) : null;
      const startedAt = incoming.startedAt ? new Date(incoming.startedAt) : null;

      await client.query(
        `UPDATE session_segments
         SET duration_seconds = GREATEST(duration_seconds, $1),
             completed_at = COALESCE(completed_at, $2),
             started_at = COALESCE(started_at, $3),
             updated_at = NOW()
         WHERE session_id = $4 AND segment_index = $5`,
        [dur, completedAt, startedAt, sessionId, segIndex]
      );
    }
  }

  if (payload?.segment && payload.segment.segmentIndex !== undefined) {
    const seg = payload.segment;
    const dur = Math.max(0, Math.floor(Number(seg.duration) || 0));
    const completedAt = seg.completedAt ? new Date(seg.completedAt) : null;
    const startedAt = seg.startedAt ? new Date(seg.startedAt) : null;
    await client.query(
      `UPDATE session_segments
       SET duration_seconds = GREATEST(duration_seconds, $1),
           completed_at = COALESCE(completed_at, $2),
           started_at = COALESCE(started_at, $3),
           updated_at = NOW()
       WHERE session_id = $4 AND segment_index = $5`,
      [dur, completedAt, startedAt, sessionId, seg.segmentIndex]
    );
  }
}

async function mergeSessionPausesInTx(client, sessionId, pauseEvents) {
  if (!Array.isArray(pauseEvents) || pauseEvents.length === 0) return;
  for (let pIdx = 0; pIdx < pauseEvents.length; pIdx++) {
    const p = pauseEvents[pIdx];
    if (!p) continue;
    const pId = String(p.id || p.clientPauseId || `p_${pIdx}`);
    await client.query(
      `INSERT INTO session_pause_events (
        id, session_id, client_pause_id, start_time, end_time, duration_seconds, reason, created_at
      ) VALUES (
        gen_random_uuid(), $1, $2, $3, $4, $5, $6, NOW()
      )
      ON CONFLICT (session_id, client_pause_id)
      DO UPDATE SET end_time = COALESCE(EXCLUDED.end_time, session_pause_events.end_time),
                    duration_seconds = GREATEST(session_pause_events.duration_seconds, EXCLUDED.duration_seconds),
                    reason = CASE
                      WHEN NULLIF(BTRIM(EXCLUDED.reason), '') IS NOT NULL
                           AND EXCLUDED.reason <> 'Manual Pause'
                      THEN EXCLUDED.reason
                      ELSE session_pause_events.reason
                    END`,
      [
        sessionId,
        pId,
        p.startTime ? new Date(p.startTime) : new Date(),
        p.endTime ? new Date(p.endTime) : null,
        Math.max(0, Math.floor(Number(p.duration) || 0)),
        (p.reason || "Manual Pause").slice(0, 100),
      ]
    );
  }
}

async function computeSegmentTotalsFromDb(client, sessionId) {
  const segsRes = await client.query(
    `SELECT type, duration_seconds FROM session_segments WHERE session_id = $1`,
    [sessionId]
  );
  const rows = segsRes?.rows || [];
  let totalDuration = 0;
  let focusSeconds = 0;
  let breakSeconds = 0;
  for (const row of rows) {
    const dur = Math.max(0, Math.floor(Number(row.duration_seconds) || 0));
    totalDuration += dur;
    if (row.type === "focus") focusSeconds += dur;
    else if (row.type === "break") breakSeconds += dur;
  }
  return {
    segmentCount: rows.length,
    totalDuration,
    focusSeconds,
    breakSeconds,
    totalFocusMinutes: Math.floor(focusSeconds / 60),
    totalBreakMinutes: Math.floor(breakSeconds / 60),
  };
}

function validateTaskAllocationEntries(allocations, allowedTaskIds, maxFocusSeconds, fallbackSource = null) {
  if (!allocations) return [];
  const allowedSet = new Set((allowedTaskIds || []).map(String));
  const entries = Array.isArray(allocations)
    ? allocations
    : Object.entries(allocations).map(([taskId, val]) =>
        typeof val === "object" && val !== null
          ? { taskId, ...val }
          : { taskId, allocatedFocusSeconds: val, allocationSource: fallbackSource }
      );

  const resolved = [];
  const seen = new Set();
  let sumSeconds = 0;

  for (const item of entries) {
    const cleanTaskId = normalizeTaskId(item?.taskId);
    if (!cleanTaskId || !allowedSet.has(cleanTaskId)) {
      const err = new Error("Allocation taskId must belong to the session's associated tasks");
      err.statusCode = 400;
      throw err;
    }
    if (seen.has(cleanTaskId)) {
      const err = new Error("Duplicate taskId in explicit session task allocations");
      err.statusCode = 400;
      throw err;
    }
    seen.add(cleanTaskId);

    const rawSec = item.allocatedFocusSeconds ?? item.seconds;
    const sec = Number(rawSec);
    if (!Number.isInteger(sec) || sec < 0) {
      const err = new Error("allocatedFocusSeconds must be a non-negative integer");
      err.statusCode = 400;
      throw err;
    }

    const source = String(item.allocationSource || fallbackSource || "").trim();
    if (!source) {
      const err = new Error("allocationSource is required when setting explicit task allocations");
      err.statusCode = 400;
      throw err;
    }

    sumSeconds += sec;
    resolved.push({
      taskId: cleanTaskId,
      allocatedFocusSeconds: sec,
      allocationSource: source.slice(0, 32),
    });
  }

  if (sumSeconds > maxFocusSeconds) {
    const err = new Error(
      `Sum of allocated task focus seconds (${sumSeconds}) exceeds session total focus seconds (${maxFocusSeconds})`
    );
    err.statusCode = 400;
    throw err;
  }

  return resolved;
}

class SessionRepository {
  async findById(sessionId) {
    const cleanId = normalizeSessionId(sessionId);
    if (!cleanId) return null;
    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(sessions)
      .where(eq(sessions.id, cleanId))
      .limit(1);
    return hydrateSession(db, rows[0]);
  }

  async findByClientSessionId(userId, clientSessionId) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId || !clientSessionId) return null;
    const db = getDrizzleDb();

    // Check client_session_id or id if UUID
    const cleanId = normalizeSessionId(clientSessionId);
    let condition = and(
      eq(sessions.userId, cleanUserId),
      eq(sessions.clientSessionId, String(clientSessionId))
    );
    if (cleanId) {
      condition = and(
        eq(sessions.userId, cleanUserId),
        sql`(${sessions.clientSessionId} = ${String(clientSessionId)} OR ${sessions.id} = ${cleanId}::uuid)`
      );
    }

    const rows = await db.select().from(sessions).where(condition).limit(1);
    return hydrateSession(db, rows[0]);
  }

  async findActiveSession(userId) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return null;
    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, cleanUserId), eq(sessions.status, "active")))
      .orderBy(desc(sessions.createdAt))
      .limit(1);
    return hydrateSession(db, rows[0]);
  }

  async findUserSessions(userId, options = {}) {
    const cleanUserId = normalizeUserId(userId);
    const shouldPaginate = Boolean(
      options &&
        (options.paginate === true ||
          options.page !== undefined ||
          options.limit !== undefined)
    );

    if (!cleanUserId) {
      if (shouldPaginate) {
        return {
          sessions: [],
          pagination: {
            page: 1,
            limit: DEFAULT_SESSIONS_PAGE_LIMIT,
            total: 0,
            totalPages: 1,
            hasNextPage: false,
            hasPrevPage: false,
          },
        };
      }
      return [];
    }

    const db = getDrizzleDb();

    if (shouldPaginate) {
      const { page, limit, skip } = parsePaginationParams(options, {
        defaultLimit: options.defaultLimit || DEFAULT_SESSIONS_PAGE_LIMIT,
        maxLimit: options.maxLimit || MAX_HISTORY_LIMIT,
      });

      const whereClause = eq(sessions.userId, cleanUserId);
      const [rows, countRes] = await Promise.all([
        db
          .select()
          .from(sessions)
          .where(whereClause)
          .orderBy(desc(sessions.createdAt), desc(sessions.id))
          .offset(skip)
          .limit(limit),
        db
          .select({ count: sql`count(*)` })
          .from(sessions)
          .where(whereClause),
      ]);

      const total = Number(countRes[0]?.count) || 0;
      const totalPages = Math.ceil(total / limit) || 1;
      const hydratedSessions = await hydrateSessions(db, rows, {
        batchSize: options.batchSize,
      });

      return {
        sessions: hydratedSessions,
        pagination: {
          page,
          limit,
          total,
          totalPages,
          hasNextPage: page < totalPages,
          hasPrevPage: page > 1,
        },
      };
    }

    const rows = await db
      .select()
      .from(sessions)
      .where(eq(sessions.userId, cleanUserId))
      .orderBy(desc(sessions.createdAt), desc(sessions.id));

    return hydrateSessions(db, rows, { batchSize: options.batchSize });
  }

  async findUserSessionsInDateRange(userId, startDate, endDate, options = {}) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return [];
    const db = getDrizzleDb();
    const dateColumn =
      options.dateField === "startedAt" ? sessions.startedAt : sessions.createdAt;
    const upperBoundOp = options.inclusiveEnd ? lte : lt;

    let baseQuery = db
      .select()
      .from(sessions)
      .where(
        and(
          eq(sessions.userId, cleanUserId),
          gte(dateColumn, new Date(startDate)),
          upperBoundOp(dateColumn, new Date(endDate))
        )
      )
      .orderBy(desc(dateColumn), desc(sessions.id));

    if (options.limit !== undefined || options.page !== undefined) {
      const { limit, skip } = parsePaginationParams(options, {
        defaultLimit: DEFAULT_SESSIONS_PAGE_LIMIT,
        maxLimit: options.maxLimit || MAX_HISTORY_LIMIT,
      });
      baseQuery = baseQuery.offset(skip).limit(limit);
    }

    const rows = await baseQuery;
    return hydrateSessions(db, rows, { batchSize: options.batchSize });
  }

  /**
   * Lightweight batch aggregation returning dashboard/insights summaries across a user's
   * history without hydrating pause events, schedule blocks, routine occurrences, or raw arrays.
   */
  async findUserSessionDashboardSummaries(userId, options = {}) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return [];

    const db = getDrizzleDb();
    const headerRows = await db
      .select({
        id: sessions.id,
        title: sessions.title,
        startedAt: sessions.startedAt,
        createdAt: sessions.createdAt,
        endedAt: sessions.endedAt,
        status: sessions.status,
        completionType: sessions.completionType,
        plannedDurationSeconds: sessions.plannedDurationSeconds,
        durationSeconds: sessions.durationSeconds,
        totalFocusSeconds: sessions.totalFocusSeconds,
        totalBreakSeconds: sessions.totalBreakSeconds,
        sessionTaskOutcome: sessions.sessionTaskOutcome,
      })
      .from(sessions)
      .where(eq(sessions.userId, cleanUserId))
      .orderBy(desc(sessions.createdAt), desc(sessions.id));

    if (headerRows.length === 0) {
      return [];
    }

    const sessionIds = headerRows.map((r) => r.id);
    const batchSize = options.batchSize || MAX_HYDRATION_BATCH_SIZE;
    const segmentStatsBySession = new Map();
    const taskCountBySession = new Map();
    const feedbackBySession = new Map();

    for (const chunkIds of chunkArray(sessionIds, batchSize)) {
      const [segAggRows, taskAggRows, feedbackRows] = await Promise.all([
        db
          .select({
            sessionId: sessionSegments.sessionId,
            segmentCount: sql`COUNT(*)::int`,
            actualFocusDuration: sql`COALESCE(SUM(CASE WHEN ${sessionSegments.type} = 'focus' THEN ${sessionSegments.durationSeconds} ELSE 0 END), 0)::int`,
            actualBreakDuration: sql`COALESCE(SUM(CASE WHEN ${sessionSegments.type} = 'break' THEN ${sessionSegments.durationSeconds} ELSE 0 END), 0)::int`,
            plannedFocusDuration: sql`COALESCE(SUM(CASE WHEN ${sessionSegments.type} = 'focus' THEN ${sessionSegments.totalDurationSeconds} ELSE 0 END), 0)::int`,
            plannedBreakDuration: sql`COALESCE(SUM(CASE WHEN ${sessionSegments.type} = 'break' THEN ${sessionSegments.totalDurationSeconds} ELSE 0 END), 0)::int`,
            completedSegments: sql`COUNT(*) FILTER (WHERE ${sessionSegments.type} = 'focus' AND ${sessionSegments.completedAt} IS NOT NULL)::int`,
            totalSegments: sql`COUNT(*) FILTER (WHERE ${sessionSegments.type} = 'focus')::int`,
          })
          .from(sessionSegments)
          .where(inArray(sessionSegments.sessionId, chunkIds))
          .groupBy(sessionSegments.sessionId),
        db
          .select({
            sessionId: sessionTasks.sessionId,
            todosTotal: sql`COUNT(*)::int`,
          })
          .from(sessionTasks)
          .where(inArray(sessionTasks.sessionId, chunkIds))
          .groupBy(sessionTasks.sessionId),
        db
          .select({
            sessionId: sessionFeedback.sessionId,
            moodRating: sessionFeedback.moodRating,
            focusRating: sessionFeedback.focusRating,
            distractionsNotes: sessionFeedback.distractionsNotes,
          })
          .from(sessionFeedback)
          .where(inArray(sessionFeedback.sessionId, chunkIds)),
      ]);

      for (const row of segAggRows || []) {
        segmentStatsBySession.set(row.sessionId, row);
      }
      for (const row of taskAggRows || []) {
        taskCountBySession.set(row.sessionId, Number(row.todosTotal) || 0);
      }
      for (const fb of feedbackRows || []) {
        feedbackBySession.set(fb.sessionId, fb);
      }
    }

    return headerRows.map((s) => {
      const seg = segmentStatsBySession.get(s.id);
      const hasSegments = Number(seg?.segmentCount) > 0;
      const todoCount = taskCountBySession.get(s.id) || 0;
      const fb = feedbackBySession.get(s.id);
      const plannedDuration = s.plannedDurationSeconds ?? 1500;
      const duration = s.durationSeconds ?? 0;
      const completionType = s.completionType || null;
      const sessionTaskOutcome = s.sessionTaskOutcome || null;
      const isDone =
        completionType !== null
          ? completionType === "completed"
          : Boolean(s.endedAt != null && plannedDuration == duration);

      // Authoritative actual elapsed durations from session_segments.duration_seconds,
      // falling back to sessions.total_focus_seconds / total_break_seconds when no segment rows exist.
      const actualFocusDuration = hasSegments
        ? Math.max(0, Number(seg.actualFocusDuration) || 0)
        : Math.max(0, Number(s.totalFocusSeconds) || 0);
      const actualBreakDuration = hasSegments
        ? Math.max(0, Number(seg.actualBreakDuration) || 0)
        : Math.max(0, Number(s.totalBreakSeconds) || 0);
      const plannedFocusDuration =
        hasSegments && Number(seg.totalSegments) > 0
          ? Math.max(0, Number(seg.plannedFocusDuration) || 0)
          : Math.max(0, plannedDuration || 0);
      const plannedBreakDuration = hasSegments
        ? Math.max(0, Number(seg.plannedBreakDuration) || 0)
        : 0;

      // Authoritative task completion accounting from recorded session_task_outcome.
      // Per-task completion counts are not stored in session_tasks:
      // - completed (with completed session) => todoCount
      // - not_completed (explicitly recorded) => 0
      // - partially_completed / abandoned / skipped without explicit not_completed / unknown => null
      // - zero linked tasks => 0 (status: "none")
      let todosCompleted = 0;
      let todoCompletionStatus = "none";
      if (todoCount > 0) {
        if (sessionTaskOutcome === "completed" && completionType === "completed") {
          todosCompleted = todoCount;
          todoCompletionStatus = "completed";
        } else if (sessionTaskOutcome === "not_completed") {
          todosCompleted = 0;
          todoCompletionStatus = "not_completed";
        } else if (sessionTaskOutcome === "partially_completed") {
          todosCompleted = null;
          todoCompletionStatus = "partially_completed";
        } else if (completionType === "abandoned" || completionType === "skipped") {
          todosCompleted = null;
          todoCompletionStatus = completionType;
        } else {
          todosCompleted = null;
          todoCompletionStatus = "unknown";
        }
      }

      return {
        _isDashboardSummary: true,
        id: s.id,
        title: s.title,
        startedAt: s.startedAt || s.createdAt || null,
        createdAt: s.createdAt,
        endedAt: s.endedAt,
        status: s.status,
        completionType,
        sessionTaskOutcome,
        isDone,
        plannedFocusDuration,
        plannedBreakDuration,
        actualFocusDuration,
        actualBreakDuration,
        completedSegments: Number(seg?.completedSegments) || 0,
        totalSegments: Number(seg?.totalSegments) || 0,
        todosCompleted,
        todosTotal: todoCount,
        todoCompletionStatus,
        feedbackMood: fb?.moodRating ?? null,
        feedbackFocus: fb?.focusRating ?? null,
        feedbackDistractions: fb?.distractionsNotes || "",
      };
    });
  }

  async create(userId, payload, scheduleBlock = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) throw new Error("Valid userId required for session creation");

    const pool = getPgPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Serialize concurrent session starts per user across serverless instances
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [cleanUserId]);

      const clientSessionId = String(payload.sessionId || payload.clientSessionId);

      // Idempotency check under advisory lock: if this exact active session already exists, return it without abandoning it
      const existingSameRes = await client.query(
        `SELECT * FROM sessions WHERE user_id = $1 AND client_session_id = $2 LIMIT 1`,
        [cleanUserId, clientSessionId]
      );
      if (existingSameRes.rows[0] && existingSameRes.rows[0].status === "active") {
        await client.query("COMMIT");
        const db = getDrizzleDb();
        return hydrateSession(db, existingSameRes.rows[0]);
      }

      // 1. Abandon any other existing active sessions for this user to uphold the single-active invariant
      await client.query(
        `UPDATE sessions
         SET status = 'completed', completion_type = 'abandoned', ended_at = NOW(), updated_at = NOW()
         WHERE user_id = $1 AND status = 'active' AND client_session_id != $2`,
        [cleanUserId, clientSessionId]
      );

      const title = (payload.title || (scheduleBlock ? "Focus Session" : "Untitled Work")).slice(0, 200);
      const sessionType = payload.sessionType === "task" ? "task" : (scheduleBlock ? "task" : "quick");
      const plannedDuration = Number(payload.plannedDuration) || 1500;
      const segments = Array.isArray(payload.sessionSegments) ? payload.sessionSegments : [];
      let initialFocusSeconds = 0;
      let initialBreakSeconds = 0;
      for (const seg of segments) {
        if (!seg) continue;
        const dur = Math.max(0, Math.floor(Number(seg.duration) || 0));
        if (seg.type === "break") initialBreakSeconds += dur;
        else initialFocusSeconds += dur;
      }
      const initialDurationSeconds = initialFocusSeconds + initialBreakSeconds;
      const totalFocusMinutes = Math.floor(initialFocusSeconds / 60);
      const totalBreakMinutes = Math.floor(initialBreakSeconds / 60);

      const scheduleBlockId = scheduleBlock?.id ? normalizeBlockId(scheduleBlock.id) : null;
      const snapshotDate = scheduleBlock?.productDate || (scheduleBlock?.date ? String(scheduleBlock.date).slice(0, 10) : null);
      const snapshotStartTime = scheduleBlock?.startTime ? new Date(scheduleBlock.startTime) : null;
      const snapshotEndTime = scheduleBlock?.endTime ? new Date(scheduleBlock.endTime) : null;
      const snapshotDuration = scheduleBlock?.durationMinutes || null;

      const rawRoutineOccId =
        (typeof scheduleBlock?.routineOccurrenceId === "object"
          ? scheduleBlock.routineOccurrenceId?.id
          : scheduleBlock?.routineOccurrenceId) ||
        (typeof payload.routineOccurrenceId === "object"
          ? payload.routineOccurrenceId?.id
          : payload.routineOccurrenceId);
      const routineOccurrenceId = normalizeSessionId(rawRoutineOccId);

      const rawRoutineStepOccId =
        (typeof scheduleBlock?.routineStepOccurrenceId === "object"
          ? scheduleBlock.routineStepOccurrenceId?.id
          : scheduleBlock?.routineStepOccurrenceId) ||
        (typeof payload.routineStepOccurrenceId === "object"
          ? payload.routineStepOccurrenceId?.id
          : payload.routineStepOccurrenceId);
      const routineStepOccurrenceId = normalizeSessionId(rawRoutineStepOccId);

      const sessionInsertRes = await client.query(
        `INSERT INTO sessions (
          id, client_session_id, user_id, schedule_block_id,
          routine_occurrence_id, routine_step_occurrence_id,
          title, session_type, status,
          started_at, checkpoint_revision, planned_duration_seconds, duration_seconds,
          total_focus_seconds, total_break_seconds,
          total_focus_minutes, total_break_minutes, snapshot_schedule_date,
          snapshot_schedule_start_time, snapshot_schedule_end_time, snapshot_schedule_duration_minutes,
          created_at, updated_at
        ) VALUES (
          gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, 'active',
          NOW(), 0, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, NOW(), NOW()
        )
        ON CONFLICT (user_id, client_session_id)
        DO UPDATE SET updated_at = NOW()
        RETURNING *`,
        [
          clientSessionId,
          cleanUserId,
          scheduleBlockId,
          routineOccurrenceId,
          routineStepOccurrenceId,
          title,
          sessionType,
          plannedDuration,
          initialDurationSeconds,
          initialFocusSeconds,
          initialBreakSeconds,
          totalFocusMinutes,
          totalBreakMinutes,
          snapshotDate,
          snapshotStartTime,
          snapshotEndTime,
          snapshotDuration,
        ]
      );

      const sessionRow = sessionInsertRes.rows[0];
      const sessionPgId = sessionRow.id;

      // 2. Insert Deduplicated Session Tasks with real task metadata snapshots
      const uniqueTaskIds = dedupeTaskIds(payload.taskIds);
      const taskMetaById = new Map();
      if (uniqueTaskIds.length > 0) {
        const taskMetaRes = await client.query(
          `SELECT id, title, priority FROM tasks WHERE user_id = $1 AND id = ANY($2::uuid[])`,
          [cleanUserId, uniqueTaskIds]
        );
        for (const tRow of taskMetaRes?.rows || []) {
          taskMetaById.set(String(tRow.id), tRow);
        }
      }

      const explicitAllocations = payload.taskAllocations
        ? validateTaskAllocationEntries(
            payload.taskAllocations,
            uniqueTaskIds,
            initialFocusSeconds,
            payload.allocationSource || null
          )
        : [];
      const allocByTaskId = new Map(explicitAllocations.map((a) => [a.taskId, a]));

      let sortOrder = 0;
      for (const cleanTaskId of uniqueTaskIds) {
        const taskMeta = taskMetaById.get(cleanTaskId);
        const snapTitle = (taskMeta?.title || "Task").slice(0, 200);
        const snapPriority = ["low", "medium", "high"].includes(taskMeta?.priority)
          ? taskMeta.priority
          : "medium";
        const alloc = allocByTaskId.get(cleanTaskId);
        await client.query(
          `INSERT INTO session_tasks (
            id, session_id, task_id, sort_order, snapshot_title, snapshot_priority,
            allocated_focus_seconds, allocation_source, created_at
          ) VALUES (
            gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, NOW()
          )
          ON CONFLICT (session_id, task_id) DO NOTHING`,
          [
            sessionPgId,
            cleanTaskId,
            sortOrder++,
            snapTitle,
            snapPriority,
            alloc ? alloc.allocatedFocusSeconds : null,
            alloc ? alloc.allocationSource : null,
          ]
        );
      }

      // 3. Insert Session Segments
      for (let idx = 0; idx < segments.length; idx++) {
        const seg = segments[idx];
        const segType = seg.type === "break" ? "break" : "focus";
        const duration = Math.max(0, Math.floor(Number(seg.duration) || 0));
        const total = Number(seg.totalDuration) || (segType === "break" ? 300 : 1500);
        await client.query(
          `INSERT INTO session_segments (
            id, session_id, segment_index, type, duration_seconds, total_duration_seconds,
            started_at, completed_at, created_at, updated_at
          ) VALUES (
            gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, NOW(), NOW()
          )
          ON CONFLICT (session_id, segment_index) DO NOTHING`,
          [
            sessionPgId,
            idx,
            segType,
            duration,
            total,
            seg.startedAt ? new Date(seg.startedAt) : null,
            seg.completedAt ? new Date(seg.completedAt) : null,
          ]
        );
      }

      // 4. Insert Pause Events
      await mergeSessionPausesInTx(client, sessionPgId, payload.pauseEvents);

      await client.query("COMMIT");

      const db = getDrizzleDb();
      return hydrateSession(db, sessionRow);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async checkpoint(userId, clientSessionId, payload) {
    const cleanUserId = normalizeUserId(userId);
    const existing = await this.findByClientSessionId(cleanUserId, clientSessionId);
    if (!existing) {
      return null;
    }

    if (existing.status !== "active") {
      const err = new Error(`Cannot checkpoint a session with status '${existing.status}'`);
      err.statusCode = 409;
      throw err;
    }

    if (
      payload.checkpointRevision !== undefined &&
      existing.checkpointRevision !== undefined &&
      payload.checkpointRevision < existing.checkpointRevision
    ) {
      return existing;
    }

    const pool = getPgPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      await mergeSessionSegmentsInTx(client, existing.id, payload);
      await mergeSessionPausesInTx(client, existing.id, payload.pauseEvents);

      const {
        totalDuration,
        focusSeconds,
        breakSeconds,
        totalFocusMinutes,
        totalBreakMinutes,
      } = await computeSegmentTotalsFromDb(client, existing.id);
      const newRev = Math.max(existing.checkpointRevision || 0, payload.checkpointRevision || 0);

      const stats = payload.sessionStats || {};
      const pauseCount = stats.pauseCount ?? (payload.pauseEvents ? payload.pauseEvents.length : existing.sessionStats?.pauseCount ?? 0);
      const totalPauseDuration = stats.totalPauseDuration ?? existing.sessionStats?.totalPauseDuration ?? 0;
      const focusSegmentsCompleted = stats.focusSegmentsCompleted ?? existing.sessionStats?.focusSegmentsCompleted ?? 0;
      const breakSegmentsCompleted = stats.breakSegmentsCompleted ?? existing.sessionStats?.breakSegmentsCompleted ?? 0;
      const interruptions = stats.interruptions ?? existing.sessionStats?.interruptions ?? 0;

      const updateRes = await client.query(
        `UPDATE sessions
         SET checkpoint_revision = GREATEST(checkpoint_revision, $1),
             duration_seconds = $2,
             total_focus_seconds = $3,
             total_break_seconds = $4,
             total_focus_minutes = $5,
             total_break_minutes = $6,
             pause_count = $7,
             total_pause_duration_seconds = $8,
             focus_segments_completed = $9,
             break_segments_completed = $10,
             interruptions = $11,
             updated_at = NOW()
         WHERE id = $12 AND user_id = $13 AND status = 'active'
         RETURNING *`,
        [
          newRev,
          totalDuration,
          focusSeconds,
          breakSeconds,
          totalFocusMinutes,
          totalBreakMinutes,
          pauseCount,
          totalPauseDuration,
          focusSegmentsCompleted,
          breakSegmentsCompleted,
          interruptions,
          existing.id,
          cleanUserId,
        ]
      );

      await client.query("COMMIT");

      const db = getDrizzleDb();
      if (updateRes.rows.length === 0) {
        return this.findByClientSessionId(cleanUserId, clientSessionId);
      }
      return hydrateSession(db, updateRes.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async update(userId, clientSessionId, payload) {
    const cleanUserId = normalizeUserId(userId);
    const existing = await this.findByClientSessionId(cleanUserId, clientSessionId);
    if (!existing) {
      throw new Error("Session not found");
    }

    if (existing.status === "completed") {
      return { session: existing, transitionedToCompleted: false };
    }

    const pool = getPgPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const lockRes = await client.query(
        `SELECT status, duration_seconds, total_focus_seconds, total_break_seconds,
                pause_count, total_pause_duration_seconds, focus_segments_completed,
                break_segments_completed, interruptions, schedule_block_id
         FROM sessions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [existing.id, cleanUserId]
      );
      const locked = lockRes?.rows?.[0];
      if (!locked || locked.status === "completed") {
        await client.query("COMMIT");
        const current = await this.findByClientSessionId(cleanUserId, clientSessionId);
        return { session: current || existing, transitionedToCompleted: false };
      }

      // 1. Merge segment and pause updates first so derived focus/break totals reflect latest segment durations
      await mergeSessionSegmentsInTx(client, existing.id, payload);
      await mergeSessionPausesInTx(client, existing.id, payload.pauseEvents);

      // 2. Recompute authoritative focus & break totals strictly from session_segments
      const segTotals = await computeSegmentTotalsFromDb(client, existing.id);
      const hasSegments = segTotals.segmentCount > 0;
      const focusSeconds = hasSegments ? segTotals.focusSeconds : Number(locked.total_focus_seconds) || 0;
      const breakSeconds = hasSegments ? segTotals.breakSeconds : Number(locked.total_break_seconds) || 0;
      const totalFocusMinutes = Math.floor(focusSeconds / 60);
      const totalBreakMinutes = Math.floor(breakSeconds / 60);
      const durationSeconds = hasSegments
        ? segTotals.totalDuration
        : payload.duration !== undefined
        ? Math.max(0, Math.floor(Number(payload.duration) || 0))
        : Number(locked.duration_seconds) || 0;

      const stats = payload.sessionStats || {};
      const pauseCount =
        stats.pauseCount !== undefined
          ? stats.pauseCount
          : payload.pauseEvents
          ? Math.max(Number(locked.pause_count) || 0, payload.pauseEvents.length)
          : Number(locked.pause_count) || 0;
      const totalPauseDuration =
        stats.totalPauseDuration !== undefined
          ? stats.totalPauseDuration
          : Number(locked.total_pause_duration_seconds) || 0;
      const focusSegmentsCompleted =
        stats.focusSegmentsCompleted !== undefined
          ? stats.focusSegmentsCompleted
          : Number(locked.focus_segments_completed) || 0;
      const breakSegmentsCompleted =
        stats.breakSegmentsCompleted !== undefined
          ? stats.breakSegmentsCompleted
          : Number(locked.break_segments_completed) || 0;
      const interruptions =
        stats.interruptions !== undefined
          ? stats.interruptions
          : Number(locked.interruptions) || 0;

      // 3. Validate optional explicit task allocations against authoritative focusSeconds
      if (payload.taskAllocations) {
        const stRes = await client.query(
          `SELECT task_id FROM session_tasks WHERE session_id = $1`,
          [existing.id]
        );
        const sessionTaskIds = (stRes?.rows || []).map((r) => String(r.task_id));
        const validatedAllocs = validateTaskAllocationEntries(
          payload.taskAllocations,
          sessionTaskIds,
          focusSeconds,
          payload.allocationSource || null
        );
        for (const alloc of validatedAllocs) {
          await client.query(
            `UPDATE session_tasks
             SET allocated_focus_seconds = $1,
                 allocation_source = $2
             WHERE session_id = $3 AND task_id = $4`,
            [alloc.allocatedFocusSeconds, alloc.allocationSource, existing.id, alloc.taskId]
          );
        }
      }

      let transitionedToCompleted = false;
      const isTerminal = ["completed", "skipped", "abandoned"].includes(payload.status);
      const ttl = payload.title ? payload.title.slice(0, 200) : null;

      if (isTerminal) {
        const completionType = payload.status;
        const res = await client.query(
          `UPDATE sessions
           SET status = 'completed',
               completion_type = $1,
               duration_seconds = $4,
               total_focus_seconds = $5,
               total_break_seconds = $6,
               total_focus_minutes = $7,
               total_break_minutes = $8,
               pause_count = $9,
               total_pause_duration_seconds = $10,
               focus_segments_completed = $11,
               break_segments_completed = $12,
               interruptions = $13,
               title = COALESCE($14, title),
               ended_at = NOW(),
               updated_at = NOW()
           WHERE id = $2 AND user_id = $3 AND status != 'completed'
           RETURNING *`,
          [
            completionType,
            existing.id,
            cleanUserId,
            durationSeconds,
            focusSeconds,
            breakSeconds,
            totalFocusMinutes,
            totalBreakMinutes,
            pauseCount,
            totalPauseDuration,
            focusSegmentsCompleted,
            breakSegmentsCompleted,
            interruptions,
            ttl,
          ]
        );
        transitionedToCompleted = res.rows.length === 1;

        if (transitionedToCompleted && payload.status === "completed" && existing.scheduleBlockId) {
          await client.query(
            `UPDATE schedule_blocks
             SET status = 'completed', session_id = $1, updated_at = NOW()
             WHERE id = $2 AND user_id = $3 AND status = 'scheduled'`,
            [existing.id, existing.scheduleBlockId, cleanUserId]
          );
        }
      } else {
        await client.query(
          `UPDATE sessions
           SET duration_seconds = $1,
               total_focus_seconds = $2,
               total_break_seconds = $3,
               total_focus_minutes = $4,
               total_break_minutes = $5,
               pause_count = $6,
               total_pause_duration_seconds = $7,
               focus_segments_completed = $8,
               break_segments_completed = $9,
               interruptions = $10,
               title = COALESCE($11, title),
               updated_at = NOW()
           WHERE id = $12 AND user_id = $13 AND status != 'completed'`,
          [
            durationSeconds,
            focusSeconds,
            breakSeconds,
            totalFocusMinutes,
            totalBreakMinutes,
            pauseCount,
            totalPauseDuration,
            focusSegmentsCompleted,
            breakSegmentsCompleted,
            interruptions,
            ttl,
            existing.id,
            cleanUserId,
          ]
        );
      }

      await client.query("COMMIT");

      const updated = await this.findByClientSessionId(cleanUserId, clientSessionId);
      return {
        session: updated,
        transitionedToCompleted,
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  async recordFeedback(userId, clientSessionId, feedbackData) {
    const cleanUserId = normalizeUserId(userId);
    const existing = await this.findByClientSessionId(cleanUserId, clientSessionId);
    if (!existing) {
      const err = new Error("Session not found");
      err.statusCode = 404;
      throw err;
    }

    const mood = feedbackData.mood !== undefined ? Math.round(Number(feedbackData.mood)) : null;
    const focus = feedbackData.focus !== undefined ? Math.round(Number(feedbackData.focus)) : null;
    const distractions = (feedbackData.distractions || "").toString();
    const submittedAt = feedbackData.submittedAt ? new Date(feedbackData.submittedAt) : new Date();

    const db = getDrizzleDb();
    await db
      .insert(sessionFeedback)
      .values({
        sessionId: existing.id,
        moodRating: mood && mood >= 1 && mood <= 5 ? mood : null,
        focusRating: focus && focus >= 1 && focus <= 5 ? focus : null,
        distractionsNotes: distractions,
        submittedAt,
      })
      .onConflictDoUpdate({
        target: sessionFeedback.sessionId,
        set: {
          moodRating: mood && mood >= 1 && mood <= 5 ? mood : null,
          focusRating: focus && focus >= 1 && focus <= 5 ? focus : null,
          distractionsNotes: distractions,
          submittedAt,
        },
      });

    return this.findByClientSessionId(cleanUserId, clientSessionId);
  }

  async recordTaskOutcome(userId, clientSessionId, taskOutcome) {
    const cleanUserId = normalizeUserId(userId);
    const existing = await this.findByClientSessionId(cleanUserId, clientSessionId);
    if (!existing) {
      const err = new Error("Session not found or access denied");
      err.statusCode = 404;
      throw err;
    }

    const db = getDrizzleDb();
    await db
      .update(sessions)
      .set({
        sessionTaskOutcome: taskOutcome,
        updatedAt: new Date(),
      })
      .where(eq(sessions.id, existing.id));

    return this.findByClientSessionId(cleanUserId, clientSessionId);
  }

  async findHistory(userId, query = {}) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) {
      return {
        sessions: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 1, hasNextPage: false, hasPrevPage: false },
      };
    }

    const { page, limit, skip } = parsePaginationParams(query, {
      defaultLimit: DEFAULT_HISTORY_LIMIT,
      maxLimit: MAX_HISTORY_LIMIT,
    });

    const db = getDrizzleDb();
    const conditions = [eq(sessions.userId, cleanUserId)];

    if (query.status) {
      conditions.push(eq(sessions.status, query.status));
    }
    if (query.completionType) {
      conditions.push(eq(sessions.completionType, query.completionType));
    }
    if (query.taskId) {
      const cleanTaskId = normalizeTaskId(query.taskId);
      if (cleanTaskId) {
        conditions.push(
          inArray(
            sessions.id,
            db
              .select({ sessionId: sessionTasks.sessionId })
              .from(sessionTasks)
              .where(eq(sessionTasks.taskId, cleanTaskId))
          )
        );
      }
    }
    if (query.startDate) {
      const tz = normalizeTimezone(query.timezone || "UTC");
      const isDateOnly = (str) => typeof str === "string" && /^\d{4}-\d{2}-\d{2}$/.test(str);

      const startUtc = isDateOnly(query.startDate)
        ? productDateToStart(query.startDate, tz)
        : new Date(query.startDate);

      const endParam = query.endDate || query.startDate;
      const endUtc = isDateOnly(endParam)
        ? productDateToEnd(endParam, tz)
        : (String(endParam).includes("T") ? new Date(endParam) : new Date(`${endParam}T23:59:59.999Z`));

      const dateMatches = [
        and(gte(sessions.startedAt, startUtc), lte(sessions.startedAt, endUtc)),
        and(gte(sessions.createdAt, startUtc), lte(sessions.createdAt, endUtc)),
      ];

      if (isDateOnly(query.startDate)) {
        if (query.startDate === endParam) {
          dateMatches.push(eq(sessions.snapshotScheduleDate, query.startDate));
        } else {
          dateMatches.push(
            and(
              gte(sessions.snapshotScheduleDate, query.startDate),
              lte(sessions.snapshotScheduleDate, endParam)
            )
          );
        }
      }

      conditions.push(or(...dateMatches));
    }

    const whereClause = and(...conditions);

    const [rows, countRes] = await Promise.all([
      db
        .select()
        .from(sessions)
        .where(whereClause)
        .orderBy(desc(sessions.startedAt), desc(sessions.createdAt), desc(sessions.id))
        .offset(skip)
        .limit(limit),
      db
        .select({ count: sql`count(*)` })
        .from(sessions)
        .where(whereClause),
    ]);

    const total = Number(countRes[0]?.count) || 0;
    const totalPages = Math.ceil(total / limit) || 1;
    const hydratedSessions = await hydrateSessions(db, rows);

    return {
      sessions: hydratedSessions,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    };
  }

  async hasSessionsForTask(taskId) {
    const cleanTaskId = normalizeTaskId(taskId);
    if (!cleanTaskId) return false;
    const db = getDrizzleDb();
    const rows = await db
      .select({ count: sql`count(*)` })
      .from(sessionTasks)
      .where(eq(sessionTasks.taskId, cleanTaskId));
    return Number(rows[0]?.count) > 0;
  }

  async allocateTaskFocus(userId, clientSessionId, allocations, allocationSource = "explicit_user") {
    const cleanUserId = normalizeUserId(userId);
    const existing = await this.findByClientSessionId(cleanUserId, clientSessionId);
    if (!existing) {
      const err = new Error("Session not found or access denied");
      err.statusCode = 404;
      throw err;
    }

    const pool = getPgPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      const lockRes = await client.query(
        `SELECT total_focus_seconds FROM sessions WHERE id = $1 AND user_id = $2 FOR UPDATE`,
        [existing.id, cleanUserId]
      );
      if (!lockRes?.rows?.length) {
        const err = new Error("Session not found or access denied");
        err.statusCode = 404;
        throw err;
      }
      const maxFocusSeconds = Number(lockRes.rows[0].total_focus_seconds) || 0;
      const stRes = await client.query(
        `SELECT task_id FROM session_tasks WHERE session_id = $1`,
        [existing.id]
      );
      const sessionTaskIds = (stRes?.rows || []).map((r) => String(r.task_id));
      const validated = validateTaskAllocationEntries(
        allocations,
        sessionTaskIds,
        maxFocusSeconds,
        allocationSource
      );

      await client.query(
        `UPDATE session_tasks
         SET allocated_focus_seconds = NULL,
             allocation_source = NULL
         WHERE session_id = $1`,
        [existing.id]
      );

      for (const alloc of validated) {
        await client.query(
          `UPDATE session_tasks
           SET allocated_focus_seconds = $1,
               allocation_source = $2
           WHERE session_id = $3 AND task_id = $4`,
          [alloc.allocatedFocusSeconds, alloc.allocationSource, existing.id, alloc.taskId]
        );
      }

      await client.query("COMMIT");
      return this.findByClientSessionId(cleanUserId, clientSessionId);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  /**
   * Computes conservation-safe task-level focus attribution breakdown from completed sessions
   * (unless options.includeActive === true).
   * - Single unique task (deduplicated across session_tasks + schedule_blocks): 100% of total_focus_seconds.
   * - Multi-task with validated explicit allocation (SUM <= total_focus_seconds): explicit seconds.
   * - Multi-task without explicit allocation: 0 attributed, preserved in sharedFocusSeconds.
   */
  async getTaskFocusBreakdown(userId, taskId, options = {}) {
    const cleanUserId = normalizeUserId(userId);
    const cleanTaskId = normalizeTaskId(taskId);
    const empty = {
      taskId: cleanTaskId || null,
      attributedFocusSeconds: 0,
      sharedFocusSeconds: 0,
      attributedSessionsCount: 0,
      sharedSessionsCount: 0,
      unverifiedLegacySessionsCount: 0,
    };
    if (!cleanUserId || !cleanTaskId) return empty;

    const includeActive = Boolean(options?.includeActive);
    const pool = getPgPool();
    const statusFilter = includeActive ? "" : "AND s.status = 'completed'";

    const query = `
      WITH linked_sessions AS (
        SELECT DISTINCT s.id, s.total_focus_seconds, s.duration_seconds
        FROM sessions s
        LEFT JOIN session_tasks st ON st.session_id = s.id
        LEFT JOIN schedule_blocks sb ON sb.id = s.schedule_block_id
        WHERE s.user_id = $1
          ${statusFilter}
          AND (st.task_id = $2 OR sb.task_id = $2)
      ),
      session_task_sets AS (
        SELECT
          ls.id AS session_id,
          ls.total_focus_seconds,
          ls.duration_seconds,
          (
            SELECT COUNT(DISTINCT tid)::int
            FROM (
              SELECT st2.task_id AS tid
              FROM session_tasks st2
              WHERE st2.session_id = ls.id
              UNION
              SELECT sb2.task_id AS tid
              FROM sessions s2
              JOIN schedule_blocks sb2 ON sb2.id = s2.schedule_block_id
              WHERE s2.id = ls.id AND sb2.task_id IS NOT NULL
            ) all_tasks
          ) AS unique_task_count,
          (
            SELECT st_self.allocated_focus_seconds
            FROM session_tasks st_self
            WHERE st_self.session_id = ls.id AND st_self.task_id = $2
            LIMIT 1
          ) AS explicit_allocated_seconds,
          (
            SELECT st_self.allocation_source
            FROM session_tasks st_self
            WHERE st_self.session_id = ls.id AND st_self.task_id = $2
            LIMIT 1
          ) AS allocation_source,
          (
            SELECT COALESCE(SUM(st_all.allocated_focus_seconds), 0)::int
            FROM session_tasks st_all
            WHERE st_all.session_id = ls.id AND st_all.allocated_focus_seconds IS NOT NULL
          ) AS total_explicit_allocated_seconds
        FROM linked_sessions ls
      )
      SELECT
        COALESCE(SUM(
          CASE
            WHEN unique_task_count = 1 THEN total_focus_seconds
            WHEN unique_task_count > 1
              AND explicit_allocated_seconds IS NOT NULL
              AND allocation_source IS NOT NULL
              AND total_explicit_allocated_seconds <= total_focus_seconds
              THEN explicit_allocated_seconds
            ELSE 0
          END
        ), 0)::int AS attributed_focus_seconds,
        COALESCE(SUM(
          CASE
            WHEN unique_task_count > 1
              AND (
                explicit_allocated_seconds IS NULL
                OR allocation_source IS NULL
                OR total_explicit_allocated_seconds > total_focus_seconds
              )
              THEN total_focus_seconds
            ELSE 0
          END
        ), 0)::int AS shared_focus_seconds,
        COUNT(*) FILTER (
          WHERE (
            unique_task_count = 1 AND total_focus_seconds > 0
          ) OR (
            unique_task_count > 1
            AND explicit_allocated_seconds IS NOT NULL
            AND allocation_source IS NOT NULL
            AND total_explicit_allocated_seconds <= total_focus_seconds
          )
        )::int AS attributed_sessions_count,
        COUNT(*) FILTER (
          WHERE unique_task_count > 1
            AND (
              explicit_allocated_seconds IS NULL
              OR allocation_source IS NULL
              OR total_explicit_allocated_seconds > total_focus_seconds
            )
        )::int AS shared_sessions_count,
        COUNT(*) FILTER (
          WHERE total_focus_seconds = 0 AND duration_seconds > 0
        )::int AS unverified_legacy_sessions_count
      FROM session_task_sets
    `;

    const res = await pool.query(query, [cleanUserId, cleanTaskId]);
    const row = res?.rows?.[0] || {};
    return {
      taskId: cleanTaskId,
      attributedFocusSeconds: Number(row.attributed_focus_seconds || 0),
      sharedFocusSeconds: Number(row.shared_focus_seconds || 0),
      attributedSessionsCount: Number(row.attributed_sessions_count || 0),
      sharedSessionsCount: Number(row.shared_sessions_count || 0),
      unverifiedLegacySessionsCount: Number(row.unverified_legacy_sessions_count || 0),
    };
  }

  async getFocusSecondsForTask(userId, taskId, options = {}) {
    const breakdown = await this.getTaskFocusBreakdown(userId, taskId, options);
    return breakdown.attributedFocusSeconds;
  }

  /**
   * Computes non-double-counted focus totals for a one-level task hierarchy
   * (parent + children) using authoritative M2.1 attribution & shared-session rules.
   */
  async getHierarchyFocusBreakdown(
    userId,
    parentTaskId,
    childTaskIds = [],
    options = {}
  ) {
    const cleanUserId = normalizeUserId(userId);
    const cleanParentId = normalizeTaskId(parentTaskId);
    const cleanChildIds = Array.from(
      new Set((Array.isArray(childTaskIds) ? childTaskIds : []).map(normalizeTaskId).filter(Boolean))
    ).filter((cid) => cid !== cleanParentId);

    const allHierarchyIds = cleanParentId ? [cleanParentId, ...cleanChildIds] : cleanChildIds;
    if (!cleanUserId || allHierarchyIds.length === 0) {
      return {
        parentTaskId: cleanParentId,
        directFocusSeconds: 0,
        childrenFocusSeconds: 0,
        totalAttributedFocusSeconds: 0,
        sharedFocusSeconds: 0,
        attributedSessionsCount: 0,
        sharedSessionsCount: 0,
        unverifiedLegacySessionsCount: 0,
      };
    }

    const includeActive = Boolean(options?.includeActive);
    const statusFilter = includeActive ? "" : "AND s.status = 'completed'";

    const pool = getPgPool();
    const query = `
      WITH hierarchy_tasks AS (
        SELECT unnest($2::uuid[]) AS task_id
      ),
      session_links AS (
        SELECT DISTINCT s.id AS session_id, s.total_focus_seconds, s.duration_seconds, link.task_id
        FROM sessions s
        JOIN LATERAL (
          SELECT st.task_id FROM session_tasks st WHERE st.session_id = s.id
          UNION
          SELECT sb.task_id FROM schedule_blocks sb WHERE sb.id = s.schedule_block_id AND sb.task_id IS NOT NULL
        ) link ON TRUE
        JOIN hierarchy_tasks ht ON ht.task_id = link.task_id
        WHERE s.user_id = $1
          ${statusFilter}
      ),
      session_meta AS (
        SELECT DISTINCT sl.session_id, sl.total_focus_seconds, sl.duration_seconds,
          (
            SELECT COUNT(DISTINCT tid)::int
            FROM (
              SELECT st2.task_id AS tid FROM session_tasks st2 WHERE st2.session_id = sl.session_id
              UNION
              SELECT sb2.task_id AS tid FROM sessions s2
              JOIN schedule_blocks sb2 ON sb2.id = s2.schedule_block_id
              WHERE s2.id = sl.session_id AND sb2.task_id IS NOT NULL
            ) all_t
          ) AS unique_task_count,
          (
            SELECT COALESCE(SUM(st_all.allocated_focus_seconds), 0)::int
            FROM session_tasks st_all
            WHERE st_all.session_id = sl.session_id AND st_all.allocated_focus_seconds IS NOT NULL
          ) AS total_explicit_allocated_seconds
        FROM session_links sl
      ),
      link_eval AS (
        SELECT
          sl.session_id,
          sl.task_id,
          sm.total_focus_seconds,
          sm.duration_seconds,
          sm.unique_task_count,
          sm.total_explicit_allocated_seconds,
          st_self.allocated_focus_seconds AS explicit_allocated_seconds,
          st_self.allocation_source,
          CASE
            WHEN sm.unique_task_count = 1 THEN sm.total_focus_seconds
            WHEN sm.unique_task_count > 1
              AND st_self.allocated_focus_seconds IS NOT NULL
              AND st_self.allocation_source IS NOT NULL
              AND sm.total_explicit_allocated_seconds <= sm.total_focus_seconds
              THEN st_self.allocated_focus_seconds
            ELSE 0
          END AS attributed_seconds,
          (
            sm.unique_task_count > 1
            AND (
              st_self.allocated_focus_seconds IS NULL
              OR st_self.allocation_source IS NULL
              OR sm.total_explicit_allocated_seconds > sm.total_focus_seconds
            )
          ) AS is_shared_link
        FROM session_links sl
        JOIN session_meta sm ON sm.session_id = sl.session_id
        LEFT JOIN session_tasks st_self
          ON st_self.session_id = sl.session_id AND st_self.task_id = sl.task_id
      ),
      session_rollup AS (
        SELECT
          le.session_id,
          MAX(le.total_focus_seconds)::int AS total_focus_seconds,
          MAX(le.duration_seconds)::int AS duration_seconds,
          BOOL_OR(le.attributed_seconds > 0) AS has_attributed,
          BOOL_OR(le.is_shared_link) AS has_shared
        FROM link_eval le
        GROUP BY le.session_id
      )
      SELECT
        COALESCE((SELECT SUM(attributed_seconds) FROM link_eval WHERE task_id = $3), 0)::int AS direct_focus_seconds,
        COALESCE((SELECT SUM(attributed_seconds) FROM link_eval WHERE task_id <> $3), 0)::int AS children_focus_seconds,
        COALESCE((SELECT SUM(total_focus_seconds) FROM session_rollup WHERE has_shared), 0)::int AS shared_focus_seconds,
        COALESCE((SELECT COUNT(*) FROM session_rollup WHERE has_attributed), 0)::int AS attributed_sessions_count,
        COALESCE((SELECT COUNT(*) FROM session_rollup WHERE has_shared), 0)::int AS shared_sessions_count,
        COALESCE((SELECT COUNT(*) FROM session_rollup WHERE total_focus_seconds = 0 AND duration_seconds > 0), 0)::int AS unverified_legacy_sessions_count
    `;

    const res = await pool.query(query, [
      cleanUserId,
      allHierarchyIds,
      cleanParentId || "00000000-0000-0000-0000-000000000000",
    ]);
    const row = res?.rows?.[0] || {};
    const directFocusSeconds = Number(row.direct_focus_seconds || 0);
    const childrenFocusSeconds = Number(row.children_focus_seconds || 0);

    return {
      parentTaskId: cleanParentId,
      directFocusSeconds,
      childrenFocusSeconds,
      totalAttributedFocusSeconds: directFocusSeconds + childrenFocusSeconds,
      sharedFocusSeconds: Number(row.shared_focus_seconds || 0),
      attributedSessionsCount: Number(row.attributed_sessions_count || 0),
      sharedSessionsCount: Number(row.shared_sessions_count || 0),
      unverifiedLegacySessionsCount: Number(row.unverified_legacy_sessions_count || 0),
    };
  }
}

export const sessionRepository = new SessionRepository();
export default sessionRepository;
