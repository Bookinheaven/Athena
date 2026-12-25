import express from "express";
import { appSessionAuth as defaultSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection as defaultCsrfProtection } from "../middlewares/csrfMiddleware.js";

/**
 * Mounts authenticated Ask Athena endpoints.
 *
 * IMPORTANT:
 * Does NOT stack `aiLimiter` Express middleware here because `aiService.executeStructured()`
 * enforces `rateLimiter.consume()` and `concurrencyGuard.acquire()` once per valid,
 * consented, non-aborted request (avoiding double-counting).
 */
export function createAiRouter(deps = {}) {
  const router = express.Router();
  const sessionAuthMw = deps.sessionAuth || defaultSessionAuth;
  const csrfMw = deps.csrfProtection || defaultCsrfProtection;
  const aiController = deps.aiController;

  if (!aiController || typeof aiController.ask !== "function") {
    throw new Error("createAiRouter requires an aiController with ask().");
  }

  router.use(sessionAuthMw, csrfMw);
  if (typeof aiController.status === "function") {
    router.get("/status", aiController.status);
  }
  router.post("/ask", aiController.ask);

  return router;
}

export default createAiRouter;
