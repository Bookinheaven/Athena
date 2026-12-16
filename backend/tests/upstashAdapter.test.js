import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

process.env.NODE_ENV = "test";
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

const { createRedisAdapter, RedisUnavailableError } = await import(
  "../infrastructure/redis/redisClient.js"
);
const { OtpStore } = await import("../infrastructure/redis/otpStore.js");
const { SessionStore } = await import("../infrastructure/redis/sessionStore.js");
const { createDistributedRateLimiter, limitIdentifiers } = await import(
  "../infrastructure/redis/rateLimiter.js"
);

/**
 * Adapter-level tests running against a local mock Upstash REST HTTP server.
 * Note: These validate @upstash/redis & @upstash/ratelimit wire serialization and adapter logic,
 * NOT a live Upstash cloud database.
 */
describe("Upstash REST Adapter Wire Handling (Mocked Upstash REST HTTP)", () => {
  let server;
  let baseUrl;
  let kv = new Map();
  let sets = new Map();
  let hashes = new Map();
  let expTracker = new Map();
  let recordedCommands = [];
  let forceServerError = false;
  let ratelimitBlocked = false;

  function keyExists(key) {
    return kv.has(key) || sets.has(key) || hashes.has(key);
  }

  function executeMockCommand(cmd) {
    recordedCommands.push(cmd);
    const op = String(cmd[0] || "").toLowerCase();

    if (op === "ping") {
      return { result: "PONG" };
    }

    if (op === "set") {
      const key = cmd[1];
      const value = cmd[2];
      const hasNx = cmd.includes("nx") || cmd.includes("NX");
      if (hasNx && kv.has(key)) {
        return { result: null };
      }
      kv.set(key, String(value));
      return { result: "OK" };
    }

    if (op === "get") {
      const key = cmd[1];
      return { result: kv.has(key) ? kv.get(key) : null };
    }

    if (op === "del") {
      let deleted = 0;
      for (const k of cmd.slice(1)) {
        const removed = kv.delete(k) || sets.delete(k) || hashes.delete(k);
        expTracker.delete(k);
        if (removed) deleted++;
      }
      return { result: deleted };
    }

    if (op === "exists") {
      let count = 0;
      for (const k of cmd.slice(1)) {
        if (keyExists(k)) count++;
      }
      return { result: count };
    }

    if (op === "incr") {
      const key = cmd[1];
      const next = Number(kv.get(key) || "0") + 1;
      kv.set(key, String(next));
      return { result: next };
    }

    if (op === "expire") {
      const key = cmd[1];
      const sec = Number(cmd[2] || 0);
      if (!keyExists(key)) return { result: 0 };
      expTracker.set(key, sec);
      return { result: 1 };
    }

    if (op === "ttl") {
      const key = cmd[1];
      if (!keyExists(key)) return { result: -2 };
      return { result: expTracker.has(key) ? expTracker.get(key) : 600 };
    }

    if (op === "sadd") {
      const key = cmd[1];
      if (!sets.has(key)) sets.set(key, new Set());
      const s = sets.get(key);
      let added = 0;
      for (const member of cmd.slice(2)) {
        const m = String(member);
        if (!s.has(m)) {
          s.add(m);
          added++;
        }
      }
      return { result: added };
    }

    if (op === "srem") {
      const key = cmd[1];
      const s = sets.get(key);
      if (!s) return { result: 0 };
      let removed = 0;
      for (const member of cmd.slice(2)) {
        if (s.delete(String(member))) removed++;
      }
      if (s.size === 0) sets.delete(key);
      return { result: removed };
    }

    if (op === "smembers") {
      const key = cmd[1];
      const s = sets.get(key);
      return { result: s ? Array.from(s) : [] };
    }

    if (op === "hset") {
      const key = cmd[1];
      if (!hashes.has(key)) hashes.set(key, new Map());
      const h = hashes.get(key);
      let added = 0;
      for (let i = 2; i < cmd.length; i += 2) {
        const field = String(cmd[i]);
        const value = String(cmd[i + 1]);
        if (!h.has(field)) added++;
        h.set(field, value);
      }
      return { result: added };
    }

    if (op === "hget") {
      const key = cmd[1];
      const field = String(cmd[2]);
      const h = hashes.get(key);
      return { result: h && h.has(field) ? h.get(field) : null };
    }

    if (op === "hdel") {
      const key = cmd[1];
      const h = hashes.get(key);
      if (!h) return { result: 0 };
      let removed = 0;
      for (const field of cmd.slice(2)) {
        if (h.delete(String(field))) removed++;
      }
      if (h.size === 0) hashes.delete(key);
      return { result: removed };
    }

    if (op === "hgetall") {
      const key = cmd[1];
      const h = hashes.get(key);
      if (!h || h.size === 0) return { result: [] };
      // Real Upstash REST HGETALL returns flat [field, val, ...] array
      const flat = [];
      for (const [f, v] of h.entries()) {
        flat.push(f, v);
      }
      return { result: flat };
    }

    if (op === "eval" || op === "evalsha") {
      const scriptOrSha = String(cmd[1] || "");
      const numKeys = Number(cmd[2] || 0);
      const keys = cmd.slice(3, 3 + numKeys);
      const args = cmd.slice(3 + numKeys);

      if (scriptOrSha.includes("storedHash")) {
        const otpKey = keys[0];
        const attemptsKey = keys[1];
        const candidateHash = args[0];
        const maxAttempts = Number(args[1] || 5);

        const stored = kv.get(otpKey);
        if (!stored) {
          return { result: "MISSING" };
        }
        const attempts = Number(kv.get(attemptsKey) || "0");
        if (attempts >= maxAttempts) {
          kv.delete(otpKey);
          return { result: "MAX_ATTEMPTS" };
        }
        if (stored === candidateHash) {
          kv.delete(otpKey);
          kv.delete(attemptsKey);
          return { result: "OK" };
        }
        const nextAttempts = attempts + 1;
        kv.set(attemptsKey, String(nextAttempts));
        if (nextAttempts >= maxAttempts) {
          kv.delete(otpKey);
          return { result: "MAX_ATTEMPTS" };
        }
        return { result: "INVALID" };
      }

      // @upstash/ratelimit slidingWindow / fixedWindow or SessionStore Lua scripts
      if (scriptOrSha.includes("DUPLICATE_SESSION_ID")) {
        const [sessKey, sessIdKey, userSessKey] = keys;
        const [sessJson, digest, ttlStr] = args;
        const ttl = Number(ttlStr);
        if (!ttl || ttl <= 0) return { result: "INVALID_TTL" };
        if (kv.has(sessIdKey)) return { result: "DUPLICATE_SESSION_ID" };
        if (kv.has(sessKey)) return { result: "CREDENTIAL_COLLISION" };
        kv.set(sessKey, String(sessJson));
        kv.set(sessIdKey, String(digest));
        expTracker.set(sessKey, ttl);
        expTracker.set(sessIdKey, ttl);
        if (!sets.has(userSessKey)) sets.set(userSessKey, new Set());
        sets.get(userSessKey).add(String(digest));
        return { result: "OK" };
      }

      if (scriptOrSha.includes("remaining = absSec - nowSec") && scriptOrSha.includes("updatedJson")) {
        const [sessKey, sessIdKey, userSessKey] = keys;
        const [expectedDigest, nowStr, absStr, idleStr, updatedJson] = args;
        if (!kv.has(sessKey)) return { result: "MISSING" };
        if (kv.get(sessIdKey) !== expectedDigest) return { result: "CONFLICT" };
        const remaining = Number(absStr) - Number(nowStr);
        if (remaining <= 0) {
          kv.delete(sessKey);
          kv.delete(sessIdKey);
          sets.get(userSessKey)?.delete(expectedDigest);
          return { result: "EXPIRED" };
        }
        const newTtl = Math.min(Number(idleStr), remaining);
        kv.set(sessKey, String(updatedJson));
        expTracker.set(sessKey, newTtl);
        expTracker.set(sessIdKey, newTtl);
        return { result: String(newTtl) };
      }

      if (scriptOrSha.includes("newSessKey")) {
        const [oldSessKey, sessIdKey, userSessKey, newSessKey] = keys;
        const [oldDigest, newDigest, newJson, nowStr, absStr, idleStr] = args;
        if (!kv.has(oldSessKey)) return { result: "MISSING" };
        if (kv.get(sessIdKey) !== oldDigest) return { result: "CONFLICT" };
        const remaining = Number(absStr) - Number(nowStr);
        if (remaining <= 0) return { result: "EXPIRED" };
        if (kv.has(newSessKey)) return { result: "COLLISION" };
        const ttl = Math.min(Number(idleStr), remaining);
        kv.delete(oldSessKey);
        kv.set(newSessKey, String(newJson));
        kv.set(sessIdKey, String(newDigest));
        expTracker.set(newSessKey, ttl);
        expTracker.set(sessIdKey, ttl);
        if (!sets.has(userSessKey)) sets.set(userSessKey, new Set());
        sets.get(userSessKey).delete(oldDigest);
        sets.get(userSessKey).add(newDigest);
        return { result: "OK" };
      }

      if (scriptOrSha.includes("sessKeyPrefix")) {
        const [sessIdKey, userSessKey] = keys;
        const [prefix] = args;
        const digest = kv.get(sessIdKey);
        if (!digest) return { result: "MISSING" };
        kv.delete(`${prefix}${digest}`);
        kv.delete(sessIdKey);
        sets.get(userSessKey)?.delete(digest);
        return { result: "OK" };
      }

      // @upstash/ratelimit slidingWindow / fixedWindow script return format: [remaining, effectiveLimit]
      const effectiveLimit = Number(args[0] || 10);
      if (ratelimitBlocked) {
        return { result: [-1, effectiveLimit] };
      }
      return { result: [effectiveLimit - 1, effectiveLimit] };
    }

    return { result: null };
  }

  before(async () => {
    server = http.createServer(async (req, res) => {
      if (forceServerError) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Simulated Upstash outage" }));
        return;
      }

      assert.equal(req.headers.authorization, "Bearer mock_upstash_token");

      const chunks = [];
      for await (const c of req) chunks.push(c);
      const rawBody = Buffer.concat(chunks).toString("utf-8");
      const parsed = rawBody ? JSON.parse(rawBody) : [];

      res.setHeader("Content-Type", "application/json");

      if (req.url?.startsWith("/pipeline") || Array.isArray(parsed[0])) {
        const results = (Array.isArray(parsed) ? parsed : []).map((cmd) =>
          executeMockCommand(cmd)
        );
        res.end(JSON.stringify(results));
        return;
      }

      const result = executeMockCommand(Array.isArray(parsed) ? parsed : []);
      res.end(JSON.stringify(result));
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  beforeEach(() => {
    kv = new Map();
    sets = new Map();
    hashes = new Map();
    expTracker = new Map();
    recordedCommands = [];
    forceServerError = false;
    ratelimitBlocked = false;
  });

  it("serializes basic commands and keeps numeric-looking strings unparsed via automaticDeserialization: false", async () => {
    const adapter = createRedisAdapter({
      NODE_ENV: "production",
      UPSTASH_REDIS_REST_URL: baseUrl,
      UPSTASH_REDIS_REST_TOKEN: "mock_upstash_token",
    });

    assert.equal(adapter.provider, "upstash");
    assert.equal(await adapter.ping(), "PONG");

    await adapter.set("core:numstr", "123456", { ex: 60 });
    const val = await adapter.get("core:numstr");
    assert.equal(typeof val, "string");
    assert.equal(val, "123456");

    const setCmd = recordedCommands.find((c) => c[0] === "set" && c[1] === "core:numstr");
    assert.deepEqual(setCmd, ["set", "core:numstr", "123456", "ex", 60]);
  });

  it("executes OtpStore atomic EVAL script cleanly via Upstash REST adapter", async () => {
    const adapter = createRedisAdapter({
      NODE_ENV: "production",
      UPSTASH_REDIS_REST_URL: baseUrl,
      UPSTASH_REDIS_REST_TOKEN: "mock_upstash_token",
    });

    const store = new OtpStore({
      getClient: () => adapter,
      keyPrefix: "upstash_test",
      hmacSecret: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });

    await store.issueOtp({
      purpose: "verify",
      email: "upstash@example.com",
      otp: "424242",
      enforceCooldown: true,
    });

    // Wrong OTP triggers INVALID via EVAL
    const bad = await store.verifyAndConsumeOtp({
      purpose: "verify",
      email: "upstash@example.com",
      otp: "000000",
    });
    assert.equal(bad, "INVALID");

    // Valid OTP triggers OK and deletes key via EVAL
    const good = await store.verifyAndConsumeOtp({
      purpose: "verify",
      email: "upstash@example.com",
      otp: "424242",
    });
    assert.equal(good, "OK");

    const evalCmds = recordedCommands.filter((c) => c[0] === "eval");
    assert.equal(evalCmds.length, 2);
    assert.equal(evalCmds[0][2], 2); // numkeys = 2 (otpKey, attemptsKey)
  });

  it("integrates @upstash/ratelimit with analytics disabled and surfaces 503 on outage", async () => {
    const adapter = createRedisAdapter({
      NODE_ENV: "production",
      UPSTASH_REDIS_REST_URL: baseUrl,
      UPSTASH_REDIS_REST_TOKEN: "mock_upstash_token",
    });

    const limiter = createDistributedRateLimiter({
      name: "upstash_login",
      max: 10,
      window: "15 m",
      keyGenerator: limitIdentifiers.byIp,
      failOpen: false,
      enableInTest: true,
      getClient: () => adapter,
      keyPrefix: "upstash_test",
      envObj: { NODE_ENV: "production" },
    });

    const makeRes = () => {
      const headers = new Map();
      return {
        statusCode: 200,
        body: null,
        headers,
        setHeader(k, v) {
          headers.set(k.toLowerCase(), v);
        },
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
    };

    // 1. Allowed request
    let nextCalled = false;
    const res1 = makeRes();
    await limiter({ ip: "198.51.100.2" }, res1, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(res1.headers.get("ratelimit-limit"), "10");

    // Verify no analytics commands were emitted
    assert.equal(
      recordedCommands.some((c) => String(c[0]).toLowerCase().includes("hincrby")),
      false
    );

    // 2. Blocked request from Upstash ratelimit response
    ratelimitBlocked = true;
    const res2 = makeRes();
    let blockedNext = false;
    await limiter({ ip: "198.51.100.2" }, res2, () => {
      blockedNext = true;
    });
    assert.equal(blockedNext, false);
    assert.equal(res2.statusCode, 429);

    // 3. Simulated Upstash outage on a non-cached IP -> fail-closed 503 without hanging
    ratelimitBlocked = false;
    forceServerError = true;
    const res3 = makeRes();
    let errNext = false;
    await limiter({ ip: "198.51.100.99" }, res3, () => {
      errNext = true;
    });
    assert.equal(errNext, false);
    assert.equal(res3.statusCode, 503);

    // Direct adapter evalScript wraps HTTP 500 into RedisUnavailableError
    await assert.rejects(
      () => adapter.evalScript("return 'OK'", ["k1"], ["a1"]),
      (err) => err instanceof RedisUnavailableError && err.statusCode === 503
    );
  });

  it("serializes SADD/SREM/SMEMBERS, HSET/HGET/HDEL/HGETALL, EXISTS, and EXPIRE cleanly and propagates HTTP 500 without secret leaks", async () => {
    const adapter = createRedisAdapter({
      NODE_ENV: "production",
      UPSTASH_REDIS_REST_URL: baseUrl,
      UPSTASH_REDIS_REST_TOKEN: "mock_upstash_token",
    });

    // Set commands
    assert.equal(await adapter.sadd("upstash:set", "12345", "alpha"), 2);
    assert.equal(await adapter.sadd("upstash:set", "alpha"), 0);
    const members = await adapter.smembers("upstash:set");
    assert.deepEqual(members.sort(), ["12345", "alpha"]);
    assert.equal(typeof members[0], "string");
    assert.equal(await adapter.srem("upstash:set", "alpha", "missing"), 1);
    assert.deepEqual(await adapter.smembers("upstash:set"), ["12345"]);

    // Hash commands (both field/value and map forms; numeric string preservation)
    assert.equal(await adapter.hset("upstash:hash", "pin", "007"), 1);
    assert.equal(await adapter.hset("upstash:hash", { meta: "ok", count: "42" }), 2);
    assert.equal(await adapter.hget("upstash:hash", "pin"), "007");
    assert.equal(await adapter.hget("upstash:hash", "absent"), null);
    assert.deepEqual(await adapter.hgetall("upstash:hash"), {
      pin: "007",
      meta: "ok",
      count: "42",
    });
    assert.deepEqual(await adapter.hgetall("upstash:missing_hash"), {});
    assert.equal(await adapter.hdel("upstash:hash", "pin", "nonexistent"), 1);
    assert.equal(await adapter.hget("upstash:hash", "pin"), null);

    // EXISTS & EXPIRE
    assert.equal(await adapter.exists("upstash:set", "upstash:hash", "upstash:nope"), 2);
    assert.equal(await adapter.expire("upstash:hash", 120), 1);
    assert.equal(await adapter.expire("upstash:nope", 120), 0);
    assert.equal(await adapter.ttl("upstash:hash"), 120);

    // Verify wire command shapes
    const saddCmd = recordedCommands.find((c) => c[0] === "sadd");
    assert.deepEqual(saddCmd, ["sadd", "upstash:set", "12345", "alpha"]);
    const hsetCmd = recordedCommands.find((c) => c[0] === "hset" && c.includes("pin"));
    assert.deepEqual(hsetCmd, ["hset", "upstash:hash", "pin", "007"]);

    // HTTP 500 surfaces sanitized RedisUnavailableError without leaking token/secret
    forceServerError = true;
    await assert.rejects(
      () => adapter.hgetall("upstash:hash"),
      (err) => {
        assert.ok(err instanceof RedisUnavailableError);
        assert.equal(err.statusCode, 503);
        assert.equal(err.message.includes("mock_upstash_token"), false);
        return true;
      }
    );
  });

  it("executes SessionStore create, touch, rotate, revoke, and error handling cleanly over Upstash REST adapter", async () => {
    const adapter = createRedisAdapter({
      NODE_ENV: "production",
      UPSTASH_REDIS_REST_URL: baseUrl,
      UPSTASH_REDIS_REST_TOKEN: "mock_upstash_token",
    });

    const store = new SessionStore({
      getClient: () => adapter,
      keyPrefix: "upstash_sess",
    });

    const uid = "11111111-1111-4111-8111-111111111111";
    const sid = "22222222-2222-4222-8222-222222222222";
    const nowSec = 1796360000;
    const absSec = nowSec + 86400;
    const payload = { sid, uid, av: 1, ct: "web", rm: false, gid: null, iat: nowSec, abs: absSec, seen: nowSec };

    assert.equal(
      await store.createSession({ digest: "d1", sessionId: sid, userId: uid, payload, ttlSeconds: 86400 }),
      "OK"
    );
    assert.equal(
      await store.createSession({ digest: "d1_other", sessionId: sid, userId: uid, payload, ttlSeconds: 86400 }),
      "DUPLICATE_SESSION_ID"
    );

    const touched = await store.touchSession({
      digest: "d1",
      sessionId: sid,
      userId: uid,
      nowSec: nowSec + 1000,
      absSec,
      idleTtlSeconds: 86400,
      updatedPayload: { ...payload, seen: nowSec + 1000 },
    });
    assert.equal(touched.status, "OK");
    assert.equal(touched.ttlSeconds, 85400);

    assert.equal(
      await store.rotateCredential({
        oldDigest: "d1",
        newDigest: "d2",
        sessionId: sid,
        userId: uid,
        newPayload: { ...payload, seen: nowSec + 1200 },
        nowSec: nowSec + 1200,
        absSec,
        idleTtlSeconds: 86400,
      }),
      "OK"
    );
    assert.equal(await store.findRawByDigest("d1"), null);
    assert.ok(await store.findRawByDigest("d2"));
    assert.equal(await store.revokeBySessionId(sid, uid), "OK");
    assert.equal(await store.findRawByDigest("d2"), null);

    // Also verify revokeAllForUser cleans up set + keys via Upstash adapter
    assert.equal(
      await store.createSession({ digest: "d3", sessionId: sid, userId: uid, payload, ttlSeconds: 86400 }),
      "OK"
    );
    const bulkRes = await store.revokeAllForUser(uid);
    assert.equal(bulkRes.revokedCount, 1);
    assert.equal(await store.findRawByDigest("d3"), null);

    forceServerError = true;
    await assert.rejects(
      () => store.revokeAllForUser(uid),
      (err) => err instanceof RedisUnavailableError && err.statusCode === 503
    );
  });
});
