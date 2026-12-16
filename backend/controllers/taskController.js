import { validationResult } from "express-validator";
import TaskService from "../services/taskService.js";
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

class TaskController {
  async createTask(req, res) {
    try {
      const task = await TaskService.createTask(
        req.user.id,
        req.body,
        new Date(),
        req.timezone
      );

      res.status(201).json(task);
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController",
        fallbackMessage: "Failed to process task request.",
      });
    }
  }

  async createSubtask(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const task = await TaskService.createChildTask(
        req.user.id,
        req.params.id,
        req.body,
        new Date(),
        req.timezone
      );
      res.status(201).json(task);
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController.createSubtask",
        fallbackMessage: "Failed to create subtask.",
      });
    }
  }

  async getTaskHierarchy(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const hierarchy = await TaskService.getTaskHierarchy(
        req.user.id,
        req.params.id
      );
      res.status(200).json({ success: true, ...hierarchy });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController.getTaskHierarchy",
        fallbackMessage: "Failed to fetch task hierarchy.",
      });
    }
  }

  async breakdownTask(req, res) {
    if (handleValidationErrors(req, res)) return;
    try {
      const idempotencyKey =
        req.get("Idempotency-Key") ?? req.body?.idempotencyKey;
      const result = await TaskService.breakdownTask(
        req.user.id,
        req.params.id,
        idempotencyKey,
        req.body,
        new Date(),
        req.timezone
      );
      const status = result.replay ? 200 : 201;
      res.status(status).json({ success: true, ...result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController.breakdownTask",
        fallbackMessage: "Failed to break down task.",
        preserveFields: error?.code ? { code: error.code } : null,
      });
    }
  }

  async getTasks(req, res) {
    try {
      const tasks = await TaskService.getTasks(req.user.id);

      res.json(tasks);
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController",
        fallbackMessage: "Failed to process task request.",
      });
    }
  }

  async updateTask(req, res) {
    try {
      const task = await TaskService.updateTask(
        req.user.id,
        req.params.id,
        req.body,
        new Date(),
        req.timezone
      );

      res.json(task);
    } catch (error) {
      const preserveFields = {};
      if (error?.code) preserveFields.code = error.code;
      if (error?.unfinishedChildrenCount !== undefined) {
        preserveFields.unfinishedChildrenCount = error.unfinishedChildrenCount;
      }
      if (error?.activeChildrenCount !== undefined) {
        preserveFields.activeChildrenCount = error.activeChildrenCount;
      }
      sendSafeError(res, error, {
        context: "TaskController",
        fallbackMessage: "Failed to process task request.",
        preserveFields: Object.keys(preserveFields).length > 0 ? preserveFields : null,
      });
    }
  }

  async deleteTask(req, res) {
    try {
      const userId = req.user.id;
      await TaskService.deleteTask(userId, req.params.id, new Date(), req.timezone);

      res.json({ success: true, message: "Task deleted" });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController.deleteTask",
        fallbackMessage: "Failed to delete task.",
        foreignKeyStatus: 409,
        foreignKeyMessage: "Task cannot be deleted because it has historical records.",
      });
    }
  }

  async reorderTasks(req, res) {
    try {
      await TaskService.reorderTasks(req.user.id, req.body);

      res.json({ success: true, message: "Tasks reordered" });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController",
        fallbackMessage: "Failed to process task request.",
      });
    }
  }

  async getTaskFriction(req, res) {
    try {
      const result = await TaskService.getTaskFriction(req.user.id, req.params.id);
      res.json({ success: true, friction: result, data: result });
    } catch (error) {
      sendSafeError(res, error, {
        context: "TaskController",
        fallbackMessage: "Failed to process task request.",
      });
    }
  }
}

export default new TaskController();