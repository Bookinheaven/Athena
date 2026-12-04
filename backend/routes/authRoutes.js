import express from "express";
import AuthController from "../controllers/authController.js";
import defaultSessionAuthController from "../controllers/sessionAuthController.js";
import {
  registerValidation,
  loginValidation,
  passwordResetValidation,
  changePasswordValidation,
} from "../middlewares/validation.js";
import {
  sessionAuth as defaultSessionAuth,
  requireDesktopNonBrowserLogin,
} from "../middlewares/sessionAuthMiddleware.js";
import {
  csrfProtection as defaultCsrfProtection,
  groupCsrfProtection as defaultGroupCsrfProtection,
} from "../middlewares/csrfMiddleware.js";

const passThrough = (_req, _res, next) => next();

export function createAuthRouter(limiters = {}, sessionDeps = {}) {
  const router = express.Router();
  const {
    loginLimiter = passThrough,
    registerLimiter = passThrough,
    verifyEmailLimiter = passThrough,
    otpResendLimiter = passThrough,
    passwordResetRequestLimiter = passThrough,
    passwordResetVerifyLimiter = passThrough,
  } = limiters;

  const sessionAuthMw = sessionDeps.sessionAuth || defaultSessionAuth;
  const csrfMw = sessionDeps.csrfProtection || defaultCsrfProtection;
  const groupCsrfMw = sessionDeps.groupCsrfProtection || defaultGroupCsrfProtection;
  const sessionCtrl = sessionDeps.sessionAuthController || defaultSessionAuthController;

  // Public pre-authentication flows
  router.post("/register", registerLimiter, registerValidation, AuthController.register);
  router.post("/verify-email", verifyEmailLimiter, AuthController.verifyEmail);
  router.post("/resend-code", otpResendLimiter, AuthController.otpResend);
  router.post("/request-password-reset", passwordResetRequestLimiter, AuthController.requestPasswordReset);
  router.post("/reset-password", passwordResetVerifyLimiter, passwordResetValidation, AuthController.resetPassword);

  // Opaque session login endpoints (Web cookie + Electron native Bearer)
  router.post("/login", loginLimiter, loginValidation, sessionCtrl.webLogin);
  router.post(
    "/desktop/login",
    loginLimiter,
    requireDesktopNonBrowserLogin,
    loginValidation,
    sessionCtrl.desktopLogin
  );

  // Authenticated opaque session endpoints
  router.get("/me", sessionAuthMw, sessionCtrl.getCurrentSession);
  router.post("/logout", sessionAuthMw, csrfMw, sessionCtrl.logout);
  router.post("/logout-all", sessionAuthMw, csrfMw, sessionCtrl.logoutAll);
  router.post(
    "/change-password",
    sessionAuthMw,
    csrfMw,
    changePasswordValidation,
    sessionCtrl.changePassword
  );
  router.get("/sessions", sessionAuthMw, sessionCtrl.listDevices);
  router.delete("/sessions/:sessionId", sessionAuthMw, csrfMw, sessionCtrl.revokeDevice);

  // Multi-account browser session group endpoints (__Host-app_ag / app_ag)
  router.get("/accounts", sessionCtrl.listAccounts);
  router.post("/switch-account", loginLimiter, groupCsrfMw, sessionCtrl.switchAccount);
  router.post("/accounts/:userId/remove", groupCsrfMw, sessionCtrl.unlinkAccount);

  return router;
}

export default createAuthRouter();
