import { validationResult } from "express-validator";
import StreakService from "../services/streakService.js";
import { sendSafeError } from "../utils/httpError.js";

function handleValidationErrors(req, res) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    res.status(400).json({
      success: false,
      message: "Validation failed",
      errors: errors.array(),
    });
    return true;
  }
  return false;
}

class StreakController {
  async getSummary(req, res) {
    try {
      const userId = req.user.id;
      const data = await StreakService.getSummaryData(
        userId,
        new Date(),
        req.timezone
      );
      res.status(200).json(data);
    } catch (error) {
      console.error("Streak summary error:", error);
      res.status(500).json({
        message: "Failed to fetch streak summary",
      });
    }
  }

  async getSpecific(req, res) {
    try {
      const type = req.params.type;
      const userId = req.user.id;
      const data = await StreakService.getSpecificField(
        userId,
        type,
        new Date(),
        req.timezone
      );
      const obj = data && typeof data.toObject === "function" ? data.toObject() : (data || {});
      res.status(200).json({ success: true, ...obj });
    } catch (err) {
      res.status(500).json({
        message: "Failed to fetch streak get Specific",
      });
    }
  }

  async getMonthly(req, res) {
    try {
      const { year, month } = req.query;
      const userId = req.user.id;
      const days = await StreakService.getMonthlyStats(
        userId,
        year,
        month,
        req.timezone
      );
      res.json(days);
    } catch (err) {
      res.status(500).json({
        message: "Failed to fetch monthly streak stats",
      });
    }
  }

  async getAdaptiveTarget(req, res) {
    try {
      const userId = req.user.id;
      const recommendation = await StreakService.evaluateAdaptiveTarget(
        userId,
        new Date(),
        req.timezone
      );
      res.status(200).json({
        success: true,
        recommendation,
      });
    } catch (err) {
      sendSafeError(res, err, {
        context: "StreakController.getAdaptiveTarget",
        fallbackMessage: "Failed to evaluate adaptive target.",
      });
    }
  }

  async ensureAdaptiveRecommendation(req, res) {
    try {
      const userId = req.user.id;
      const result = await StreakService.ensureAdaptiveRecommendation(
        userId,
        new Date(),
        req.timezone
      );
      res.status(result.created ? 201 : 200).json({
        success: true,
        created: result.created,
        recommendation: result.adaptiveTarget,
        recommendationRecord: result.recommendation,
        shadowCount: result.shadowCount,
      });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "StreakController.ensureAdaptiveRecommendation",
        fallbackMessage: "Failed to record adaptive recommendation.",
        preserveFields: err?.code ? { code: err.code } : null,
      });
    }
  }

  async markRecommendationPresented(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const userId = req.user.id;
      const result = await StreakService.markRecommendationPresented(
        userId,
        req.params.id,
        new Date()
      );
      res.status(200).json({
        success: true,
        alreadyResolved: Boolean(result.alreadyResolved),
        recommendationRecord: result.recommendation,
      });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "StreakController.markRecommendationPresented",
        fallbackMessage: "Failed to mark recommendation presented.",
        preserveFields: err?.code ? { code: err.code } : null,
      });
    }
  }

  async decideRecommendation(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const userId = req.user.id;
      const result = await StreakService.decideRecommendation(
        userId,
        req.params.id,
        {
          decision: req.body.decision,
          targetMinutes:
            req.body?.targetMinutes !== undefined
              ? req.body.targetMinutes
              : null,
        },
        req.timezone,
        new Date()
      );
      res.status(200).json({
        success: true,
        idempotent: Boolean(result.idempotent),
        recommendationRecord: result.recommendation,
        recommendation: result.recommendationView,
        streak: result.streak || undefined,
      });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "StreakController.decideRecommendation",
        fallbackMessage: "Failed to record recommendation decision.",
        preserveFields: err?.code ? { code: err.code } : null,
      });
    }
  }

  async getRecommendationHistory(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const userId = req.user.id;
      const days = req.query?.days ? Number(req.query.days) : 30;
      const includeShadow =
        req.query?.includeShadow === "true" || req.query?.includeShadow === true;
      const data = await StreakService.getRecommendationHistoryAndMetrics(
        userId,
        { days, includeShadow },
        req.timezone,
        new Date()
      );
      res.status(200).json({
        success: true,
        ...data,
      });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "StreakController.getRecommendationHistory",
        fallbackMessage: "Failed to fetch recommendation history.",
      });
    }
  }

  async applyAdaptiveTarget(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const userId = req.user.id;
      const result = await StreakService.applyAdaptiveTarget(
        userId,
        req.body?.targetMinutes,
        req.timezone
      );
      res.status(200).json({
        success: true,
        message: "Daily focus target updated successfully",
        ...result,
      });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "StreakController.applyAdaptiveTarget",
        fallbackMessage: "Failed to apply adaptive target.",
        preserveFields: err?.code ? { code: err.code } : null,
      });
    }
  }

  async updateTargetSettings(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const userId = req.user.id;
      const updated = await StreakService.updateTargetSettings(userId, req.body);
      res.status(200).json({
        success: true,
        message: "Target settings saved successfully",
        streak: updated,
      });
    } catch (err) {
      sendSafeError(res, err, {
        defaultStatus: 400,
        context: "StreakController.updateTargetSettings",
        fallbackMessage: "Failed to update target settings.",
      });
    }
  }
}

export default new StreakController();
