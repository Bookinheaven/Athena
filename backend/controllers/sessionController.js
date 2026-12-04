import SessionService from "../services/sessionService.js";
import StreakService from "../services/streakService.js";
import sessionRepository from "../repositories/sessionRepository.js";

import generateInsights from "../utils/generateInsights.js";
import transformSessionForDashboard from "../utils/transformSessionForDashboard.js";
import { getStartOfDay } from "../utils/streakHelpers.js";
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
        await StreakService.dailyStreakUpdate(
          userId,
          session.duration / 60,
          new Date(),
          req.timezone
        );
        await StreakService.processDailyStreak(userId, new Date(), req.timezone);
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

      const startOfToday = getStartOfDay();
      const endOfToday = new Date(startOfToday);
      endOfToday.setUTCDate(endOfToday.getUTCDate() + 1);

      const todaysSessions = await sessionRepository.findUserSessionsInDateRange(
        userId,
        startOfToday,
        endOfToday
      );

      let output = {
        sessions: todaysSessions.length,
        focus_blocks: 0,
        longest_focus: 0,
        distractions: [],
      };

      let maxDuration = 0;

      for (let session of todaysSessions) {
        const focusSessions = session.sessionSegments || [];
        output.focus_blocks += focusSessions.length;
        if (session.duration > maxDuration) maxDuration = session.duration;
        if (session.sessionFeedback?.distractions && typeof session.sessionFeedback.distractions === "string") {
          const trimmed = session.sessionFeedback.distractions.trim();
          if (trimmed) {
            output.distractions.push(trimmed);
          }
        }
      }

      output.longest_focus = maxDuration;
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
      const summaries = await SessionService.getInsights(userId);
      const insights = await generateInsights(userId, summaries);
      const recentLimit = Math.min(100, Math.max(1, parseInt(req.query?.limit, 10) || 50));
      const recentSessions = summaries.slice(0, recentLimit).map(transformSessionForDashboard);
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
