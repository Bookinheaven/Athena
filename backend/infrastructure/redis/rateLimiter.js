import crypto from "crypto";
import { Ratelimit } from "@upstash/ratelimit";
import env from "../../config/env.js";
import {
  AI_CONCURRENCY_CLEANUP_GRACE_MS,
  AI_DEFAULT_MAX_CONCURRENT,
  AI_DEFAULT_RATE_LIMIT_MAX,
  AI_DEFAULT_RATE_LIMIT_WINDOW,
  AI_MAX_TIMEOUT_MS,
} from "../../config/aiConfig.js";
import {
  buildRedisKey,
  getRedisClient,
  RedisUnavailableError,
  sanitizeRedisErrorMessage,
} from "./redisClient.js";

const SLIDING_WINDOW_LUA = `
local curKey = KEYS[1]
local prevKey = KEYS[2]
local maxReq = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local elapsedInCur = tonumber(ARGV[3])

local curCount = tonumber(redis.call('GET', curKey) or '0')
local prevCount = tonumber(redis.call('GET', prevKey) or '0')
local weight = (windowMs - elapsedInCur) / windowMs
if weight < 0 then weight = 0 end
local weighted = math.floor(prevCount * weight) + curCount

if weighted >= maxReq then
  return { '0', '0', tostring(math.max(1, windowMs - elapsedInCur)) }
end

local nextCount = redis.call('INCR', curKey)
if nextCount == 1 or redis.call('PTTL', curKey) < 0 then
  redis.call('PEXPIRE', curKey, windowMs * 2)
end

local remaining = maxReq - (math.floor(prevCount * weight) + nextCount)
if remaining < 0 then remaining = 0 end
return { '1', tostring(remaining), tostring(math.max(1, windowMs - elapsedInCur)) }
`;

export function parseWindowMs(windowSpec) {
  if (typeof windowSpec === "number") return windowSpec;
  const match = /^(\d+)\s*(ms|s|m|h|d)$/i.exec(String(windowSpec).trim());
  if (!match) {
    throw new Error(`Invalid rate limit window: ${windowSpec}`);
  }
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers = {
    ms: 1,
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * multipliers[unit];
}

export function getTrustedClientIp(req) {
  // Relies on Express `trust proxy = 1` configured in app.js; never parses raw X-Forwarded-For manually.
  const raw = req?.ip || req?.socket?.remoteAddress || "unknown";
  return String(raw).replace(/^::ffff:/, "").trim() || "unknown";
}

export function hashIdentifierPart(value) {
  return crypto
    .createHash("sha256")
    .update(String(value || "").trim().toLowerCase())
    .digest("hex")
    .slice(0, 24);
}

export const limitIdentifiers = {
  byIp(req) {
    return `ip:${getTrustedClientIp(req)}`;
  },

  byIpAndEmail(req) {
    const ip = getTrustedClientIp(req);
    const rawIdentity = req?.body?.email || req?.body?.usernameOrEmail || "";
    const normalized = String(rawIdentity).trim().toLowerCase();
    const identityHash = normalized ? hashIdentifierPart(normalized) : "none";
    return `ip:${ip}:id:${identityHash}`;
  },

  byUserOrIp(req) {
    if (req?.user?.id) {
      return `user:${req.user.id}`;
    }
    return `ip:${getTrustedClientIp(req)}`;
  },
};

export function createDistributedRateLimiter({
  name,
  max,
  window,
  algorithm = "slidingWindow",
  keyGenerator = limitIdentifiers.byIp,
  message = "Too many requests. Please try again later.",
  failOpen = false,
  enableInTest = false,
  getClient = getRedisClient,
  envObj = env,
  keyPrefix = env.REDIS_KEY_PREFIX,
  nowFn = Date.now,
}) {
  const windowMs = parseWindowMs(window);
  const windowStr = typeof window === "string" ? window : `${Math.ceil(windowMs / 1000)} s`;
  const prefix = buildRedisKey(["rl", name], keyPrefix);

  let upstashLimiter = null;

  function getUpstashLimiter(adapter) {
    if (!upstashLimiter) {
      const limiterAlg =
        algorithm === "fixedWindow"
          ? Ratelimit.fixedWindow(max, windowStr)
          : Ratelimit.slidingWindow(max, windowStr);

      upstashLimiter = new Ratelimit({
        redis: adapter.ratelimitClient,
        limiter: limiterAlg,
        analytics: false, // Disabled to conserve Upstash free-tier commands
        prefix,
      });
    }
    return upstashLimiter;
  }

  async function evaluateLimit(identifier) {
    const adapter = getClient();

    if (adapter.provider === "upstash" && adapter.ratelimitClient) {
      const limiter = getUpstashLimiter(adapter);
      try {
        return await limiter.limit(identifier);
      } catch (err) {
        console.error(`[RateLimit:${name}] Upstash failure:`, sanitizeRedisErrorMessage(err));
        throw new RedisUnavailableError();
      }
    }

    const nowMs = nowFn();
    const curBucket = Math.floor(nowMs / windowMs);
    const elapsedInCur = nowMs - curBucket * windowMs;
    const curKey = `${prefix}:${identifier}:${curBucket}`;
    const prevKey = `${prefix}:${identifier}:${curBucket - 1}`;

    const rawResult = await adapter.evalScript(
      SLIDING_WINDOW_LUA,
      [curKey, prevKey],
      [String(max), String(windowMs), String(elapsedInCur)]
    );

    const [allowedStr, remainingStr, resetInMsStr] = Array.isArray(rawResult)
      ? rawResult
      : ["1", String(max), String(windowMs)];

    return {
      success: String(allowedStr) === "1",
      limit: max,
      remaining: Number(remainingStr) || 0,
      reset: nowMs + (Number(resetInMsStr) || windowMs),
    };
  }

  async function rateLimitMiddleware(req, res, next) {
    if (envObj.NODE_ENV === "test" && !enableInTest) {
      return next();
    }

    const identifier = keyGenerator(req);

    try {
      const result = await evaluateLimit(identifier);

      res.setHeader("RateLimit-Limit", String(result.limit));
      res.setHeader("RateLimit-Remaining", String(Math.max(0, result.remaining)));
      res.setHeader("RateLimit-Reset", String(Math.ceil(result.reset / 1000)));

      if (!result.success) {
        const retryAfterSec = Math.max(1, Math.ceil((result.reset - nowFn()) / 1000));
        res.setHeader("Retry-After", String(retryAfterSec));
        return res.status(429).json({
          success: false,
          message,
        });
      }

      return next();
    } catch (err) {
      console.error(
        `[RateLimit:${name}] Backend unavailable (${failOpen ? "fail-open" : "fail-closed"}):`,
        sanitizeRedisErrorMessage(err)
      );

      if (failOpen) {
        return next();
      }

      return res.status(503).json({
        success: false,
        message: "Service temporarily unavailable. Please try again shortly.",
      });
    }
  }

  /**
   * Direct programmatic rate-limit consumption reusing the exact same Redis / Upstash
   * evaluation path as the Express middleware (prevents double-counting when services
   * enforce limits directly).
   */
  rateLimitMiddleware.consume = async function consume(identifier) {
    if (envObj.NODE_ENV === "test" && !enableInTest) {
      return {
        success: true,
        limit: max,
        remaining: max,
        reset: nowFn() + windowMs,
        retryAfterSec: 0,
      };
    }

    const cleanId = String(identifier || "").trim();
    if (!cleanId) {
      throw new Error(`Rate limiter '${name}' requires a non-empty identifier.`);
    }

    const result = await evaluateLimit(cleanId);
    const retryAfterSec = result.success
      ? 0
      : Math.max(1, Math.ceil((result.reset - nowFn()) / 1000));

    return {
      success: Boolean(result.success),
      limit: result.limit,
      remaining: Math.max(0, result.remaining),
      reset: result.reset,
      retryAfterSec,
    };
  };

  rateLimitMiddleware.limitName = name;
  rateLimitMiddleware.max = max;
  rateLimitMiddleware.windowMs = windowMs;

  return rateLimitMiddleware;
}

export function createAppLimiters(options = {}) {
  const shared = {
    enableInTest: options.enableInTest ?? false,
    getClient: options.getClient || getRedisClient,
    envObj: options.envObj || env,
    keyPrefix: options.keyPrefix || env.REDIS_KEY_PREFIX,
  };
  const isDev = (shared.envObj?.NODE_ENV || "").toLowerCase() === "development";

  return {
    // Baseline /api/auth limiter (fail-closed)
    authLimiter: createDistributedRateLimiter({
      ...shared,
      name: "auth",
      max: 100,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIp,
      message: "Too many auth attempts. Try again later.",
      failOpen: false,
    }),

    // Dedicated sensitive auth endpoint limiters (fail-closed)
    loginLimiter: createDistributedRateLimiter({
      ...shared,
      name: "auth_login",
      max: 15,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIpAndEmail,
      message: "Too many login attempts. Please wait a few minutes and try again.",
      failOpen: false,
    }),

    registerLimiter: createDistributedRateLimiter({
      ...shared,
      name: "auth_register",
      max: 5,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIp,
      message: "Too many registration attempts. Try again later.",
      failOpen: false,
    }),

    verifyEmailLimiter: createDistributedRateLimiter({
      ...shared,
      name: "auth_verify",
      max: 10,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIpAndEmail,
      message: "Too many verification attempts. Try again later.",
      failOpen: false,
    }),

    otpResendLimiter: createDistributedRateLimiter({
      ...shared,
      name: "auth_resend",
      max: 5,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIpAndEmail,
      message: "Too many code resend requests. Try again later.",
      failOpen: false,
    }),

    passwordResetRequestLimiter: createDistributedRateLimiter({
      ...shared,
      name: "auth_pw_reset_req",
      max: 5,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIpAndEmail,
      message: "Too many password reset requests. Try again later.",
      failOpen: false,
    }),

    passwordResetVerifyLimiter: createDistributedRateLimiter({
      ...shared,
      name: "auth_pw_reset_verify",
      max: 10,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIpAndEmail,
      message: "Too many password reset attempts. Try again later.",
      failOpen: false,
    }),

    // Expensive admin operations (fail-closed)
    adminExpensiveLimiter: createDistributedRateLimiter({
      ...shared,
      name: "admin_heavy",
      max: 30,
      window: "15 m",
      keyGenerator: limitIdentifiers.byUserOrIp,
      message: "Too many administrative operations. Slow down and try again.",
      failOpen: false,
    }),

    // Ordinary authenticated API routes (fail-open for resilience; opaque session auth still enforced)
    apiLimiter: createDistributedRateLimiter({
      ...shared,
      name: "api",
      max: isDev ? 5000 : 1000,
      window: "15 m",
      keyGenerator: limitIdentifiers.byUserOrIp,
      message: "Too many requests. Please slow down.",
      failOpen: true,
    }),

    // Lightweight interactive session checkpoints/updates (fixedWindow = 1 Upstash cmd/req; fail-open)
    heavyLimiter: createDistributedRateLimiter({
      ...shared,
      name: "heavy",
      max: 1000,
      window: "15 m",
      algorithm: "fixedWindow",
      keyGenerator: limitIdentifiers.byUserOrIp,
      message: "Too many session updates.",
      failOpen: true,
    }),

    // Expensive transactional or N+1 paginated session operations (fail-closed)
    sessionExpensiveLimiter: createDistributedRateLimiter({
      ...shared,
      name: "session_expensive",
      max: 60,
      window: "15 m",
      keyGenerator: limitIdentifiers.byUserOrIp,
      message: "Too many session history or creation requests. Please slow down.",
      failOpen: false,
    }),

    // Unbounded full-history N+1 hydration & analytics endpoints (fail-closed)
    sessionHeavyReadLimiter: createDistributedRateLimiter({
      ...shared,
      name: "session_heavy_read",
      max: 20,
      window: "15 m",
      keyGenerator: limitIdentifiers.byUserOrIp,
      message: "Too many full-history or insights requests. Please try again shortly.",
      failOpen: false,
    }),

    // AI request limiter: 15 req / 15m per authenticated user, sliding window, fail-closed (503 on Redis outage)
    aiLimiter: createDistributedRateLimiter({
      ...shared,
      name: "ai",
      max: AI_DEFAULT_RATE_LIMIT_MAX,
      window: AI_DEFAULT_RATE_LIMIT_WINDOW,
      algorithm: "slidingWindow",
      keyGenerator: limitIdentifiers.byUserOrIp,
      message: "Too many AI requests. Please wait a few minutes and try again.",
      failOpen: false,
    }),
  };
}

// Atomic Redis Sorted-Set lease scripts:
// - member = unique lease token (random hex)
// - score  = expiresAtMs
// Expired/lost leases are purged atomically before checking capacity, and release/renew
// strictly match the exact lease token so concurrency counts never drift or go negative.
const CONCURRENCY_ACQUIRE_LUA = `
local key = KEYS[1]
local nowMs = tonumber(ARGV[1])
local expiresAtMs = tonumber(ARGV[2])
local maxConcurrent = tonumber(ARGV[3])
local token = ARGV[4]
local keyTtlMs = tonumber(ARGV[5])

redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs)
local active = redis.call('ZCARD', key)
if active >= maxConcurrent then
  return { '0', tostring(active), '0' }
end

redis.call('ZADD', key, expiresAtMs, token)
redis.call('PEXPIRE', key, keyTtlMs)
return { '1', tostring(active + 1), tostring(expiresAtMs) }
`;

const CONCURRENCY_RELEASE_LUA = `
local key = KEYS[1]
local token = ARGV[1]
local nowMs = tonumber(ARGV[2])

local removed = redis.call('ZREM', key, token)
redis.call('ZREMRANGEBYSCORE', key, '-inf', nowMs)
local remaining = redis.call('ZCARD', key)
if remaining == 0 then
  redis.call('DEL', key)
end
return { tostring(removed), tostring(remaining) }
`;

const CONCURRENCY_RENEW_LUA = `
local key = KEYS[1]
local token = ARGV[1]
local nowMs = tonumber(ARGV[2])
local newExpiresAtMs = tonumber(ARGV[3])
local keyTtlMs = tonumber(ARGV[4])

local score = redis.call('ZSCORE', key, token)
if not score or tonumber(score) <= nowMs then
  if score then
    redis.call('ZREM', key, token)
  end
  return '0'
end

redis.call('ZADD', key, newExpiresAtMs, token)
redis.call('PEXPIRE', key, keyTtlMs)
return '1'
`;

export const DEFAULT_CONCURRENCY_LEASE_MS =
  AI_MAX_TIMEOUT_MS + AI_CONCURRENCY_CLEANUP_GRACE_MS;

/**
 * Distributed per-identifier concurrency guard backed by Redis Sorted-Set leases.
 * Reuses the existing Redis adapter (`evalScript`) so both node-redis and Upstash work identically.
 *
 * Lease duration defaults to `AI_MAX_TIMEOUT_MS + AI_CONCURRENCY_CLEANUP_GRACE_MS` (75,000ms),
 * strictly longer than the maximum allowed AI request timeout plus cleanup grace.
 * Always fails closed (throws `RedisUnavailableError`) when Redis is unavailable.
 */
export function createConcurrencyGuard({
  name = "ai",
  maxConcurrent = AI_DEFAULT_MAX_CONCURRENT,
  leaseMs = DEFAULT_CONCURRENCY_LEASE_MS,
  cleanupGraceMs = AI_CONCURRENCY_CLEANUP_GRACE_MS,
  keyPrefix = env.REDIS_KEY_PREFIX,
  getClient = getRedisClient,
  nowFn = Date.now,
} = {}) {
  const safeMaxConcurrent =
    Number.isInteger(maxConcurrent) && maxConcurrent > 0
      ? maxConcurrent
      : AI_DEFAULT_MAX_CONCURRENT;
  const safeLeaseMs =
    Number.isInteger(leaseMs) && leaseMs > 0
      ? leaseMs
      : AI_MAX_TIMEOUT_MS + cleanupGraceMs;
  const keyExtraTtlMs = 5000;
  const prefix = buildRedisKey(["concurrency", name], keyPrefix);

  function buildKey(identifier) {
    const clean = String(identifier || "").trim();
    if (!clean) {
      throw new Error("Concurrency guard requires a non-empty identifier.");
    }
    return `${prefix}:${clean}`;
  }

  async function acquire(identifier, overrideLeaseMs) {
    const key = buildKey(identifier);
    const effectiveLeaseMs =
      Number.isInteger(overrideLeaseMs) && overrideLeaseMs > 0
        ? overrideLeaseMs
        : safeLeaseMs;
    const token = crypto.randomBytes(16).toString("hex");
    const nowMs = nowFn();
    const expiresAtMs = nowMs + effectiveLeaseMs;
    const keyTtlMs = effectiveLeaseMs + keyExtraTtlMs;

    let rawResult;
    try {
      const adapter = getClient();
      rawResult = await adapter.evalScript(
        CONCURRENCY_ACQUIRE_LUA,
        [key],
        [
          String(nowMs),
          String(expiresAtMs),
          String(safeMaxConcurrent),
          token,
          String(keyTtlMs),
        ]
      );
    } catch (err) {
      console.error(
        `[ConcurrencyGuard:${name}] Backend unavailable (fail-closed):`,
        sanitizeRedisErrorMessage(err)
      );
      throw new RedisUnavailableError();
    }

    const [acquiredStr, activeStr, expiresStr] = Array.isArray(rawResult)
      ? rawResult
      : ["0", "0", "0"];
    const acquired = String(acquiredStr) === "1";

    if (!acquired) {
      return {
        acquired: false,
        active: Number(activeStr) || safeMaxConcurrent,
        maxConcurrent: safeMaxConcurrent,
        expiresAt: null,
        token: null,
        async release() {
          return { released: false, remaining: Number(activeStr) || 0 };
        },
        async renew() {
          return false;
        },
      };
    }

    let releasedOnce = false;

    async function release() {
      if (releasedOnce) {
        return { released: false, remaining: 0 };
      }
      releasedOnce = true;

      try {
        const adapter = getClient();
        const res = await adapter.evalScript(
          CONCURRENCY_RELEASE_LUA,
          [key],
          [token, String(nowFn())]
        );
        const [removedStr, remainingStr] = Array.isArray(res) ? res : ["0", "0"];
        return {
          released: String(removedStr) === "1",
          remaining: Number(remainingStr) || 0,
        };
      } catch (err) {
        console.error(
          `[ConcurrencyGuard:${name}] Release failed (lease will expire safely):`,
          sanitizeRedisErrorMessage(err)
        );
        return { released: false, remaining: null };
      }
    }

    async function renew(extraLeaseMs = effectiveLeaseMs) {
      if (releasedOnce) return false;
      const renewDuration =
        Number.isInteger(extraLeaseMs) && extraLeaseMs > 0
          ? extraLeaseMs
          : effectiveLeaseMs;
      const renewNow = nowFn();
      const newExpiresAt = renewNow + renewDuration;
      const renewKeyTtl = renewDuration + keyExtraTtlMs;

      try {
        const adapter = getClient();
        const res = await adapter.evalScript(
          CONCURRENCY_RENEW_LUA,
          [key],
          [token, String(renewNow), String(newExpiresAt), String(renewKeyTtl)]
        );
        return String(res) === "1";
      } catch (err) {
        console.error(
          `[ConcurrencyGuard:${name}] Renew failed:`,
          sanitizeRedisErrorMessage(err)
        );
        return false;
      }
    }

    return {
      acquired: true,
      active: Number(activeStr) || 1,
      maxConcurrent: safeMaxConcurrent,
      expiresAt: Number(expiresStr) || expiresAtMs,
      token,
      release,
      renew,
    };
  }

  return Object.freeze({
    name,
    maxConcurrent: safeMaxConcurrent,
    leaseMs: safeLeaseMs,
    acquire,
  });
}
