import express from "express";
import notesController from "../controllers/notesController.js";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/", notesController.getNotes);
router.post("/", notesController.createNote);

// router.get("/:id", notesController);
router.patch("/:id", notesController.updateNote);
router.delete("/:id", notesController.deleteNote);

export default router;