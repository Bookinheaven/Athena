import goalRepository from "../repositories/goalRepository.js";
import taskRepository from "../repositories/taskRepository.js";

class GoalService {
  async createGoal(userId, data) {
    const { user, _id, ...safeData } = data;
    return goalRepository.create(userId, safeData);
  }

  async getGoals(userId) {
    return goalRepository.findByUserId(userId);
  }

  async getGoalById(userId, goalId) {
    return goalRepository.findById(userId, goalId);
  }

  async updateGoal(userId, goalId, data) {
    const { user, _id, ...updateData } = data;
    return goalRepository.update(userId, goalId, updateData);
  }

  async deleteGoal(userId, goalId) {
    return goalRepository.delete(userId, goalId);
  }

  async recalculateProgress(goalId, dbClient = null) {
    if (!goalId) return;
    const pgTasks = await taskRepository.findByGoalId(goalId, dbClient);
    if (!pgTasks || pgTasks.length === 0) {
      await goalRepository.updateProgress(goalId, 0, dbClient).catch(() => null);
      return;
    }

    const parentIdsWithActiveChildren =
      await taskRepository.findParentIdsWithActiveChildren(
        pgTasks.map((t) => t.id),
        dbClient
      );

    // Count non-cancelled leaf tasks (standalone leaves + active child tasks;
    // excludes cancelled tasks and decomposed container parents that have active children).
    const activeLeafTasks = pgTasks.filter(
      (t) => t.status !== "cancelled" && !parentIdsWithActiveChildren.has(t.id)
    );

    if (activeLeafTasks.length > 0) {
      const completed = activeLeafTasks.filter(
        (t) => t.status === "completed"
      ).length;
      const progress = Math.round((completed / activeLeafTasks.length) * 100);
      await goalRepository.updateProgress(goalId, progress, dbClient);
      return;
    }

    await goalRepository.updateProgress(goalId, 0, dbClient).catch(() => null);
  }
}

export default new GoalService();