import sessionRepository from "../repositories/sessionRepository.js";
import scheduleBlockRepository from "../repositories/scheduleBlockRepository.js";
import taskRepository from "../repositories/taskRepository.js";
import taskOccurrenceRepository from "../repositories/taskOccurrenceRepository.js";
import routineOccurrenceRepository from "../repositories/routineOccurrenceRepository.js";
import routineService from "./routineService.js";
import TaskOccurrenceService from "./taskOccurrenceService.js";
import TaskService from "./taskService.js";
import streakService from "./streakService.js";
import generateInsights from "../utils/generateInsights.js";
import transformSessionForDashboard from "../utils/transformSessionForDashboard.js";
import {
  parseDateRange,
  resolveUserTimezone,
  getProductDate,
  productDateToStart,
  productDateToEnd,
  isValidTimezone,
  normalizeTimezone,
  toStartOfDayUTC,
} from "../utils/dateUtils.js";

class SessionService {
  async start(userId, payload) {
    return await this._executeStart(userId, payload);
  }

  async _executeStart(userId, payload) {
    const {
      sessionId,
      title,
      sessionSegments,
      plannedDuration,
      taskIds,
      totalBreakMinutes,
      totalFocusMinutes,
      pauseEvents,
      scheduleBlockId,
    } = payload;

    if (!sessionId || !sessionSegments?.length) {
      throw new Error("Invalid session payload");
    }

    let resolvedScheduleBlock = null;
    let effectivePlannedDuration = plannedDuration;
    let effectiveTaskIds = taskIds || [];

    if (scheduleBlockId) {
      resolvedScheduleBlock = await scheduleBlockRepository.findById(scheduleBlockId);

      if (!resolvedScheduleBlock || String(resolvedScheduleBlock.userId) !== String(userId)) {
        const err = new Error("ScheduleBlock not found or access denied");
        err.statusCode = 404;
        throw err;
      }

      if (resolvedScheduleBlock.status === "completed") {
        throw new Error("Cannot start Focus session: ScheduleBlock is already completed");
      }

      if (resolvedScheduleBlock.status === "skipped") {
        throw new Error("Cannot start Focus session: ScheduleBlock is skipped");
      }

      if (resolvedScheduleBlock.status !== "scheduled") {
        throw new Error("Cannot start Focus session: Invalid ScheduleBlock status");
      }

      if (resolvedScheduleBlock.sessionId) {
        throw new Error("Cannot start Focus session: ScheduleBlock already has an associated session");
      }

      if (resolvedScheduleBlock.taskId) {
        // Verify the referenced Task also belongs to this user
        const task = await taskRepository.findById(userId, resolvedScheduleBlock.taskId);

        if (!task) {
          throw new Error("Associated task not found or access denied");
        }

        effectivePlannedDuration = resolvedScheduleBlock.durationMinutes * 60;

        const taskIdStr = String(resolvedScheduleBlock.taskId);
        const existingTaskIdStrs = (effectiveTaskIds || []).map((id) => String(id));
        if (!existingTaskIdStrs.includes(taskIdStr)) {
          effectiveTaskIds = [resolvedScheduleBlock.taskId, ...effectiveTaskIds];
        }
      } else if (resolvedScheduleBlock.routineOccurrenceId) {
        // Verify the referenced Routine Occurrence also belongs to this user
        const occ = await routineOccurrenceRepository.findById(
          userId,
          resolvedScheduleBlock.routineOccurrenceId
        );

        if (!occ) {
          throw new Error("Associated routine occurrence not found or access denied");
        }

        effectivePlannedDuration = resolvedScheduleBlock.durationMinutes * 60;
      }
    }

    // Direct routine associations validation
    const routineOccId = payload.routineOccurrenceId;
    const routineStepOccId = payload.routineStepOccurrenceId;

    if (routineOccId || routineStepOccId) {
      let occ = null;
      if (routineOccId) {
        occ = await routineOccurrenceRepository.findById(userId, routineOccId);
        if (!occ) {
          const err = new Error("Associated routine occurrence not found or access denied");
          err.statusCode = 404;
          throw err;
        }

        if (occ.status === "skipped") {
          const err = new Error("Cannot start Focus session: Routine occurrence is skipped");
          err.statusCode = 400;
          throw err;
        }

        if (occ.status === "archived" || occ.routineStatus === "archived") {
          const err = new Error("Cannot start Focus session: Routine is archived");
          err.statusCode = 400;
          throw err;
        }
      }

      if (routineStepOccId) {
        const stepOcc = await routineOccurrenceRepository.findStepOccurrenceById(routineStepOccId);
        if (!stepOcc) {
          const err = new Error("Associated routine step occurrence not found");
          err.statusCode = 404;
          throw err;
        }

        // Validate step belongs to the specified routine occurrence
        if (routineOccId && String(stepOcc.occurrenceId) !== String(routineOccId)) {
          const err = new Error("Routine step occurrence does not match the associated routine occurrence");
          err.statusCode = 400;
          throw err;
        }

        if (!occ) {
          occ = await routineOccurrenceRepository.findById(userId, stepOcc.occurrenceId);
          if (!occ) {
            const err = new Error("Associated routine occurrence not found or access denied");
            err.statusCode = 404;
            throw err;
          }
        }

        if (occ.status === "skipped") {
          const err = new Error("Cannot start Focus session: Routine occurrence is skipped");
          err.statusCode = 400;
          throw err;
        }

        if (stepOcc.status === "completed") {
          const err = new Error("Cannot start Focus session: Routine step is already completed");
          err.statusCode = 400;
          throw err;
        }
      }

      if (resolvedScheduleBlock?.routineOccurrenceId) {
        if (routineOccId && String(resolvedScheduleBlock.routineOccurrenceId) !== String(routineOccId)) {
          const err = new Error("Routine occurrence does not match schedule block");
          err.statusCode = 400;
          throw err;
        }
      }
    }

    // 1. If exact requested session already exists and is active, return it
    const oldSession = await this.getSession(userId, sessionId);
    if (oldSession && oldSession.status === "active") return oldSession;

    return await sessionRepository.create(
      userId,
      {
        ...payload,
        plannedDuration: effectivePlannedDuration,
        taskIds: effectiveTaskIds,
      },
      resolvedScheduleBlock
    );
  }

  async getSession(userId, sessionId) {
    return await sessionRepository.findByClientSessionId(userId, sessionId);
  }

  async update(userId, payload) {
    const { sessionId } = payload;
    if (!sessionId) {
      throw new Error("Session id required");
    }

    const pgResult = await sessionRepository.update(userId, sessionId, payload);
    if (pgResult && pgResult.session) {
      return pgResult;
    }

    throw new Error("Session not found");
  }

  async checkpointProgress(userId, payload) {
    const { sessionId } = payload;
    if (!sessionId) {
      const err = new Error("Session ID is required");
      err.statusCode = 400;
      throw err;
    }

    const session = await sessionRepository.checkpoint(userId, sessionId, payload);
    if (!session) {
      const err = new Error("Session not found or access denied");
      err.statusCode = 404;
      throw err;
    }

    return session;
  }

  async feedback(userId, payload) {
    const { sessionId, feedback, timezone, asOfDate } = payload;
    let targetSession = await this.getSession(userId, sessionId);
    if (!targetSession) {
      const err = new Error("Session not found");
      err.statusCode = 404;
      throw err;
    }

    const taskOutcome =
      payload.taskOutcome ||
      payload.sessionTaskOutcome ||
      feedback?.taskOutcome ||
      feedback?.sessionTaskOutcome ||
      payload.routineStepOutcome ||
      feedback?.routineStepOutcome;

    const taskOutcomes =
      payload.taskOutcomes ||
      feedback?.taskOutcomes;

    const routineStepOutcome =
      payload.routineStepOutcome ||
      feedback?.routineStepOutcome;

    if (
      taskOutcome ||
      taskOutcomes ||
      routineStepOutcome ||
      targetSession.routineStepOccurrenceId ||
      targetSession.routineOccurrenceId
    ) {
      await this.recordTaskOutcome(userId, {
        sessionId,
        taskOutcome,
        taskOutcomes,
        routineStepOutcome,
        timezone,
        asOfDate: asOfDate || feedback?.asOfDate,
      });
    }

    if (feedback) {
      const pgFeedback = await sessionRepository.recordFeedback(userId, sessionId, feedback);
      if (pgFeedback) return pgFeedback;
    }

    return targetSession;
  }

  async recordTaskOutcome(userId, payload) {
    const { sessionId, taskOutcome, taskOutcomes, routineStepOutcome, timezone, asOfDate } = payload;
    if (!sessionId) {
      const err = new Error("sessionId is required");
      err.statusCode = 400;
      throw err;
    }

    const validOutcomes = ["completed", "partially_completed", "not_completed"];
    const effectiveOutcome = taskOutcome || routineStepOutcome;

    const session = await this.getSession(userId, sessionId);
    if (!session) {
      const err = new Error("Session not found or access denied");
      err.statusCode = 404;
      throw err;
    }

    // 1. Routine-step completion and consistency validation
    if (session.routineOccurrenceId || session.routineStepOccurrenceId) {
      let occ = null;
      if (session.routineOccurrenceId) {
        occ = await routineOccurrenceRepository.findById(userId, session.routineOccurrenceId);
        if (!occ) {
          const err = new Error("Associated routine occurrence not found or access denied");
          err.statusCode = 404;
          throw err;
        }
      }

      if (session.routineStepOccurrenceId) {
        const stepOcc = await routineOccurrenceRepository.findStepOccurrenceById(session.routineStepOccurrenceId);
        if (!stepOcc) {
          const err = new Error("Associated routine step occurrence not found");
          err.statusCode = 404;
          throw err;
        }

        // Validate consistency: stepOcc must belong to session.routineOccurrenceId if both set
        if (session.routineOccurrenceId && String(stepOcc.occurrenceId) !== String(session.routineOccurrenceId)) {
          const err = new Error("Routine step occurrence does not match the associated routine occurrence");
          err.statusCode = 400;
          throw err;
        }

        if (!occ) {
          occ = await routineOccurrenceRepository.findById(userId, stepOcc.occurrenceId);
          if (!occ) {
            const err = new Error("Associated routine occurrence not found or access denied");
            err.statusCode = 404;
            throw err;
          }
        }

        if (effectiveOutcome) {
          if (!validOutcomes.includes(effectiveOutcome)) {
            const err = new Error(`Invalid outcome. Allowed: ${validOutcomes.join(", ")}`);
            err.statusCode = 400;
            throw err;
          }

          if (effectiveOutcome === "completed") {
            // Explicit completed outcome marks the associated routine step occurrence completed
            await routineService.completeStep(userId, occ.id, stepOcc.id, true);
          }
          // Non-completed outcome ("partially_completed" or "not_completed") does NOT complete the step.
        }
      }
      // Note: A session associated only with a routine occurrence (no step)
      // must NOT automatically complete every step in that routine.
    }

    // 2. Task outcome handling
    const effectiveTaskIds = (session.taskIds || []).map((id) => String(id));
    let fallbackSingleTaskId = null;
    if (effectiveTaskIds.length === 1) {
      fallbackSingleTaskId = effectiveTaskIds[0];
    } else if (effectiveTaskIds.length === 0 && session.scheduleBlockId?.taskId) {
      fallbackSingleTaskId = String(session.scheduleBlockId.taskId);
    }

    // Build normalized task outcomes list: [{ taskId, outcome }]
    let normalizedEntries = [];

    if (taskOutcomes && typeof taskOutcomes === "object") {
      if (Array.isArray(taskOutcomes)) {
        normalizedEntries = taskOutcomes
          .map((item) => ({
            taskId: String(item.taskId || item.id || ""),
            outcome: item.outcome || item.taskOutcome,
          }))
          .filter((entry) => entry.taskId && validOutcomes.includes(entry.outcome));
      } else {
        normalizedEntries = Object.entries(taskOutcomes)
          .map(([tId, val]) => ({
            taskId: String(tId),
            outcome: typeof val === "object" ? (val?.outcome || val?.taskOutcome) : val,
          }))
          .filter((entry) => entry.taskId && validOutcomes.includes(entry.outcome));
      }
    }

    // If no explicit taskOutcomes entries, but single taskOutcome is provided and tasks exist
    if (normalizedEntries.length === 0 && taskOutcome && (fallbackSingleTaskId || effectiveTaskIds.length > 0)) {
      if (!validOutcomes.includes(taskOutcome)) {
        const err = new Error(`Invalid task outcome. Allowed: ${validOutcomes.join(", ")}`);
        err.statusCode = 400;
        throw err;
      }
      if (fallbackSingleTaskId) {
        normalizedEntries.push({ taskId: fallbackSingleTaskId, outcome: taskOutcome });
      } else if (effectiveTaskIds.length > 0) {
        normalizedEntries = effectiveTaskIds.map((tId) => ({ taskId: tId, outcome: taskOutcome }));
      }
    }

    const tz = timezone || (await resolveUserTimezone(userId));
    const asOf = asOfDate || session.endedAt || session.startedAt || new Date();
    const currentProductDate = getProductDate(asOf, tz);
    const currentNormalizedDate = toStartOfDayUTC(currentProductDate, "UTC");

    for (const { taskId, outcome } of normalizedEntries) {
      const task = await taskRepository.findById(userId, taskId);
      if (!task) continue;

      let targetOcc = await taskOccurrenceRepository.findUserTaskOccurrenceOnDate(
        userId,
        taskId,
        currentProductDate
      );
      if (!targetOcc) {
        const occurrence = await TaskOccurrenceService.getOccurrences(
          userId,
          { date: currentProductDate, taskId },
          tz
        );
        targetOcc = occurrence?.[0] || null;
      }

      if (!targetOcc) {
        if (outcome === "completed") {
          if (
            task &&
            (task.plannedDate || task.plannedProductDate) &&
            getProductDate(task.plannedProductDate || task.plannedDate, tz) === currentProductDate
          ) {
            await TaskOccurrenceService.ensureOccurrence(
              userId,
              {
                taskId,
                date: currentNormalizedDate,
                productDate: currentProductDate,
                outcome: "completed",
                taskSnapshot: { title: task.title, priority: task.priority, estimatedMinutes: task.estimatedMinutes ?? null },
              },
              tz
            );
          }
          if (task && task.status !== "completed") {
            await TaskService.updateTask(userId, taskId, { status: "completed" }, asOf, tz);
          }
        } else if (outcome === "partially_completed") {
          if (
            task &&
            (task.plannedDate || task.plannedProductDate || task.customPlannedDate) &&
            getProductDate(task.plannedProductDate || task.customPlannedDate || task.plannedDate, tz) === currentProductDate
          ) {
            await TaskOccurrenceService.ensureOccurrence(
              userId,
              {
                taskId,
                date: currentNormalizedDate,
                productDate: currentProductDate,
                outcome: "partially_completed",
                taskSnapshot: { title: task.title, priority: task.priority, estimatedMinutes: task.estimatedMinutes ?? null },
              },
              tz
            );
            if (task && task.status === "todo") {
              await TaskService.updateTask(userId, taskId, { status: "in-progress" }, asOf, tz);
            }
          }
        }
        continue;
      }

      const occId = targetOcc.id || targetOcc._id;
      if (["rescheduled", "cancelled", "missed"].includes(targetOcc.outcome)) {
        continue;
      }

      if (targetOcc.outcome === "completed") {
        if (outcome === "completed" && task && task.status !== "completed") {
          await TaskService.updateTask(userId, taskId, { status: "completed" }, asOf, tz);
        }
        continue;
      }

      if (targetOcc.outcome === "partially_completed" || targetOcc.outcome === "pending") {
        if (outcome === "completed") {
          await TaskOccurrenceService.recordOutcome(userId, occId, {
            outcome: "completed",
            completedAt: asOf,
          });
          if (task && task.status !== "completed") {
            await TaskService.updateTask(userId, taskId, { status: "completed" }, asOf, tz);
          }
        } else if (outcome === "partially_completed") {
          await TaskOccurrenceService.recordOutcome(userId, occId, {
            outcome: "partially_completed",
          });
          if (task && task.status === "todo") {
            await TaskService.updateTask(userId, taskId, { status: "in-progress" }, asOf, tz);
          }
        }
        // not_completed leaves occurrence as pending
      }
    }

    // Determine overall sessionTaskOutcome
    let aggregateOutcome = null;
    if (normalizedEntries.length > 0) {
      const allOutcomes = normalizedEntries.map((e) => e.outcome);
      if (allOutcomes.every((o) => o === "completed")) {
        aggregateOutcome = "completed";
      } else if (allOutcomes.some((o) => o === "completed" || o === "partially_completed")) {
        aggregateOutcome = "partially_completed";
      } else {
        aggregateOutcome = "not_completed";
      }

      if (normalizedEntries.length === 1 && taskOutcome && validOutcomes.includes(taskOutcome)) {
        aggregateOutcome = taskOutcome;
      }
    } else if (effectiveOutcome && validOutcomes.includes(effectiveOutcome)) {
      aggregateOutcome = effectiveOutcome;
    }

    if (aggregateOutcome) {
      await sessionRepository.recordTaskOutcome(userId, sessionId, aggregateOutcome);
      session.sessionTaskOutcome = aggregateOutcome;
    }

    try {
      await streakService.processDailyStreak(userId, asOf, tz);
    } catch (err) {
      console.error("[sessionService] Failed to process streak on recordTaskOutcome:", err);
    }

    return session;
  }

  async activeSessions(userId) {
    if (!userId) throw new Error("User not found.");
    const latest = await sessionRepository.findActiveSession(userId);
    if (!latest) return null;

    const allSegmentsDone =
      latest.sessionSegments?.length > 0 &&
      latest.sessionSegments.every((s) => s.completedAt);

    if (allSegmentsDone) {
      await sessionRepository.update(userId, latest.sessionId || latest.clientSessionId, {
        status: "completed",
      }).catch(() => null);
      return null;
    }

    const plannedSecs = latest.plannedDuration || 1500;
    const lastActiveDate = latest.updatedAt || latest.startedAt || latest.createdAt;
    const lastActiveMs = new Date(lastActiveDate).getTime();
    const nowMs = Date.now();
    const maxInactiveMs = Math.max(plannedSecs * 1000 + 2 * 60 * 60 * 1000, 4 * 60 * 60 * 1000);

    if (nowMs - lastActiveMs > maxInactiveMs) {
      await sessionRepository.update(userId, latest.sessionId || latest.clientSessionId, {
        status: "abandoned",
      }).catch(() => null);
      return null;
    }

    return latest;
  }

  async sessions(userId, query = {}) {
    if (!userId) throw new Error("User not found.");
    return await sessionRepository.findUserSessions(userId, {
      paginate: true,
      page: query.page,
      limit: query.limit,
    });
  }

  async history(userId, query = {}) {
    if (!userId) throw new Error("User not found.");
    return await sessionRepository.findHistory(userId, query);
  }

  async getTodaysInsights(userId, options = {}) {
    if (!userId) {
      const err = new Error("User not found.");
      err.statusCode = 404;
      throw err;
    }

    const asOfDate = options.asOfDate ? new Date(options.asOfDate) : new Date();
    const tz = isValidTimezone(options.timezone)
      ? normalizeTimezone(options.timezone)
      : await resolveUserTimezone(userId);

    const todayProductDate = getProductDate(asOfDate, tz);
    const startOfToday = productDateToStart(todayProductDate, tz);
    const endOfToday = productDateToEnd(todayProductDate, tz);
    const endExclusive = new Date(endOfToday.getTime() + 1);

    const todaysSessions = await sessionRepository.findUserSessionsInDateRange(
      userId,
      startOfToday,
      endExclusive,
      { dateField: "startedAt" }
    );

    const output = {
      sessions: todaysSessions.length,
      focus_blocks: 0,
      longest_focus: 0,
      distractions: [],
    };

    let maxDuration = 0;

    for (const session of todaysSessions) {
      const segments = Array.isArray(session.sessionSegments) ? session.sessionSegments : [];
      output.focus_blocks += segments.filter((seg) => seg?.type === "focus").length;

      const sessionDuration = Number(session.duration) || 0;
      if (sessionDuration > maxDuration) {
        maxDuration = sessionDuration;
      }

      const rawDistractions =
        session.sessionFeedback?.distractions ?? session.sessionFeedback?.distractionsNotes;
      if (typeof rawDistractions === "string") {
        const trimmed = rawDistractions.trim();
        if (trimmed) {
          output.distractions.push(trimmed);
        }
      }
    }

    output.longest_focus = maxDuration;
    return output;
  }

  async getInsights(userId, options = {}) {
    if (!userId) {
      const err = new Error("User not found.");
      err.statusCode = 404;
      throw err;
    }

    const tz = isValidTimezone(options.timezone)
      ? normalizeTimezone(options.timezone)
      : await resolveUserTimezone(userId);

    const summaries = await sessionRepository.findUserSessionDashboardSummaries(userId, options);
    const insights = await generateInsights(userId, summaries, {
      timezone: tz,
      asOfDate: options.asOfDate,
    });
    const recentLimit = Math.min(100, Math.max(1, parseInt(options.limit, 10) || 50));
    const recentSessions = summaries.slice(0, recentLimit).map(transformSessionForDashboard);

    return { insights, recentSessions };
  }
}

export default new SessionService();
