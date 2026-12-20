import { validationResult } from "express-validator";
import env from "../config/env.js";
import {
  clearAccountGroupCookie,
  clearActiveSessionCookie,
  getGroupCookieName,
  getSessionCookieName,
  setAccountGroupCookie,
  setActiveSessionCookie,
} from "../config/sessionCookies.js";
import { MAX_SESSION_ABSOLUTE_SECONDS } from "../config/sessionPolicy.js";
import { getDrizzleDb } from "../db/index.js";
import { RedisUnavailableError } from "../infrastructure/redis/redisClient.js";
import {
  deriveSessionCsrfToken,
  isValidSessionTokenFormat,
} from "../infrastructure/security/sessionCrypto.js";
import { normalizeSessionUuid } from "../repositories/authSessionRepository.js";
import defaultUserRepository, { normalizeUserId } from "../repositories/userRepository.js";
import { sendSafeError } from "../utils/httpError.js";
import AuthService from "../services/authService.js";
import defaultSessionAuthService from "../services/sessionAuthService.js";
import defaultPresenceService from "../services/presenceService.js";

function toSafeSessionDto(createdOrAuth) {
  const expSec = createdOrAuth.absoluteExpiresAt;
  return {
    id: createdOrAuth.sessionId,
    clientType: createdOrAuth.clientType,
    rememberMe: Boolean(createdOrAuth.rememberMe),
    expiresAt: expSec ? new Date(expSec * 1000).toISOString() : null,
  };
}

export function createSessionAuthController(deps = {}) {
  const sessionAuthService = deps.sessionAuthService || defaultSessionAuthService;
  const authService = deps.authService || AuthService;
  const presenceService = deps.presenceService || defaultPresenceService;
  const userRepository = deps.userRepository || defaultUserRepository;
  const resolveDb = deps.getDb || getDrizzleDb;
  const envObj = deps.envObj || env;
  const hmacSecret = deps.hmacSecret || envObj.SESSION_HMAC_SECRET || env.SESSION_HMAC_SECRET;
  const sessionCookieName = getSessionCookieName(envObj);
  const groupCookieName = getGroupCookieName(envObj);

  async function resolveOptionalCurrentUserId(req) {
    if (req.user?.id) return req.user.id;
    const rawToken = req.cookies?.[sessionCookieName];
    if (!isValidSessionTokenFormat(rawToken)) return null;
    try {
      const resolved = await sessionAuthService.resolveCredential(rawToken);
      if (!resolved?.session?.uid || resolved.session.ct !== "web") return null;
      const user = await userRepository.findById(resolved.session.uid);
      if (!user || !user.isActive || (user.authVersion || 1) !== resolved.session.av) {
        return null;
      }
      return user.id;
    } catch {
      return null;
    }
  }

  return {
    async webLogin(req, res) {
      try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
          return res.status(400).json({
            success: false,
            message: "Validation failed",
            errors: errors.array(),
          });
        }

        const { usernameOrEmail, password, rememberMe } = req.body || {};
        const authResult = await authService.authenticateCredentials(usernameOrEmail, password);

        if (!authResult.authenticated) {
          return res.json({
            success: false,
            message: authResult.message,
            userData: authResult.userData,
          });
        }

        const user = authResult.user;
        const incomingGroupToken = req.cookies?.[groupCookieName];
        const groupCtx = await sessionAuthService.prepareWebGroupForLogin(
          incomingGroupToken,
          user.id
        );

        const created = await sessionAuthService.createSession({
          userId: user.id,
          authVersion: user.authVersion || 1,
          clientType: "web",
          rememberMe: Boolean(rememberMe),
          deviceGroupId: groupCtx.gid,
          userAgent: req.headers?.["user-agent"] || "",
        });

        try {
          await sessionAuthService.attachSessionToAccountGroup({
            groupDigest: groupCtx.groupDigest,
            gid: groupCtx.gid,
            userId: user.id,
            sessionId: created.sessionId,
            addedAt: created.issuedAt,
            absoluteExpiresAt: created.absoluteExpiresAt,
          });
        } catch (groupErr) {
          await sessionAuthService
            .revokeSession({
              sessionId: created.sessionId,
              userId: user.id,
              reason: "group_attach_failed",
            })
            .catch(() => null);
          throw groupErr;
        }

        const cookieMaxAgeSec = created.absoluteExpiresAt - created.issuedAt;
        setActiveSessionCookie(res, created.token, cookieMaxAgeSec, envObj);
        setAccountGroupCookie(res, groupCtx.rawGroupToken, MAX_SESSION_ABSOLUTE_SECONDS, envObj);

        const csrfToken = deriveSessionCsrfToken(created.sessionId, hmacSecret);

        presenceService
          .markOnline({
            userId: user.id,
            sessionId: created.sessionId,
            clientType: "web",
            deviceLabel: created.deviceLabel || "",
          })
          .catch(() => null);

        return res.json({
          success: true,
          message: "Login successful",
          user: authService.toPublicUser(user),
          csrfToken,
          groupCsrfToken: groupCtx.groupCsrfToken,
          session: toSafeSessionDto(created),
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return sendSafeError(res, error, {
          defaultStatus: error?.statusCode || 401,
          context: "SessionAuthController.login",
          fallbackMessage: "Authentication failed.",
        });
      }
    },

    async desktopLogin(req, res) {
      try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
          return res.status(400).json({
            success: false,
            message: "Validation failed",
            errors: errors.array(),
          });
        }

        const { usernameOrEmail, password, rememberMe } = req.body || {};
        const authResult = await authService.authenticateCredentials(usernameOrEmail, password);

        if (!authResult.authenticated) {
          return res.status(403).json({
            success: false,
            requiresEmailVerification: true,
            message: authResult.message,
            userData: authResult.userData,
          });
        }

        const user = authResult.user;
        const created = await sessionAuthService.createSession({
          userId: user.id,
          authVersion: user.authVersion || 1,
          clientType: "electron",
          rememberMe: Boolean(rememberMe),
          platform: req.headers?.["x-client-platform"] || "",
          userAgent: req.headers?.["user-agent"] || "",
        });

        presenceService
          .markOnline({
            userId: user.id,
            sessionId: created.sessionId,
            clientType: "electron",
            deviceLabel: created.deviceLabel || "",
          })
          .catch(() => null);

        return res.json({
          success: true,
          message: "Desktop login successful",
          user: authService.toPublicUser(user),
          sessionToken: created.token,
          session: toSafeSessionDto(created),
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return sendSafeError(res, error, {
          defaultStatus: 401,
          context: "SessionAuthController.login",
          fallbackMessage: "Authentication failed.",
        });
      }
    },

    async getCurrentSession(req, res) {
      let groupCsrfToken = null;
      if (req.auth.transport === "cookie") {
        const rawGroupToken = req.cookies?.[groupCookieName];
        if (rawGroupToken) {
          const resolvedGroup = await sessionAuthService
            .resolveAccountGroup(rawGroupToken)
            .catch(() => null);
          groupCsrfToken = resolvedGroup?.groupCsrfToken || null;
        }
      }

      return res.json({
        success: true,
        user: authService.toPublicUser(req.user),
        csrfToken: req.auth.csrfToken,
        groupCsrfToken,
        session: {
          ...toSafeSessionDto(req.auth),
          transport: req.auth.transport,
        },
      });
    },

    async logout(req, res) {
      try {
        await sessionAuthService.revokeSession({
          sessionId: req.auth.sessionId,
          userId: req.user.id,
          reason: "logout",
        });

        presenceService.markOffline(req.user.id).catch(() => null);

        if (req.auth.transport === "cookie") {
          clearActiveSessionCookie(res, envObj);
          const rawGroupToken = req.cookies?.[groupCookieName];
          if (rawGroupToken) {
            const removed = await sessionAuthService
              .removeUserFromGroupOnly(rawGroupToken, req.user.id)
              .catch(() => ({ empty: false }));
            if (removed?.empty) {
              clearAccountGroupCookie(res, envObj);
            }
          }
        }

        return res.json({
          success: true,
          message: "Logged out successfully",
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return res.status(500).json({
          success: false,
          message: "Failed to log out.",
        });
      }
    },

    async logoutAll(req, res) {
      try {
        const rawGroupToken =
          req.auth.transport === "cookie" ? req.cookies?.[groupCookieName] : null;
        const result = await sessionAuthService.logoutAll({
          userId: req.user.id,
          rawGroupToken,
          userRepo: userRepository,
          db: resolveDb(),
        });

        presenceService.markOffline(req.user.id).catch(() => null);

        if (req.auth.transport === "cookie") {
          clearActiveSessionCookie(res, envObj);
          if (result.groupEmpty) {
            clearAccountGroupCookie(res, envObj);
          }
        }

        return res.json({
          success: true,
          message: "Logged out from all devices successfully",
        });
      } catch {
        return res.status(500).json({
          success: false,
          message: "Failed to terminate all sessions.",
        });
      }
    },

    async changePassword(req, res) {
      try {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
          return res.status(400).json({
            success: false,
            message: "Validation failed",
            errors: errors.array(),
          });
        }

        const { currentPassword, newPassword } = req.body || {};
        const result = await sessionAuthService.changePassword({
          userId: req.user.id,
          currentPassword,
          newPassword,
          userRepo: userRepository,
          db: resolveDb(),
        });

        if (req.auth.transport === "cookie") {
          clearActiveSessionCookie(res, envObj);
          const rawGroupToken = req.cookies?.[groupCookieName];
          if (rawGroupToken) {
            const removed = await sessionAuthService
              .removeUserFromGroupOnly(rawGroupToken, req.user.id)
              .catch(() => ({ empty: false }));
            if (removed?.empty) {
              clearAccountGroupCookie(res, envObj);
            }
          }
        }

        return res.status(200).json({
          success: true,
          message: result.message,
          reauthRequired: true,
        });
      } catch (error) {
        return sendSafeError(res, error, {
          defaultStatus: error?.statusCode || 400,
          context: "SessionAuthController.changePassword",
          fallbackMessage: "Failed to update password.",
        });
      }
    },

    async listAccounts(req, res) {
      try {
        const rawGroupToken = req.cookies?.[groupCookieName];
        const currentUserId = await resolveOptionalCurrentUserId(req);
        const result = await sessionAuthService.listGroupAccounts(rawGroupToken, {
          currentUserId,
          userRepo: userRepository,
        });

        if (rawGroupToken && result.empty) {
          clearAccountGroupCookie(res, envObj);
        }

        return res.json({
          success: true,
          accounts: result.accounts,
          groupCsrfToken: result.groupCsrfToken,
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return res.status(500).json({
          success: false,
          message: "Failed to list linked accounts.",
        });
      }
    },

    async switchAccount(req, res) {
      try {
        const targetUserId = req.body?.targetUserId;
        const rawGroupToken = req.cookies?.[groupCookieName];
        const result = await sessionAuthService.switchGroupAccount({
          rawGroupToken,
          targetUserId,
          userRepo: userRepository,
        });

        if (!result.switched) {
          if (result.reason === "GROUP_MISSING") {
            clearAccountGroupCookie(res, envObj);
          }
          return res.status(result.statusCode || 401).json({
            success: false,
            code: result.reason,
            requireLogin: Boolean(result.requireLogin),
            message: "Unable to switch to the requested account. Please sign in again.",
          });
        }

        setActiveSessionCookie(res, result.token, result.cookieMaxAgeSec, envObj);
        setAccountGroupCookie(res, rawGroupToken, MAX_SESSION_ABSOLUTE_SECONDS, envObj);

        return res.json({
          success: true,
          message: "Switched account successfully",
          user: authService.toPublicUser(result.user),
          csrfToken: result.csrfToken,
          groupCsrfToken: result.groupCsrfToken,
          session: toSafeSessionDto(result),
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return res.status(500).json({
          success: false,
          message: "Failed to switch account.",
        });
      }
    },

    async unlinkAccount(req, res) {
      try {
        const targetUserId = normalizeUserId(req.params?.userId);
        if (!targetUserId) {
          return res.status(400).json({
            success: false,
            message: "Invalid user ID format.",
          });
        }

        const rawGroupToken = req.cookies?.[groupCookieName];
        const currentUserId = await resolveOptionalCurrentUserId(req);
        const result = await sessionAuthService.unlinkGroupAccount({
          rawGroupToken,
          targetUserId,
        });

        if (!result.removed) {
          return res.status(404).json({
            success: false,
            message: "Linked account not found.",
          });
        }

        if (currentUserId && currentUserId === targetUserId) {
          clearActiveSessionCookie(res, envObj);
        }
        if (result.empty) {
          clearAccountGroupCookie(res, envObj);
        }

        return res.json({
          success: true,
          message: "Account unlinked successfully",
          empty: result.empty,
          unlinkedActiveAccount: Boolean(currentUserId && currentUserId === targetUserId),
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return res.status(500).json({
          success: false,
          message: "Failed to unlink account.",
        });
      }
    },

    async listDevices(req, res) {
      try {
        const page = req.query?.page;
        const limit = req.query?.limit;
        const result = await sessionAuthService.listUserSessions(req.user.id, {
          page,
          limit,
          currentSessionId: req.auth.sessionId,
        });

        const devices = result.sessions.map((s) => ({
          id: s.id,
          clientType: s.clientType,
          deviceLabel: s.deviceLabel,
          rememberMe: s.rememberMe,
          createdAt: s.createdAt,
          lastActiveAt: s.lastActiveAt,
          expiresAt: s.expiresAt,
          isCurrent: Boolean(s.isCurrent),
        }));

        return res.json({
          success: true,
          devices,
          pagination: result.pagination,
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return res.status(500).json({
          success: false,
          message: "Failed to load active device sessions.",
        });
      }
    },

    async revokeDevice(req, res) {
      const cleanSessionId = normalizeSessionUuid(req.params?.sessionId);
      if (!cleanSessionId) {
        return res.status(400).json({
          success: false,
          message: "Invalid session ID format.",
        });
      }

      try {
        const result = await sessionAuthService.revokeSession({
          sessionId: cleanSessionId,
          userId: req.user.id,
          reason: "user_revoked_device",
        });

        if (!result.revoked && result.reason === "NOT_FOUND") {
          return res.status(404).json({
            success: false,
            message: "Device session not found.",
          });
        }

        if (cleanSessionId === req.auth.sessionId && req.auth.transport === "cookie") {
          clearActiveSessionCookie(res, envObj);
        }

        return res.json({
          success: true,
          message: "Device session revoked successfully",
          sessionId: cleanSessionId,
        });
      } catch (error) {
        if (error instanceof RedisUnavailableError || error?.statusCode === 503) {
          return res.status(503).json({
            success: false,
            code: "AUTH_UNAVAILABLE",
            message: "Authentication service temporarily unavailable.",
          });
        }
        return res.status(500).json({
          success: false,
          message: "Failed to revoke device session.",
        });
      }
    },
  };
}

export const sessionAuthController = createSessionAuthController();
export default sessionAuthController;
