/**
 * Typed, read-only Athena domain tools for Ask Athena context assembly.
 *
 * Security invariants:
 * - Every tool executes strictly on the backend and scopes all repository calls
 *   to the authenticated `userId` supplied by server context (never by a model).
 * - Tool input schemas are `.strict()` and forbid `userId`, SQL, or arbitrary filters.
 * - Zero write operations; zero note contents, descriptions, or auth metadata.
 * - Uses existing Athena repositories, timezone helpers, and M0-B analytics semantics.
 */

import { z } from "zod";
import defaultTaskRepository from "../../repositories/taskRepository.js";
import defaultScheduleBlockRepository from "../../repositories/scheduleBlockRepository.js";
import defaultRoutineOccurrenceRepository from "../../repositories/routineOccurrenceRepository.js";
import defaultSessionRepository from "../../repositories/sessionRepository.js";
import defaultDailyStatsRepository from "../../repositories/dailyStatsRepository.js";
import defaultStreakRepository from "../../repositories/streakRepository.js";
import transformSessionForDashboard from "../../utils/transformSessionForDashboard.js";
import generateInsights from "../../utils/generateInsights.js";
import {
  getProductDate,
  normalizeTimezone,
  productDateToEnd,
  productDateToStart,
} from "../../utils/dateUtils.js";
import { AI_ERROR_CODES, AiProviderError } from "./aiErrors.js";

export const TOOL_LIMITS = Object.freeze({
  maxTasks: 25,
  defaultTasksLimit: 15,
  maxScheduleBlocks: 20,
  defaultScheduleLimit: 20,
  maxRoutines: 15,
  maxRecentSessions: 15,
  defaultRecentSessionsLimit: 10,
  maxFocusQueryRows: 100,
  minFocusRangeDays: 1,
  maxFocusRangeDays: 14,
  defaultFocusRangeDays: 7,
  maxTitleChars: 120,
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PRODUCT_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const RELIABLE_ROUTINE_STATUSES = new Set([
  "completed",
  "skipped",
  "missed",
  "pending",
  "partial",
  "in_progress",
]);

function truncateTitle(raw) {
  if (typeof raw !== "string") return "Untitled";
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Untitled";
  return cleaned.length > TOOL_LIMITS.maxTitleChars
    ? cleaned.slice(0, TOOL_LIMITS.maxTitleChars)
    : cleaned;
}

function shiftProductDate(productDateStr, deltaDays) {
  const [y, m, d] = productDateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function assertAuthContext({ userId, timezone, todayProductDate, now }) {
  const cleanUserId = typeof userId === "string" ? userId.trim() : "";
  if (!cleanUserId || !UUID_REGEX.test(cleanUserId)) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      "A valid authenticated userId is required for domain tool execution."
    );
  }
  const tz = normalizeTimezone(timezone);
  const safeNow = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  const productDate =
    typeof todayProductDate === "string" && PRODUCT_DATE_REGEX.test(todayProductDate)
      ? todayProductDate
      : getProductDate(safeNow, tz);

  return { userId: cleanUserId, timezone: tz, productDate, now: safeNow };
}

function validateToolInput(schema, rawInput, toolName) {
  const parsed = schema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const detail = first
      ? `${first.path.join(".") || "input"}: ${first.message}`
      : "Invalid input.";
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      `Invalid input for tool '${toolName}' (${detail}).`
    );
  }
  return parsed.data;
}

function validateToolOutput(schema, payload, toolName) {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_PROVIDER_ERROR,
      `Domain tool '${toolName}' produced invalid structured output.`
    );
  }
  return parsed.data;
}

// ---------------------------------------------------------------------------
// Strict Zod v4 Input & Output Schemas
// ---------------------------------------------------------------------------

export const getTodayOverviewInputSchema = z.object({}).strict();

export const getUnfinishedTasksInputSchema = z
  .object({
    limit: z.number().int().min(1).max(TOOL_LIMITS.maxTasks).default(TOOL_LIMITS.defaultTasksLimit),
    includeOverdueOnly: z.boolean().default(false),
  })
  .strict();

export const getTodayScheduleInputSchema = z
  .object({
    limit: z
      .number()
      .int()
      .min(1)
      .max(TOOL_LIMITS.maxScheduleBlocks)
      .default(TOOL_LIMITS.defaultScheduleLimit),
  })
  .strict();

export const getFocusSummaryInputSchema = z
  .object({
    rangeDays: z
      .number()
      .int()
      .min(TOOL_LIMITS.minFocusRangeDays)
      .max(TOOL_LIMITS.maxFocusRangeDays)
      .default(TOOL_LIMITS.defaultFocusRangeDays),
    recentLimit: z
      .number()
      .int()
      .min(1)
      .max(TOOL_LIMITS.maxRecentSessions)
      .default(TOOL_LIMITS.defaultRecentSessionsLimit),
  })
  .strict();

const routineOccurrenceProjectionSchema = z
  .object({
    id: z.string(),
    title: z.string().max(TOOL_LIMITS.maxTitleChars),
    status: z.string(),
    completedSteps: z.number().int().nonnegative(),
    totalSteps: z.number().int().nonnegative(),
    estimatedMinutes: z.number().int().nonnegative().nullable(),
    targetTime: z.string().nullable(),
  })
  .strict();

export const todayOverviewOutputSchema = z
  .object({
    source: z.literal("athena_repositories"),
    factual: z.literal(true),
    timezone: z.string(),
    productDate: z.string().regex(PRODUCT_DATE_REGEX),
    asOf: z.string().datetime(),
    counts: z
      .object({
        plannedTasksToday: z.number().int().nonnegative(),
        completedTasksToday: z.number().int().nonnegative(),
        unfinishedTasksToday: z.number().int().nonnegative(),
        overdueTasks: z.number().int().nonnegative(),
        totalUnfinishedTasks: z.number().int().nonnegative(),
        scheduledBlocksToday: z.number().int().nonnegative(),
        routinesPlannedToday: z.number().int().nonnegative(),
        routinesCompletedToday: z.number().int().nonnegative(),
      })
      .strict(),
    focusMinutesToday: z.number().nonnegative().nullable(),
    dailyTargetMinutes: z.number().int().positive().nullable(),
    currentStreak: z.number().int().nonnegative().nullable(),
    routines: z.array(routineOccurrenceProjectionSchema).max(TOOL_LIMITS.maxRoutines),
    routinesTruncated: z.boolean(),
  })
  .strict();

const taskProjectionSchema = z
  .object({
    id: z.string(),
    title: z.string().max(TOOL_LIMITS.maxTitleChars),
    status: z.string(),
    priority: z.enum(["low", "medium", "high"]),
    estimatedMinutes: z.number().int().positive().nullable(),
    dueDate: z.string().regex(PRODUCT_DATE_REGEX).nullable(),
    plannedDate: z.string().regex(PRODUCT_DATE_REGEX).nullable(),
    parentTaskId: z.string().nullable(),
    isSubtask: z.boolean(),
    isPlannedToday: z.boolean(),
    isOverdue: z.boolean().nullable(),
  })
  .strict();

export const unfinishedTasksOutputSchema = z
  .object({
    source: z.literal("athena_repositories"),
    factual: z.literal(true),
    timezone: z.string(),
    productDate: z.string().regex(PRODUCT_DATE_REGEX),
    totalMatching: z.number().int().nonnegative(),
    returnedCount: z.number().int().nonnegative(),
    truncated: z.boolean(),
    tasks: z.array(taskProjectionSchema).max(TOOL_LIMITS.maxTasks),
  })
  .strict();

const scheduleBlockProjectionSchema = z
  .object({
    id: z.string(),
    kind: z.enum(["task", "routine", "unknown"]),
    title: z.string().max(TOOL_LIMITS.maxTitleChars),
    startTime: z.string().nullable(),
    endTime: z.string().nullable(),
    durationMinutes: z.number().int().nonnegative().nullable(),
    status: z.string(),
    taskId: z.string().nullable(),
    routineOccurrenceId: z.string().nullable(),
  })
  .strict();

export const todayScheduleOutputSchema = z
  .object({
    source: z.literal("athena_repositories"),
    factual: z.literal(true),
    timezone: z.string(),
    productDate: z.string().regex(PRODUCT_DATE_REGEX),
    totalBlocks: z.number().int().nonnegative(),
    returnedCount: z.number().int().nonnegative(),
    remainingScheduledMinutes: z.number().int().nonnegative(),
    truncated: z.boolean(),
    blocks: z.array(scheduleBlockProjectionSchema).max(TOOL_LIMITS.maxScheduleBlocks),
  })
  .strict();

const sessionSummaryProjectionSchema = z
  .object({
    id: z.string(),
    title: z.string().max(TOOL_LIMITS.maxTitleChars),
    productDate: z.string().regex(PRODUCT_DATE_REGEX).nullable(),
    status: z.string(),
    completionType: z.string().nullable(),
    actualFocusSeconds: z.number().int().nonnegative(),
    actualBreakSeconds: z.number().int().nonnegative(),
    plannedFocusSeconds: z.number().int().nonnegative(),
    todosTotal: z.number().int().nonnegative(),
    todosCompleted: z.number().int().nonnegative().nullable(),
    todoCompletionStatus: z.string(),
  })
  .strict();

export const focusSummaryOutputSchema = z
  .object({
    source: z.literal("athena_repositories"),
    factual: z.literal(true),
    queryWindow: z
      .object({
        startDate: z.string().regex(PRODUCT_DATE_REGEX),
        endDate: z.string().regex(PRODUCT_DATE_REGEX),
        rangeDays: z.number().int().positive(),
        timezone: z.string(),
      })
      .strict(),
    totals: z
      .object({
        sessionsCount: z.number().int().nonnegative(),
        sessionsCompleted: z.number().int().nonnegative(),
        sessionsAbandoned: z.number().int().nonnegative(),
        actualFocusSeconds: z.number().int().nonnegative(),
        actualBreakSeconds: z.number().int().nonnegative(),
        plannedFocusSeconds: z.number().int().nonnegative(),
        plannedBreakSeconds: z.number().int().nonnegative(),
        avgMood: z.number().nullable(),
        avgFocusQuality: z.number().nullable(),
        productivityScore: z.number().int().nonnegative().nullable(),
      })
      .strict(),
    dailyFocusMinutes: z
      .array(
        z
          .object({
            day: z.string(),
            focusMinutes: z.number().int().nonnegative(),
          })
          .strict()
      )
      .max(7),
    recentSessions: z
      .array(sessionSummaryProjectionSchema)
      .max(TOOL_LIMITS.maxRecentSessions),
    truncated: z.boolean(),
  })
  .strict();

function normalizePriority(priority) {
  if (priority === "high" || priority === "low" || priority === "medium") {
    return priority;
  }
  return "medium";
}

function normalizeTaskPlannedDate(task) {
  const raw = task?.plannedProductDate || task?.customPlannedDate || null;
  if (typeof raw === "string" && PRODUCT_DATE_REGEX.test(raw.slice(0, 10))) {
    return raw.slice(0, 10);
  }
  return null;
}

function normalizeTaskDueDate(task) {
  const raw = task?.dueDate || null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  if (typeof raw === "string" && PRODUCT_DATE_REGEX.test(raw.slice(0, 10))) {
    return raw.slice(0, 10);
  }
  return null;
}

function isTaskFinished(task) {
  return task?.status === "completed" || task?.status === "cancelled";
}

function formatScheduleTime(raw, timezone) {
  if (!raw) return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(raw);
    const h = parts.find((p) => p.type === "hour")?.value;
    const m = parts.find((p) => p.type === "minute")?.value;
    if (h && m) return `${h === "24" ? "00" : h}:${m}`;
    return null;
  }
  if (typeof raw === "string") {
    if (/^\d{2}:\d{2}/.test(raw)) return raw.slice(0, 5);
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
      return formatScheduleTime(parsed, timezone);
    }
  }
  return null;
}

function projectRoutineOccurrence(occ) {
  const rawStatus = typeof occ?.status === "string" ? occ.status.toLowerCase() : "";
  const status = RELIABLE_ROUTINE_STATUSES.has(rawStatus) ? rawStatus : "unknown";

  return {
    id: String(occ?.id || occ?._id || ""),
    title: truncateTitle(occ?.snapshotTitle),
    status,
    completedSteps: Math.max(0, Number(occ?.completedSteps) || 0),
    totalSteps: Math.max(0, Number(occ?.totalSteps) || 0),
    estimatedMinutes:
      Number.isFinite(occ?.estimatedMinutes) && occ.estimatedMinutes >= 0
        ? Math.round(occ.estimatedMinutes)
        : null,
    targetTime: typeof occ?.targetTime === "string" ? occ.targetTime.slice(0, 5) : null,
  };
}

function projectTaskForTool(t, productDate) {
  const plannedDate = normalizeTaskPlannedDate(t);
  const dueDate = normalizeTaskDueDate(t);
  const parentTaskId = t?.parentTaskId ? String(t.parentTaskId) : null;
  return {
    id: String(t?.id || t?._id || ""),
    title: truncateTitle(t?.title),
    status: typeof t?.status === "string" ? t.status : "todo",
    priority: normalizePriority(t?.priority),
    estimatedMinutes:
      Number.isInteger(t?.estimatedMinutes) && t.estimatedMinutes > 0
        ? t.estimatedMinutes
        : null,
    dueDate,
    plannedDate,
    parentTaskId,
    isSubtask: Boolean(parentTaskId),
    isPlannedToday: plannedDate === productDate,
    isOverdue: dueDate === null ? null : dueDate < productDate,
  };
}

/**
 * Factory creating the 4 read-only domain tools bound to server-side repositories.
 * Accepts optional dependency overrides strictly for unit testing.
 */
export function createDomainTools(deps = {}) {
  const taskRepository = deps.taskRepository || defaultTaskRepository;
  const scheduleBlockRepository =
    deps.scheduleBlockRepository || defaultScheduleBlockRepository;
  const routineOccurrenceRepository =
    deps.routineOccurrenceRepository || defaultRoutineOccurrenceRepository;
  const sessionRepository = deps.sessionRepository || defaultSessionRepository;
  const dailyStatsRepository =
    deps.dailyStatsRepository || defaultDailyStatsRepository;
  const streakRepository = deps.streakRepository || defaultStreakRepository;

  async function getTodayOverview(authCtx, rawInput = {}) {
    validateToolInput(getTodayOverviewInputSchema, rawInput, "getTodayOverview");
    const ctx = assertAuthContext(authCtx);

    const [taskCounts, blocks, routineOccs, todayStats, streak] = await Promise.all([
      taskRepository.getOverviewCountsForDate(ctx.userId, ctx.productDate),
      scheduleBlockRepository.findByUserAndDate(ctx.userId, ctx.productDate),
      routineOccurrenceRepository.findByUserAndDate(ctx.userId, ctx.productDate),
      dailyStatsRepository.findByUserAndDate(ctx.userId, ctx.productDate),
      streakRepository.findByUserId(ctx.userId),
    ]);

    const blockList = Array.isArray(blocks) ? blocks : [];
    const routineList = Array.isArray(routineOccs) ? routineOccs : [];

    const projectedRoutines = routineList.map(projectRoutineOccurrence);
    const completedRoutines = projectedRoutines.filter((r) => r.status === "completed").length;
    const boundedRoutines = projectedRoutines.slice(0, TOOL_LIMITS.maxRoutines);

    const payload = {
      source: "athena_repositories",
      factual: true,
      timezone: ctx.timezone,
      productDate: ctx.productDate,
      asOf: ctx.now.toISOString(),
      counts: {
        plannedTasksToday: Math.max(0, Number(taskCounts?.plannedTasksToday) || 0),
        completedTasksToday: Math.max(0, Number(taskCounts?.completedTasksToday) || 0),
        unfinishedTasksToday: Math.max(0, Number(taskCounts?.unfinishedTasksToday) || 0),
        overdueTasks: Math.max(0, Number(taskCounts?.overdueTasks) || 0),
        totalUnfinishedTasks: Math.max(0, Number(taskCounts?.totalUnfinishedTasks) || 0),
        scheduledBlocksToday: blockList.filter((b) => b?.status !== "cancelled").length,
        routinesPlannedToday: projectedRoutines.length,
        routinesCompletedToday: completedRoutines,
      },
      focusMinutesToday:
        todayStats && Number.isFinite(todayStats.focusMinutes)
          ? Math.max(0, Number(todayStats.focusMinutes))
          : null,
      dailyTargetMinutes:
        streak && Number.isInteger(streak.dailyTargetMinutes) && streak.dailyTargetMinutes > 0
          ? streak.dailyTargetMinutes
          : null,
      currentStreak:
        streak && Number.isInteger(streak.currentStreak) && streak.currentStreak >= 0
          ? streak.currentStreak
          : null,
      routines: boundedRoutines,
      routinesTruncated: projectedRoutines.length > boundedRoutines.length,
    };

    return validateToolOutput(todayOverviewOutputSchema, payload, "getTodayOverview");
  }

  async function getUnfinishedTasks(authCtx, rawInput = {}) {
    const input = validateToolInput(
      getUnfinishedTasksInputSchema,
      rawInput,
      "getUnfinishedTasks"
    );
    const ctx = assertAuthContext(authCtx);

    const result = await taskRepository.findUnfinishedBounded(ctx.userId, {
      todayProductDate: ctx.productDate,
      limit: input.limit,
      includeOverdueOnly: input.includeOverdueOnly,
    });

    const taskList = Array.isArray(result?.tasks) ? result.tasks : [];
    const projected = taskList
      .filter((t) => !isTaskFinished(t))
      .slice(0, input.limit)
      .map((t) => projectTaskForTool(t, ctx.productDate));
    const totalMatching = Math.max(
      projected.length,
      Number(result?.totalMatching) || 0
    );

    const payload = {
      source: "athena_repositories",
      factual: true,
      timezone: ctx.timezone,
      productDate: ctx.productDate,
      totalMatching,
      returnedCount: projected.length,
      truncated: totalMatching > projected.length,
      tasks: projected,
    };

    return validateToolOutput(
      unfinishedTasksOutputSchema,
      payload,
      "getUnfinishedTasks"
    );
  }

  async function getTodaySchedule(authCtx, rawInput = {}) {
    const input = validateToolInput(
      getTodayScheduleInputSchema,
      rawInput,
      "getTodaySchedule"
    );
    const ctx = assertAuthContext(authCtx);

    const blocks = await scheduleBlockRepository.findByUserAndDate(
      ctx.userId,
      ctx.productDate
    );
    const blockList = Array.isArray(blocks) ? blocks : [];

    const taskIds = Array.from(
      new Set(
        blockList
          .map((b) => (b?.taskId ? String(b.taskId) : null))
          .filter(Boolean)
      )
    );
    const hasRoutineBlocks = blockList.some((b) => Boolean(b?.routineOccurrenceId));

    const [referencedTasks, routineOccs] = await Promise.all([
      taskIds.length > 0 ? taskRepository.findByIds(ctx.userId, taskIds) : Promise.resolve([]),
      hasRoutineBlocks
        ? routineOccurrenceRepository.findByUserAndDate(ctx.userId, ctx.productDate)
        : Promise.resolve([]),
    ]);

    const taskTitleMap = new Map(
      (Array.isArray(referencedTasks) ? referencedTasks : []).map((t) => [
        String(t.id || t._id),
        truncateTitle(t.title),
      ])
    );
    const routineTitleMap = new Map(
      (Array.isArray(routineOccs) ? routineOccs : []).map((r) => [
        String(r.id || r._id),
        truncateTitle(r.snapshotTitle),
      ])
    );

    const projected = blockList
      .map((blk) => {
        const taskId = blk?.taskId ? String(blk.taskId) : null;
        const routineOccurrenceId = blk?.routineOccurrenceId
          ? String(blk.routineOccurrenceId)
          : null;
        const kind = taskId ? "task" : routineOccurrenceId ? "routine" : "unknown";
        const title = taskId
          ? taskTitleMap.get(taskId) || "Scheduled task"
          : routineOccurrenceId
            ? routineTitleMap.get(routineOccurrenceId) || "Scheduled routine"
            : "Scheduled block";
        return {
          id: String(blk?.id || blk?._id || ""),
          kind,
          title,
          startTime: formatScheduleTime(blk?.startTime, ctx.timezone),
          endTime: formatScheduleTime(blk?.endTime, ctx.timezone),
          durationMinutes:
            Number.isFinite(blk?.durationMinutes) && blk.durationMinutes >= 0
              ? Math.round(blk.durationMinutes)
              : null,
          status: typeof blk?.status === "string" ? blk.status : "scheduled",
          taskId,
          routineOccurrenceId,
        };
      })
      .sort((a, b) => (a.startTime || "99:99").localeCompare(b.startTime || "99:99"));

    const remainingScheduledMinutes = projected.reduce((sum, blk) => {
      if (
        blk.status === "completed" ||
        blk.status === "skipped" ||
        blk.status === "cancelled"
      ) {
        return sum;
      }
      return sum + (blk.durationMinutes || 0);
    }, 0);

    const bounded = projected.slice(0, input.limit);

    const payload = {
      source: "athena_repositories",
      factual: true,
      timezone: ctx.timezone,
      productDate: ctx.productDate,
      totalBlocks: projected.length,
      returnedCount: bounded.length,
      remainingScheduledMinutes,
      truncated: projected.length > bounded.length,
      blocks: bounded,
    };

    return validateToolOutput(todayScheduleOutputSchema, payload, "getTodaySchedule");
  }

  async function getFocusSummary(authCtx, rawInput = {}) {
    const input = validateToolInput(
      getFocusSummaryInputSchema,
      rawInput,
      "getFocusSummary"
    );
    const ctx = assertAuthContext(authCtx);

    const startDate = shiftProductDate(ctx.productDate, -(input.rangeDays - 1));
    const startUtc = productDateToStart(startDate, ctx.timezone);
    const endUtc = productDateToEnd(ctx.productDate, ctx.timezone);

    const rawSessions = await sessionRepository.findUserSessionsInDateRange(
      ctx.userId,
      startUtc,
      endUtc,
      {
        dateField: "startedAt",
        inclusiveEnd: true,
        limit: TOOL_LIMITS.maxFocusQueryRows,
        maxLimit: TOOL_LIMITS.maxFocusQueryRows,
      }
    );

    const sessionList = Array.isArray(rawSessions) ? rawSessions : [];
    const transformed = sessionList.map(transformSessionForDashboard);

    const actualFocusSeconds = transformed.reduce(
      (sum, s) => sum + Math.max(0, Math.round(Number(s.actualFocusDuration) || 0)),
      0
    );
    const actualBreakSeconds = transformed.reduce(
      (sum, s) => sum + Math.max(0, Math.round(Number(s.actualBreakDuration) || 0)),
      0
    );
    const plannedFocusSeconds = transformed.reduce(
      (sum, s) => sum + Math.max(0, Math.round(Number(s.plannedFocusDuration) || 0)),
      0
    );
    const plannedBreakSeconds = transformed.reduce(
      (sum, s) => sum + Math.max(0, Math.round(Number(s.plannedBreakDuration) || 0)),
      0
    );

    const insights =
      sessionList.length > 0
        ? await generateInsights(ctx.userId, sessionList, {
            timezone: ctx.timezone,
            asOfDate: ctx.now,
          })
        : null;

    const avgMoodRaw = insights?.kpis?.avgMood;
    const avgFocusRaw = insights?.kpis?.avgFocus;
    const moodCount = transformed.filter((s) => s.feedbackMood != null).length;
    const focusQualityCount = transformed.filter((s) => s.feedbackFocus != null).length;

    const recentSessions = transformed.slice(0, input.recentLimit).map((s) => {
      const ts = s.startedAt || s.createdAt;
      let sessionProductDate = null;
      if (ts) {
        try {
          sessionProductDate = getProductDate(ts, ctx.timezone);
        } catch {
          sessionProductDate = null;
        }
      }
      return {
        id: String(s.id || ""),
        title: truncateTitle(s.title),
        productDate: sessionProductDate,
        status: typeof s.status === "string" ? s.status : "unknown",
        completionType: s.completionType || null,
        actualFocusSeconds: Math.max(0, Math.round(Number(s.actualFocusDuration) || 0)),
        actualBreakSeconds: Math.max(0, Math.round(Number(s.actualBreakDuration) || 0)),
        plannedFocusSeconds: Math.max(0, Math.round(Number(s.plannedFocusDuration) || 0)),
        todosTotal: Math.max(0, Number(s.todosTotal) || 0),
        todosCompleted:
          typeof s.todosCompleted === "number" && Number.isInteger(s.todosCompleted)
            ? s.todosCompleted
            : null,
        todoCompletionStatus:
          typeof s.todoCompletionStatus === "string" ? s.todoCompletionStatus : "unknown",
      };
    });

    const dailyFocusMinutes = Array.isArray(insights?.focusTrends)
      ? insights.focusTrends.slice(0, 7).map((entry) => ({
          day: String(entry.day),
          focusMinutes: Math.max(0, Math.round(Number(entry.focusTime) || 0)),
        }))
      : [];

    const payload = {
      source: "athena_repositories",
      factual: true,
      queryWindow: {
        startDate,
        endDate: ctx.productDate,
        rangeDays: input.rangeDays,
        timezone: ctx.timezone,
      },
      totals: {
        sessionsCount: transformed.length,
        sessionsCompleted: insights?.kpis?.sessionsCompleted ?? 0,
        sessionsAbandoned: transformed.filter((s) => s.completionType === "abandoned").length,
        actualFocusSeconds,
        actualBreakSeconds,
        plannedFocusSeconds,
        plannedBreakSeconds,
        avgMood:
          moodCount > 0 && Number.isFinite(Number(avgMoodRaw))
            ? Number(avgMoodRaw)
            : null,
        avgFocusQuality:
          focusQualityCount > 0 && Number.isFinite(Number(avgFocusRaw))
            ? Number(avgFocusRaw)
            : null,
        productivityScore:
          insights && Number.isFinite(insights.productivityScore)
            ? Math.round(insights.productivityScore)
            : null,
      },
      dailyFocusMinutes,
      recentSessions,
      truncated:
        sessionList.length >= TOOL_LIMITS.maxFocusQueryRows ||
        transformed.length > recentSessions.length,
    };

    return validateToolOutput(focusSummaryOutputSchema, payload, "getFocusSummary");
  }

  return Object.freeze({
    getTodayOverview,
    getUnfinishedTasks,
    getTodaySchedule,
    getFocusSummary,
  });
}
