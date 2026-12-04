import crypto from "crypto";
import env from "../../config/env.js";

export const SESSION_TOKEN_PREFIX = "sid_";
export const ACCOUNT_GROUP_TOKEN_PREFIX = "grp_";
export const SESSION_TOKEN_RANDOM_BYTES = 32;

const BASE64URL_32B_REGEX = /^[A-Za-z0-9_-]{43}$/;
export const SESSION_TOKEN_REGEX = /^sid_[A-Za-z0-9_-]{43}$/;
export const ACCOUNT_GROUP_TOKEN_REGEX = /^grp_[A-Za-z0-9_-]{43}$/;

function isCanonical32ByteBase64UrlPart(part) {
  if (typeof part !== "string" || !BASE64URL_32B_REGEX.test(part)) {
    return false;
  }
  const decoded = Buffer.from(part, "base64url");
  return decoded.length === SESSION_TOKEN_RANDOM_BYTES && decoded.toString("base64url") === part;
}

function assertSecretConfigured(secret) {
  if (!secret || typeof secret !== "string") {
    throw new Error("SESSION_HMAC_SECRET is not configured.");
  }
}

/**
 * Generates a 256-bit cryptographically random session credential (`sid_<43 base64url chars>`).
 * Never log or persist the returned value.
 *
 * @returns {string}
 */
export function generateSessionToken() {
  const randomPart = crypto.randomBytes(SESSION_TOKEN_RANDOM_BYTES).toString("base64url");
  return `${SESSION_TOKEN_PREFIX}${randomPart}`;
}

/**
 * Generates a 256-bit cryptographically random account-group credential (`grp_<43 base64url chars>`).
 * Never log or persist the returned value.
 *
 * @returns {string}
 */
export function generateAccountGroupToken() {
  const randomPart = crypto.randomBytes(SESSION_TOKEN_RANDOM_BYTES).toString("base64url");
  return `${ACCOUNT_GROUP_TOKEN_PREFIX}${randomPart}`;
}

/**
 * Validates wire format of an opaque session token before hitting Redis.
 *
 * @param {unknown} token
 * @returns {boolean}
 */
export function isValidSessionTokenFormat(token) {
  if (typeof token !== "string" || !SESSION_TOKEN_REGEX.test(token)) {
    return false;
  }
  return isCanonical32ByteBase64UrlPart(token.slice(SESSION_TOKEN_PREFIX.length));
}

/**
 * Validates wire format of an opaque account-group token before hitting Redis.
 *
 * @param {unknown} token
 * @returns {boolean}
 */
export function isValidAccountGroupTokenFormat(token) {
  if (typeof token !== "string" || !ACCOUNT_GROUP_TOKEN_REGEX.test(token)) {
    return false;
  }
  return isCanonical32ByteBase64UrlPart(token.slice(ACCOUNT_GROUP_TOKEN_PREFIX.length));
}

/**
 * Computes a domain-separated HMAC-SHA256 digest for a session credential.
 *
 * @param {string} token
 * @param {string} [secret]
 * @returns {string}
 */
export function hashSessionToken(token, secret = env.SESSION_HMAC_SECRET) {
  assertSecretConfigured(secret);
  if (!isValidSessionTokenFormat(token)) {
    throw new Error("Invalid session token format.");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`sid:${token}`)
    .digest("hex");
}

/**
 * Computes a domain-separated HMAC-SHA256 digest for an account-group credential.
 *
 * @param {string} token
 * @param {string} [secret]
 * @returns {string}
 */
export function hashAccountGroupToken(token, secret = env.SESSION_HMAC_SECRET) {
  assertSecretConfigured(secret);
  if (!isValidAccountGroupTokenFormat(token)) {
    throw new Error("Invalid account-group token format.");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`grp:${token}`)
    .digest("hex");
}

/**
 * Derives a deterministic, domain-separated CSRF token bound to a server session ID.
 *
 * @param {string} sessionId
 * @param {string} [secret]
 * @returns {string}
 */
export function deriveSessionCsrfToken(sessionId, secret = env.SESSION_HMAC_SECRET) {
  assertSecretConfigured(secret);
  const cleanId = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!cleanId) {
    throw new Error("sessionId is required to derive session CSRF token.");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`csrf:${cleanId}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Derives a deterministic, domain-separated CSRF token bound to a multi-account group ID.
 *
 * @param {string} groupId
 * @param {string} [secret]
 * @returns {string}
 */
export function deriveGroupCsrfToken(groupId, secret = env.SESSION_HMAC_SECRET) {
  assertSecretConfigured(secret);
  const cleanId = typeof groupId === "string" ? groupId.trim() : "";
  if (!cleanId) {
    throw new Error("groupId is required to derive group CSRF token.");
  }
  return crypto
    .createHmac("sha256", secret)
    .update(`grp_csrf:${cleanId}`)
    .digest("hex")
    .slice(0, 32);
}

/**
 * Compares two digest or CSRF strings in constant time.
 *
 * @param {string} expectedDigest
 * @param {string} candidateDigest
 * @returns {boolean}
 */
export function verifyDigestConstantTime(expectedDigest, candidateDigest) {
  if (
    typeof expectedDigest !== "string" ||
    typeof candidateDigest !== "string" ||
    expectedDigest.length === 0 ||
    candidateDigest.length === 0
  ) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedDigest, "utf-8");
  const candidateBuf = Buffer.from(candidateDigest, "utf-8");
  if (expectedBuf.length !== candidateBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

/**
 * Scrubs any `sid_...` or `grp_...` opaque tokens from strings before logging.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function redactSessionCredentials(value) {
  return String(value ?? "").replace(/\b(sid|grp)_[A-Za-z0-9_-]+\b/g, "$1_[REDACTED]");
}
