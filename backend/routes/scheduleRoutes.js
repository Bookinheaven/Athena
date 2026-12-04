import express from "express";
import scheduleController from "../controllers/scheduleController.js";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/", scheduleController.getScheduleBlocks);
router.get("/capacity", scheduleController.getCapacityAlert);
router.post("/", scheduleController.createScheduleBlock);
router.get("/:id", scheduleController.getScheduleBlockById);
router.patch("/:id", scheduleController.updateScheduleBlock);
router.delete("/:id", scheduleController.deleteScheduleBlock);

export default router;
