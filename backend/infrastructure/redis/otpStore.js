import crypto from "crypto";
import env from "../../config/env.js";
import { buildRedisKey, getRedisClient } from "./redisClient.js";

export const OTP_TTL_SECONDS = 10 * 60; // 10 minutes
export const OTP_COOLDOWN_SECONDS = 60; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;

const VALID_PURPOSES = new Set(["verify", "reset"]);

const CONSUME_OTP_LUA = `
local storedHash = redis.call('GET', KEYS[1])
if not storedHash then
  return 'MISSING'
end

local maxAttempts = tonumber(ARGV[2])
local currentAttempts = tonumber(redis.call('GET', KEYS[2]) or '0')
if currentAttempts >= maxAttempts then
  redis.call('DEL', KEYS[1])
  return 'MAX_ATTEMPTS'
end

if storedHash == ARGV[1] then
  redis.call('DEL', KEYS[1], KEYS[2])
  return 'OK'
end

local newAttempts = redis.call('INCR', KEYS[2])
local otpTtl = redis.call('TTL', KEYS[1])
local attemptTtl = (otpTtl and otpTtl > 0) and otpTtl or tonumber(ARGV[3])
if newAttempts == 1 or redis.call('TTL', KEYS[2]) < 0 then
  redis.call('EXPIRE', KEYS[2], attemptTtl)
end

if newAttempts >= maxAttempts then
  redis.call('DEL', KEYS[1])
  return 'MAX_ATTEMPTS'
end

return 'INVALID'
`;

export function normalizeOtpEmail(email) {
  return String(email || "").trim().toLowerCase();
}

export function hashEmailForKey(email) {
  return crypto
    .createHash("sha256")
    .update(normalizeOtpEmail(email))
    .digest("hex")
    .slice(0, 32);
}

export function computeOtpHmac({ purpose, email, otp, secret = env.OTP_HMAC_SECRET }) {
  if (!VALID_PURPOSES.has(purpose)) {
    throw new Error(`Invalid OTP purpose: ${purpose}`);
  }
  if (!secret) {
    throw new Error("OTP_HMAC_SECRET is not configured.");
  }
  const normalizedEmail = normalizeOtpEmail(email);
  return crypto
    .createHmac("sha256", secret)
    .update(`${purpose}:${normalizedEmail}:${String(otp).trim()}`)
    .digest("hex");
}

export function verifyOtpHmacConstantTime({ storedHash, purpose, email, otp, secret }) {
  if (!storedHash || !email || !otp) return false;
  const candidateHash = computeOtpHmac({ purpose, email, otp, secret });
  const storedBuf = Buffer.from(String(storedHash), "utf-8");
  const candidateBuf = Buffer.from(candidateHash, "utf-8");
  if (storedBuf.length !== candidateBuf.length) return false;
  return crypto.timingSafeEqual(storedBuf, candidateBuf);
}

export function buildOtpKeys({ purpose, email, keyPrefix = env.REDIS_KEY_PREFIX }) {
  if (!VALID_PURPOSES.has(purpose)) {
    throw new Error(`Invalid OTP purpose: ${purpose}`);
  }
  const emailDigest = hashEmailForKey(email);
  return {
    otpKey: buildRedisKey(["otp", purpose, emailDigest], keyPrefix),
    attemptsKey: buildRedisKey(["otp", "attempts", purpose, emailDigest], keyPrefix),
    cooldownKey: buildRedisKey(["otp", "cooldown", purpose, emailDigest], keyPrefix),
  };
}

export class OtpStore {
  constructor(deps = {}) {
    this.getClient = deps.getClient || getRedisClient;
    this.keyPrefix = deps.keyPrefix || env.REDIS_KEY_PREFIX;
    this.hmacSecret = deps.hmacSecret || env.OTP_HMAC_SECRET;
  }

  async acquireCooldown({ purpose, email, cooldownSeconds = OTP_COOLDOWN_SECONDS }) {
    if (cooldownSeconds <= 0) return;
    const client = this.getClient();
    const keys = buildOtpKeys({ purpose, email, keyPrefix: this.keyPrefix });
    const acquired = await client.set(keys.cooldownKey, "1", {
      ex: cooldownSeconds,
      nx: true,
    });
    if (!acquired) {
      const err = new Error("Please wait before requesting another verification code.");
      err.statusCode = 429;
      err.code = "OTP_COOLDOWN";
      throw err;
    }
  }

  async issueOtp({
    purpose,
    email,
    otp,
    ttlSeconds = OTP_TTL_SECONDS,
    cooldownSeconds = OTP_COOLDOWN_SECONDS,
    enforceCooldown = true,
  }) {
    const client = this.getClient();
    const keys = buildOtpKeys({ purpose, email, keyPrefix: this.keyPrefix });

    if (cooldownSeconds > 0) {
      if (enforceCooldown) {
        await this.acquireCooldown({ purpose, email, cooldownSeconds });
      } else {
        await client.set(keys.cooldownKey, "1", { ex: cooldownSeconds });
      }
    }

    const digest = computeOtpHmac({
      purpose,
      email,
      otp,
      secret: this.hmacSecret,
    });

    try {
      await client.set(keys.otpKey, digest, { ex: ttlSeconds });
      await client.del(keys.attemptsKey);
    } catch (err) {
      if (cooldownSeconds > 0 && enforceCooldown) {
        await client.del(keys.cooldownKey).catch(() => null);
      }
      throw err;
    }
    return keys;
  }

  async verifyAndConsumeOtp({
    purpose,
    email,
    otp,
    maxAttempts = OTP_MAX_ATTEMPTS,
    ttlSeconds = OTP_TTL_SECONDS,
  }) {
    const client = this.getClient();
    const keys = buildOtpKeys({ purpose, email, keyPrefix: this.keyPrefix });
    const candidateHash = computeOtpHmac({
      purpose,
      email,
      otp,
      secret: this.hmacSecret,
    });

    const outcome = await client.evalScript(
      CONSUME_OTP_LUA,
      [keys.otpKey, keys.attemptsKey],
      [candidateHash, String(maxAttempts), String(ttlSeconds)]
    );

    return String(outcome);
  }

  async revokeOtp({ purpose, email }) {
    const client = this.getClient();
    const keys = buildOtpKeys({ purpose, email, keyPrefix: this.keyPrefix });
    await client.del(keys.otpKey, keys.attemptsKey, keys.cooldownKey);
  }
}

export const otpStore = new OtpStore();
export default otpStore;
