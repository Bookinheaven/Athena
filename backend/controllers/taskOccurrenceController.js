import TaskOccurrenceService from "../services/taskOccurrenceService.js";
import StreakService from "../services/streakService.js";
import { sendSafeError } from "../utils/httpError.js";

class TaskOccurrenceController {
  async getOccurrences(req, res) {
    try {
      const userId = req.user.id;
      const occurrences = await TaskOccurrenceService.getOccurrences(
        userId,
        req.query,
        req.timezone
      );
      res.status(200).json({ success: true, occurrences });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskOccurrenceController",
        fallbackMessage: "Failed to process task occurrence request.",
      });
    }
  }

  async createOccurrence(req, res) {
    try {
      const userId = req.user.id;
      const occurrence = await TaskOccurrenceService.ensureOccurrence(
        userId,
        req.body,
        req.timezone
      );
      await StreakService.processDailyStreak(userId, new Date(), req.timezone, {
        affectedDate: occurrence?.productDate,
      });
      res.status(201).json({ success: true, occurrence });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskOccurrenceController",
        fallbackMessage: "Failed to process task occurrence request.",
      });
    }
  }

  async updateOutcome(req, res) {
    try {
      const userId = req.user.id;
      const occurrence = await TaskOccurrenceService.recordOutcome(
        userId,
        req.params.id,
        req.body
      );
      await StreakService.processDailyStreak(userId, new Date(), req.timezone, {
        affectedDate: occurrence?.productDate,
      });
      res.status(200).json({ success: true, occurrence });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskOccurrenceController",
        fallbackMessage: "Failed to process task occurrence request.",
      });
    }
  }

  async rescheduleOccurrence(req, res) {
    try {
      const userId = req.user.id;
      const result = await TaskOccurrenceService.reschedule(
        userId,
        req.params.id,
        req.body.newDate,
        req.timezone
      );
      const affectedDates = [
        result?.originalOccurrence?.productDate,
        result?.nextOccurrence?.productDate,
      ].filter(Boolean);
      await StreakService.processDailyStreak(userId, new Date(), req.timezone, {
        affectedDates,
      });
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskOccurrenceController",
        fallbackMessage: "Failed to process task occurrence request.",
      });
    }
  }

  async rolloverTasks(req, res) {
    try {
      const userId = req.user.id;
      const { fromProductDate, toProductDate, taskIds } = req.body;
      const result = await TaskOccurrenceService.rolloverTasks(
        userId,
        fromProductDate,
        toProductDate,
        taskIds,
        req.timezone
      );
      res.status(200).json({
        success: true,
        ...result,
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskOccurrenceController",
        fallbackMessage: "Failed to process task occurrence request.",
      });
    }
  }
}

export default new TaskOccurrenceController();
