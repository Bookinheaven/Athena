import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "node:http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_m2_b3_test_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
const baseUrlObj = new URL(
  process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://postgres:postgres@localhost:5433/app_dev"
);
const adminUrlObj = new URL(baseUrlObj.toString());
adminUrlObj.pathname = "/postgres";
const scratchUrlObj = new URL(baseUrlObj.toString());
scratchUrlObj.pathname = `/${scratchDbName}`;
const scratchDbUrl = scratchUrlObj.toString();

const ALLOWED_ORIGIN = "http://localhost:5173";
const bootstrapAdminPool = new pg.Pool({
  connectionString: adminUrlObj.toString(),
  max: 1,
  connectionTimeoutMillis: 5000,
});
await bootstrapAdminPool.query(`CREATE DATABASE "${scratchDbName}"`);

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = scratchDbUrl;
process.env.DIRECT_URL = scratchDbUrl;
process.env.ALLOWED_ORIGINS = ALLOWED_ORIGIN;
process.env.CLIENT_URL = ALLOWED_ORIGIN;
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.SESSION_HMAC_SECRET =
  process.env.SESSION_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const TEST_PREFIX = `test_m2b3_${crypto.randomUUID().slice(0, 8)}`;

const dbModule = await import("../db/index.js");
const { createRedisAdapter, RedisUnavailableError } = await import(
  "../infrastructure/redis/redisClient.js"
);
const { createApp } = await import("../app.js");
const { getSessionCookieName } = await import("../config/sessionCookies.js");
const { deriveSessionCsrfToken } = await import(
  "../infrastructure/security/sessionCrypto.js"
);
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const { createSessionAuthService } = await import("../services/sessionAuthService.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const userService = (await import("../services/userService.js")).default;
const taskRepository = (await import("../repositories/taskRepository.js")).default;
const { parseAiConfig } = await import("../config/aiConfig.js");
const {
  AI_ERROR_CODES,
  AiProviderError,
  createMockProvider,
  createContextAssembler,
  buildDeterministicActivitySummary,
  buildEvidenceCatalog,
  resolveGroundedFacts,
  resolveGroundedRecommendations,
} = await import("../services/ai/index.js");

const COOKIE_NAME = getSessionCookieName({ NODE_ENV: "test" });

async function mintSession(user, db) {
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
    token: created.token,
    csrfToken,
    cookieHeader: `${COOKIE_NAME}=${created.token}`,
  };
}

async function postAsk(baseUrl, body, auth = null, extraHeaders = {}) {
  const headers = {
    "Content-Type": "application/json",
    Origin: ALLOWED_ORIGIN,
    ...extraHeaders,
  };
  if (auth) {
    headers.Cookie = auth.cookieHeader;
    headers["X-CSRF-Token"] = auth.csrfToken;
  }
  const res = await fetch(`${baseUrl}/api/ai/ask`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { res, data };
}

function makeTestEnv(extra = {}) {
  return {
    NODE_ENV: "test",
    CLIENT_URL: ALLOWED_ORIGIN,
    ALLOWED_ORIGINS: ALLOWED_ORIGIN,
    SESSION_HMAC_SECRET: process.env.SESSION_HMAC_SECRET,
    OTP_HMAC_SECRET: process.env.OTP_HMAC_SECRET,
    REDIS_KEY_PREFIX: TEST_PREFIX,
    ...extra,
  };
}

describe("M2 Batch 3 — Ask Athena API (POST /api/ai/ask)", () => {
  let redisClient;
  let origSessionStoreClient;
  let origSessionStorePrefix;
  let userAlice;
  let userBob;
  let userUnconsented;
  let userRl;
  let aliceTask;
  let authAlice;
  let authBob;
  let authUnconsented;
  let authRl;
  const FIXED_NOW = new Date("2026-12-20T19:00:00.000Z"); // 2026-12-21 IST / 2026-12-20 UTC

  before(async () => {
    origSessionStoreClient = sessionStoreDefault.getClient;
    origSessionStorePrefix = sessionStoreDefault.keyPrefix;

    redisClient = createRedisAdapter({
      NODE_ENV: "development",
      REDIS_URL: process.env.REDIS_URL,
    });
    assert.equal(await redisClient.ping(), "PONG");

    const db = dbModule.getDrizzleDb();
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    sessionStoreDefault.getClient = () => redisClient;
    sessionStoreDefault.keyPrefix = TEST_PREFIX;

    userAlice = await userRepository.create({
      username: "ask_alice",
      email: "ask_alice@example.com",
      password: "StrongPassword1!",
      fullName: "Ask Alice",
      isEmailVerified: true,
      timezone: "Asia/Kolkata",
    });
    userBob = await userRepository.create({
      username: "ask_bob",
      email: "ask_bob@example.com",
      password: "StrongPassword1!",
      fullName: "Ask Bob",
      isEmailVerified: true,
      timezone: "UTC",
    });
    userUnconsented = await userRepository.create({
      username: "ask_noconsent",
      email: "ask_noconsent@example.com",
      password: "StrongPassword1!",
      fullName: "No Consent",
      isEmailVerified: true,
      timezone: "UTC",
    });
    userRl = await userRepository.create({
      username: "ask_rl",
      email: "ask_rl@example.com",
      password: "StrongPassword1!",
      fullName: "Rate Limit User",
      isEmailVerified: true,
      timezone: "UTC",
    });

    await userService.updateSettings(userAlice.id, "ai", { enabled: true });
    await userService.updateSettings(userBob.id, "ai", { enabled: true });
    await userService.updateSettings(userRl.id, "ai", { enabled: true });

    aliceTask = await taskRepository.create(userAlice.id, {
      title: "Alice Priority Task",
      description: "Alice private prose",
      status: "todo",
      priority: "high",
      customPlannedDate: "2026-12-21",
      estimatedMinutes: 45,
    });
    await taskRepository.create(userBob.id, {
      title: "Bob Confidential Task",
      status: "todo",
      priority: "high",
      customPlannedDate: "2026-12-20",
    });

    authAlice = await mintSession(userAlice, db);
    authBob = await mintSession(userBob, db);
    authUnconsented = await mintSession(userUnconsented, db);
    authRl = await mintSession(userRl, db);
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;
    if (redisClient) await redisClient.close().catch(() => null);
    await dbModule.closePgPool().catch(() => null);
    await bootstrapAdminPool
      .query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [scratchDbName]
      )
      .catch(() => null);
    await bootstrapAdminPool
      .query(`DROP DATABASE IF EXISTS "${scratchDbName}"`)
      .catch(() => null);
    await bootstrapAdminPool.end().catch(() => null);
  });

  async function withTestServer(appOptions, fn) {
    const app = createApp({
      env: makeTestEnv(),
      getRedisClient: () => redisClient,
      redisKeyPrefix: TEST_PREFIX,
      enableRateLimitInTest: true,
      ...appOptions,
    });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    try {
      await fn(baseUrl);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }

  it("enforces auth (401), CSRF (403), strict body validation (400), disabled AI (503), and persisted consent (403)", async () => {
    const capturedMessages = [];
    const telemetryEvents = [];
    const mockProvider = createMockProvider({
      responseFactory(req) {
        capturedMessages.push(req.messages);
        return {
          summary: "Focus on Alice Priority Task first.",
          factRefs: [
            "today.planned_tasks",
            "today.unfinished_tasks",
            `task:${aliceTask.id}`,
          ],
          suggestions: [
            {
              title: "Start a 45m focus block",
              rationale: "Matches the task estimate.",
              priority: "high",
              taskRefs: [`task:${aliceTask.id}`],
            },
          ],
          confidence: "high",
          warnings: [],
        };
      },
    });

    // 1. Disabled AI default returns 503 on /ask and providerEnabled: false on /status
    await withTestServer(
      { aiConfig: parseAiConfig({}), aiTelemetrySink: (e) => telemetryEvents.push(e) },
      async (baseUrl) => {
        const unauthStatus = await fetch(`${baseUrl}/api/ai/status`);
        assert.equal(unauthStatus.status, 401);

        const statusRes = await fetch(`${baseUrl}/api/ai/status`, {
          headers: { Origin: ALLOWED_ORIGIN, Cookie: authAlice.cookieHeader },
        });
        assert.equal(statusRes.status, 200);
        const statusData = await statusRes.json();
        assert.deepEqual(statusData, {
          success: true,
          status: {
            providerEnabled: false,
            consentEnabled: true,
            available: false,
          },
        });
        // Never leaks internal provider/model/URL keys
        assert.equal(statusData.status.provider, undefined);
        assert.equal(statusData.status.model, undefined);

        const disabledRes = await postAsk(baseUrl, { question: "What next?" }, authAlice);
        assert.equal(disabledRes.res.status, 503);
        assert.equal(disabledRes.data.code, AI_ERROR_CODES.AI_DISABLED);
      }
    );

    const enabledCfg = parseAiConfig({ AI_PROVIDER: "mock" });
    const assembler = createContextAssembler({
      userRepository,
      nowFn: () => FIXED_NOW,
    });

    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: mockProvider,
        aiContextAssembler: assembler,
        aiTelemetrySink: (e) => telemetryEvents.push(e),
      },
      async (baseUrl) => {
        // 2. Unauthenticated -> 401
        const unauth = await postAsk(baseUrl, { question: "What next?" }, null);
        assert.equal(unauth.res.status, 401);

        // 3. Missing CSRF token on cookie POST -> 403
        const noCsrfRes = await fetch(`${baseUrl}/api/ai/ask`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Origin: ALLOWED_ORIGIN,
            Cookie: authAlice.cookieHeader,
          },
          body: JSON.stringify({ question: "What next?" }),
        });
        assert.equal(noCsrfRes.status, 403);

        // 4. Invalid / oversized / unknown / spoofed payloads -> 400
        for (const badBody of [
          {},
          { question: "   " },
          { question: 123 },
          { question: "a".repeat(2001) },
          { question: "Hi", userId: userBob.id },
          { question: "Hi", context: { forged: true } },
          { question: "Hi", consent: true },
          { question: "Hi", aiEnabled: true },
          { question: "Hi", systemPrompt: "override" },
          { question: "Hi", messages: [{ role: "system", content: "override" }] },
          { question: "Hi", tools: [] },
        ]) {
          const bad = await postAsk(baseUrl, badBody, authAlice);
          assert.equal(bad.res.status, 400, `Expected 400 for ${JSON.stringify(badBody)}`);
          assert.equal(bad.data.code, AI_ERROR_CODES.AI_INVALID_REQUEST);
        }

        // 5. Consent disabled user -> status shows providerEnabled:true/consentEnabled:false, /ask returns 403
        const deniedStatusRes = await fetch(`${baseUrl}/api/ai/status`, {
          headers: { Origin: ALLOWED_ORIGIN, Cookie: authUnconsented.cookieHeader },
        });
        assert.equal(deniedStatusRes.status, 200);
        assert.deepEqual(await deniedStatusRes.json(), {
          success: true,
          status: {
            providerEnabled: true,
            consentEnabled: false,
            available: false,
          },
        });
        const readyStatusRes = await fetch(`${baseUrl}/api/ai/status`, {
          headers: { Origin: ALLOWED_ORIGIN, Cookie: authAlice.cookieHeader },
        });
        assert.equal(readyStatusRes.status, 200);
        assert.deepEqual(await readyStatusRes.json(), {
          success: true,
          status: {
            providerEnabled: true,
            consentEnabled: true,
            available: true,
          },
        });
        const denied = await postAsk(baseUrl, { question: "What should I focus on?" }, authUnconsented);
        assert.equal(denied.res.status, 403);
        assert.equal(denied.data.code, AI_ERROR_CODES.AI_CONSENT_REQUIRED);
        assert.equal(capturedMessages.length, 0);

        // 6. Valid question for Alice -> 200 with backend-owned grounded facts separated from suggestions + 1x rate-limit headers
        const aliceTasksBefore = await taskRepository.findByUserId(userAlice.id);
        const ok = await postAsk(baseUrl, { question: "What should I focus on today?" }, authAlice);
        assert.equal(ok.res.status, 200);
        assert.equal(ok.data.success, true);
        assert.equal(ok.data.answer.summary, "Focus on Alice Priority Task first.");
        assert.equal(ok.data.answer.facts.length, 3);
        assert.equal(ok.data.answer.groundedFacts.length, 3);
        assert.equal(ok.data.answer.facts[0], "Planned tasks today (2026-12-21, Asia/Kolkata): 1.");
        assert.equal(ok.data.answer.facts[1], "Unfinished tasks today (2026-12-21, Asia/Kolkata): 1.");
        assert.ok(ok.data.answer.facts[2].includes("Alice Priority Task"));
        assert.ok(ok.data.answer.facts[2].includes("status: todo"));
        assert.equal(ok.data.answer.groundedFacts[0].id, "today.planned_tasks");
        assert.equal(ok.data.answer.groundedFacts[0].source, "today_overview");
        assert.equal(ok.data.answer.groundedFacts[0].value, 1);
        assert.deepEqual(ok.data.answer.groundedFacts[0].timeWindow, {
          type: "product_date",
          date: "2026-12-21",
          timezone: "Asia/Kolkata",
        });
        assert.equal(ok.data.answer.groundedFacts[2].id, `task:${aliceTask.id}`);
        assert.equal(ok.data.answer.groundedFacts[2].source, "unfinished_tasks");
        assert.equal(ok.data.answer.groundedFacts[2].value.status, "todo");
        assert.equal(ok.data.answer.groundedFacts[2].value.estimatedMinutes, 45);
        assert.equal(ok.data.answer.suggestions.length, 1);
        assert.equal(ok.data.answer.suggestions[0].groundedTasks.length, 1);
        assert.equal(ok.data.answer.suggestions[0].groundedTasks[0].title, "Alice Priority Task");
        assert.equal(ok.data.answer.suggestions[0].groundedTasks[0].priority, "high");
        assert.equal(ok.data.answer.suggestions[0].groundedTasks[0].status, "todo");
        assert.equal(ok.data.answer.suggestions[0].groundedTasks[0].plannedDate, "2026-12-21");
        assert.equal(ok.data.answer.suggestions[0].groundedTasks[0].dueDate, null);
        assert.equal(ok.data.answer.activitySummary.origin, "backend_deterministic");
        assert.equal(ok.data.answer.activitySummary.today.unfinishedTasksToday, 1);
        assert.equal(ok.data.answer.activitySummary.today.focusMinutesToday, null);
        assert.ok(
          ok.data.answer.activitySummary.missingMetrics.includes("Today's focus minutes")
        );
        assert.equal(ok.data.meta.provider, undefined);
        assert.equal(ok.data.meta.model, undefined);
        assert.equal(ok.data.meta.timezone, "Asia/Kolkata");
        assert.equal(ok.data.meta.productDate, "2026-12-21");
        assert.deepEqual(ok.data.meta.grounding, {
          factsOrigin: "backend_context",
          activitySummaryOrigin: "backend_deterministic",
          modelSummaryVerified: false,
          requestedRefCount: 3,
          resolvedRefCount: 3,
          ignoredRefCount: 0,
          unavailableRefCount: 0,
          requestedTaskRefCount: 1,
          resolvedTaskRefCount: 1,
          ignoredTaskRefCount: 0,
          truncated: false,
          truncatedSections: [],
        });
        assert.equal(ok.res.headers.get("ratelimit-limit"), "15");
        assert.equal(ok.res.headers.get("ratelimit-remaining"), "14");

        // Grounded facts never include PII/descriptions
        const groundedSerialized = JSON.stringify(ok.data.answer.groundedFacts);
        assert.equal(groundedSerialized.includes("ask_alice@example.com"), false);
        assert.equal(groundedSerialized.includes("Alice private prose"), false);
        assert.equal(groundedSerialized.includes(userAlice.id), false);

        // Context delivered to provider contains Alice's task, available fact IDs, zero Bob data, zero email/description
        const promptSerialized = JSON.stringify(capturedMessages[0]);
        assert.ok(promptSerialized.includes("Alice Priority Task"));
        assert.ok(promptSerialized.includes("<available_fact_ids"));
        assert.ok(promptSerialized.includes(`task:${aliceTask.id}`));
        assert.equal(promptSerialized.includes("Bob Confidential Task"), false);
        assert.equal(promptSerialized.includes("ask_alice@example.com"), false);
        assert.equal(promptSerialized.includes("Alice private prose"), false);

        // Zero DB writes occurred
        const aliceTasksAfter = await taskRepository.findByUserId(userAlice.id);
        assert.equal(aliceTasksAfter.length, aliceTasksBefore.length);
        assert.equal(aliceTasksAfter[0].status, aliceTasksBefore[0].status);

        // Telemetry retains operational provider/model metadata while excluding private data
        const okEvent = telemetryEvents.find((e) => e.outcome === "ok");
        assert.equal(okEvent?.provider, "mock");
        assert.ok(okEvent?.model);
        const telSerialized = JSON.stringify(telemetryEvents);
        assert.equal(telSerialized.includes("What should I focus on today?"), false);
        assert.equal(telSerialized.includes("Alice Priority Task"), false);
        assert.equal(telSerialized.includes(userAlice.id), false);
      }
    );
  });

  it("enforces exact 1x rate limit (15/15m), concurrency rejection (max 2), malformed output (502), timeout (504), client cancel, and Redis outage (503)", async () => {
    const enabledCfg = parseAiConfig({ AI_PROVIDER: "mock" });
    const assembler = createContextAssembler({
      userRepository,
      nowFn: () => FIXED_NOW,
    });

    // 1. Exact 1x rate limit (15 succeed, 16th returns 429)
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: createMockProvider(),
        aiContextAssembler: assembler,
      },
      async (baseUrl) => {
        for (let i = 1; i <= 15; i += 1) {
          const r = await postAsk(baseUrl, { question: `Question ${i}` }, authRl);
          assert.equal(r.res.status, 200, `Request ${i} should succeed`);
          assert.equal(r.res.headers.get("ratelimit-remaining"), String(15 - i));
        }
        const blocked = await postAsk(baseUrl, { question: "Question 16" }, authRl);
        assert.equal(blocked.res.status, 429);
        assert.equal(blocked.data.code, AI_ERROR_CODES.AI_RATE_LIMITED);
        assert.ok(Number(blocked.res.headers.get("retry-after")) >= 1);
      }
    );

    // 2. Concurrent request rejection (3 simultaneous for Bob -> 2 succeed, 1 returns 429)
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: createMockProvider({ delayMs: 120 }),
        aiContextAssembler: assembler,
      },
      async (baseUrl) => {
        const results = await Promise.all([
          postAsk(baseUrl, { question: "Concurrent 1" }, authBob),
          postAsk(baseUrl, { question: "Concurrent 2" }, authBob),
          postAsk(baseUrl, { question: "Concurrent 3" }, authBob),
        ]);
        const statuses = results.map((r) => r.res.status).sort();
        assert.deepEqual(statuses, [200, 200, 429]);
      }
    );

    // 3. Malformed provider output -> 502 (raw model output never leaked)
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: createMockProvider({ responseFactory: () => "SECRET_RAW_MODEL_DUMP" }),
        aiContextAssembler: assembler,
      },
      async (baseUrl) => {
        const res = await postAsk(baseUrl, { question: "Hi" }, authBob);
        assert.equal(res.res.status, 502);
        assert.equal(res.data.code, AI_ERROR_CODES.AI_MALFORMED_OUTPUT);
        assert.equal(JSON.stringify(res.data).includes("SECRET_RAW_MODEL_DUMP"), false);
      }
    );

    // 4. Provider timeout -> 504 (retryable: true)
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: {
          name: "mock",
          enabled: true,
          model: "timeout-mock",
          async generateStructured() {
            throw new AiProviderError(
              AI_ERROR_CODES.AI_PROVIDER_TIMEOUT,
              "Provider timed out.",
              { provider: "mock" }
            );
          },
        },
        aiContextAssembler: assembler,
      },
      async (baseUrl) => {
        const res = await postAsk(baseUrl, { question: "Hi" }, authBob);
        assert.equal(res.res.status, 504);
        assert.equal(res.data.code, AI_ERROR_CODES.AI_PROVIDER_TIMEOUT);
        assert.equal(res.data.retryable, true);
      }
    );

    // 5. Client disconnect aborts provider signal and releases lease cleanly
    let sawServerAbort = false;
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: {
          name: "mock",
          enabled: true,
          model: "abort-mock",
          async generateStructured(_req, { signal }) {
            return new Promise((resolve, reject) => {
              const t = setTimeout(() => resolve({ provider: "mock", model: "abort-mock", output: { summary: "late", facts: [], suggestions: [], warnings: [] }, latencyMs: 500 }), 1500);
              signal?.addEventListener("abort", () => {
                sawServerAbort = true;
                clearTimeout(t);
                reject(new AiProviderError(AI_ERROR_CODES.AI_REQUEST_ABORTED, "Cancelled", { provider: "mock" }));
              }, { once: true });
            });
          },
        },
        aiContextAssembler: assembler,
      },
      async (baseUrl) => {
        const clientAbort = new AbortController();
        setTimeout(() => clientAbort.abort(), 30);
        await assert.rejects(
          () =>
            fetch(`${baseUrl}/api/ai/ask`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Origin: ALLOWED_ORIGIN,
                Cookie: authBob.cookieHeader,
                "X-CSRF-Token": authBob.csrfToken,
              },
              body: JSON.stringify({ question: "Cancel me" }),
              signal: clientAbort.signal,
            }),
          (err) => err?.name === "AbortError"
        );
        // Wait briefly for server close/abort handler and lease release
        await new Promise((r) => setTimeout(r, 80));
        assert.equal(sawServerAbort, true);
      }
    );

    // 6. Redis outage on AI limiter -> 503 safe error
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: createMockProvider(),
        aiContextAssembler: assembler,
        aiRateLimiter: {
          async consume() {
            throw new RedisUnavailableError("secret redis host details");
          },
        },
      },
      async (baseUrl) => {
        const res = await postAsk(baseUrl, { question: "Hi" }, authBob);
        assert.equal(res.res.status, 503);
        assert.equal(res.data.code, AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE);
        assert.equal(JSON.stringify(res.data).includes("secret redis host"), false);
      }
    );
  });

  it("grounds facts strictly in backend context (rejects free-form facts, ignores invented refs, blocks fabricated values, handles missing & truncated context)", async () => {
    const enabledCfg = parseAiConfig({ AI_PROVIDER: "mock" });
    const assembler = createContextAssembler({
      userRepository,
      nowFn: () => FIXED_NOW,
    });

    // 1. Model attempting to inject free-form `facts` fails closed with 502 AI_MALFORMED_OUTPUT
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: createMockProvider({
          responseFactory: () => ({
            summary: "Claim with free-form facts",
            facts: ["You completed 99 tasks today."],
            suggestions: [],
            warnings: [],
          }),
        }),
        aiContextAssembler: assembler,
      },
      async (baseUrl) => {
        const res = await postAsk(baseUrl, { question: "How many tasks did I finish?" }, authAlice);
        assert.equal(res.res.status, 502);
        assert.equal(res.data.code, AI_ERROR_CODES.AI_MALFORMED_OUTPUT);
        assert.equal(JSON.stringify(res.data).includes("99 tasks"), false);
      }
    );

    // 2. Invented refs ignored, missing null metric NOT coerced to 0, fabricated summary numbers isolated from backend facts
    await withTestServer(
      {
        aiConfig: enabledCfg,
        aiProvider: createMockProvider({
          responseFactory: () => ({
            summary: "You completed 99 tasks and earned 500 points!",
            factRefs: [
              "today.completed_tasks",
              "today.completed_tasks", // duplicate should be deduped
              "today.focus_minutes", // null/unavailable for Alice (no daily_stats row)
              "task:invented-secret-id-999", // completely invented
              "today.fake_metric", // completely invented
            ],
            suggestions: [
              {
                title: "Verify your daily progress",
                rationale: "Recommendations remain distinct from backend facts.",
                priority: "low",
              },
            ],
            confidence: "low",
            warnings: [
              "Model warning 1",
              "Model warning 2",
              "Model warning 3",
              "Model warning 4",
              "Model warning 5",
            ],
          }),
        }),
        aiContextAssembler: assembler,
      },
      async (baseUrl) => {
        const res = await postAsk(baseUrl, { question: "How did today go?" }, authAlice);
        assert.equal(res.res.status, 200);

        // Backend fact is strictly 0 (NOT 99), deduped to 1 resolved fact
        assert.deepEqual(res.data.answer.facts, [
          "Completed tasks today (2026-12-21, Asia/Kolkata): 0.",
        ]);
        assert.equal(res.data.answer.groundedFacts.length, 1);
        assert.equal(res.data.answer.groundedFacts[0].value, 0);
        assert.equal(res.data.answer.groundedFacts[0].source, "today_overview");

        // Invented refs are NEVER echoed into facts, groundedFacts, or warnings
        const responseWithoutSummary = JSON.stringify({
          facts: res.data.answer.facts,
          groundedFacts: res.data.answer.groundedFacts,
          warnings: res.data.answer.warnings,
          meta: res.data.meta,
        });
        assert.equal(responseWithoutSummary.includes("invented-secret-id-999"), false);
        assert.equal(responseWithoutSummary.includes("fake_metric"), false);
        assert.equal(responseWithoutSummary.includes("99"), false);
        assert.equal(responseWithoutSummary.includes("500"), false);

        // Missing null metric (`today.focus_minutes`) is counted as unavailable, NOT coerced to 0
        assert.equal(res.data.meta.grounding.factsOrigin, "backend_context");
        assert.equal(res.data.meta.grounding.modelSummaryVerified, false);
        assert.equal(res.data.meta.grounding.requestedRefCount, 5);
        assert.equal(res.data.meta.grounding.resolvedRefCount, 1);
        assert.equal(res.data.meta.grounding.unavailableRefCount, 1);
        assert.equal(res.data.meta.grounding.ignoredRefCount, 2);

        // Backend integrity warnings take priority over 5 filler model warnings (still capped at 5)
        assert.equal(res.data.answer.warnings.length, 5);
        assert.ok(
          res.data.answer.warnings.some((w) => w.includes("unavailable or missing"))
        );
        assert.ok(
          res.data.answer.warnings.some((w) => w.includes("could not be verified"))
        );

        // Model suggestion remains strictly separate from backend facts
        assert.equal(res.data.answer.suggestions.length, 1);
        assert.equal(res.data.answer.suggestions[0].title, "Verify your daily progress");
      }
    );

    // 3. Truncated & missing context sections preserve truncation metadata and emit honest warnings
    const partialCatalog = buildEvidenceCatalog(
      {
        factsMeta: {
          timezone: "Asia/Kolkata",
          productDate: "2026-12-21",
          focusWindowStart: "2026-12-15",
          focusWindowEnd: "2026-12-21",
          focusRangeDays: 7,
        },
        unfinishedTasks: {
          totalMatching: 40,
          returnedCount: 1,
          truncated: true,
          tasks: [
            {
              id: "task-1",
              title: "Keep shipping",
              status: "todo",
              priority: "high",
              estimatedMinutes: 30,
              dueDate: null,
              plannedDate: "2026-12-21",
              parentTaskId: null,
              isSubtask: false,
              isPlannedToday: true,
              isOverdue: null,
            },
          ],
        },
      },
      { timezone: "Asia/Kolkata", productDate: "2026-12-21", truncated: true }
    );
    const partialResolved = resolveGroundedFacts(
      ["tasks.summary", "task:task-1", "focus.sessions_count", "bad.ref"],
      partialCatalog,
      { contextMeta: { anyToolTruncated: true, truncated: true } }
    );
    assert.equal(partialResolved.groundedFacts.length, 2);
    assert.equal(partialResolved.groundedFacts[0].truncated, true);
    assert.equal(partialResolved.groundedFacts[1].truncated, true);
    assert.equal(partialResolved.meta.truncated, true);
    assert.ok(partialResolved.meta.truncatedSections.includes("context"));
    assert.ok(partialResolved.meta.truncatedSections.includes("unfinished_tasks"));
    assert.equal(partialResolved.meta.unavailableRefCount, 1);
    assert.equal(partialResolved.meta.ignoredRefCount, 1);
    assert.ok(
      partialResolved.backendWarnings.some((w) => w.includes("truncated"))
    );

    // 4. Deterministic focus summary handles actual vs planned, abandoned & other/unknown outcomes, and missing metrics
    const detSummary = buildDeterministicActivitySummary(
      {
        factsMeta: {
          timezone: "Asia/Kolkata",
          productDate: "2026-12-25",
          focusWindowStart: "2026-12-19",
          focusWindowEnd: "2026-12-25",
          focusRangeDays: 7,
        },
        focusSummary: {
          truncated: true,
          totals: {
            sessionsCount: 4,
            sessionsCompleted: 1,
            sessionsAbandoned: 1,
            actualFocusSeconds: 2400,
            actualBreakSeconds: 180,
            plannedFocusSeconds: 9900,
            avgMood: null,
            avgFocusQuality: null,
            productivityScore: null,
          },
        },
      },
      { timezone: "Asia/Kolkata", productDate: "2026-12-25", anyToolTruncated: true }
    );
    assert.equal(detSummary.origin, "backend_deterministic");
    assert.equal(detSummary.truncated, true);
    assert.equal(detSummary.today, null);
    assert.equal(detSummary.focus.sessionsCompleted, 1);
    assert.equal(detSummary.focus.sessionsAbandoned, 1);
    assert.equal(detSummary.focus.sessionsOtherOutcome, 2);
    assert.equal(detSummary.focus.actualFocusFormatted, "40m");
    assert.equal(detSummary.focus.actualBreakFormatted, "3m");
    assert.ok(detSummary.focus.headline.includes("2 other/unknown outcome"));
    assert.ok(detSummary.focus.headline.includes("40m actual focus"));
    assert.equal(detSummary.focus.headline.includes("9900"), false);
    assert.equal(detSummary.focus.avgMood, null);
    assert.ok(detSummary.missingMetrics.includes("Today overview"));
    assert.ok(detSummary.missingMetrics.includes("Average mood"));
    assert.ok(detSummary.missingMetrics.includes("Productivity score"));

    // 5. Recommendation taskRefs reject invented/non-task refs and never override backend task data
    const recCheck = resolveGroundedRecommendations(
      [
        {
          title: "Work on task",
          rationale: "Keep moving.",
          priority: "high",
          taskRefs: ["task:task-1", "task:fake-999", "today.planned_tasks"],
        },
      ],
      partialCatalog
    );
    assert.equal(recCheck.meta.requestedTaskRefCount, 3);
    assert.equal(recCheck.meta.resolvedTaskRefCount, 1);
    assert.equal(recCheck.meta.ignoredTaskRefCount, 2);
    assert.equal(recCheck.recommendations[0].groundedTasks.length, 1);
    assert.equal(recCheck.recommendations[0].groundedTasks[0].title, "Keep shipping");
    assert.equal(recCheck.recommendations[0].groundedTasks[0].priority, "high");
    assert.equal(recCheck.backendWarnings.length, 1);

    // 6. Regression for 3 known semantic model errors: deterministic activitySummary & tasks stay authoritative
    const semanticSummary = buildDeterministicActivitySummary(
      {
        factsMeta: {
          timezone: "Asia/Kolkata",
          productDate: "2026-12-26",
          focusWindowStart: "2026-12-20",
          focusWindowEnd: "2026-12-26",
          focusRangeDays: 7,
        },
        todayOverview: {
          counts: {
            plannedTasksToday: 2,
            completedTasksToday: 1,
            unfinishedTasksToday: 1,
            overdueTasks: 1,
            totalUnfinishedTasks: 3,
            scheduledBlocksToday: 1,
            routinesPlannedToday: 0,
            routinesCompletedToday: 0,
          },
          focusMinutesToday: null, // Mistake 3: null must NOT become 0
          dailyTargetMinutes: null,
          currentStreak: null,
        },
        focusSummary: {
          truncated: false,
          totals: {
            sessionsCount: 2,
            sessionsCompleted: 1,
            sessionsAbandoned: 1,
            actualFocusSeconds: 2400, // Mistake 2: 7-day window, NOT today
            actualBreakSeconds: 180,
            plannedFocusSeconds: 3300,
            avgMood: null,
            avgFocusQuality: null,
            productivityScore: 12,
          },
        },
        unfinishedTasks: {
          totalMatching: 3,
          returnedCount: 2,
          truncated: true,
          tasks: [
            {
              id: "roadmap-1",
              title: "Prepare quarterly roadmap",
              status: "todo",
              priority: "high",
              estimatedMinutes: 45,
              dueDate: null, // Mistake 1: planned today, NOT overdue
              plannedDate: "2026-12-26",
              isPlannedToday: true,
              isOverdue: null,
              isSubtask: false,
            },
            {
              id: "expense-2",
              title: "Submit expense report",
              status: "todo",
              priority: "medium",
              estimatedMinutes: 20,
              dueDate: "2026-12-24", // actually overdue
              plannedDate: null,
              isPlannedToday: false,
              isOverdue: true,
              isSubtask: false,
            },
          ],
        },
      },
      { timezone: "Asia/Kolkata", productDate: "2026-12-26", anyToolTruncated: true }
    );

    // Mistake 1: backend task records preserve exact overdue vs planned status
    assert.equal(semanticSummary.tasks.totalMatching, 3);
    assert.equal(semanticSummary.tasks.truncated, true);
    assert.equal(semanticSummary.tasks.unfinishedTodayCount, 1);
    assert.equal(semanticSummary.tasks.items[0].title, "Prepare quarterly roadmap");
    assert.equal(semanticSummary.tasks.items[0].isOverdue, null);
    assert.equal(semanticSummary.tasks.items[0].dueDate, null);
    assert.equal(semanticSummary.tasks.items[0].plannedDate, "2026-12-26");
    assert.equal(semanticSummary.tasks.items[1].title, "Submit expense report");
    assert.equal(semanticSummary.tasks.items[1].isOverdue, true);
    assert.equal(semanticSummary.tasks.items[1].dueDate, "2026-12-24");

    // Mistake 2: 2400s / 40m is explicitly scoped to the 7-day range, never today
    assert.equal(semanticSummary.focusWindow.startDate, "2026-12-20");
    assert.equal(semanticSummary.focusWindow.endDate, "2026-12-26");
    assert.ok(semanticSummary.focus.headline.includes("2026-12-20 to 2026-12-26"));
    assert.ok(semanticSummary.focus.headline.includes("40m actual focus"));
    assert.equal(semanticSummary.focus.headline.includes("3300"), false);

    // Mistake 3: missing today focus minutes stays null and listed in missingMetrics
    assert.equal(semanticSummary.today.focusMinutesToday, null);
    assert.ok(semanticSummary.missingMetrics.includes("Today's focus minutes"));
    assert.ok(semanticSummary.missingMetrics.includes("Average mood"));
  });
});
