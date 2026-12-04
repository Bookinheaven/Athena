import TaskService from "../services/taskService.js";
import { sendSafeError } from "../utils/httpError.js";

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
      sendSafeError(res, error, {
        context: "TaskController",
        fallbackMessage: "Failed to process task request.",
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