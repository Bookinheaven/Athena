import env, { parseAllowedOrigins } from "../config/env.js";
import { getGroupCookieName } from "../config/sessionCookies.js";
import {
  deriveGroupCsrfToken,
  deriveSessionCsrfToken,
  verifyDigestConstantTime,
} from "../infrastructure/security/sessionCrypto.js";
import defaultSessionAuthService from "../services/sessionAuthService.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function normalizeOriginHeader(value) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/\/+$/, "");
}

function extractRequestOrigin(req) {
  const rawOrigin = req?.headers?.origin;
  if (typeof rawOrigin === "string" && rawOrigin.trim().length > 0) {
    return normalizeOriginHeader(rawOrigin);
  }

  const rawReferer = req?.headers?.referer;
  if (typeof rawReferer === "string" && rawReferer.trim().length > 0) {
    try {
      const parsed = new URL(rawReferer.trim());
      if (parsed.origin && parsed.origin !== "null") {
        return normalizeOriginHeader(parsed.origin);
      }
    } catch {
      return "";
    }
  }

  return "";
}

function validateMetadataAndOrigin(req, res, allowedOrigins) {
  const secFetchSite = String(req.headers?.["sec-fetch-site"] || "")
    .trim()
    .toLowerCase();
  if (secFetchSite === "cross-site") {
    res.status(403).json({
      success: false,
      code: "CSRF_CROSS_SITE_BLOCKED",
      message: "Cross-site state-changing request blocked.",
    });
    return false;
  }

  const requestOrigin = extractRequestOrigin(req);
  if (!requestOrigin || requestOrigin === "null" || !allowedOrigins.has(requestOrigin)) {
    res.status(403).json({
      success: false,
      code: "CSRF_ORIGIN_INVALID",
      message: "Invalid or missing request origin.",
    });
    return false;
  }

  return true;
}

function extractAndVerifyCsrfHeader(req, res, expectedTokens = []) {
  const headerToken = req.headers?.["x-csrf-token"];
  if (typeof headerToken !== "string" || !headerToken.trim()) {
    res.status(403).json({
      success: false,
      code: "CSRF_TOKEN_MISSING",
      message: "CSRF token is required.",
    });
    return false;
  }

  const trimmed = headerToken.trim();
  const matched = expectedTokens.some(
    (expected) => expected && verifyDigestConstantTime(expected, trimmed)
  );
  if (!matched) {
    res.status(403).json({
      success: false,
      code: "CSRF_TOKEN_INVALID",
      message: "Invalid CSRF token.",
    });
    return false;
  }

  return true;
}

/**
 * Creates CSRF protection middleware for cookie-authenticated unsafe methods.
 * Validates:
 * 1. Fetch Metadata (`Sec-Fetch-Site !== "cross-site"`)
 * 2. Strict `Origin` (or `Referer` origin fallback) against configured `ALLOWED_ORIGINS`
 * 3. Deterministic session-bound `X-CSRF-Token` header via constant-time comparison
 *
 * Bearer-authenticated requests bypass browser CSRF validation (they are not sent ambiently).
 *
 * @param {object} [deps]
 */
export function createCsrfMiddleware(deps = {}) {
  const envObj = deps.envObj || env;
  const hmacSecret = deps.hmacSecret || envObj.SESSION_HMAC_SECRET || env.SESSION_HMAC_SECRET;
  const allowedOrigins = new Set(parseAllowedOrigins(envObj));

  return function csrfProtection(req, res, next) {
    const method = String(req.method || "GET").toUpperCase();
    if (SAFE_METHODS.has(method)) {
      return next();
    }

    if (!req.auth) {
      return res.status(401).json({
        success: false,
        message: "Authentication required.",
      });
    }

    // Electron / native Bearer requests do not carry browser ambient cookie credentials
    if (req.auth.transport === "bearer") {
      return next();
    }

    if (!validateMetadataAndOrigin(req, res, allowedOrigins)) {
      return undefined;
    }

    const expectedToken = deriveSessionCsrfToken(req.auth.sessionId, hmacSecret);
    if (!extractAndVerifyCsrfHeader(req, res, [expectedToken])) {
      return undefined;
    }

    return next();
  };
}

/**
 * Creates CSRF protection middleware for multi-account group endpoints
 * (`/switch-account`, `/accounts/:userId/remove`) which may be invoked with
 * `__Host-app_ag` even after an active session logs out.
 */
export function createGroupCsrfMiddleware(deps = {}) {
  const envObj = deps.envObj || env;
  const hmacSecret = deps.hmacSecret || envObj.SESSION_HMAC_SECRET || env.SESSION_HMAC_SECRET;
  const sessionAuthService = deps.sessionAuthService || defaultSessionAuthService;
  const allowedOrigins = new Set(parseAllowedOrigins(envObj));

  return async function groupCsrfProtection(req, res, next) {
    const method = String(req.method || "GET").toUpperCase();
    if (SAFE_METHODS.has(method)) {
      return next();
    }

    if (!validateMetadataAndOrigin(req, res, allowedOrigins)) {
      return undefined;
    }

    const rawGroupToken = req.cookies?.[getGroupCookieName(envObj)];
    if (!rawGroupToken) {
      return res.status(401).json({
        success: false,
        code: "GROUP_MISSING",
        requireLogin: true,
        message: "No linked browser account group found.",
      });
    }

    const group = await sessionAuthService.resolveAccountGroup(rawGroupToken).catch(() => null);
    if (!group) {
      return res.status(401).json({
        success: false,
        code: "GROUP_MISSING",
        requireLogin: true,
        message: "Linked browser account group has expired.",
      });
    }

    const candidates = [deriveGroupCsrfToken(group.gid, hmacSecret)];
    if (req.auth?.sessionId) {
      candidates.push(deriveSessionCsrfToken(req.auth.sessionId, hmacSecret));
    }

    if (!extractAndVerifyCsrfHeader(req, res, candidates)) {
      return undefined;
    }

    req.accountGroup = group;
    return next();
  };
}

export const csrfProtection = createCsrfMiddleware();
export const groupCsrfProtection = createGroupCsrfMiddleware();

export function appCsrfProtection(req, res, next) {
  const mw = req.app?.locals?.csrfProtection || csrfProtection;
  return mw(req, res, next);
}

export function appGroupCsrfProtection(req, res, next) {
  const mw = req.app?.locals?.groupCsrfProtection || groupCsrfProtection;
  return mw(req, res, next);
}

export default appCsrfProtection;
