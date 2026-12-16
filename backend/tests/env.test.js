import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";

process.env.NODE_ENV = "test";

const { parseEnv, parseAllowedOrigins, isValidBase64Url32ByteSecret } = await import(
  "../config/env.js"
);
const { getBranding } = await import("../config/branding.js");
const { buildPoolConfig, isServerlessRuntime } = await import("../db/index.js");
const { getMigrationConnectionString } = await import("../db/migrate.js");
const {
  getRedisProviderMode,
  buildRedisKey,
  sanitizeRedisErrorMessage,
  createRedisAdapter,
} = await import("../infrastructure/redis/redisClient.js");

const VALID_32B_BASE64URL_SECRET = crypto.randomBytes(32).toString("base64url");
const VALID_SESSION_32B_SECRET = crypto.randomBytes(32).toString("base64url");

const VALID_PROD_BASE = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://user:pass@ep-test-pooler.neon.tech/neondb?sslmode=require",
  OTP_HMAC_SECRET: VALID_32B_BASE64URL_SECRET,
  SESSION_HMAC_SECRET: VALID_SESSION_32B_SECRET,
  ALLOWED_ORIGINS: "https://app.example.com",
  UPSTASH_REDIS_REST_URL: "https://example-redis.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "example_upstash_token",
};

describe("Backend Environment Configuration", () => {
  it("provides safe defaults in development without requiring production-only vars", () => {
    const parsed = parseEnv({
      NODE_ENV: "development",
    });

    assert.equal(parsed.DATABASE_URL, "postgresql://postgres:postgres@localhost:5432/app_dev");
    assert.equal(parsed.DIRECT_URL, "");
    assert.equal(parsed.REDIS_URL, "redis://127.0.0.1:6379");
    assert.equal(parsed.REDIS_KEY_PREFIX, "core");
    assert.equal(parsed.SESSION_RENEWAL_INTERVAL_SECONDS, 900);
    assert.equal(isValidBase64Url32ByteSecret(parsed.OTP_HMAC_SECRET), true);
    assert.equal(isValidBase64Url32ByteSecret(parsed.SESSION_HMAC_SECRET), true);
    assert.notEqual(parsed.OTP_HMAC_SECRET, parsed.SESSION_HMAC_SECRET);
    assert.equal(parsed.CLIENT_URL, "http://localhost:5173");
    assert.deepEqual(
      parseAllowedOrigins(parsed),
      ["http://localhost:5173", "http://localhost:3000"]
    );
  });

  it("throws an actionable error in production when DATABASE_URL is missing instead of falling back to localhost", () => {
    const { DATABASE_URL: _removed, ...rest } = VALID_PROD_BASE;
    assert.throws(() => parseEnv(rest), /DATABASE_URL is required in production/);
  });

  it("strictly requires Upstash Redis REST vars and 32-byte base64url OTP_HMAC_SECRET in production", () => {
    const { UPSTASH_REDIS_REST_URL: _u, ...missingUrl } = VALID_PROD_BASE;
    assert.throws(() => parseEnv(missingUrl), /UPSTASH_REDIS_REST_URL is required in production/);

    const { UPSTASH_REDIS_REST_TOKEN: _t, ...missingToken } = VALID_PROD_BASE;
    assert.throws(() => parseEnv(missingToken), /UPSTASH_REDIS_REST_TOKEN is required in production/);

    const { OTP_HMAC_SECRET: _o, ...missingOtpSecret } = VALID_PROD_BASE;
    assert.throws(() => parseEnv(missingOtpSecret), /OTP_HMAC_SECRET is required in production/);

    assert.throws(
      () => parseEnv({ ...VALID_PROD_BASE, OTP_HMAC_SECRET: "short" }),
      /32-byte secret encoded as base64url/
    );

    // 64-char hex or padded standard base64 must be rejected
    assert.throws(
      () =>
        parseEnv({
          ...VALID_PROD_BASE,
          OTP_HMAC_SECRET: crypto.randomBytes(32).toString("hex"),
        }),
      /32-byte secret encoded as base64url/
    );

    assert.throws(
      () =>
        parseEnv({
          ...VALID_PROD_BASE,
          OTP_HMAC_SECRET: `${crypto.randomBytes(32).toString("base64")}`,
        }),
      /32-byte secret encoded as base64url/
    );

    // Even in development, an explicitly malformed OTP_HMAC_SECRET must be rejected
    assert.throws(
      () =>
        parseEnv({
          NODE_ENV: "development",
          OTP_HMAC_SECRET: "not-a-valid-32-byte-base64url-secret",
        }),
      /32-byte secret encoded as base64url/
    );
  });

  it("enforces independent 32-byte base64url SESSION_HMAC_SECRET and ephemeral dev fallbacks", () => {
    const { SESSION_HMAC_SECRET: _s, ...missingSessionSecret } = VALID_PROD_BASE;
    assert.throws(() => parseEnv(missingSessionSecret), /SESSION_HMAC_SECRET is required in production/);

    assert.throws(
      () => parseEnv({ ...VALID_PROD_BASE, SESSION_HMAC_SECRET: "short" }),
      /SESSION_HMAC_SECRET must be a 32-byte secret encoded as base64url/
    );

    assert.throws(
      () =>
        parseEnv({
          ...VALID_PROD_BASE,
          SESSION_HMAC_SECRET: crypto.randomBytes(32).toString("hex"),
        }),
      /SESSION_HMAC_SECRET must be a 32-byte secret encoded as base64url/
    );

    // Must not reuse OTP_HMAC_SECRET as SESSION_HMAC_SECRET
    assert.throws(
      () =>
        parseEnv({
          ...VALID_PROD_BASE,
          SESSION_HMAC_SECRET: VALID_PROD_BASE.OTP_HMAC_SECRET,
        }),
      /SESSION_HMAC_SECRET must be distinct from OTP_HMAC_SECRET/
    );

    assert.throws(
      () =>
        parseEnv({
          NODE_ENV: "development",
          OTP_HMAC_SECRET: VALID_32B_BASE64URL_SECRET,
          SESSION_HMAC_SECRET: VALID_32B_BASE64URL_SECRET,
        }),
      /SESSION_HMAC_SECRET must be distinct from OTP_HMAC_SECRET/
    );

    // Dev fallback OTP_HMAC_SECRET and SESSION_HMAC_SECRET are ephemeral and distinct
    const devA = parseEnv({ NODE_ENV: "development" });
    const devB = parseEnv({ NODE_ENV: "development" });
    assert.notEqual(devA.OTP_HMAC_SECRET, devB.OTP_HMAC_SECRET);
    assert.notEqual(devA.SESSION_HMAC_SECRET, devB.SESSION_HMAC_SECRET);
    assert.equal(devA.JWT_SECRET, undefined);
  });

  it("validates partial Upstash vars and REDIS_KEY_PREFIX format in development", () => {
    assert.throws(
      () =>
        parseEnv({
          NODE_ENV: "development",
          UPSTASH_REDIS_REST_URL: "https://example.upstash.io",
        }),
      /must both be provided together/
    );

    assert.throws(
      () =>
        parseEnv({
          NODE_ENV: "development",
          REDIS_KEY_PREFIX: "bad prefix with spaces!",
        }),
      /REDIS_KEY_PREFIX/
    );
  });

  it("throws when ALLOWED_ORIGINS contains wildcard '*' or invalid URL", () => {
    assert.throws(
      () => parseEnv({ ...VALID_PROD_BASE, ALLOWED_ORIGINS: "*" }),
      /must not contain wildcard/
    );

    assert.throws(
      () => parseEnv({ ...VALID_PROD_BASE, ALLOWED_ORIGINS: "not-a-valid-url" }),
      /invalid URL/
    );
  });

  it("accepts valid production config without DIRECT_URL and excludes localhost origins", () => {
    const parsed = parseEnv({
      ...VALID_PROD_BASE,
      ALLOWED_ORIGINS: "https://app.example.com/, https://admin.example.com",
      REDIS_KEY_PREFIX: "prod:v1",
      APP_NAME: "Custom Brand Name",
    });

    assert.equal(parsed.DIRECT_URL, "");
    assert.equal(parsed.REDIS_KEY_PREFIX, "prod:v1");
    assert.deepEqual(parseAllowedOrigins(parsed), [
      "https://app.example.com",
      "https://admin.example.com",
    ]);
  });
});

describe("Redis Provider Mode, Namespace & Credential Sanitization", () => {
  it("selects Upstash in production and node-redis locally without falling back in prod", () => {
    assert.equal(getRedisProviderMode(VALID_PROD_BASE), "upstash");
    assert.equal(getRedisProviderMode({ NODE_ENV: "development" }), "node-redis");

    const upstashAdapter = createRedisAdapter(VALID_PROD_BASE);
    assert.equal(upstashAdapter.provider, "upstash");
  });

  it("builds namespaced keys independent of APP_NAME and sanitizes credentials in logs", () => {
    const keyA = buildRedisKey(["otp", "verify", "abc"], "ns_a");
    const keyB = buildRedisKey(["otp", "verify", "abc"], "ns_b");

    assert.equal(keyA, "ns_a:otp:verify:abc");
    assert.equal(keyB, "ns_b:otp:verify:abc");
    assert.notEqual(keyA, keyB);

    const sanitized = sanitizeRedisErrorMessage(
      new Error("Failed connecting to redis://user:supersecret@my-host:6379")
    );
    assert.equal(sanitized.includes("supersecret"), false);
    assert.ok(sanitized.includes("redis://***@"));
  });
});

describe("Database Pool & Migration Connection Strategy", () => {
  it("uses small serverless pool limits on Vercel and larger local pool limits", () => {
    assert.equal(isServerlessRuntime({ VERCEL: "1" }), true);
    assert.equal(isServerlessRuntime({}), false);

    const serverlessCfg = buildPoolConfig(
      "postgresql://user:pass@ep-pooler.neon.tech/neondb?sslmode=require",
      { VERCEL: "1" }
    );
    assert.equal(serverlessCfg.max, 2);
    assert.equal(serverlessCfg.idleTimeoutMillis, 5000);
    assert.equal(serverlessCfg.connectionTimeoutMillis, 10000);

    const localCfg = buildPoolConfig("postgresql://postgres:postgres@localhost:5433/app_dev", {});
    assert.equal(localCfg.max, 10);
    assert.equal(localCfg.idleTimeoutMillis, 30000);
    assert.equal(localCfg.connectionTimeoutMillis, 10000);
  });

  it("prefers DIRECT_URL over DATABASE_URL for migrations and falls back to DATABASE_URL", () => {
    assert.equal(
      getMigrationConnectionString({
        DATABASE_URL: "postgresql://pooler.example/db",
        DIRECT_URL: "postgresql://direct.example/db",
      }),
      "postgresql://direct.example/db"
    );

    assert.equal(
      getMigrationConnectionString({
        DATABASE_URL: "postgresql://pooler.example/db",
      }),
      "postgresql://pooler.example/db"
    );

    assert.throws(
      () => getMigrationConnectionString({ NODE_ENV: "production" }),
      /DIRECT_URL or DATABASE_URL is required in production/
    );
  });
});

describe("Backend Branding Configuration", () => {
  it("reads display name and company from validated env with generic fallbacks", () => {
    const custom = getBranding({ APP_NAME: "Custom Studio", COMPANY_NAME: "Acme Co" });
    assert.equal(custom.APP_NAME, "Custom Studio");
    assert.equal(custom.COMPANY_NAME, "Acme Co");

    const fallback = getBranding({});
    assert.equal(fallback.APP_NAME, "Focus Workspace");
    assert.equal(fallback.COMPANY_NAME, "Focus Productivity Labs");
  });
});
