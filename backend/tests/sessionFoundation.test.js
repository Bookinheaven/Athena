import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

process.env.NODE_ENV = "test";
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.SESSION_HMAC_SECRET =
  process.env.SESSION_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");

const {
  SESSION_TOKEN_PREFIX,
  ACCOUNT_GROUP_TOKEN_PREFIX,
  generateSessionToken,
  generateAccountGroupToken,
  isValidSessionTokenFormat,
  isValidAccountGroupTokenFormat,
  hashSessionToken,
  hashAccountGroupToken,
  deriveSessionCsrfToken,
  deriveGroupCsrfToken,
  verifyDigestConstantTime,
  redactSessionCredentials,
} = await import("../infrastructure/security/sessionCrypto.js");
const { computeOtpHmac, OtpStore } = await import("../infrastructure/redis/otpStore.js");
const { createRedisAdapter, sanitizeRedisErrorMessage } = await import(
  "../infrastructure/redis/redisClient.js"
);
const schema = await import("../db/schema/index.js");

const TEST_REDIS_PREFIX = `sess_found_${Date.now()}`;

function resolveAdminPgUrl() {
  const configured =
    process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://postgres:postgres@localhost:5433/app_dev";
  const parsed = new URL(configured);
  parsed.pathname = "/postgres";
  return { adminUrl: parsed.toString(), baseParsed: parsed };
}

describe("Session Cryptographic Utilities & Secret Isolation", () => {
  it("generates 256-bit prefixed credentials and validates canonical base64url syntax", () => {
    const sTok = generateSessionToken();
    const gTok = generateAccountGroupToken();

    assert.ok(sTok.startsWith(SESSION_TOKEN_PREFIX));
    assert.ok(gTok.startsWith(ACCOUNT_GROUP_TOKEN_PREFIX));
    assert.equal(sTok.length, SESSION_TOKEN_PREFIX.length + 43);
    assert.equal(gTok.length, ACCOUNT_GROUP_TOKEN_PREFIX.length + 43);
    assert.equal(isValidSessionTokenFormat(sTok), true);
    assert.equal(isValidAccountGroupTokenFormat(gTok), true);

    // Cross-prefix and malformed values must be rejected
    assert.equal(isValidSessionTokenFormat(gTok), false);
    assert.equal(isValidAccountGroupTokenFormat(sTok), false);
    assert.equal(isValidSessionTokenFormat("sid_short"), false);
    assert.equal(isValidSessionTokenFormat(`sid_${"A".repeat(42)}!`), false);
    assert.equal(isValidSessionTokenFormat(null), false);
    // 43 'B' chars has non-zero unused trailing padding bits so canonical re-encode differs
    assert.equal(isValidSessionTokenFormat(`sid_${"B".repeat(43)}`), false);
  });

  it("computes consistent HMAC-SHA256 digests with domain separation and constant-time checks", () => {
    const secret = crypto.randomBytes(32).toString("base64url");
    const otherSecret = crypto.randomBytes(32).toString("base64url");
    const randomPart = crypto.randomBytes(32).toString("base64url");

    const sessionToken = `${SESSION_TOKEN_PREFIX}${randomPart}`;
    const groupToken = `${ACCOUNT_GROUP_TOKEN_PREFIX}${randomPart}`;

    const d1 = hashSessionToken(sessionToken, secret);
    const d2 = hashSessionToken(sessionToken, secret);
    const dGroup = hashAccountGroupToken(groupToken, secret);
    const dOtherSecret = hashSessionToken(sessionToken, otherSecret);

    assert.equal(d1.length, 64);
    assert.equal(d1, d2);
    assert.equal(verifyDigestConstantTime(d1, d2), true);
    assert.equal(verifyDigestConstantTime(d1, dOtherSecret), false);
    assert.notEqual(d1, dGroup);
    assert.equal(d1.includes(sessionToken), false);

    // CSRF domain separation between session and account group IDs
    const sharedUuid = "11111111-1111-4111-8111-111111111111";
    const sCsrf = deriveSessionCsrfToken(sharedUuid, secret);
    const gCsrf = deriveGroupCsrfToken(sharedUuid, secret);
    assert.equal(sCsrf.length, 32);
    assert.equal(gCsrf.length, 32);
    assert.notEqual(sCsrf, gCsrf);

    // Redaction never leaves plaintext opaque tokens in logs or error messages
    const rawMsg = `Leak check: sid=${sessionToken} grp=${groupToken}`;
    const redacted = redactSessionCredentials(rawMsg);
    assert.equal(redacted.includes(sessionToken), false);
    assert.equal(redacted.includes(groupToken), false);
    assert.ok(redacted.includes("sid_[REDACTED]"));
    assert.ok(redacted.includes("grp_[REDACTED]"));
    assert.equal(sanitizeRedisErrorMessage(new Error(rawMsg)).includes(sessionToken), false);
  });

  it("fails closed in computeOtpHmac helpers when secret is empty and never mixes secrets", () => {
    assert.throws(
      () =>
        computeOtpHmac({
          purpose: "verify",
          email: "user@example.com",
          otp: "123456",
          secret: "",
        }),
      /OTP_HMAC_SECRET is not configured/
    );

    const store = new OtpStore({ hmacSecret: undefined });
    assert.notEqual(store.hmacSecret, process.env.SESSION_HMAC_SECRET);
  });
});

describe("Redis Adapter Set, Hash, EXISTS & EXPIRE Parity Against Local Docker Redis", () => {
  let adapter;
  const createdKeys = [];

  before(async () => {
    adapter = createRedisAdapter({
      NODE_ENV: "development",
      REDIS_URL: process.env.REDIS_URL || "redis://127.0.0.1:6379",
    });
    const pong = await adapter.ping();
    assert.equal(pong, "PONG");
  });

  after(async () => {
    if (adapter) {
      if (createdKeys.length > 0) {
        await adapter.del(...createdKeys).catch(() => null);
      }
      await adapter.close();
    }
  });

  it("executes Set, Hash, EXISTS, EXPIRE and stores only hashed/non-secret values cleanly", async () => {
    const setKey = `${TEST_REDIS_PREFIX}:user_sess:u1`;
    const hashKey = `${TEST_REDIS_PREFIX}:mgrp:g1`;
    createdKeys.push(setKey, hashKey);

    const token = generateSessionToken();
    const digest = hashSessionToken(token);

    // Set operations
    assert.equal(await adapter.sadd(setKey, digest, "digest_two"), 2);
    assert.equal(await adapter.sadd(setKey, digest), 0);
    const members = await adapter.smembers(setKey);
    assert.deepEqual(members.sort(), [digest, "digest_two"].sort());
    assert.equal(members.some((m) => m.includes(token)), false);
    assert.equal(await adapter.srem(setKey, "digest_two", "absent"), 1);
    assert.deepEqual(await adapter.smembers(setKey), [digest]);

    // Hash operations (both field/value & object forms, numeric-string fidelity)
    assert.equal(await adapter.hset(hashKey, "user_a", '{"sid":"s1"}'), 1);
    assert.equal(await adapter.hset(hashKey, { numstr: "00123", _meta: '{"gid":"g1"}' }), 2);
    assert.equal(await adapter.hget(hashKey, "numstr"), "00123");
    assert.equal(await adapter.hget(hashKey, "missing"), null);
    assert.deepEqual(await adapter.hgetall(hashKey), {
      user_a: '{"sid":"s1"}',
      numstr: "00123",
      _meta: '{"gid":"g1"}',
    });
    assert.deepEqual(await adapter.hgetall(`${TEST_REDIS_PREFIX}:missing_hash`), {});
    assert.equal(await adapter.hdel(hashKey, "numstr", "nope"), 1);
    assert.equal(await adapter.hget(hashKey, "numstr"), null);

    // EXISTS & EXPIRE numeric parity matching Upstash adapter (1 / 0)
    assert.equal(await adapter.exists(setKey, hashKey, `${TEST_REDIS_PREFIX}:nonexistent`), 2);
    assert.equal(await adapter.expire(hashKey, 60), 1);
    assert.equal(await adapter.expire(`${TEST_REDIS_PREFIX}:nonexistent`, 60), 0);
    const ttl = await adapter.ttl(hashKey);
    assert.ok(ttl > 0 && ttl <= 60);
  });
});

describe("PostgreSQL Schema & Clean Migration Verification (0000 -> 0004) Against Local Docker PG", () => {
  const scratchDbName = `app_p4b1_test_${Date.now()}`;
  let adminPool;
  let testPool;

  before(async () => {
    const { adminUrl, baseParsed } = resolveAdminPgUrl();
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 1, connectionTimeoutMillis: 5000 });
    await adminPool.query(`CREATE DATABASE "${scratchDbName}"`);

    const scratchParsed = new URL(baseParsed.toString());
    scratchParsed.pathname = `/${scratchDbName}`;
    testPool = new pg.Pool({
      connectionString: scratchParsed.toString(),
      max: 2,
      connectionTimeoutMillis: 5000,
    });

    const db = drizzle(testPool, { schema });
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });
  });

  after(async () => {
    if (testPool) {
      await testPool.end().catch(() => null);
    }
    if (adminPool) {
      await adminPool
        .query(
          `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
          [scratchDbName]
        )
        .catch(() => null);
      await adminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`).catch(() => null);
      await adminPool.end().catch(() => null);
    }
  });

  it("applies 0000..0004 cleanly, defaults users.authVersion = 1, preserves focus sessions, and enforces auth_sessions FK & indexes", async () => {
    const db = drizzle(testPool, { schema });

    // Insert user without specifying authVersion -> DB defaults to 1
    const [createdUser] = await db
      .insert(schema.users)
      .values({
        username: "miguser",
        usernameLower: "miguser",
        email: "miguser@example.com",
        passwordHash: "$2b$12$placeholderhashvalueforunitmigrationtest000000000000",
        fullName: "Migration User",
      })
      .returning();

    assert.equal(createdUser.authVersion, 1);

    // Insert auth_sessions row verifying enum, defaults, and nullable columns
    const [createdAuthSess] = await db
      .insert(schema.authSessions)
      .values({
        userId: createdUser.id,
        clientType: "web",
        deviceLabel: "Firefox on Linux",
        idleTtlSeconds: 86400,
        expiresAt: new Date(Date.now() + 86400 * 1000),
      })
      .returning();

    assert.equal(createdAuthSess.clientType, "web");
    assert.equal(createdAuthSess.rememberMe, false);
    assert.equal(createdAuthSess.revokedAt, null);
    assert.equal(createdAuthSess.revokeReason, null);
    assert.equal(createdAuthSess.deviceGroupId, null);

    // Verify expected indexes exist on auth_sessions and existing focus sessions table remains intact
    const { rows: idxRows } = await testPool.query(
      `SELECT tablename, indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename IN ('auth_sessions', 'sessions')`
    );
    const indexNames = new Set(idxRows.map((r) => r.indexname));
    assert.equal(indexNames.has("idx_auth_sessions_user_active"), true);
    assert.equal(indexNames.has("idx_auth_sessions_user_cleanup"), true);
    assert.equal(indexNames.has("idx_auth_sessions_expires_at"), true);
    assert.equal(indexNames.has("uq_sessions_one_active_per_user"), true);

    // Deleting user cascades to auth_sessions
    await db.delete(schema.users).where(eq(schema.users.id, createdUser.id));
    const remaining = await db
      .select()
      .from(schema.authSessions)
      .where(eq(schema.authSessions.userId, createdUser.id));
    assert.equal(remaining.length, 0);

    // Sanity check migrations table recorded baseline entries (0000..0004) plus any subsequent forward migrations
    const migCount = await testPool.query(`SELECT count(*)::int AS cnt FROM drizzle.__drizzle_migrations`);
    assert.ok(migCount.rows[0].cnt >= 5);
  });
});
