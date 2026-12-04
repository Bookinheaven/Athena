import routineService from "../services/routineService.js";
import streakService from "../services/streakService.js";
import { sendSafeError } from "../utils/httpError.js";

class RoutineController {
  async getRoutines(req, res) {
    try {
      const routines = await routineService.listRoutines(req.user.id, {
        status: req.query.status,
        includeArchived: req.query.includeArchived === "true",
      });
      res.json(routines);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async getRoutineById(req, res) {
    try {
      const routine = await routineService.getRoutineById(req.user.id, req.params.id);
      res.json(routine);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async createRoutine(req, res) {
    try {
      const routine = await routineService.createRoutine(
        req.user.id,
        req.body,
        req.timezone
      );
      res.status(201).json(routine);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async updateRoutine(req, res) {
    try {
      const routine = await routineService.updateRoutine(
        req.user.id,
        req.params.id,
        req.body,
        req.timezone
      );
      res.json(routine);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async updateStatus(req, res) {
    try {
      const { status } = req.body;
      const routine = await routineService.updateStatus(
        req.user.id,
        req.params.id,
        status,
        req.timezone
      );
      res.json(routine);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async deleteRoutine(req, res) {
    try {
      await routineService.deleteRoutine(req.user.id, req.params.id, req.timezone);
      res.json({ success: true, message: "Routine deleted" });
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async getTodayOccurrences(req, res) {
    try {
      const occurrences = await routineService.getTodayOccurrences(
        req.user.id,
        new Date(),
        req.timezone
      );
      res.json(occurrences);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async getOccurrencesByDate(req, res) {
    try {
      const { date } = req.query;
      if (!date) {
        return res.status(400).json({ success: false, message: "Query parameter 'date' is required (YYYY-MM-DD)" });
      }
      const occurrences = await routineService.ensureOccurrencesForDate(
        req.user.id,
        date,
        req.timezone
      );
      res.json(occurrences);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async completeStep(req, res) {
    try {
      const isCompleted = req.body.isCompleted !== false;
      const occurrence = await routineService.completeStep(
        req.user.id,
        req.params.occurrenceId,
        req.params.stepOccurrenceId,
        isCompleted
      );

      // Recalculate daily stats and streak with new routine commitment outcome
      await streakService
        .processDailyStreak(req.user.id, new Date(), req.timezone, {
          affectedDate: occurrence?.productDate,
        })
        .catch((err) => {
          console.error("Streak processing error after routine step completion:", err);
        });

      res.json(occurrence);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async skipOccurrence(req, res) {
    try {
      const occurrence = await routineService.skipOccurrence(
        req.user.id,
        req.params.occurrenceId
      );

      // Recalculate daily stats and streak with new routine commitment outcome
      await streakService
        .processDailyStreak(req.user.id, new Date(), req.timezone, {
          affectedDate: occurrence?.productDate,
        })
        .catch((err) => {
          console.error("Streak processing error after routine skip:", err);
        });

      res.json(occurrence);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }

  async unskipOccurrence(req, res) {
    try {
      const occurrence = await routineService.unskipOccurrence(
        req.user.id,
        req.params.occurrenceId
      );

      // Recalculate daily stats and streak with restored routine commitment outcome
      await streakService
        .processDailyStreak(req.user.id, new Date(), req.timezone, {
          affectedDate: occurrence?.productDate,
        })
        .catch((err) => {
          console.error("Streak processing error after routine unskip:", err);
        });

      res.json(occurrence);
    } catch (error) {
      sendSafeError(res, error, {
        context: "RoutineController",
        fallbackMessage: "Failed to process routine request.",
      });
    }
  }
}

export default new RoutineController();
