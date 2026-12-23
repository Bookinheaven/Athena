import scheduleBlockRepository from "../repositories/scheduleBlockRepository.js";
import taskRepository from "../repositories/taskRepository.js";
import routineOccurrenceRepository from "../repositories/routineOccurrenceRepository.js";
import behavioralAdvisoryService from "./behavioralAdvisoryService.js";
import {
  parseDateRange,
  resolveUserTimezone,
  getProductDate,
  isValidTimezone,
  normalizeTimezone,
} from "../utils/dateUtils.js";

class ScheduleService {
  _createError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
  }

  async _populateBlocks(userId, blocks) {
    if (!Array.isArray(blocks) || blocks.length === 0) return blocks;
    const taskIds = blocks
      .map((b) => (typeof b.taskId === "object" ? b.taskId?.id : b.taskId))
      .filter(Boolean);
    const routineOccIds = blocks
      .map((b) =>
        typeof b.routineOccurrenceId === "object"
          ? b.routineOccurrenceId?.id
          : b.routineOccurrenceId
      )
      .filter(Boolean);

    const [taskList, routineOccList] = await Promise.all([
      taskIds.length > 0 ? taskRepository.findByIds(userId, taskIds) : Promise.resolve([]),
      routineOccIds.length > 0 ? routineOccurrenceRepository.findByIds(routineOccIds) : Promise.resolve([]),
    ]);

    const taskMap = new Map(taskList.map((t) => [String(t.id), t]));
    const routineOccMap = new Map(routineOccList.map((r) => [String(r.id), r]));

    for (const b of blocks) {
      if (b.taskId && typeof b.taskId !== "object") {
        b.taskId = taskMap.get(String(b.taskId)) || b.taskId;
      }
      if (b.routineOccurrenceId) {
        const occIdStr = typeof b.routineOccurrenceId === "object" ? String(b.routineOccurrenceId.id) : String(b.routineOccurrenceId);
        b.routineOccurrence = routineOccMap.get(occIdStr) || null;
      }
    }
    return blocks;
  }

  async createScheduleBlock(userId, data, timezone = null) {
    const { taskId, routineOccurrenceId, date, startTime, endTime, status } = data;

    const hasTaskId = Boolean(taskId || data.task);
    const hasRoutineOccId = Boolean(routineOccurrenceId);

    if ((!hasTaskId && !hasRoutineOccId) || (hasTaskId && hasRoutineOccId)) {
      throw this._createError("ScheduleBlock must target either a taskId or a routineOccurrenceId, not both", 400);
    }

    let resolvedTask = null;
    let resolvedRoutineOcc = null;

    if (hasTaskId) {
      resolvedTask = await taskRepository.findById(userId, taskId || data.task);
      if (!resolvedTask) {
        throw this._createError("Task not found or access denied", 404);
      }
    } else {
      resolvedRoutineOcc = await routineOccurrenceRepository.findById(userId, routineOccurrenceId);
      if (!resolvedRoutineOcc) {
        throw this._createError("Routine occurrence not found or access denied", 404);
      }
      if (
        resolvedRoutineOcc.status === "completed" ||
        resolvedRoutineOcc.status === "skipped" ||
        resolvedRoutineOcc.status === "missed"
      ) {
        throw this._createError(
          `Cannot schedule routine occurrence with status '${resolvedRoutineOcc.status}'`,
          400
        );
      }
      const existing = await scheduleBlockRepository.findByRoutineOccurrenceId(userId, routineOccurrenceId);
      if (existing) {
        throw this._createError("A schedule block already exists for this routine occurrence", 400);
      }
    }

    if (!startTime || !endTime) {
      throw this._createError("startTime and endTime are required", 400);
    }

    const start = new Date(startTime);
    const end = new Date(endTime);

    if (isNaN(start.getTime()) || isNaN(end.getTime())) {
      throw this._createError("Invalid startTime or endTime format", 400);
    }

    if (start.getTime() >= end.getTime()) {
      throw this._createError("startTime must occur before endTime", 400);
    }

    const durationMinutes = Math.round((end.getTime() - start.getTime()) / (1000 * 60));
    if (durationMinutes <= 0) {
      throw this._createError("durationMinutes must be positive", 400);
    }

    const validStatuses = ["scheduled", "completed", "skipped"];
    if (status && !validStatuses.includes(status)) {
      throw this._createError(`Invalid status. Allowed values: ${validStatuses.join(", ")}`, 400);
    }

    const resolvedTimezone = isValidTimezone(timezone)
      ? normalizeTimezone(timezone)
      : await resolveUserTimezone(userId);
    const productDate =
      typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())
        ? date.trim()
        : date
        ? getProductDate(date, resolvedTimezone)
        : getProductDate(start, resolvedTimezone);

    const created = await scheduleBlockRepository.create(userId, {
      taskId: hasTaskId ? (taskId || data.task) : null,
      routineOccurrenceId: hasRoutineOccId ? routineOccurrenceId : null,
      date: productDate,
      productDate,
      startTime: start,
      endTime: end,
      durationMinutes,
      status: status || "scheduled",
    });

    if (resolvedTask) {
      created.taskId = resolvedTask;
    }
    if (resolvedRoutineOcc) {
      created.routineOccurrence = resolvedRoutineOcc;
    }
    return created;
  }

  async getScheduleBlocks(userId, query = {}, timezone = null) {
    const tz = timezone || (await resolveUserTimezone(userId));

    if (query.date) {
      const pDate = getProductDate(query.date, tz);
      const blocks = await scheduleBlockRepository.findByUserAndDate(userId, pDate);
      return this._populateBlocks(userId, blocks);
    } else if (query.startDate || query.endDate) {
      const { startProductDate, endProductDate } = parseDateRange(
        query.startDate,
        query.endDate,
        tz
      );
      const blocks = await scheduleBlockRepository.findByUserAndDateRange(
        userId,
        startProductDate,
        endProductDate
      );
      return this._populateBlocks(userId, blocks);
    }

    return [];
  }

  async getScheduleBlockById(userId, blockId) {
    const block = await scheduleBlockRepository.findByIdForUser(userId, blockId);
    if (block) {
      const [populated] = await this._populateBlocks(userId, [block]);
      return populated;
    }
    throw this._createError("ScheduleBlock not found or access denied", 404);
  }

  async updateScheduleBlock(userId, blockId, data) {
    const existing = await scheduleBlockRepository.findByIdForUser(userId, blockId);
    if (!existing) {
      throw this._createError("ScheduleBlock not found or access denied", 404);
    }

    const nextTaskId = data.taskId !== undefined ? data.taskId : (data.task !== undefined ? data.task : existing.taskId);
    const nextRoutineOccId = data.routineOccurrenceId !== undefined ? data.routineOccurrenceId : existing.routineOccurrenceId;

    if (nextTaskId && nextRoutineOccId) {
      throw this._createError("ScheduleBlock cannot target both a task and a routine occurrence", 400);
    }

    if (data.taskId && data.taskId !== existing.taskId) {
      const task = await taskRepository.findById(userId, data.taskId);
      if (!task) throw this._createError("Task not found or access denied", 404);
    }

    if (data.routineOccurrenceId && data.routineOccurrenceId !== existing.routineOccurrenceId) {
      const occ = await routineOccurrenceRepository.findById(userId, data.routineOccurrenceId);
      if (!occ) throw this._createError("Routine occurrence not found or access denied", 404);
      if (occ.status === "completed" || occ.status === "skipped" || occ.status === "missed") {
        throw this._createError(`Cannot schedule routine occurrence with status '${occ.status}'`, 400);
      }
      const duplicate = await scheduleBlockRepository.findByRoutineOccurrenceId(userId, data.routineOccurrenceId);
      if (duplicate && duplicate.id !== blockId) {
        throw this._createError("A schedule block already exists for this routine occurrence", 400);
      }
    }

    const updated = await scheduleBlockRepository.update(userId, blockId, data);
    if (updated) {
      const [populated] = await this._populateBlocks(userId, [updated]);
      return populated;
    }
    throw this._createError("ScheduleBlock not found or access denied", 404);
  }

  async deleteScheduleBlock(userId, blockId) {
    return scheduleBlockRepository.delete(userId, blockId);
  }

  /**
   * Adaptive Intelligence: Planner Capacity Overload Alert
   * Evaluates rolling capacity C14 vs scheduled minutes for target product date.
   *
   * @param {string} userId
   * @param {string} [dateParam=null] Target product date or instant
   * @param {string} [timezone=null]
   * @returns {Promise<object>}
   */
  async getCapacityAlert(userId, dateParam = null, timezone = null, options = {}) {
    return behavioralAdvisoryService.getCapacityAlertWithSuppression(
      userId,
      dateParam,
      timezone,
      options
    );
  }
}

export default new ScheduleService();
