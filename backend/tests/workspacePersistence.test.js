import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_cw3_test_${Date.now()}`;
const baseUrlObj = new URL(
  process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://postgres:postgres@localhost:5432/app_dev"
);
const adminUrlObj = new URL(baseUrlObj.toString());
adminUrlObj.pathname = "/postgres";
const scratchUrlObj = new URL(baseUrlObj.toString());
scratchUrlObj.pathname = `/${scratchDbName}`;
const scratchDbUrl = scratchUrlObj.toString();

const bootstrapAdminPool = new pg.Pool({
  connectionString: adminUrlObj.toString(),
  max: 1,
  connectionTimeoutMillis: 5000,
});
await bootstrapAdminPool.query(`CREATE DATABASE "${scratchDbName}"`);

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = scratchDbUrl;
process.env.DIRECT_URL = scratchDbUrl;
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.SESSION_HMAC_SECRET =
  process.env.SESSION_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const dbModule = await import("../db/index.js");
const { createApp } = await import("../app.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const { createSessionAuthService } = await import("../services/sessionAuthService.js");
const { deriveSessionCsrfToken } = await import("../infrastructure/security/sessionCrypto.js");
const { getSessionCookieName } = await import("../config/sessionCookies.js");
const { createDefaultWorkspacePayload } = await import("../config/workspaceContract.js");
const userRepository = (await import("../repositories/userRepository.js")).default;

const TEST_PREFIX = `test_cw3_${crypto.randomUUID().slice(0, 8)}`;

async function requestJson(baseUrl, pathname, { method = "GET", headers = {}, body } = {}) {
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

describe("CW-3 — Account-Scoped Workspace Persistence (PostgreSQL + Redis)", () => {
  let pool;
  let db;
  let redisClient;
  let server;
  let baseUrl;
  let userA;
  let userB;
  let authA;
  let authB;

  const origSessionStoreClient = sessionStoreDefault.getClient;
  const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
  const cookieName = getSessionCookieName(process.env);

  async function mintSession(user) {
    const authSessionRepo = new AuthSessionRepository({ getDb: () => db });
    const sessionAuthService = createSessionAuthService({
      sessionStore: sessionStoreDefault,
      authSessionRepository: authSessionRepo,
      hmacSecret: process.env.SESSION_HMAC_SECRET,
    });
    const created = await sessionAuthService.createSession({
      userId: user.id,
      authVersion: user.authVersion || 1,
      clientType: "web",
      rememberMe: false,
      userAgent: "TestAgent/1.0",
    });
    const csrfToken = deriveSessionCsrfToken(created.sessionId, process.env.SESSION_HMAC_SECRET);
    return {
      cookie: `${cookieName}=${created.token}`,
      csrfToken,
      headers: {
        Cookie: `${cookieName}=${created.token}`,
        "X-CSRF-Token": csrfToken,
        "x-account-id": user.id,
        Origin: "http://localhost:5173",
      },
      readHeaders: {
        Cookie: `${cookieName}=${created.token}`,
        "x-account-id": user.id,
      },
    };
  }

  before(async () => {
    redisClient = createRedisAdapter({
      NODE_ENV: "development",
      REDIS_URL: process.env.REDIS_URL,
    });
    assert.equal(await redisClient.ping(), "PONG");

    pool = dbModule.getPgPool();
    db = dbModule.getDrizzleDb();
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    sessionStoreDefault.getClient = () => redisClient;
    sessionStoreDefault.keyPrefix = TEST_PREFIX;

    userA = await userRepository.create({
      username: "cw3_alice",
      email: "cw3_alice@example.com",
      password: "StrongPassword1!",
      fullName: "Alice CW3",
      isEmailVerified: true,
    });
    userB = await userRepository.create({
      username: "cw3_bob",
      email: "cw3_bob@example.com",
      password: "StrongPassword1!",
      fullName: "Bob CW3",
      isEmailVerified: true,
    });

    authA = await mintSession(userA);
    authB = await mintSession(userB);

    const app = createApp({
      getRedisClient: () => redisClient,
      redisKeyPrefix: TEST_PREFIX,
      env: { ...process.env, ALLOWED_ORIGINS: "http://localhost:5173" },
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (redisClient) {
      await redisClient.close().catch(() => null);
    }
    await dbModule.closePgPool().catch(() => null);
    await bootstrapAdminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [scratchDbName]
    );
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`);
    await bootstrapAdminPool.end();
  });

  it("enforces authentication, CSRF, and account-header mismatch checks", async () => {
    const unauth = await requestJson(baseUrl, "/api/user/workspaces/focus_custom");
    assert.equal(unauth.status, 401);

    // Missing CSRF token on unsafe PUT
    const noCsrf = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      method: "PUT",
      headers: authA.readHeaders,
      body: { expectedRevision: 0, workspace: createDefaultWorkspacePayload("focus_custom") },
    });
    assert.equal(noCsrf.status, 403);

    // Account header mismatch (User A session claiming User B account)
    const mismatch = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      method: "GET",
      headers: {
        Cookie: authA.cookie,
        "x-account-id": userB.id,
      },
    });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.data?.code, "ACCOUNT_CONTEXT_MISMATCH");
  });

  it("GET empty workspace returns revision 0 and null workspace", async () => {
    const res = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      headers: authA.readHeaders,
    });
    assert.equal(res.status, 200);
    assert.deepEqual(res.data, {
      success: true,
      workspace: null,
      revision: 0,
      updatedAt: null,
    });
  });

  it("creates revision 1, increments monotonically, preserves CW-2 clock theme, and rejects stale writes with 409", async () => {
    const ws1 = createDefaultWorkspacePayload("focus_custom");
    const timer = ws1.instances.find((i) => i.type === "timer");
    timer.config.clockTheme = "segmented";
    timer.config.dialSize = "large";
    timer.config.showAmbientGlow = true;
    timer.config.glowIntensity = "vivid";
    timer.layout.anchorX = 0.5;
    timer.layout.referenceWidth = 1440;

    // First PUT creates revision 1
    const first = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      method: "PUT",
      headers: authA.headers,
      body: { expectedRevision: 0, workspace: ws1 },
    });
    assert.equal(first.status, 200);
    assert.equal(first.data.revision, 1);
    assert.ok(first.data.updatedAt);
    assert.equal(
      first.data.workspace.instances.find((i) => i.type === "timer").config.clockTheme,
      "segmented"
    );

    // Subsequent PUT increments to revision 2
    const ws2 = structuredClone(first.data.workspace);
    ws2.instances.find((i) => i.type === "timer").config.clockTheme = "digital";
    const second = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      method: "PUT",
      headers: authA.headers,
      body: { expectedRevision: 1, workspace: ws2 },
    });
    assert.equal(second.status, 200);
    assert.equal(second.data.revision, 2);

    // Stale revision 1 returns 409 WORKSPACE_REVISION_CONFLICT with latest server state
    const stale = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      method: "PUT",
      headers: authA.headers,
      body: { expectedRevision: 1, workspace: ws1 },
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, "WORKSPACE_REVISION_CONFLICT");
    assert.equal(stale.data.revision, 2);
    assert.equal(
      stale.data.workspace.instances.find((i) => i.type === "timer").config.clockTheme,
      "digital"
    );

    // Reset preserves monotonic revision (2 -> 3) instead of deleting row or resetting to 0
    const resetRes = await requestJson(baseUrl, "/api/user/workspaces/focus_custom/reset", {
      method: "POST",
      headers: authA.headers,
      body: { expectedRevision: 2 },
    });
    assert.equal(resetRes.status, 200);
    assert.equal(resetRes.data.revision, 3);
    assert.equal(
      resetRes.data.workspace.instances.find((i) => i.type === "timer").config.clockTheme,
      "classic"
    );

    // Stale reset also returns 409
    const staleReset = await requestJson(baseUrl, "/api/user/workspaces/focus_custom/reset", {
      method: "POST",
      headers: authA.headers,
      body: { expectedRevision: 2 },
    });
    assert.equal(staleReset.status, 409);
    assert.equal(staleReset.data.code, "WORKSPACE_REVISION_CONFLICT");
    assert.equal(staleReset.data.revision, 3);
  });

  it("isolates User A and User B workspaces strictly", async () => {
    const bobGet = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      headers: authB.readHeaders,
    });
    assert.equal(bobGet.status, 200);
    assert.equal(bobGet.data.revision, 0);
    assert.equal(bobGet.data.workspace, null);

    // Concurrent first writes for Bob (expectedRevision: 0) -> exactly one wins, one gets 409
    const bobWs1 = createDefaultWorkspacePayload("focus_custom");
    bobWs1.instances.find((i) => i.type === "timer").config.clockTheme = "minimal";
    const bobWs2 = createDefaultWorkspacePayload("focus_custom");
    bobWs2.instances.find((i) => i.type === "timer").config.clockTheme = "digital";

    const [r1, r2] = await Promise.all([
      requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
        method: "PUT",
        headers: authB.headers,
        body: { expectedRevision: 0, workspace: bobWs1 },
      }),
      requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
        method: "PUT",
        headers: authB.headers,
        body: { expectedRevision: 0, workspace: bobWs2 },
      }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);

    const winner = r1.status === 200 ? r1 : r2;
    assert.equal(winner.data.revision, 1);

    // Concurrent updates against revision 1 -> exactly one wins (rev 2), one gets 409
    const [u1, u2] = await Promise.all([
      requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
        method: "PUT",
        headers: authB.headers,
        body: { expectedRevision: 1, workspace: bobWs1 },
      }),
      requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
        method: "PUT",
        headers: authB.headers,
        body: { expectedRevision: 1, workspace: bobWs2 },
      }),
    ]);
    assert.deepEqual([u1.status, u2.status].sort(), [200, 409]);
  });

  it("rejects invalid workspace keys, types, IDs, dimensions, instance limits, prototype keys, and oversized payloads", async () => {
    const badKey = await requestJson(baseUrl, "/api/user/workspaces/unknown_key", {
      headers: authA.readHeaders,
    });
    assert.equal(badKey.status, 400);

    // Unknown component type
    const badType = createDefaultWorkspacePayload("focus_custom");
    badType.instances.push({
      id: "evil-1",
      type: "script_runner",
      visible: true,
      layout: { x: 16, y: 16, width: 320, height: 200, zIndex: 1 },
      config: {},
    });
    assert.equal(
      (
        await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
          method: "PUT",
          headers: authA.headers,
          body: { expectedRevision: 3, workspace: badType },
        })
      ).status,
      400
    );

    // Instance ID equals component type
    const idEqualsType = createDefaultWorkspacePayload("focus_custom");
    idEqualsType.instances[0].id = idEqualsType.instances[0].type;
    assert.equal(
      (
        await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
          method: "PUT",
          headers: authA.headers,
          body: { expectedRevision: 3, workspace: idEqualsType },
        })
      ).status,
      400
    );

    // Exceeds per-type maxInstances (3 timers > max 2)
    const tooManyTimers = createDefaultWorkspacePayload("focus_custom");
    const timerBase = tooManyTimers.instances.find((i) => i.type === "timer");
    tooManyTimers.instances.push({ ...structuredClone(timerBase), id: "timer-extra-1" });
    tooManyTimers.instances.push({ ...structuredClone(timerBase), id: "timer-extra-2" });
    assert.equal(
      (
        await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
          method: "PUT",
          headers: authA.headers,
          body: { expectedRevision: 3, workspace: tooManyTimers },
        })
      ).status,
      400
    );

    // Out-of-bounds dimension
    const badDim = createDefaultWorkspacePayload("focus_custom");
    badDim.instances.find((i) => i.type === "timer").layout.width = 5000;
    assert.equal(
      (
        await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
          method: "PUT",
          headers: authA.headers,
          body: { expectedRevision: 3, workspace: badDim },
        })
      ).status,
      400
    );

    // Invalid clockTheme enum
    const badTheme = createDefaultWorkspacePayload("focus_custom");
    badTheme.instances.find((i) => i.type === "timer").config.clockTheme = "hacked";
    assert.equal(
      (
        await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
          method: "PUT",
          headers: authA.headers,
          body: { expectedRevision: 3, workspace: badTheme },
        })
      ).status,
      400
    );

    // Forbidden prototype key sent in raw JSON string
    const rawProtoPayload = `{"expectedRevision":3,"workspace":{"format":"athena.workspace","schemaVersion":1,"instances":[{"id":"t-1","type":"timer","visible":true,"layout":{"x":16,"y":16,"width":352,"height":416,"zIndex":1},"config":{"__proto__":{"polluted":true}}}]}}`;
    const protoRes = await fetch(`${baseUrl}/api/user/workspaces/focus_custom`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authA.headers },
      body: rawProtoPayload,
    });
    assert.equal(protoRes.status, 400);

    // Oversized payload (> 64 KB)
    const oversized = createDefaultWorkspacePayload("focus_custom");
    oversized.instances[0].config.extraPad = "x".repeat(70000);
    const oversizedRes = await requestJson(baseUrl, "/api/user/workspaces/focus_custom", {
      method: "PUT",
      headers: authA.headers,
      body: { expectedRevision: 3, workspace: oversized },
    });
    assert.equal(oversizedRes.status, 413);
  });
});
