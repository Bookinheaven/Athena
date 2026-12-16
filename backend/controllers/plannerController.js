import goalRepository from "../repositories/goalRepository.js";
import taskRepository from "../repositories/taskRepository.js";
import notesRepository from "../repositories/notesRepository.js";
import { sendSafeError } from "../utils/httpError.js";

class PlannerController {
  async getPlannerData(req, res) {
    try {
      const userId = req.user?.id;

      const [goals, tasks, notes] = await Promise.all([
        goalRepository.findByUserId(userId),
        taskRepository.findByUserId(userId),
        notesRepository.findByUserId(userId),
      ]);

      res.json({
        goals,
        tasks,
        notes,
      });
    } catch (error) {
      sendSafeError(res, error, {
        context: "PlannerController.getPlannerData",
        fallbackMessage: "Failed to load planner data.",
      });
    }
  }
}

export default new PlannerController();
