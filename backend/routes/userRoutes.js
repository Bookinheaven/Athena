import express from "express";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";
import userController from "../controllers/userController.js";
import userWorkspaceController from "../controllers/userWorkspaceController.js";
import { profileUpdateValidation } from "../middlewares/validation.js";

const router = express.Router();

router.use(appSessionAuth, appCsrfProtection);

router.get("/profile", userController.getProfile);
router.patch("/profile", profileUpdateValidation, userController.updateProfile);

router.get("/settings", userController.getSettings);
router.get("/settings/:type", userController.getSettings);

router.patch("/settings", userController.updateSettings);
router.patch("/settings/:type", userController.updateSettings);

router.post("/settings/reset", userController.resetSettings);
router.post("/settings/:type/reset", userController.resetSettings);

router.post("/presence", userController.updatePresence);

router.get("/workspaces/:workspaceKey", userWorkspaceController.getWorkspace);
router.put("/workspaces/:workspaceKey", userWorkspaceController.putWorkspace);
router.post("/workspaces/:workspaceKey/reset", userWorkspaceController.resetWorkspace);

export default router;