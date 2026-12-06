import express from "express";
import { body, param, query } from "express-validator";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";
import StreakController from "../controllers/streakController.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/summary", StreakController.getSummary);
router.get("/monthly", StreakController.getMonthly);
router.get("/adaptive-target", StreakController.getAdaptiveTarget);
router.post("/adaptive-target", StreakController.ensureAdaptiveRecommendation);
router.get(
  "/adaptive-target/history",
  [
    query("days").optional().isInt({ min: 1, max: 90 }),
    query("includeShadow").optional().isBoolean(),
  ],
  StreakController.getRecommendationHistory
);
router.post(
  "/adaptive-target/:id/present",
  [param("id").isUUID()],
  StreakController.markRecommendationPresented
);
router.post(
  "/adaptive-target/:id/decision",
  [
    param("id").isUUID(),
    body("decision").isIn(["accepted", "rejected", "dismissed"]),
    body("targetMinutes").optional({ values: "null" }).isInt({ min: 1, max: 360 }),
  ],
  StreakController.decideRecommendation
);
router.post(
  "/adaptive-target/apply",
  [body("targetMinutes").optional({ values: "null" }).isInt({ min: 1, max: 360 })],
  StreakController.applyAdaptiveTarget
);
router.put(
  "/target-settings",
  [
    body("minTargetMinutes").optional().isInt({ min: 5, max: 360 }),
    body("maxTargetMinutes").optional().isInt({ min: 5, max: 360 }),
    body("dailyTargetMinutes").optional().isInt({ min: 1, max: 360 }),
    body("adaptiveTargetEnabled").optional().isBoolean(),
  ],
  StreakController.updateTargetSettings
);
router.get("/:type", StreakController.getSpecific);

export default router;
