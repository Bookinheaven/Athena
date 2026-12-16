import express from "express";
import plannerController from "../controllers/plannerController.js";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";

const router = express.Router();

router.get("/", appSessionAuth, plannerController.getPlannerData);

export default router;