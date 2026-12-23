import ScheduleService from "../services/scheduleService.js";
import { sendSafeError } from "../utils/httpError.js";

class ScheduleController {
  async createScheduleBlock(req, res) {
    try {
      const block = await ScheduleService.createScheduleBlock(
        req.user.id,
        req.body,
        req.timezone
      );
      res.status(201).json(block);
    } catch (error) {
      sendSafeError(res, error, {
        context: "ScheduleController",
        fallbackMessage: "Failed to process schedule request.",
      });
    }
  }

  async getScheduleBlocks(req, res) {
    try {
      const blocks = await ScheduleService.getScheduleBlocks(
        req.user.id,
        req.query,
        req.timezone
      );
      res.json(blocks);
    } catch (error) {
      sendSafeError(res, error, {
        context: "ScheduleController",
        fallbackMessage: "Failed to process schedule request.",
      });
    }
  }

  async getScheduleBlockById(req, res) {
    try {
      const block = await ScheduleService.getScheduleBlockById(
        req.user.id,
        req.params.id
      );
      res.json(block);
    } catch (error) {
      sendSafeError(res, error, {
        context: "ScheduleController",
        fallbackMessage: "Failed to process schedule request.",
      });
    }
  }

  async updateScheduleBlock(req, res) {
    try {
      const block = await ScheduleService.updateScheduleBlock(
        req.user.id,
        req.params.id,
        req.body
      );
      res.json(block);
    } catch (error) {
      sendSafeError(res, error, {
        context: "ScheduleController",
        fallbackMessage: "Failed to process schedule request.",
      });
    }
  }

  async deleteScheduleBlock(req, res) {
    try {
      await ScheduleService.deleteScheduleBlock(req.user.id, req.params.id);
      res.json({ message: "Schedule block deleted" });
    } catch (error) {
      sendSafeError(res, error, {
        context: "ScheduleController",
        fallbackMessage: "Failed to process schedule request.",
      });
    }
  }

  async getCapacityAlert(req, res) {
    try {
      const alert = await ScheduleService.getCapacityAlert(
        req.user.id,
        req.query.date,
        req.timezone
      );
      res.json(alert);
    } catch (error) {
      sendSafeError(res, error, {
        context: "ScheduleController",
        fallbackMessage: "Failed to process schedule request.",
      });
    }
  }
}

export default new ScheduleController();
