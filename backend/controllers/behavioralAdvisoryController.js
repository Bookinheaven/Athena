import { validationResult } from "express-validator";
import behavioralAdvisoryService from "../services/behavioralAdvisoryService.js";
import { ADVISORY_TYPES } from "../utils/advisorySuppression.js";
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

class BehavioralAdvisoryController {
  async getSuppressionState(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const advisories = await behavioralAdvisoryService.getSuppressionState(
        req.user.id,
        req.query,
        req.timezone
      );
      res.status(200).json({ success: true, advisories });
    } catch (error) {
      sendSafeError(res, error, {
        context: "BehavioralAdvisoryController.getSuppressionState",
        fallbackMessage: "Failed to retrieve behavioral advisories.",
      });
    }
  }

  async getTaskFrictionAdvisory(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const taskId = req.params.taskId || req.params.id;
      const advisories = await behavioralAdvisoryService.getSuppressionState(
        req.user.id,
        { type: ADVISORY_TYPES.TASK_FRICTION, taskId },
        req.timezone
      );
      res.status(200).json({ success: true, advisory: advisories[0] || null });
    } catch (error) {
      sendSafeError(res, error, {
        context: "BehavioralAdvisoryController.getTaskFrictionAdvisory",
        fallbackMessage: "Failed to retrieve task friction advisory.",
      });
    }
  }

  async dismissTaskFriction(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const taskId = req.params.taskId || req.params.id;
      const result = await behavioralAdvisoryService.dismissTaskFriction(
        req.user.id,
        taskId
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "BehavioralAdvisoryController.dismissTaskFriction",
        fallbackMessage: "Failed to dismiss task friction advisory.",
      });
    }
  }

  async snoozeTaskFriction(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const taskId = req.params.taskId || req.params.id;
      const result = await behavioralAdvisoryService.snoozeTaskFriction(
        req.user.id,
        taskId,
        {
          durationMinutes: req.body?.durationMinutes,
          hours: req.body?.hours,
        }
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "BehavioralAdvisoryController.snoozeTaskFriction",
        fallbackMessage: "Failed to snooze task friction advisory.",
      });
    }
  }

  async getCapacityOverloadAdvisory(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const date = req.query?.date || req.query?.productDate;
      const advisories = await behavioralAdvisoryService.getSuppressionState(
        req.user.id,
        { type: ADVISORY_TYPES.CAPACITY_OVERLOAD, date },
        req.timezone
      );
      res.status(200).json({ success: true, advisory: advisories[0] || null });
    } catch (error) {
      sendSafeError(res, error, {
        context: "BehavioralAdvisoryController.getCapacityOverloadAdvisory",
        fallbackMessage: "Failed to retrieve capacity overload advisory.",
      });
    }
  }

  async dismissCapacityOverload(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const date = req.body?.date ?? req.query?.date;
      const productDate = req.body?.productDate ?? req.query?.productDate;
      const result = await behavioralAdvisoryService.dismissCapacityOverload(
        req.user.id,
        { date, productDate },
        req.timezone
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "BehavioralAdvisoryController.dismissCapacityOverload",
        fallbackMessage: "Failed to dismiss capacity overload advisory.",
      });
    }
  }

  async snoozeCapacityOverload(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const date = req.body?.date ?? req.query?.date;
      const productDate = req.body?.productDate ?? req.query?.productDate;
      const result = await behavioralAdvisoryService.snoozeCapacityOverload(
        req.user.id,
        {
          date,
          productDate,
          durationMinutes: req.body?.durationMinutes,
          hours: req.body?.hours,
        },
        req.timezone
      );
      res.status(200).json({ success: true, ...result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "BehavioralAdvisoryController.snoozeCapacityOverload",
        fallbackMessage: "Failed to snooze capacity overload advisory.",
      });
    }
  }
}

export default new BehavioralAdvisoryController();
