import express from "express";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";
import taskOccurrenceController from "../controllers/taskOccurrenceController.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/", taskOccurrenceController.getOccurrences);
router.post("/", taskOccurrenceController.createOccurrence);
router.post("/rollover", taskOccurrenceController.rolloverTasks);
router.patch("/:id/outcome", taskOccurrenceController.updateOutcome);
router.post("/:id/reschedule", taskOccurrenceController.rescheduleOccurrence);

export default router;
