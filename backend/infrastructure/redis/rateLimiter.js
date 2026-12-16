import crypto from "crypto";
import { Ratelimit } from "@upstash/ratelimit";
import env from "../../config/env.js";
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

  return async function rateLimitMiddleware(req, res, next) {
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
  };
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
  };
}
