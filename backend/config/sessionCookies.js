import env from "./env.js";

export const PROD_SESSION_COOKIE_NAME = "__Host-app_sid";
export const DEV_SESSION_COOKIE_NAME = "app_sid";
export const PROD_GROUP_COOKIE_NAME = "__Host-app_ag";
export const DEV_GROUP_COOKIE_NAME = "app_ag";

export function getSessionCookieName(envObj = env) {
  return envObj.NODE_ENV === "production"
    ? PROD_SESSION_COOKIE_NAME
    : DEV_SESSION_COOKIE_NAME;
}

export function getGroupCookieName(envObj = env) {
  return envObj.NODE_ENV === "production"
    ? PROD_GROUP_COOKIE_NAME
    : DEV_GROUP_COOKIE_NAME;
}

/**
 * Shared cookie attributes used identically for creation and clearing.
 * Note: omits Domain intentionally so `__Host-` host-only semantics hold in production.
 *
 * @param {object} [envObj]
 */
export function getSessionCookieAttributes(envObj = env) {
  const isProd = envObj?.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
  };
}

export function setActiveSessionCookie(res, rawToken, maxAgeSeconds, envObj = env) {
  const name = getSessionCookieName(envObj);
  const attrs = getSessionCookieAttributes(envObj);
  const maxAgeMs = Math.max(0, Math.floor(Number(maxAgeSeconds) || 0) * 1000);
  res.cookie(name, rawToken, {
    ...attrs,
    maxAge: maxAgeMs,
  });
}

export function clearActiveSessionCookie(res, envObj = env) {
  const name = getSessionCookieName(envObj);
  const attrs = getSessionCookieAttributes(envObj);
  res.clearCookie(name, attrs);
}

export function setAccountGroupCookie(res, rawGroupToken, maxAgeSeconds, envObj = env) {
  const name = getGroupCookieName(envObj);
  const attrs = getSessionCookieAttributes(envObj);
  const maxAgeMs = Math.max(0, Math.floor(Number(maxAgeSeconds) || 0) * 1000);
  res.cookie(name, rawGroupToken, {
    ...attrs,
    maxAge: maxAgeMs,
  });
}

export function clearAccountGroupCookie(res, envObj = env) {
  const name = getGroupCookieName(envObj);
  const attrs = getSessionCookieAttributes(envObj);
  res.clearCookie(name, attrs);
}
