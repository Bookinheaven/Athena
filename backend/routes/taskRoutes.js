import express from "express";
import { body, param } from "express-validator";
import taskController from "../controllers/taskController.js";
import behavioralAdvisoryController from "../controllers/behavioralAdvisoryController.js";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/", taskController.getTasks);
router.post("/", taskController.createTask);

router.patch("/reorder", taskController.reorderTasks);

router.get(
  "/:id/hierarchy",
  [param("id").isUUID()],
  taskController.getTaskHierarchy
);
router.post(
  "/:id/subtasks",
  [param("id").isUUID()],
  taskController.createSubtask
);
router.post(
  "/:id/breakdown",
  [
    param("id").isUUID(),
    body("subtasks").isArray({ min: 1, max: 20 }),
    body("subtasks.*.title").isString().trim().notEmpty().isLength({ max: 200 }),
    body("dismissFriction").optional().isBoolean(),
  ],
  taskController.breakdownTask
);
router.get("/:id/friction", taskController.getTaskFriction);
router.get(
  "/:id/friction/advisory",
  [param("id").isUUID()],
  behavioralAdvisoryController.getTaskFrictionAdvisory
);
router.post(
  "/:id/friction/dismiss",
  [param("id").isUUID()],
  behavioralAdvisoryController.dismissTaskFriction
);
router.post(
  "/:id/friction/snooze",
  [
    param("id").isUUID(),
    body("durationMinutes").optional().isInt({ min: 15, max: 43200 }),
    body("hours").optional().isFloat({ min: 0.25, max: 720 }),
  ],
  behavioralAdvisoryController.snoozeTaskFriction
);
router.patch("/:id", taskController.updateTask);
router.delete("/:id", taskController.deleteTask);

export default router;