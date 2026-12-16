import express from "express";
import { body } from "express-validator";
import scheduleController from "../controllers/scheduleController.js";
import behavioralAdvisoryController from "../controllers/behavioralAdvisoryController.js";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/", scheduleController.getScheduleBlocks);
router.get("/capacity", scheduleController.getCapacityAlert);
router.get("/capacity/advisory", behavioralAdvisoryController.getCapacityOverloadAdvisory);
router.post(
  "/capacity/dismiss",
  [
    body("date").optional({ values: "null" }).isString(),
    body("productDate").optional({ values: "null" }).isString(),
  ],
  behavioralAdvisoryController.dismissCapacityOverload
);
router.post(
  "/capacity/snooze",
  [
    body("date").optional({ values: "null" }).isString(),
    body("productDate").optional({ values: "null" }).isString(),
    body("durationMinutes").optional().isInt({ min: 15, max: 43200 }),
    body("hours").optional().isFloat({ min: 0.25, max: 720 }),
  ],
  behavioralAdvisoryController.snoozeCapacityOverload
);
router.post("/", scheduleController.createScheduleBlock);
router.get("/:id", scheduleController.getScheduleBlockById);
router.patch("/:id", scheduleController.updateScheduleBlock);
router.delete("/:id", scheduleController.deleteScheduleBlock);

export default router;
