import env from "../config/env.js";
import {
  clearActiveSessionCookie,
  getSessionCookieName,
} from "../config/sessionCookies.js";
import { RedisUnavailableError } from "../infrastructure/redis/redisClient.js";
import {
  deriveSessionCsrfToken,
  isValidSessionTokenFormat,
} from "../infrastructure/security/sessionCrypto.js";
import defaultUserRepository from "../repositories/userRepository.js";
import defaultSessionAuthService from "../services/sessionAuthService.js";
import { isValidTimezone } from "../utils/dateUtils.js";

const BROWSER_ORIGIN_HEADERS = [
  "origin",
  "referer",
  "cookie",
];

/**
 * Detects browser webpage initiators vs native desktop / CLI clients.
 * Electron Main `net.fetch` uses Chromium's network stack and may emit
 * `Sec-Fetch-Site: none`, `Sec-Fetch-Mode: cors`, and `Sec-Fetch-Dest: empty`
 * with `credentials: "omit"` and zero `Origin`/`Referer`/`Cookie`.
 * Real browser web pages cannot strip `Origin` on POST/CORS or forge `Sec-Fetch-Site: none`.
 */
export function hasForbiddenBrowserHeaders(headers = {}) {
  for (const headerName of BROWSER_ORIGIN_HEADERS) {
    const val = headers?.[headerName];
    if (val !== undefined && String(val).trim() !== "") {
      return true;
    }
  }

  const secFetchSite = String(headers?.["sec-fetch-site"] || "")
    .trim()
    .toLowerCase();
  if (secFetchSite && secFetchSite !== "none") {
    return true;
  }

  const secFetchDest = String(headers?.["sec-fetch-dest"] || "")
    .trim()
    .toLowerCase();
  if (secFetchDest && secFetchDest !== "empty") {
    return true;
  }

  const secFetchMode = String(headers?.["sec-fetch-mode"] || "")
    .trim()
    .toLowerCase();
  if (secFetchMode === "navigate" || secFetchMode === "same-origin") {
    return true;
  }
  if (secFetchMode === "no-cors") {
    return !(secFetchSite === "none" && secFetchDest === "empty");
  }
  return false;
}

function extractCredentialFromRequest(req, cookieName) {
  const hasAuthHeader = req.headers?.authorization !== undefined;

  // Strict credential precedence: never fall back to cookies if Authorization header is present
  if (hasAuthHeader) {
    const authHeader = String(req.headers.authorization || "");
    if (!authHeader.startsWith("Bearer ")) {
      return { malformed: true, transport: "bearer", expectedClientType: "electron" };
    }
    const token = authHeader.slice(7).trim();
    if (!token) {
      return { malformed: true, transport: "bearer", expectedClientType: "electron" };
    }
    return {
      malformed: false,
      rawToken: token,
      transport: "bearer",
      expectedClientType: "electron",
    };
  }

  const cookieToken = req.cookies?.[cookieName];
  if (!cookieToken || typeof cookieToken !== "string") {
    return { missing: true, transport: "cookie", expectedClientType: "web" };
  }

  return {
    malformed: false,
    rawToken: cookieToken.trim(),
    transport: "cookie",
    expectedClientType: "web",
  };
}

/**
 * Native desktop login transport guard.
 * Rejects browser-origin requests (browsers cannot strip Forbidden Header Names `Origin`,
 * `Referer`, `Cookie`, `Sec-Fetch-*`).
 *
 * Security note: This enforces native non-browser HTTP transport separation; it is NOT
 * cryptographic binary attestation of an official Electron executable.
 */
export function requireDesktopNonBrowserLogin(req, res, next) {
  if (hasForbiddenBrowserHeaders(req.headers)) {
    return res.status(403).json({
      success: false,
      code: "DESKTOP_BROWSER_ORIGIN_FORBIDDEN",
      message: "Desktop login endpoint does not accept browser-origin requests.",
    });
  }
  return next();
}

export function createSessionAuthMiddleware(deps = {}) {
  const sessionAuthService = deps.sessionAuthService || defaultSessionAuthService;
  const userRepository = deps.userRepository || defaultUserRepository;
  const envObj = deps.envObj || env;
  const hmacSecret = deps.hmacSecret || envObj.SESSION_HMAC_SECRET || env.SESSION_HMAC_SECRET;
  const cookieName = getSessionCookieName(envObj);

  async function resolveSession(req, res) {
    const extracted = extractCredentialFromRequest(req, cookieName);

    if (extracted.missing) {
      res.status(401).json({
        success: false,
        message: "Access denied. Authentication required.",
      });
      return false;
    }

    if (extracted.malformed || !isValidSessionTokenFormat(extracted.rawToken)) {
      res.status(401).json({
        success: false,
        message: "Invalid authentication credential.",
      });
      return false;
    }

    let resolved;
    try {
      resolved = await sessionAuthService.resolveCredential(extracted.rawToken);
    } catch (err) {
      if (err instanceof RedisUnavailableError || err?.statusCode === 503) {
        res.status(503).json({
          success: false,
          code: "AUTH_UNAVAILABLE",
          message: "Authentication service temporarily unavailable.",
        });
        return false;
      }
      res.status(503).json({
        success: false,
        code: "AUTH_UNAVAILABLE",
        message: "Authentication service temporarily unavailable.",
      });
      return false;
    }

    if (!resolved?.valid) {
      if (extracted.transport === "cookie") {
        clearActiveSessionCookie(res, envObj);
      }
      res.status(401).json({
        success: false,
        code: resolved?.reason === "EXPIRED" ? "SESSION_EXPIRED" : "INVALID_SESSION",
        message: "Invalid or expired session.",
      });
      return false;
    }

    // Strict transport binding: web sessions require cookies; electron sessions require Bearer
    if (resolved.session.ct !== extracted.expectedClientType) {
      res.status(401).json({
        success: false,
        code: "INVALID_CREDENTIAL_TRANSPORT",
        message: "Invalid credential transport.",
      });
      return false;
    }

    let user;
    try {
      user = await userRepository.findById(resolved.session.uid);
    } catch {
      res.status(503).json({
        success: false,
        code: "AUTH_UNAVAILABLE",
        message: "Authentication service temporarily unavailable.",
      });
      return false;
    }

    if (!user || !user.isActive) {
      await sessionAuthService
        .revokeByToken(extracted.rawToken, "inactive_user")
        .catch(() => null);
      if (extracted.transport === "cookie") {
        clearActiveSessionCookie(res, envObj);
      }
      res.status(401).json({
        success: false,
        code: "INVALID_SESSION",
        message: "Invalid session or inactive user.",
      });
      return false;
    }

    if (resolved.session.av !== user.authVersion) {
      await sessionAuthService
        .revokeByToken(extracted.rawToken, "auth_version_mismatch")
        .catch(() => null);
      if (extracted.transport === "cookie") {
        clearActiveSessionCookie(res, envObj);
      }
      res.status(401).json({
        success: false,
        code: "SESSION_REVOKED",
        message: "Session has been invalidated. Please sign in again.",
      });
      return false;
    }

    const expectedAccountHeader = req.headers?.["x-account-id"];
    if (typeof expectedAccountHeader === "string" && expectedAccountHeader.trim() !== "") {
      if (expectedAccountHeader.trim() !== user.id) {
        res.status(409).json({
          success: false,
          code: "ACCOUNT_CONTEXT_MISMATCH",
          message: "Active workspace account changed.",
        });
        return false;
      }
    }

    // Throttled sliding renewal; Redis unavailability fails closed cleanly
    try {
      const renewal = await sessionAuthService.renewSessionIfNeeded({ resolved });
      if (
        renewal &&
        !renewal.renewed &&
        (renewal.reason === "MISSING" ||
          renewal.reason === "CONFLICT" ||
          renewal.reason === "EXPIRED")
      ) {
        if (extracted.transport === "cookie") {
          clearActiveSessionCookie(res, envObj);
        }
        res.status(401).json({
          success: false,
          code: "SESSION_EXPIRED",
          message: "Invalid or expired session.",
        });
        return false;
      }
    } catch (err) {
      if (err instanceof RedisUnavailableError || err?.statusCode === 503) {
        res.status(503).json({
          success: false,
          code: "AUTH_UNAVAILABLE",
          message: "Authentication service temporarily unavailable.",
        });
        return false;
      }
      res.status(503).json({
        success: false,
        code: "AUTH_UNAVAILABLE",
        message: "Authentication service temporarily unavailable.",
      });
      return false;
    }

    const effectiveRole = user.accountType || user.type || "user";
    req.user = user;
    req.auth = {
      sessionId: resolved.session.sid,
      userId: user.id,
      role: effectiveRole,
      transport: extracted.transport,
      clientType: resolved.session.ct,
      rememberMe: resolved.session.rm,
      absoluteExpiresAt: resolved.session.abs,
      csrfToken:
        extracted.transport === "cookie"
          ? deriveSessionCsrfToken(resolved.session.sid, hmacSecret)
          : null,
      rawToken: extracted.rawToken,
    };

    // Unify req.timezone resolution across user and admin routes
    const headerTz = req.headers?.["x-timezone"];
    const validHeaderTz = headerTz && isValidTimezone(headerTz) ? headerTz.trim() : null;
    if (!user.settings?.timezone) {
      const detectedTz = validHeaderTz || "UTC";
      user.settings = user.settings || {};
      user.settings.timezone = detectedTz;
      userRepository.updateTimezone(user.id, detectedTz).catch(() => null);
      req.timezone = detectedTz;
    } else {
      req.timezone = user.settings.timezone;
    }

    return true;
  }

  async function requireSessionAuth(req, res, next) {
    const ok = await resolveSession(req, res);
    if (ok) {
      return next();
    }
    return undefined;
  }

  function requireSessionRole(...allowedRoles) {
    return async function roleGuard(req, res, next) {
      if (!req.user || !req.auth) {
        const ok = await resolveSession(req, res);
        if (!ok) return undefined;
      }
      const role = req.user.accountType || req.user.type || "user";
      if (!allowedRoles.includes(role)) {
        return res.status(403).json({
          success: false,
          message: "User is not authorized. Insufficient permissions.",
        });
      }
      return next();
    };
  }

  const sessionAdminAuth = requireSessionRole("admin");

  return {
    resolveSession,
    sessionAuth: requireSessionAuth,
    requireSessionAuth,
    requireSessionRole,
    sessionAdminAuth,
    requireDesktopNonBrowserLogin,
  };
}

const defaultMiddlewares = createSessionAuthMiddleware();

export const resolveSession = defaultMiddlewares.resolveSession;
export const sessionAuth = defaultMiddlewares.sessionAuth;
export const requireSessionAuth = defaultMiddlewares.requireSessionAuth;
export const requireSessionRole = defaultMiddlewares.requireSessionRole;
export const sessionAdminAuth = defaultMiddlewares.sessionAdminAuth;

/**
 * App-scoped opaque session middleware delegating to `req.app.locals.sessionAuth`
 * when present so multi-instance apps/tests stay completely isolated.
 */
export function appSessionAuth(req, res, next) {
  const mw = req.app?.locals?.sessionAuth?.sessionAuth || sessionAuth;
  return mw(req, res, next);
}

/**
 * App-scoped role guard delegating to `req.app.locals.sessionAuth.requireSessionRole`.
 *
 * @param {...string} allowedRoles
 */
export function appRequireRole(...allowedRoles) {
  return function roleMiddleware(req, res, next) {
    const factory = req.app?.locals?.sessionAuth?.requireSessionRole || requireSessionRole;
    return factory(...allowedRoles)(req, res, next);
  };
}

export const appAdminAuth = appRequireRole("admin");

export default appSessionAuth;
