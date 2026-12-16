import express from "express";
import { appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";
import sessionController from "../controllers/sessionController.js";

const passThrough = (_req, _res, next) => next();

export function createSessionRouter(limiters = {}) {
  const router = express.Router();
  const {
    heavyLimiter = passThrough,
    sessionExpensiveLimiter = passThrough,
    sessionHeavyReadLimiter = passThrough,
  } = limiters;

  router.use(appSessionAuth, appCsrfProtection);

  // Expensive transactional creation (advisory-locked multi-table write) -> fail-closed
  router.post("/", sessionExpensiveLimiter, sessionController.startSession);

  // Interactive timer execution & outcome updates -> high-ceiling fail-open
  router.patch("/:id", heavyLimiter, sessionController.updateSession);
  router.patch("/:id/progress", heavyLimiter, sessionController.checkpointProgress);
  router.post("/:id/feedback", heavyLimiter, sessionController.feedbackSession);
  router.post("/:id/task-outcome", heavyLimiter, sessionController.recordTaskOutcome);
  router.get("/active", heavyLimiter, sessionController.getActiveSession);

  // Bounded N+1 history / range read routes -> fail-closed
  router.get("/history", sessionExpensiveLimiter, sessionController.getHistory);
  router.get("/today", sessionExpensiveLimiter, sessionController.getTodaysInsights);

  // Unbounded full-history N+1 hydration & analytics -> strict fail-closed
  router.get("/all", sessionHeavyReadLimiter, sessionController.getSessions);
  router.get("/insights", sessionHeavyReadLimiter, sessionController.getInsights);

  return router;
}

export default createSessionRouter();
