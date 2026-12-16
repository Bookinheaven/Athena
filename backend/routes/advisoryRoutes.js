import express from "express";
import { body, param, query } from "express-validator";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";
import behavioralAdvisoryController from "../controllers/behavioralAdvisoryController.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get(
  "/",
  [
    query("type").optional().isIn(["task_friction", "capacity_overload"]),
    query("taskId").optional().isUUID(),
    query("status").optional().isIn(["active", "dismissed", "snoozed"]),
  ],
  behavioralAdvisoryController.getSuppressionState
);

router.post(
  "/task-friction/:taskId/dismiss",
  [param("taskId").isUUID()],
  behavioralAdvisoryController.dismissTaskFriction
);

router.post(
  "/task-friction/:taskId/snooze",
  [
    param("taskId").isUUID(),
    body("durationMinutes").optional().isInt({ min: 15, max: 43200 }),
    body("hours").optional().isFloat({ min: 0.25, max: 720 }),
  ],
  behavioralAdvisoryController.snoozeTaskFriction
);

router.post(
  "/capacity-overload/dismiss",
  [
    body("date").optional({ values: "null" }).isString(),
    body("productDate").optional({ values: "null" }).isString(),
  ],
  behavioralAdvisoryController.dismissCapacityOverload
);

router.post(
  "/capacity-overload/snooze",
  [
    body("date").optional({ values: "null" }).isString(),
    body("productDate").optional({ values: "null" }).isString(),
    body("durationMinutes").optional().isInt({ min: 15, max: 43200 }),
    body("hours").optional().isFloat({ min: 0.25, max: 720 }),
  ],
  behavioralAdvisoryController.snoozeCapacityOverload
);

export default router;
