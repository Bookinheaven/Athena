import express from "express";
import taskController from "../controllers/taskController.js";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/", taskController.getTasks);
router.post("/", taskController.createTask);

router.patch("/reorder", taskController.reorderTasks);

router.get("/:id/friction", taskController.getTaskFriction);
router.patch("/:id", taskController.updateTask);
router.delete("/:id", taskController.deleteTask);

export default router;