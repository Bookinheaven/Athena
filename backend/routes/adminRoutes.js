import express from "express";
import AdminController from "../controllers/adminController.js";
import { adminCreateUserValidation } from "../middlewares/validation.js";
import { appAdminAuth, appSessionAuth } from "../middlewares/sessionAuthMiddleware.js";
import { appCsrfProtection } from "../middlewares/csrfMiddleware.js";

const passThrough = (_req, _res, next) => next();

export function createAdminRouter(limiters = {}) {
  const router = express.Router();
  const { adminExpensiveLimiter = passThrough } = limiters;

  router.use(appSessionAuth, appAdminAuth, appCsrfProtection);

  // User
  router.get("/users", AdminController.getUsers);
  router.get("/users/:id", AdminController.getUserDetails);
  router.get("/users/:id/data", adminExpensiveLimiter, AdminController.getUserFullData);
  router.post("/add", adminCreateUserValidation, AdminController.addUsers);
  router.post("/delete", adminExpensiveLimiter, AdminController.removeUsers);
  router.post("/update", AdminController.updateUser);

  // Sessions
  router.get("/userSessions", AdminController.getSessions);

  // User Sign-In Activity & Live Presence
  router.get("/activity", AdminController.getActivity);
  router.post("/activity/sessions/:sessionId/revoke", AdminController.revokeAuthSession);

  // Developer Data (expensive operations protected by dedicated admin limiter)
  router.get("/developer-data/datasets", AdminController.getDeveloperDatasets);
  router.post("/developer-data/preview", AdminController.previewDeveloperData);
  router.post("/developer-data/generate", adminExpensiveLimiter, AdminController.generateDeveloperData);
  router.post("/developer-data/add-to-user", adminExpensiveLimiter, AdminController.addDataToUser);
  router.post("/developer-data/validate", adminExpensiveLimiter, AdminController.validateDeveloperData);
  router.post("/developer-data/cleanup-user", adminExpensiveLimiter, AdminController.cleanupDeveloperData);
  router.delete("/developer-data/datasets/:id", adminExpensiveLimiter, AdminController.deleteDeveloperDataset);

  return router;
}

export default createAdminRouter();
