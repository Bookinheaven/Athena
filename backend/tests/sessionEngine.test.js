import { describe, it, before, after, beforeEach } from "node:test";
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
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const { SESSION_POLICIES, calculateSessionPolicy, computeEffectiveTtlSeconds } = await import(
  "../config/sessionPolicy.js"
);
const { createRedisAdapter, RedisUnavailableError } = await import(
  "../infrastructure/redis/redisClient.js"
);
const { SessionStore } = await import("../infrastructure/redis/sessionStore.js");
const { generateSessionToken, hashSessionToken } = await import(
  "../infrastructure/security/sessionCrypto.js"
);
const { AuthSessionRepository, formatDeviceLabel } = await import(
  "../repositories/authSessionRepository.js"
);
const {
  createSessionAuthService,
  validateSessionRecord,
} = await import("../services/sessionAuthService.js");
const schema = await import("../db/schema/index.js");

const TEST_PREFIX = `test_sess_eng_${crypto.randomUUID().slice(0, 8)}`;
const HMAC_SECRET = process.env.SESSION_HMAC_SECRET;

function resolveAdminPgUrl() {
  const configured =
    process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://postgres:postgres@localhost:5433/app_dev";
  const parsed = new URL(configured);
  parsed.pathname = "/postgres";
  return { adminUrl: parsed.toString(), baseParsed: parsed };
}

describe("Opaque Session Engine — Unit & Policy Tests", () => {
  it("computes approved 24h/24h standard and 14d/30d rememberMe policies and clamps TTL at abs", () => {
    const t0Ms = 1796360000 * 1000;
    const std = calculateSessionPolicy(false, t0Ms, 900);
    assert.equal(std.idleTtlSeconds, 86400);
    assert.equal(std.absoluteMaxSeconds, 86400);
    assert.equal(std.initialTtlSeconds, 86400);
    assert.equal(std.absoluteExpiresAt, std.issuedAt + 86400);
    assert.equal(std.renewalIntervalSeconds, 900);

    const rm = calculateSessionPolicy(true, t0Ms, 900);
    assert.equal(rm.idleTtlSeconds, 14 * 86400);
    assert.equal(rm.absoluteMaxSeconds, 30 * 86400);
    assert.equal(rm.initialTtlSeconds, 14 * 86400);
    assert.equal(rm.absoluteExpiresAt, rm.issuedAt + 30 * 86400);

    // Near end of 30d window, TTL must never exceed remaining absolute lifetime
    const day25Sec = rm.issuedAt + 25 * 86400;
    assert.equal(
      computeEffectiveTtlSeconds(rm.idleTtlSeconds, rm.absoluteExpiresAt, day25Sec),
      5 * 86400
    );
    assert.equal(
      computeEffectiveTtlSeconds(rm.idleTtlSeconds, rm.absoluteExpiresAt, rm.absoluteExpiresAt),
      0
    );
  });

  it("formats privacy-preserving coarse device labels without raw User-Agent strings", () => {
    const label = formatDeviceLabel({
      userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/128.0.0.0 Safari/537.36",
      clientType: "web",
    });
    assert.equal(label, "Chrome on Linux");
    assert.equal(label.includes("Mozilla"), false);
    assert.equal(
      formatDeviceLabel({ clientType: "electron", platform: "win32" }),
      "Desktop Client on Windows"
    );
  });

  it("validates Redis payload shape strictly and ignores malformed metadata", () => {
    const valid = {
      sid: "11111111-1111-4111-8111-111111111111",
      uid: "22222222-2222-4222-8222-222222222222",
      av: 1,
      ct: "web",
      rm: false,
      gid: null,
      iat: 1796360000,
      abs: 1796446400,
      seen: 1796360000,
    };
    assert.ok(validateSessionRecord(valid));
    assert.equal(validateSessionRecord({ ...valid, ct: "curl" }), null);
    assert.equal(validateSessionRecord({ ...valid, uid: "not-a-uuid" }), null);
    assert.equal(validateSessionRecord({ ...valid, av: 0 }), null);
    assert.equal(validateSessionRecord({ ...valid, abs: valid.iat }), null);
    assert.equal(validateSessionRecord({ ...valid, rm: "true" }), null);
  });

  it("rejects malformed credentials locally before touching Redis", async () => {
    let redisCalls = 0;
    const svc = createSessionAuthService({
      hmacSecret: HMAC_SECRET,
      sessionStore: {
        findRawByDigest: async () => {
          redisCalls++;
          return null;
        },
      },
      authSessionRepository: {},
    });

    const bad = await svc.resolveCredential("not-even-close");
    assert.equal(bad.valid, false);
    assert.equal(bad.reason, "INVALID_FORMAT");
    assert.equal(redisCalls, 0);
  });

  it("compensates in PostgreSQL when Redis session creation fails and preserves PG failures safety", async () => {
    const revokedCalls = [];
    const createdRow = {
      id: "33333333-3333-4333-8333-333333333333",
      userId: "22222222-2222-4222-8222-222222222222",
      clientType: "web",
      deviceLabel: "Chrome on Linux",
    };

    const svc = createSessionAuthService({
      hmacSecret: HMAC_SECRET,
      nowFn: () => 1796360000 * 1000,
      authSessionRepository: {
        create: async () => createdRow,
        markRevoked: async (sid, uid, reason) => {
          revokedCalls.push({ sid, uid, reason });
          return { id: sid };
        },
      },
      sessionStore: {
        createSession: async () => {
          throw new RedisUnavailableError("Redis down");
        },
      },
    });

    await assert.rejects(
      () =>
        svc.createSession({
          userId: createdRow.userId,
          authVersion: 1,
          clientType: "web",
        }),
      (err) => err instanceof RedisUnavailableError && err.statusCode === 503
    );
    assert.equal(revokedCalls.length, 1);
    assert.equal(revokedCalls[0].reason, "redis_init_failed");

    // PG failure during create aborts before touching Redis
    let storeCalled = false;
    const svcPgFail = createSessionAuthService({
      hmacSecret: HMAC_SECRET,
      authSessionRepository: {
        create: async () => {
          throw new Error("PG insert failed");
        },
      },
      sessionStore: {
        createSession: async () => {
          storeCalled = true;
          return "OK";
        },
      },
    });

    await assert.rejects(
      () =>
        svcPgFail.createSession({
          userId: createdRow.userId,
          authVersion: 1,
          clientType: "electron",
        }),
      /PG insert failed/
    );
    assert.equal(storeCalled, false);
  });
});

describe("Opaque Session Engine — Real Docker Redis, PostgreSQL & Multi-Instance Integration", () => {
  const scratchDbName = `app_p4b2_test_${Date.now()}`;
  let adminPool;
  let testPool;
  let db;
  let redisClient;
  let authRepo;
  let userA;
  let userB;
  let clockMs = 1796360000 * 1000;

  before(async () => {
    redisClient = createRedisAdapter({
      NODE_ENV: "development",
      REDIS_URL: process.env.REDIS_URL,
    });
    assert.equal(await redisClient.ping(), "PONG");

    const { adminUrl, baseParsed } = resolveAdminPgUrl();
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 1, connectionTimeoutMillis: 5000 });
    await adminPool.query(`CREATE DATABASE "${scratchDbName}"`);

    const scratchParsed = new URL(baseParsed.toString());
    scratchParsed.pathname = `/${scratchDbName}`;
    testPool = new pg.Pool({
      connectionString: scratchParsed.toString(),
      max: 4,
      connectionTimeoutMillis: 5000,
    });

    db = drizzle(testPool, { schema });
    await migrate(db, { migrationsFolder: path.resolve(__dirname, "../db/migrations") });

    authRepo = new AuthSessionRepository({ getDb: () => db });

    [userA] = await db
      .insert(schema.users)
      .values({
        username: "sessusera",
        usernameLower: "sessusera",
        email: "sessa@example.com",
        passwordHash: "$2b$12$placeholderhashvalueforunitmigrationtest000000000000",
        fullName: "Session User A",
      })
      .returning();

    [userB] = await db
      .insert(schema.users)
      .values({
        username: "sessuserb",
        usernameLower: "sessuserb",
        email: "sessb@example.com",
        passwordHash: "$2b$12$placeholderhashvalueforunitmigrationtest000000000000",
        fullName: "Session User B",
      })
      .returning();
  });

  after(async () => {
    if (redisClient) {
      await redisClient.close().catch(() => null);
    }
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

  beforeEach(async () => {
    clockMs = 1796360000 * 1000;
    if (authRepo && userA) {
      await authRepo.markAllRevokedForUser(userA.id, "test_reset");
    }
    if (authRepo && userB) {
      await authRepo.markAllRevokedForUser(userB.id, "test_reset");
    }
  });

  function makeServiceInstance(suffix = "inst") {
    const store = new SessionStore({
      getClient: () => redisClient,
      keyPrefix: `${TEST_PREFIX}_${suffix}`,
    });
    return createSessionAuthService({
      sessionStore: store,
      authSessionRepository: authRepo,
      hmacSecret: HMAC_SECRET,
      renewalIntervalSeconds: 900,
      nowFn: () => clockMs,
    });
  }

  it("enforces duplicate sessionId, credential collision, TTL bounds, and zero plaintext storage in Redis", async () => {
    const store = new SessionStore({ getClient: () => redisClient, keyPrefix: `${TEST_PREFIX}_lua` });
    const token1 = generateSessionToken();
    const digest1 = hashSessionToken(token1, HMAC_SECRET);
    const sid = crypto.randomUUID();
    const nowSec = Math.floor(clockMs / 1000);
    const payload = {
      sid,
      uid: userA.id,
      av: 1,
      ct: "web",
      rm: false,
      gid: null,
      iat: nowSec,
      abs: nowSec + 86400,
      seen: nowSec,
    };

    assert.equal(
      await store.createSession({ digest: digest1, sessionId: sid, userId: userA.id, payload, ttlSeconds: 86400 }),
      "OK"
    );
    // Duplicate sessionId rejected
    assert.equal(
      await store.createSession({ digest: "other_digest", sessionId: sid, userId: userA.id, payload, ttlSeconds: 86400 }),
      "DUPLICATE_SESSION_ID"
    );
    // Credential collision rejected
    assert.equal(
      await store.createSession({ digest: digest1, sessionId: crypto.randomUUID(), userId: userA.id, payload, ttlSeconds: 86400 }),
      "CREDENTIAL_COLLISION"
    );

    const ttl = await store.getSessionTtl(digest1);
    assert.ok(ttl > 86390 && ttl <= 86400);

    // Ensure raw plaintext token is nowhere in Redis values or sets
    const rawVal = await store.findRawByDigest(digest1);
    assert.equal(rawVal.includes(token1), false);
    const setMembers = await redisClient.smembers(`${TEST_PREFIX}_lua:user_sess:${userA.id}`);
    assert.deepEqual(setMembers, [digest1]);

    await store.revokeAllForUser(userA.id);
  });

  it("handles throttled sliding renewal, absolute expiry cap, corrupted records, and concurrent touch vs logout", async () => {
    const svc = makeServiceInstance("renew");
    const created = await svc.createSession({
      userId: userA.id,
      authVersion: 1,
      clientType: "web",
      rememberMe: true,
      userAgent: "Mozilla/5.0 Firefox/129.0 Linux",
    });

    // Inside 15m (900s) window -> no write
    clockMs += 300 * 1000;
    const withinRes = await svc.renewSessionIfNeeded({ rawToken: created.token });
    assert.equal(withinRes.renewed, false);
    assert.equal(withinRes.reason, "WITHIN_INTERVAL");

    // Past 15m -> renews seen + extends TTL (still capped at abs)
    clockMs += 700 * 1000;
    const renewed = await svc.renewSessionIfNeeded({ rawToken: created.token });
    assert.equal(renewed.renewed, true);
    assert.equal(renewed.session.seen, Math.floor(clockMs / 1000));
    assert.ok(renewed.ttlSeconds <= SESSION_POLICIES.rememberMe.idleTtlSeconds);

    // Jump to day 25 (5 days before 30d abs) -> touch caps TTL at remaining 5 days (< 14d idle)
    clockMs = (created.issuedAt + 25 * 86400) * 1000;
    const capped = await svc.renewSessionIfNeeded({ rawToken: created.token });
    assert.equal(capped.renewed, true);
    assert.equal(capped.ttlSeconds, 5 * 86400);

    // Concurrent touch vs logout: if revoked first, touch returns MISSING and never resurrects key
    await svc.revokeSession({ sessionId: created.sessionId, userId: userA.id, reason: "logout" });
    clockMs += 1000 * 1000;
    const postRevokeTouch = await svc.sessionStore.touchSession({
      digest: hashSessionToken(created.token, HMAC_SECRET),
      sessionId: created.sessionId,
      userId: userA.id,
      nowSec: Math.floor(clockMs / 1000),
      absSec: created.absoluteExpiresAt,
      idleTtlSeconds: created.idleTtlSeconds,
      updatedPayload: { sid: created.sessionId, uid: userA.id, av: 1, ct: "web", rm: true, gid: null, iat: created.issuedAt, abs: created.absoluteExpiresAt, seen: Math.floor(clockMs / 1000) },
    });
    assert.equal(postRevokeTouch.status, "MISSING");
    assert.equal(await svc.resolveCredential(created.token).then((r) => r.valid), false);

    // Past absolute expiry rejects and cleans stale Redis key
    clockMs = 1796360000 * 1000;
    const std = await svc.createSession({
      userId: userA.id,
      authVersion: 1,
      clientType: "electron",
      platform: "linux",
    });
    clockMs = (std.absoluteExpiresAt + 5) * 1000;
    const expired = await svc.resolveCredential(std.token);
    assert.equal(expired.valid, false);
    assert.equal(expired.reason, "EXPIRED");

    // Corrupted JSON record is rejected and purged
    const badTok = generateSessionToken();
    const badDigest = hashSessionToken(badTok, HMAC_SECRET);
    await redisClient.set(`${TEST_PREFIX}_renew:sess:${badDigest}`, "{corrupt-json", { ex: 60 });
    const corrupt = await svc.resolveCredential(badTok);
    assert.equal(corrupt.valid, false);
    assert.equal(corrupt.reason, "CORRUPTED");
    assert.equal(await redisClient.get(`${TEST_PREFIX}_renew:sess:${badDigest}`), null);

    await svc.revokeAllUserSessions({ userId: userA.id });
  });

  it("executes atomic credential rotation and serializes concurrent rotations to a single winner", async () => {
    const svc = makeServiceInstance("rotate");
    const created = await svc.createSession({
      userId: userA.id,
      authVersion: 2,
      clientType: "web",
      rememberMe: true,
    });
    const oldDigest = hashSessionToken(created.token, HMAC_SECRET);

    clockMs += 100 * 1000;

    // Two simultaneous rotations with the same old digest -> only 1 succeeds!
    const [r1, r2] = await Promise.all([
      svc.rotateSessionCredential({ sessionId: created.sessionId, expectedDigest: oldDigest }),
      svc.rotateSessionCredential({ sessionId: created.sessionId, expectedDigest: oldDigest }),
    ]);

    const winners = [r1, r2].filter((r) => r.rotated);
    const losers = [r1, r2].filter((r) => !r.rotated);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.equal(losers[0].reason, "CONFLICT");

    // Old token invalidated; new token resolves with exact same sid and abs expiry
    assert.equal((await svc.resolveCredential(created.token)).valid, false);
    const resolvedNew = await svc.resolveCredential(winners[0].token);
    assert.equal(resolvedNew.valid, true);
    assert.equal(resolvedNew.session.sid, created.sessionId);
    assert.equal(resolvedNew.session.abs, created.absoluteExpiresAt);
    assert.equal(resolvedNew.session.av, 2);

    await svc.revokeAllUserSessions({ userId: userA.id });
  });

  it("enforces ownership isolation, pagination (<=50), lazy reconciliation, 90d cleanup, and multi-instance consistency", async () => {
    const prefix = `${TEST_PREFIX}_shared`;
    const serviceInstanceA = createSessionAuthService({
      sessionStore: new SessionStore({ getClient: () => redisClient, keyPrefix: prefix }),
      authSessionRepository: authRepo,
      hmacSecret: HMAC_SECRET,
      nowFn: () => clockMs,
    });
    const serviceInstanceB = createSessionAuthService({
      sessionStore: new SessionStore({ getClient: () => redisClient, keyPrefix: prefix }),
      authSessionRepository: authRepo,
      hmacSecret: HMAC_SECRET,
      nowFn: () => clockMs,
    });

    // Multi-instance create on A -> resolve on B -> revoke on B -> rejected on A
    const createdOnA = await serviceInstanceA.createSession({
      userId: userA.id,
      authVersion: 1,
      clientType: "web",
      deviceLabel: "Safari on macOS",
    });
    const resolvedOnB = await serviceInstanceB.resolveCredential(createdOnA.token);
    assert.equal(resolvedOnB.valid, true);
    assert.equal(resolvedOnB.session.sid, createdOnA.sessionId);

    // User B cannot revoke User A's session (ownership isolation!)
    const unauthorizedRevoke = await serviceInstanceB.revokeSession({
      sessionId: createdOnA.sessionId,
      userId: userB.id,
    });
    assert.equal(unauthorizedRevoke.revoked, false);
    assert.equal(unauthorizedRevoke.reason, "NOT_FOUND");
    assert.equal((await serviceInstanceA.resolveCredential(createdOnA.token)).valid, true);

    // Legitimate owner revokes via Instance B -> Instance A rejects immediately
    const ownerRevoke = await serviceInstanceB.revokeSession({
      sessionId: createdOnA.sessionId,
      userId: userA.id,
      reason: "user_revoked_device",
    });
    assert.equal(ownerRevoke.revoked, true);
    assert.equal((await serviceInstanceA.resolveCredential(createdOnA.token)).valid, false);

    // Pagination & max-50 clamping + active listing order + lazy orphan reconciliation
    const s1 = await serviceInstanceA.createSession({ userId: userA.id, authVersion: 1, clientType: "web" });
    clockMs += 5000;
    const s2 = await serviceInstanceA.createSession({ userId: userA.id, authVersion: 1, clientType: "electron" });

    // Remove s1 from Redis directly (simulating TTL eviction/Redis loss) without touching PG
    await serviceInstanceA.sessionStore.revokeBySessionId(s1.sessionId, userA.id);

    const listed = await serviceInstanceA.listUserSessions(userA.id, {
      page: 1,
      limit: 200, // should clamp to 50
      currentSessionId: s2.sessionId,
    });
    assert.equal(listed.pagination.limit, 50);
    assert.equal(listed.pagination.reconciledCount, 1);
    assert.equal(listed.sessions.length, 1);
    assert.equal(listed.sessions[0].id, s2.sessionId);
    assert.equal(listed.sessions[0].isCurrent, true);

    // Revoke all user sessions primitive cleans remaining sessions cleanly
    const globalRes = await serviceInstanceA.revokeAllUserSessions({
      userId: userA.id,
      reason: "logout_all",
    });
    assert.equal(globalRes.revokedRedisCount, 1);
    assert.equal((await serviceInstanceB.resolveCredential(s2.token)).valid, false);

    // Insert old expired row (>90 days) and verify bounded cleanup removes old row while keeping recent revoked row
    const recentRow = await authRepo.findByIdAndUser(s2.sessionId, userA.id);
    assert.ok(recentRow.revokedAt);

    const oldDate = new Date(clockMs - 100 * 86400 * 1000);
    await authRepo.create({
      userId: userA.id,
      clientType: "web",
      idleTtlSeconds: 86400,
      createdAt: oldDate,
      lastActiveAt: oldDate,
      expiresAt: oldDate,
    });
    const purged = await serviceInstanceA.cleanupUserRegistryHistory(userA.id, {
      retentionDays: 90,
      limit: 50,
    });
    assert.equal(purged, 1);

    // Cascading delete on userB removes userB auth_sessions cleanly
    const sUserB = await serviceInstanceA.createSession({
      userId: userB.id,
      authVersion: 1,
      clientType: "web",
    });
    await db.delete(schema.users).where(eq(schema.users.id, userB.id));
    assert.equal(await authRepo.findById(sUserB.sessionId), null);
    await serviceInstanceA.sessionStore.revokeAllForUser(userB.id);
  });
});
