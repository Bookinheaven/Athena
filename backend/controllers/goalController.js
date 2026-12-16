import GoalService from "../services/goalService.js";
import { sendSafeError } from "../utils/httpError.js";

class GoalController {
  async createGoal(req, res) {
    try {
      const goal = await GoalService.createGoal(req.user.id, req.body);
      res.status(201).json(goal);
    } catch (error) {
      sendSafeError(res, error, {
        context: "GoalController.createGoal",
        fallbackMessage: "Failed to create goal.",
      });
    }
  }

  async getGoals(req, res) {
    try {
      const goals = await GoalService.getGoals(req.user.id);
      res.json(goals);
    } catch (error) {
      sendSafeError(res, error, {
        context: "GoalController.getGoals",
        fallbackMessage: "Failed to load goals.",
      });
    }
  }

  async getGoal(req, res) {
    try {
      const goal = await GoalService.getGoalById(req.user.id, req.params.id);

      if (!goal) {
        return res.status(404).json({ message: "Goal not found" });
      }

      res.json(goal);
    } catch (error) {
      sendSafeError(res, error, {
        context: "GoalController.getGoal",
        fallbackMessage: "Failed to load goal.",
      });
    }
  }

  async updateGoal(req, res) {
    try {
      const goal = await GoalService.updateGoal(req.user.id, req.params.id, req.body);
      res.json(goal);
    } catch (error) {
      sendSafeError(res, error, {
        context: "GoalController.updateGoal",
        fallbackMessage: "Failed to update goal.",
      });
    }
  }

  async deleteGoal(req, res) {
    try {
      await GoalService.deleteGoal(req.user.id, req.params.id);
      res.json({ message: "Goal deleted" });
    } catch (error) {
      sendSafeError(res, error, {
        context: "GoalController.deleteGoal",
        fallbackMessage: "Failed to delete goal.",
      });
    }
  }
}

export default new GoalController();
