import env from "./env.js";

/**
 * Never duplicate raw duration literals across session store, repository, or service modules.
 */
export const SESSION_POLICIES = Object.freeze({
  standard: Object.freeze({
    idleTtlSeconds: 24 * 60 * 60, // 24 hours
    absoluteMaxSeconds: 24 * 60 * 60, // 24 hours
  }),
  rememberMe: Object.freeze({
    idleTtlSeconds: 14 * 24 * 60 * 60, // 14 days
    absoluteMaxSeconds: 30 * 24 * 60 * 60, // 30 days
  }),
});

export const MAX_SESSION_ABSOLUTE_SECONDS = SESSION_POLICIES.rememberMe.absoluteMaxSeconds;
export const USER_SESSION_SET_TTL_SECONDS = MAX_SESSION_ABSOLUTE_SECONDS + 60;
export const AUTH_SESSION_RETENTION_DAYS = 90;
export const DEFAULT_SESSION_PAGE_LIMIT = 20;
export const MAX_SESSION_PAGE_LIMIT = 50;
export const MAX_LINKED_ACCOUNTS = 5;

/**
 * Computes effective Redis TTL clamped strictly to remaining absolute session lifetime.
 *
 * @param {number} idleTtlSeconds
 * @param {number} absoluteExpiresAtSec
 * @param {number} nowSec
 * @returns {number}
 */
export function computeEffectiveTtlSeconds(idleTtlSeconds, absoluteExpiresAtSec, nowSec) {
  if (
    !Number.isFinite(idleTtlSeconds) ||
    !Number.isFinite(absoluteExpiresAtSec) ||
    !Number.isFinite(nowSec)
  ) {
    return 0;
  }
  const remainingAbsolute = Math.floor(absoluteExpiresAtSec - nowSec);
  if (remainingAbsolute <= 0) return 0;
  return Math.max(0, Math.min(Math.floor(idleTtlSeconds), remainingAbsolute));
}

/**
 * Resolves full lifetime parameters for a new session using centralized policy.
 *
 * @param {boolean} rememberMe
 * @param {number} [nowMs]
 * @param {number} [renewalIntervalSeconds]
 */
export function calculateSessionPolicy(
  rememberMe = false,
  nowMs = Date.now(),
  renewalIntervalSeconds = env.SESSION_RENEWAL_INTERVAL_SECONDS
) {
  const isRemember = Boolean(rememberMe);
  const tier = isRemember ? SESSION_POLICIES.rememberMe : SESSION_POLICIES.standard;
  const issuedAt = Math.floor(nowMs / 1000);
  const absoluteExpiresAt = issuedAt + tier.absoluteMaxSeconds;
  const initialTtlSeconds = computeEffectiveTtlSeconds(
    tier.idleTtlSeconds,
    absoluteExpiresAt,
    issuedAt
  );

  return {
    rememberMe: isRemember,
    idleTtlSeconds: tier.idleTtlSeconds,
    absoluteMaxSeconds: tier.absoluteMaxSeconds,
    issuedAt,
    absoluteExpiresAt,
    initialTtlSeconds,
    renewalIntervalSeconds:
      Number.isInteger(renewalIntervalSeconds) && renewalIntervalSeconds > 0
        ? renewalIntervalSeconds
        : env.SESSION_RENEWAL_INTERVAL_SECONDS,
  };
}
