import express from "express";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { getQuotes } from "../controllers/generalController.js";

const router = express.Router();

router.get("/motivational", appSessionAuth, getQuotes);

export default router;