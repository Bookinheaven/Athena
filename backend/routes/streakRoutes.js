import express from "express";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";
import StreakController from "../controllers/streakController.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/summary", StreakController.getSummary);
router.get("/monthly", StreakController.getMonthly);
router.get("/adaptive-target", StreakController.getAdaptiveTarget);
router.post("/adaptive-target/apply", StreakController.applyAdaptiveTarget);
router.put("/target-settings", StreakController.updateTargetSettings);
router.get("/:type", StreakController.getSpecific);

export default router;
