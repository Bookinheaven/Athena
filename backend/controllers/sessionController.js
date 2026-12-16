import SessionService from "../services/sessionService.js";
import StreakService from "../services/streakService.js";
import { sendSafeError } from "../utils/httpError.js";

class SessionController {
  async startSession(req, res) {
    try {
      const session = await SessionService.start(req.user.id, req.body);
      res.status(201).json({ success: true, session });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "SessionController",
        fallbackMessage: "Failed to process session request.",
      });
    }
  }

  async updateSession(req, res) {
    try {
      const userId = req.user.id;
      const { sessionId: _bodySessionId, ...restBody } = req.body || {};
      const { session, transitionedToCompleted } = await SessionService.update(userId, {
        ...restBody,
        sessionId: req.params.id,
      });
      if (transitionedToCompleted) {
        const focusSeconds = Number(session.totalFocusSeconds ?? 0);
        // M1 session-day attribution policy: credit session focus minutes to the
        // product date when the session started, matching session/today, analytics,
        // and adaptive bounded execution summaries across midnight boundaries.
        const sessionAttributionDate =
          session.startedAt || session.createdAt || session.endedAt || new Date();
        const streakProcessDate = session.endedAt || new Date();
        await StreakService.dailyStreakUpdate(
          userId,
          focusSeconds / 60,
          sessionAttributionDate,
          req.timezone
        );
        await StreakService.processDailyStreak(userId, streakProcessDate, req.timezone);
      }

      res.json({ success: true, session });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "SessionController.updateSession",
        fallbackMessage: "Failed to update session.",
      });
    }
  }

  async checkpointProgress(req, res) {
    try {
      const userId = req.user.id;
      const session = await SessionService.checkpointProgress(userId, {
        ...req.body,
        sessionId: req.params.id,
      });
      res.json({ success: true, session });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "SessionController",
        fallbackMessage: "Failed to process session request.",
      });
    }
  }

  async feedbackSession(req, res) {
    try {
      const userId = req.user.id;
      const feedbackData = req.body?.feedback || req.body || {};
      const session = await SessionService.feedback(userId, {
        sessionId: req.params.id,
        feedback: feedbackData,
        taskOutcome: req.body?.taskOutcome,
        routineStepOutcome: req.body?.routineStepOutcome,
        taskOutcomes: req.body?.taskOutcomes,
        timezone: req.timezone,
      });
      res.json({ success: true, session });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "SessionController",
        fallbackMessage: "Failed to process session request.",
      });
    }
  }

  async recordTaskOutcome(req, res) {
    try {
      const userId = req.user.id;
      const { taskOutcome, taskOutcomes, routineStepOutcome, asOfDate } = req.body;
      const session = await SessionService.recordTaskOutcome(userId, {
        sessionId: req.params.id,
        taskOutcome,
        taskOutcomes,
        routineStepOutcome,
        asOfDate,
        timezone: req.timezone || req.headers["x-timezone"] || req.body?.timezone,
      });
      res.json({ success: true, session });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "SessionController",
        fallbackMessage: "Failed to process session request.",
      });
    }
  }

  async getActiveSession(req, res) {
    try {
      const userId = req.user?.id;
      const session = await SessionService.activeSessions(userId);
      res.status(200).json(session);
    } catch (error) {
      sendSafeError(res, error, {
        context: "SessionController.getActiveSession",
        fallbackMessage: "Server error while fetching active session.",
      });
    }
  }

  async getSessions(req, res) {
    try {
      const userId = req.user.id;
      const result = await SessionService.sessions(userId, req.query || {});
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "SessionController.getSessions",
        fallbackMessage: "Server error while fetching sessions.",
      });
    }
  }

  async getHistory(req, res) {
    try {
      const userId = req.user.id;
      const timezone = req.timezone || req.headers["x-timezone"] || req.user?.timezone || "UTC";
      const history = await SessionService.history(userId, { ...req.query, timezone });
      res.status(200).json({ success: true, ...history });
    } catch (error) {
      sendSafeError(res, error, {
        context: "SessionController.getHistory",
        fallbackMessage: "Server error while fetching session history.",
      });
    }
  }
  async getTodaysInsights(req, res) {
    try {
      const userId = req.user?.id;
      if (!userId) return res.status(404).json({ message: "user not found" });

      const timezone =
        req.timezone ||
        req.user?.timezone ||
        req.user?.settings?.timezone ||
        req.headers?.["x-timezone"] ||
        null;

      const output = await SessionService.getTodaysInsights(userId, { timezone });
      res.status(200).json({ insights: output });
    } catch (error) {
      sendSafeError(res, error, {
        context: "SessionController.getTodaysInsights",
        fallbackMessage: "Server error while generating today's insights.",
      });
    }
  }

  async getInsights(req, res) {
    try {
      const userId = req.user?.id;
      if (!userId) return res.status(404).json({ message: "user not found" });

      const timezone =
        req.timezone ||
        req.user?.timezone ||
        req.user?.settings?.timezone ||
        req.headers?.["x-timezone"] ||
        null;

      const { insights, recentSessions } = await SessionService.getInsights(userId, {
        timezone,
        limit: req.query?.limit,
      });
      res.status(200).json({ insights, recentSessions });
    } catch (error) {
      sendSafeError(res, error, {
        context: "SessionController.getInsights",
        fallbackMessage: "Server error while generating insights.",
      });
    }
  }
}

export default new SessionController();
