import express from "express";
import goalController from "../controllers/goalController.js";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/", goalController.getGoals);
router.post("/", goalController.createGoal);

router.get("/:id", goalController.getGoal);
router.patch("/:id", goalController.updateGoal);
router.delete("/:id", goalController.deleteGoal);

export default router;