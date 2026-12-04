import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "node:http";

process.env.NODE_ENV = "test";
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
process.env.SESSION_HMAC_SECRET =
  process.env.SESSION_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const { generateSessionToken } = await import("../infrastructure/security/sessionCrypto.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const sessionController = (await import("../controllers/sessionController.js")).default;

const { createRedisAdapter, RedisUnavailableError } = await import(
  "../infrastructure/redis/redisClient.js"
);
const {
  createDistributedRateLimiter,
  limitIdentifiers,
} = await import("../infrastructure/redis/rateLimiter.js");
const { createApp } = await import("../app.js");

const TEST_PREFIX = `test_rl_${crypto.randomUUID().slice(0, 8)}`;

function createMockRes() {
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
}

async function runMiddleware(mw, req) {
  const res = createMockRes();
  let nextCalled = false;
  await mw(req, res, () => {
    nextCalled = true;
  });
  return { res, nextCalled };
}

describe("Distributed Rate Limiter Against Local Docker Redis", () => {
  let redisClient;

  before(async () => {
    redisClient = createRedisAdapter({
      NODE_ENV: "test",
      REDIS_URL: process.env.REDIS_URL,
    });
    assert.equal(await redisClient.ping(), "PONG");
  });

  after(async () => {
    if (redisClient) {
      await redisClient.close();
    }
  });

  it("shares limits across independent limiter instances backed by Docker Redis", async () => {
    // Two separate limiter instances simulate two independent Vercel serverless containers
    const instanceA = createDistributedRateLimiter({
      name: "shared_auth",
      max: 3,
      window: "10 s",
      keyGenerator: limitIdentifiers.byIp,
      failOpen: false,
      enableInTest: true,
      getClient: () => redisClient,
      keyPrefix: TEST_PREFIX,
      envObj: { NODE_ENV: "test" },
    });

    const instanceB = createDistributedRateLimiter({
      name: "shared_auth",
      max: 3,
      window: "10 s",
      keyGenerator: limitIdentifiers.byIp,
      failOpen: false,
      enableInTest: true,
      getClient: () => redisClient,
      keyPrefix: TEST_PREFIX,
      envObj: { NODE_ENV: "test" },
    });

    const req = { ip: "203.0.113.10" };

    assert.equal((await runMiddleware(instanceA, req)).nextCalled, true);
    assert.equal((await runMiddleware(instanceB, req)).nextCalled, true);
    assert.equal((await runMiddleware(instanceA, req)).nextCalled, true);

    // 4th request across instance B must be rejected with 429
    const blocked = await runMiddleware(instanceB, req);
    assert.equal(blocked.nextCalled, false);
    assert.equal(blocked.res.statusCode, 429);
    assert.ok(blocked.res.headers.get("retry-after"));
  });

  it("isolates identifiers by normalized email + IP and recovers after window expiration", async () => {
    const limiter = createDistributedRateLimiter({
      name: "login_window",
      max: 2,
      window: "1 s",
      keyGenerator: limitIdentifiers.byIpAndEmail,
      failOpen: false,
      enableInTest: true,
      getClient: () => redisClient,
      keyPrefix: TEST_PREFIX,
      envObj: { NODE_ENV: "test" },
    });

    const aliceReq = { ip: "198.51.100.5", body: { usernameOrEmail: " Alice@Example.com " } };
    const bobReq = { ip: "198.51.100.5", body: { usernameOrEmail: "bob@example.com" } };

    assert.equal((await runMiddleware(limiter, aliceReq)).nextCalled, true);
    assert.equal((await runMiddleware(limiter, aliceReq)).nextCalled, true);
    assert.equal((await runMiddleware(limiter, aliceReq)).res.statusCode, 429);

    // Different email on the same IP is NOT locked out
    assert.equal((await runMiddleware(limiter, bobReq)).nextCalled, true);

    // After sliding window expires (2 * 1s to clear previous bucket weight cleanly), Alice recovers
    await new Promise((r) => setTimeout(r, 2100));
    assert.equal((await runMiddleware(limiter, aliceReq)).nextCalled, true);
  });

  it("extracts trusted req.ip and user ID identifiers cleanly without trusting raw forwarded headers", () => {
    const fakeReq = {
      ip: "192.0.2.44",
      headers: { "x-forwarded-for": "1.2.3.4, 5.6.7.8" },
      body: { email: "User@Test.com" },
      user: { id: "user-uuid-123" },
    };

    assert.equal(limitIdentifiers.byIp(fakeReq), "ip:192.0.2.44");
    assert.equal(limitIdentifiers.byUserOrIp(fakeReq), "user:user-uuid-123");
    assert.ok(limitIdentifiers.byIpAndEmail(fakeReq).startsWith("ip:192.0.2.44:id:"));
    assert.equal(limitIdentifiers.byIpAndEmail(fakeReq).includes("User@Test.com"), false);
  });

  it("fails closed (503) for sensitive limiters and fails open for ordinary API traffic when Redis is down", async () => {
    const brokenClient = {
      provider: "node-redis",
      async evalScript() {
        throw new RedisUnavailableError();
      },
    };

    const sensitiveLimiter = createDistributedRateLimiter({
      name: "sensitive_fail_closed",
      max: 5,
      window: "15 m",
      failOpen: false,
      enableInTest: true,
      getClient: () => brokenClient,
      keyPrefix: TEST_PREFIX,
      envObj: { NODE_ENV: "test" },
    });

    const ordinaryLimiter = createDistributedRateLimiter({
      name: "ordinary_fail_open",
      max: 200,
      window: "15 m",
      failOpen: true,
      enableInTest: true,
      getClient: () => brokenClient,
      keyPrefix: TEST_PREFIX,
      envObj: { NODE_ENV: "test" },
    });

    const sensitiveResult = await runMiddleware(sensitiveLimiter, { ip: "127.0.0.1" });
    assert.equal(sensitiveResult.nextCalled, false);
    assert.equal(sensitiveResult.res.statusCode, 503);

    const ordinaryResult = await runMiddleware(ordinaryLimiter, { ip: "127.0.0.1" });
    assert.equal(ordinaryResult.nextCalled, true);
  });

  it("enforces dedicated rate limits over Express HTTP routes via createApp", async () => {
    const app = createApp({
      enableRateLimitInTest: true,
      getRedisClient: () => redisClient,
      redisKeyPrefix: `${TEST_PREFIX}_http`,
      env: {
        NODE_ENV: "test",
        REDIS_KEY_PREFIX: `${TEST_PREFIX}_http`,
      },
    });

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // registerLimiter allows 5 requests per 15m per IP
      for (let i = 0; i < 5; i++) {
        const res = await fetch(`${baseUrl}/api/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}), // hits validation 400 after registerLimiter passes
        });
        assert.equal(res.status, 400);
        assert.equal(res.headers.get("ratelimit-limit"), "5");
      }

      const sixthRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const sixthBody = await sixthRes.json();
      assert.equal(sixthRes.status, 429);
      assert.equal(sixthBody.success, false);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it("enforces fail-closed 503 on expensive /api/session routes while keeping lightweight checkpoints fail-open", async () => {
    const brokenClient = {
      provider: "node-redis",
      async evalScript() {
        throw new RedisUnavailableError();
      },
    };

    const origFindById = userRepository.findById;
    const origCheckpoint = sessionController.checkpointProgress;
    userRepository.findById = async (id) => ({
      id,
      isActive: true,
      isEmailVerified: true,
      authVersion: 1,
      type: "user",
      accountType: "user",
      settings: { timezone: "UTC" },
    });
    sessionController.checkpointProgress = async (_req, res) =>
      res.status(200).json({ success: true, checkpointed: true });

    const fakeSession = {
      sid: "22222222-2222-4222-8222-222222222222",
      uid: "11111111-1111-4111-8111-111111111111",
      av: 1,
      ct: "electron",
      rm: false,
      gid: null,
      iat: Math.floor(Date.now() / 1000) - 60,
      abs: Math.floor(Date.now() / 1000) + 3600,
      seen: Math.floor(Date.now() / 1000),
    };

    const app = createApp({
      enableRateLimitInTest: true,
      getRedisClient: () => brokenClient,
      redisKeyPrefix: `${TEST_PREFIX}_sess`,
      sessionAuthService: {
        resolveCredential: async () => ({ valid: true, session: fakeSession, digest: "mock-digest" }),
        renewSessionIfNeeded: async () => ({ renewed: false }),
        revokeByToken: async () => ({ revoked: false }),
      },
      env: {
        NODE_ENV: "test",
        REDIS_KEY_PREFIX: `${TEST_PREFIX}_sess`,
        SESSION_HMAC_SECRET: process.env.SESSION_HMAC_SECRET,
      },
    });

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const token = generateSessionToken();

    try {
      const authHeaders = {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      };

      // Expensive routes must fail closed (503) when Redis rate limiter is unavailable
      for (const [method, path] of [
        ["GET", "/api/session/all"],
        ["GET", "/api/session/insights"],
        ["GET", "/api/session/history"],
        ["GET", "/api/session/today"],
        ["POST", "/api/session"],
      ]) {
        const res = await fetch(`${baseUrl}${path}`, { method, headers: authHeaders });
        assert.equal(res.status, 503, `${method} ${path} must fail closed with 503`);
      }

      // Lightweight timer checkpoint must fail open (200)
      const checkpointRes = await fetch(`${baseUrl}/api/session/sess-1/progress`, {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({}),
      });
      assert.equal(checkpointRes.status, 200);
      const body = await checkpointRes.json();
      assert.equal(body.checkpointed, true);
    } finally {
      userRepository.findById = origFindById;
      sessionController.checkpointProgress = origCheckpoint;
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
