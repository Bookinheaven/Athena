import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import http from "node:http";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load local .env first without initializing app singletons, then switch DATABASE_URL to isolated scratch DB
dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_p4b3_test_${Date.now()}`;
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
const schema = await import("../db/schema/index.js");
const { createRedisAdapter, RedisUnavailableError } = await import(
  "../infrastructure/redis/redisClient.js"
);
const { createApp } = await import("../app.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const AuthService = (await import("../services/authService.js")).default;
const AdminController = (await import("../controllers/adminController.js")).default;
const otpStoreModule = await import("../infrastructure/redis/otpStore.js");
const EmailService = (await import("../services/emailService.js")).default;
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const { setUserRole } = await import("../scripts/manageUserRole.js");

const TEST_PREFIX = `test_http_auth_${crypto.randomUUID().slice(0, 8)}`;
const ALLOWED_WEB_ORIGIN = "http://localhost:5173";

function parseSetCookieHeader(rawSetCookies = []) {
  const map = new Map();
  for (const line of rawSetCookies) {
    const parts = line.split(";").map((p) => p.trim());
    const [nv, ...attrs] = parts;
    const eqIdx = nv.indexOf("=");
    if (eqIdx === -1) continue;
    const name = nv.slice(0, eqIdx);
    const value = nv.slice(eqIdx + 1);
    map.set(name, { value, raw: line, attrs: attrs.map((a) => a.toLowerCase()) });
  }
  return map;
}

describe("Phase 4B.3 Backend Opaque Authentication, CSRF, Electron, Devices & Revocation", () => {
  let testPool;
  let testDb;
  let redisClient;
  let authSessionRepo;
  let server1;
  let server2;
  let baseUrl1;
  let baseUrl2;

  let clockMs = 1796360000 * 1000;
  const origSessionStoreClient = sessionStoreDefault.getClient;
  const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
  const origOtpClient = otpStoreModule.default.getClient;
  const origOtpPrefix = otpStoreModule.default.keyPrefix;
  const origSendReset = EmailService.sendPasswordResetOTP;

  let regularUser;
  let secondUser;
  let adminUser;
  let unverifiedUser;
  let inactiveUser;

  async function seedUsers() {
    await testDb.delete(schema.authSessions);
    await testDb.delete(schema.users);

    regularUser = await userRepository.create({
      username: "webuser",
      email: "webuser@example.com",
      password: "StrongPassword1!",
      fullName: "Web User",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
    });

    secondUser = await userRepository.create({
      username: "otheruser",
      email: "otheruser@example.com",
      password: "StrongPassword1!",
      fullName: "Other User",
      accountType: "user",
      isEmailVerified: true,
      isActive: true,
    });

    adminUser = await userRepository.create({
      username: "bossadmin",
      email: "bossadmin@example.com",
      password: "StrongPassword1!",
      fullName: "Boss Admin",
      accountType: "admin",
      isEmailVerified: true,
      isActive: true,
    });

    unverifiedUser = await userRepository.create({
      username: "unverified",
      email: "unverified@example.com",
      password: "StrongPassword1!",
      fullName: "Unverified User",
      accountType: "user",
      isEmailVerified: false,
      isActive: true,
    });

    inactiveUser = await userRepository.create({
      username: "inactive",
      email: "inactive@example.com",
      password: "StrongPassword1!",
      fullName: "Inactive User",
      accountType: "user",
      isEmailVerified: true,
      isActive: false,
    });
  }

  function startTestApp(appOpts = {}) {
    return createApp({
      env: {
        NODE_ENV: "test",
        CLIENT_URL: ALLOWED_WEB_ORIGIN,
        ALLOWED_ORIGINS: ALLOWED_WEB_ORIGIN,
        SESSION_HMAC_SECRET: process.env.SESSION_HMAC_SECRET,
        OTP_HMAC_SECRET: process.env.OTP_HMAC_SECRET,
        REDIS_KEY_PREFIX: TEST_PREFIX,
        SESSION_RENEWAL_INTERVAL_SECONDS: 900,
      },
      getRedisClient: appOpts.getRedisClient || (() => redisClient),
      getPool: appOpts.getPool || (() => testPool),
      getDb: appOpts.getDb || (() => testDb),
      userRepository: appOpts.userRepository || userRepository,
      authSessionRepository: authSessionRepo,
      redisKeyPrefix: TEST_PREFIX,
      nowFn: () => clockMs,
      registerExtraRoutes(appInstance, { sessionAuth }) {
        appInstance.get("/api/_test/user-only", sessionAuth.sessionAuth, (req, res) => {
          res.json({ success: true, userId: req.user.id, role: req.auth.role, tz: req.timezone });
        });
        appInstance.get("/api/_test/admin-only", sessionAuth.sessionAdminAuth, (req, res) => {
          res.json({ success: true, adminId: req.user.id, role: req.auth.role, tz: req.timezone });
        });
      },
      ...appOpts,
    });
  }

  before(async () => {
    redisClient = createRedisAdapter({
      NODE_ENV: "development",
      REDIS_URL: process.env.REDIS_URL,
    });
    assert.equal(await redisClient.ping(), "PONG");

    testPool = dbModule.getPgPool();
    testDb = dbModule.getDrizzleDb();

    await migrate(testDb, { migrationsFolder: path.resolve(__dirname, "../db/migrations") });

    sessionStoreDefault.getClient = () => redisClient;
    sessionStoreDefault.keyPrefix = TEST_PREFIX;
    otpStoreModule.default.getClient = () => redisClient;
    otpStoreModule.default.keyPrefix = `${TEST_PREFIX}_otp`;
    authSessionRepo = new AuthSessionRepository({ getDb: () => testDb });

    const app1 = startTestApp();
    const app2 = startTestApp();

    server1 = http.createServer(app1);
    server2 = http.createServer(app2);
    await new Promise((r) => server1.listen(0, "127.0.0.1", r));
    await new Promise((r) => server2.listen(0, "127.0.0.1", r));
    baseUrl1 = `http://127.0.0.1:${server1.address().port}`;
    baseUrl2 = `http://127.0.0.1:${server2.address().port}`;
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;
    otpStoreModule.default.getClient = origOtpClient;
    otpStoreModule.default.keyPrefix = origOtpPrefix;
    EmailService.sendPasswordResetOTP = origSendReset;

    if (server1) await new Promise((r) => server1.close(r));
    if (server2) await new Promise((r) => server2.close(r));
    if (redisClient) await redisClient.close().catch(() => null);
    await dbModule.closePgPool().catch(() => null);

    await bootstrapAdminPool
      .query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [scratchDbName]
      )
      .catch(() => null);
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`).catch(() => null);
    await bootstrapAdminPool.end().catch(() => null);
  });

  beforeEach(async () => {
    clockMs = 1796360000 * 1000;
    await seedUsers();
  });

  it("handles web opaque login, cookie flags, CSRF enforcement, /auth/me, expiration, and logout", async () => {
    // 1. Invalid password -> 401
    const badPw = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "WrongPassword1!" }),
    });
    assert.equal(badPw.status, 401);

    // 2. Unverified email -> no cookie, verification notice
    const unverifiedRes = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "unverified@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(unverifiedRes.status, 200);
    const unverifiedJson = await unverifiedRes.json();
    assert.equal(unverifiedJson.success, false);
    assert.equal(unverifiedRes.headers.getSetCookie().length, 0);

    // 3. Inactive user -> 401
    const inactiveRes = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "inactive@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(inactiveRes.status, 401);

    // 4. Valid web login -> HttpOnly SameSite=Lax Path=/ cookies (app_sid + app_ag), NO raw token in JSON
    const loginRes = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 Chrome/129.0 Linux" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!", rememberMe: false }),
    });
    assert.equal(loginRes.status, 200);
    const cookies = parseSetCookieHeader(loginRes.headers.getSetCookie());
    const sidCookie = cookies.get("app_sid");
    const agCookie = cookies.get("app_ag");
    assert.ok(sidCookie && sidCookie.value.startsWith("sid_"));
    assert.ok(agCookie && agCookie.value.startsWith("grp_"));
    assert.ok(sidCookie.attrs.includes("httponly"));
    assert.ok(sidCookie.attrs.includes("samesite=lax"));
    assert.ok(sidCookie.attrs.includes("path=/"));
    assert.equal(sidCookie.attrs.some((a) => a.startsWith("domain=")), false);

    const loginJson = await loginRes.json();
    assert.equal(loginJson.success, true);
    assert.equal(loginJson.token, undefined);
    assert.equal(loginJson.sessionToken, undefined);
    assert.ok(loginJson.csrfToken);
    assert.ok(loginJson.groupCsrfToken);
    assert.equal(loginJson.user.password, undefined);
    assert.equal(loginJson.user.authVersion, undefined);

    const cookieHeader = `app_sid=${sidCookie.value}; app_ag=${agCookie.value}`;

    // 5. Valid GET /auth/me & cross-instance validation on server2!
    const meRes = await fetch(`${baseUrl2}/api/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.user.id, regularUser.id);
    assert.equal(meJson.csrfToken, loginJson.csrfToken);

    // 6. x-account-id mismatch returns 409
    const mismatchRes = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: { Cookie: cookieHeader, "x-account-id": secondUser.id },
    });
    assert.equal(mismatchRes.status, 409);

    // 7. CSRF enforcement on unsafe cookie-authenticated methods (even if spoofed x-client-platform header is sent!)
    const spoofedHeaderAttempt = await fetch(`${baseUrl1}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: ALLOWED_WEB_ORIGIN,
        "x-client-platform": "electron",
      },
    });
    assert.equal(spoofedHeaderAttempt.status, 403);

    const noCsrf = await fetch(`${baseUrl1}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: cookieHeader, Origin: ALLOWED_WEB_ORIGIN },
    });
    assert.equal(noCsrf.status, 403);

    const badCsrf = await fetch(`${baseUrl1}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: ALLOWED_WEB_ORIGIN,
        "X-CSRF-Token": "00000000000000000000000000000000",
      },
    });
    assert.equal(badCsrf.status, 403);

    const crossSite = await fetch(`${baseUrl1}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: ALLOWED_WEB_ORIGIN,
        "Sec-Fetch-Site": "cross-site",
        "X-CSRF-Token": loginJson.csrfToken,
      },
    });
    assert.equal(crossSite.status, 403);

    const noOrigin = await fetch(`${baseUrl1}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        "X-CSRF-Token": loginJson.csrfToken,
      },
    });
    assert.equal(noOrigin.status, 403);

    // 8. Valid logout clears cookie with identical attributes and invalidates session across instances
    const logoutRes = await fetch(`${baseUrl2}/api/auth/logout`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: ALLOWED_WEB_ORIGIN,
        "Sec-Fetch-Site": "same-origin",
        "X-CSRF-Token": loginJson.csrfToken,
      },
    });
    assert.equal(logoutRes.status, 200);
    const clearedCookies = parseSetCookieHeader(logoutRes.headers.getSetCookie());
    const clearedSid = clearedCookies.get("app_sid");
    assert.ok(clearedSid);
    assert.equal(clearedSid.value, "");
    assert.ok(clearedSid.attrs.includes("httponly"));
    assert.ok(clearedSid.attrs.includes("samesite=lax"));
    assert.ok(clearedSid.attrs.includes("path=/"));

    const afterLogoutMe = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: { Cookie: cookieHeader },
    });
    assert.equal(afterLogoutMe.status, 401);

    // 9. Expired session check & invalid cookie check
    const expLogin = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!", rememberMe: false }),
    });
    const expCookie = parseSetCookieHeader(expLogin.headers.getSetCookie()).get("app_sid").value;
    clockMs += 25 * 3600 * 1000;
    const expMe = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: { Cookie: `app_sid=${expCookie}` },
    });
    assert.equal(expMe.status, 401);

    const garbageMe = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: { Cookie: "app_sid=sid_invalid_token_value" },
    });
    assert.equal(garbageMe.status, 401);
  });

  it("sets __Host-app_sid and __Host-app_ag in production and enforces Electron isolation & precedence", async () => {
    const prodApp = startTestApp({
      env: {
        NODE_ENV: "production",
        CLIENT_URL: "https://app.example.com",
        ALLOWED_ORIGINS: "https://app.example.com",
        SESSION_HMAC_SECRET: process.env.SESSION_HMAC_SECRET,
        OTP_HMAC_SECRET: process.env.OTP_HMAC_SECRET,
        REDIS_KEY_PREFIX: `${TEST_PREFIX}_prod`,
      },
      redisKeyPrefix: `${TEST_PREFIX}_prod`,
    });
    const prodSrv = http.createServer(prodApp);
    await new Promise((r) => prodSrv.listen(0, "127.0.0.1", r));
    const prodUrl = `http://127.0.0.1:${prodSrv.address().port}`;

    try {
      const prodLogin = await fetch(`${prodUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!", rememberMe: true }),
      });
      assert.equal(prodLogin.status, 200);
      const prodCookies = parseSetCookieHeader(prodLogin.headers.getSetCookie());
      const hostCookie = prodCookies.get("__Host-app_sid");
      const hostGroupCookie = prodCookies.get("__Host-app_ag");
      assert.ok(hostCookie);
      assert.ok(hostGroupCookie);
      assert.ok(hostCookie.attrs.includes("secure"));
      assert.ok(hostCookie.attrs.includes("httponly"));
      assert.ok(hostCookie.attrs.includes("samesite=lax"));
      assert.ok(hostCookie.attrs.includes("path=/"));
      assert.equal(hostCookie.attrs.some((a) => a.startsWith("domain=")), false);
      assert.ok(hostGroupCookie.attrs.includes("secure"));
      assert.ok(hostGroupCookie.attrs.includes("httponly"));
    } finally {
      await new Promise((r) => prodSrv.close(r));
    }

    // Desktop login rejects browser-origin headers and OPTIONS preflight without CORS allow headers
    const browserAttempt = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: ALLOWED_WEB_ORIGIN },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(browserAttempt.status, 403);
    assert.equal(browserAttempt.headers.get("access-control-allow-origin"), null);

    const preflightAttempt = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "OPTIONS",
      headers: { Origin: ALLOWED_WEB_ORIGIN },
    });
    assert.equal(preflightAttempt.status, 403);
    assert.equal(preflightAttempt.headers.get("access-control-allow-origin"), null);

    // Valid desktop login (including Electron 43 / Chromium net.fetch headers Sec-Fetch-Site: none, Sec-Fetch-Mode: no-cors, Sec-Fetch-Dest: empty)
    const desktopLogin = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-client-platform": "electron-linux",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Mode": "no-cors",
        "Sec-Fetch-Dest": "empty",
      },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(desktopLogin.status, 200);

    // Same-origin browser Fetch Metadata (`sec-fetch-site: same-origin` / `sec-fetch-dest: document`) MUST still be blocked
    const sameOriginBrowserAttempt = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Sec-Fetch-Site": "same-origin",
        "Sec-Fetch-Mode": "cors",
        "Sec-Fetch-Dest": "empty",
      },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(sameOriginBrowserAttempt.status, 403);
    assert.equal(desktopLogin.headers.getSetCookie().length, 0);
    const dJson = await desktopLogin.json();
    assert.ok(dJson.sessionToken?.startsWith("sid_"));

    const dMe = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: { Authorization: `Bearer ${dJson.sessionToken}` },
    });
    assert.equal(dMe.status, 200);

    // Electron token rejected inside web cookie
    const electronInCookie = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: { Cookie: `app_sid=${dJson.sessionToken}` },
    });
    assert.equal(electronInCookie.status, 401);

    // Web login cookie rejected as Bearer
    const webRes = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    const webCookieToken = parseSetCookieHeader(webRes.headers.getSetCookie()).get("app_sid").value;

    const webAsBearer = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: { Authorization: `Bearer ${webCookieToken}` },
    });
    assert.equal(webAsBearer.status, 401);

    // Authorization header takes strict precedence (malformed Bearer never falls back to valid cookie)
    const malformedAuthWithCookie = await fetch(`${baseUrl1}/api/auth/me`, {
      headers: {
        Authorization: "Basic dXNlcjpwYXNz",
        Cookie: `app_sid=${webCookieToken}`,
      },
    });
    assert.equal(malformedAuthWithCookie.status, 401);
  });

  it("enforces role authorization, live DB checks, Redis/PG outage 503s, and device session management", async () => {
    const userLogin = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    const userToken = (await userLogin.json()).sessionToken;

    const otherLogin = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "otheruser@example.com", password: "StrongPassword1!" }),
    });
    const otherToken = (await otherLogin.json()).sessionToken;

    const adminLogin = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "bossadmin@example.com", password: "StrongPassword1!" }),
    });
    const adminToken = (await adminLogin.json()).sessionToken;

    assert.equal(
      (await fetch(`${baseUrl1}/api/_test/user-only`, { headers: { Authorization: `Bearer ${userToken}` } })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl1}/api/_test/admin-only`, { headers: { Authorization: `Bearer ${userToken}` } })).status,
      403
    );

    const adminCheck = await fetch(`${baseUrl1}/api/_test/admin-only`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminCheck.status, 200);
    assert.equal((await adminCheck.json()).tz, "UTC");

    // Device listing & ownership isolation
    const secondDeviceLogin = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    const secondDeviceJson = await secondDeviceLogin.json();

    const listRes = await fetch(`${baseUrl1}/api/auth/sessions`, {
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(listRes.status, 200);
    const listBody = await listRes.json();
    assert.equal(listBody.devices.length, 2);
    assert.equal(listBody.devices.filter((d) => d.isCurrent).length, 1);

    const crossRevoke = await fetch(`${baseUrl1}/api/auth/sessions/${secondDeviceJson.session.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    assert.equal(crossRevoke.status, 404);

    const badUuidRevoke = await fetch(`${baseUrl1}/api/auth/sessions/not-a-uuid`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(badUuidRevoke.status, 400);

    const ownerRevoke = await fetch(`${baseUrl1}/api/auth/sessions/${secondDeviceJson.session.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(ownerRevoke.status, 200);
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Authorization: `Bearer ${secondDeviceJson.sessionToken}` } })).status,
      401
    );
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Authorization: `Bearer ${userToken}` } })).status,
      200
    );

    const extraDevice = await fetch(`${baseUrl1}/api/auth/desktop/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    const extraToken = (await extraDevice.json()).sessionToken;

    const logoutAllRes = await fetch(`${baseUrl1}/api/auth/logout-all`, {
      method: "POST",
      headers: { Authorization: `Bearer ${userToken}` },
    });
    assert.equal(logoutAllRes.status, 200);
    assert.equal(
      (await fetch(`${baseUrl2}/api/auth/me`, { headers: { Authorization: `Bearer ${userToken}` } })).status,
      401
    );
    assert.equal(
      (await fetch(`${baseUrl2}/api/auth/me`, { headers: { Authorization: `Bearer ${extraToken}` } })).status,
      401
    );

    // Redis outage -> 503 AUTH_UNAVAILABLE; PostgreSQL outage -> sanitized 503
    const brokenRedis = {
      get: async () => { throw new RedisUnavailableError("down"); },
      evalScript: async () => { throw new RedisUnavailableError("down"); },
    };
    const redisDownApp = startTestApp({ getRedisClient: () => brokenRedis });
    const redisDownSrv = http.createServer(redisDownApp);
    await new Promise((r) => redisDownSrv.listen(0, "127.0.0.1", r));

    const pgDownRepo = {
      findById: async () => { throw new Error("ECONNREFUSED postgres password secret_str"); },
    };
    const pgDownApp = startTestApp({ userRepository: pgDownRepo });
    const pgDownSrv = http.createServer(pgDownApp);
    await new Promise((r) => pgDownSrv.listen(0, "127.0.0.1", r));

    try {
      const r503 = await fetch(`http://127.0.0.1:${redisDownSrv.address().port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(r503.status, 503);

      const p503 = await fetch(`http://127.0.0.1:${pgDownSrv.address().port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert.equal(p503.status, 503);
      const pBody = await p503.json();
      assert.equal(pBody.message.includes("secret_str"), false);
    } finally {
      await new Promise((r) => redisDownSrv.close(r));
      await new Promise((r) => pgDownSrv.close(r));
    }
  });

  it("invalidates active opaque sessions on password change/reset, deactivation, role change, CLI demotion, and deletion", async () => {
    // 1. Authenticated changePassword HTTP route invalidates opaque sessions
    const d1 = await (
      await fetch(`${baseUrl1}/api/auth/desktop/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
      })
    ).json();

    const changePwRes = await fetch(`${baseUrl1}/api/auth/change-password`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${d1.sessionToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        currentPassword: "StrongPassword1!",
        newPassword: "NewStrongPassword2!",
      }),
    });
    assert.equal(changePwRes.status, 200);
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Authorization: `Bearer ${d1.sessionToken}` } })).status,
      401
    );

    // 2. OTP resetPassword invalidates opaque sessions
    let capturedOtp = null;
    EmailService.sendPasswordResetOTP = async (_email, otp) => {
      capturedOtp = otp;
    };
    const d2 = await (
      await fetch(`${baseUrl1}/api/auth/desktop/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "NewStrongPassword2!" }),
      })
    ).json();
    await AuthService.requestPasswordReset("webuser@example.com");
    await AuthService.resetPassword("webuser@example.com", capturedOtp, "ResetPassword3!");
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Authorization: `Bearer ${d2.sessionToken}` } })).status,
      401
    );

    // 3. Admin deactivation invalidates active sessions immediately
    const d3 = await (
      await fetch(`${baseUrl1}/api/auth/desktop/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "otheruser@example.com", password: "StrongPassword1!" }),
      })
    ).json();
    await AdminController.updateUser(
      { body: { id: secondUser.id, user: { isActive: false } } },
      { status: () => ({ json: () => {} }), json: () => {} }
    );
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Authorization: `Bearer ${d3.sessionToken}` } })).status,
      401
    );

    // 4. Admin role demotion via AdminController AND CLI setUserRole("user") invalidates sessions
    const adminLogin = await (
      await fetch(`${baseUrl1}/api/auth/desktop/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "bossadmin@example.com", password: "StrongPassword1!" }),
      })
    ).json();
    await AdminController.updateUser(
      { body: { id: adminUser.id, user: { type: "user" } } },
      { status: () => ({ json: () => {} }), json: () => {} }
    );
    assert.equal(
      (await fetch(`${baseUrl1}/api/_test/admin-only`, { headers: { Authorization: `Bearer ${adminLogin.sessionToken}` } })).status,
      401
    );

    await userRepository.update(adminUser.id, { accountType: "admin" });
    const adminLogin2 = await (
      await fetch(`${baseUrl1}/api/auth/desktop/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "bossadmin@example.com", password: "StrongPassword1!" }),
      })
    ).json();
    const prevArgv2 = process.argv[2];
    const prevExitCode = process.exitCode;
    process.argv[2] = "bossadmin@example.com";
    try {
      await setUserRole("user", "set-user");
      testPool = dbModule.getPgPool();
      testDb = dbModule.getDrizzleDb();
      sessionStoreDefault.getClient = () => redisClient;
      assert.equal(
        (await fetch(`${baseUrl1}/api/_test/admin-only`, { headers: { Authorization: `Bearer ${adminLogin2.sessionToken}` } })).status,
        401
      );
    } finally {
      process.argv[2] = prevArgv2;
      process.exitCode = prevExitCode;
    }

    // 5. Admin removeUsers deletes user and cleans Redis sessions
    const delLogin = await (
      await fetch(`${baseUrl1}/api/auth/desktop/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "ResetPassword3!" }),
      })
    ).json();
    await AdminController.removeUsers(
      { body: { data: [regularUser.id] } },
      { status: () => ({ json: () => {} }), json: () => {} }
    );
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Authorization: `Bearer ${delLogin.sessionToken}` } })).status,
      401
    );
  });

  it("enforces protected domain routes, RBAC, and total legacy JWT rejection across cutover endpoints", async () => {
    // Legacy transitional routes and JWT endpoints are gone (404)
    assert.equal((await fetch(`${baseUrl1}/api/auth/check-auth`)).status, 404);
    assert.equal((await fetch(`${baseUrl1}/api/auth/session/me`)).status, 404);

    // Forged JWT-shaped Bearer token rejected with 401
    const fakeJwt =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiIxIn0.signatureplaceholder";
    assert.equal(
      (await fetch(`${baseUrl1}/api/task`, { headers: { Authorization: `Bearer ${fakeJwt}` } })).status,
      401
    );

    // Unauthenticated domain requests rejected
    assert.equal((await fetch(`${baseUrl1}/api/task`)).status, 401);
    assert.equal((await fetch(`${baseUrl1}/api/goal`)).status, 401);
    assert.equal((await fetch(`${baseUrl1}/api/admin/users`)).status, 401);

    // Web login -> domain GET works; POST without CSRF fails 403; POST with CSRF succeeds
    const webLogin = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    const loginJson = await webLogin.json();
    const sid = parseSetCookieHeader(webLogin.headers.getSetCookie()).get("app_sid").value;
    const cookie = `app_sid=${sid}`;

    const tasksGet = await fetch(`${baseUrl1}/api/task`, { headers: { Cookie: cookie } });
    assert.equal(tasksGet.status, 200);

    // Regular user rejected on admin route (403)
    const adminForbidden = await fetch(`${baseUrl1}/api/admin/users`, {
      headers: { Cookie: cookie },
    });
    assert.equal(adminForbidden.status, 403);

    // Unsafe mutation blocked without CSRF even if spoofing native header
    const noCsrfTask = await fetch(`${baseUrl1}/api/task`, {
      method: "POST",
      headers: {
        Cookie: cookie,
        Origin: ALLOWED_WEB_ORIGIN,
        "x-client-platform": "electron",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ title: "Blocked" }),
    });
    assert.equal(noCsrfTask.status, 403);

    // Admin Bearer login succeeds on admin endpoints
    const adminLogin = await (
      await fetch(`${baseUrl1}/api/auth/desktop/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ usernameOrEmail: "bossadmin@example.com", password: "StrongPassword1!" }),
      })
    ).json();
    const adminOk = await fetch(`${baseUrl1}/api/admin/users`, {
      headers: { Authorization: `Bearer ${adminLogin.sessionToken}` },
    });
    assert.equal(adminOk.status, 200);
  });

  it("supports mgrp multi-account linking, credential rotation on switch, MAX_LINKED_ACCOUNTS=5, arbitrary switch rejection, and unlinking", async () => {
    // Create extra verified accounts for testing up to MAX_LINKED_ACCOUNTS=5 + 6th rejection
    const extraUsers = [];
    for (let i = 1; i <= 4; i++) {
      const u = await userRepository.create({
        username: `extra${i}`,
        email: `extra${i}@example.com`,
        password: "StrongPassword1!",
        fullName: `Extra User ${i}`,
        isEmailVerified: true,
        accountType: "user",
      });
      extraUsers.push(u);
    }

    // Account 1 logs in -> gets initial app_sid & app_ag
    const login1 = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: "webuser@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(login1.status, 200);
    const l1Json = await login1.json();
    const c1 = parseSetCookieHeader(login1.headers.getSetCookie());
    let currentSid = c1.get("app_sid").value;
    const groupToken = c1.get("app_ag").value;
    let groupCsrf = l1Json.groupCsrfToken;
    assert.ok(groupCsrf);

    // Account 2 logs in sending the existing app_ag cookie (like Add Account flow)
    const login2 = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `app_sid=${currentSid}; app_ag=${groupToken}`,
      },
      body: JSON.stringify({ usernameOrEmail: "otheruser@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(login2.status, 200);
    const l2Json = await login2.json();
    const c2 = parseSetCookieHeader(login2.headers.getSetCookie());
    currentSid = c2.get("app_sid").value;
    groupCsrf = l2Json.groupCsrfToken;

    // GET /api/auth/accounts returns both accounts without leaking credentials
    const accountsRes = await fetch(`${baseUrl1}/api/auth/accounts`, {
      headers: { Cookie: `app_sid=${currentSid}; app_ag=${groupToken}` },
    });
    assert.equal(accountsRes.status, 200);
    const accountsJson = await accountsRes.json();
    assert.equal(accountsJson.accounts.length, 2);
    assert.equal(accountsJson.accounts.some((a) => a.id === regularUser.id), true);
    assert.equal(accountsJson.accounts.some((a) => a.id === secondUser.id && a.isActiveSession), true);

    // Arbitrary targetUserId not in group MUST be rejected (403)
    const arbitrarySwitch = await fetch(`${baseUrl1}/api/auth/switch-account`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ALLOWED_WEB_ORIGIN,
        "X-CSRF-Token": groupCsrf,
        Cookie: `app_sid=${currentSid}; app_ag=${groupToken}`,
      },
      body: JSON.stringify({ targetUserId: adminUser.id }),
    });
    assert.equal(arbitrarySwitch.status, 403);

    // Valid switch back to Account 1 rotates Account 1's credential (`newSid !== login1 sid`)
    const oldUser1Sid = c1.get("app_sid").value;
    const switchRes = await fetch(`${baseUrl1}/api/auth/switch-account`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: ALLOWED_WEB_ORIGIN,
        "X-CSRF-Token": groupCsrf,
        Cookie: `app_sid=${currentSid}; app_ag=${groupToken}`,
      },
      body: JSON.stringify({ targetUserId: regularUser.id }),
    });
    assert.equal(switchRes.status, 200);
    const switchJson = await switchRes.json();
    assert.equal(switchJson.user.id, regularUser.id);
    const rotatedSid = parseSetCookieHeader(switchRes.headers.getSetCookie()).get("app_sid").value;
    assert.notEqual(rotatedSid, oldUser1Sid);
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Cookie: `app_sid=${oldUser1Sid}` } })).status,
      401
    );
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Cookie: `app_sid=${rotatedSid}` } })).status,
      200
    );

    // Link 3 more users (total = 5), then verify 6th is rejected cleanly with 400 MAX_LINKED_ACCOUNTS_EXCEEDED
    for (let i = 0; i < 3; i++) {
      const addRes = await fetch(`${baseUrl1}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `app_sid=${rotatedSid}; app_ag=${groupToken}`,
        },
        body: JSON.stringify({ usernameOrEmail: `extra${i + 1}@example.com`, password: "StrongPassword1!" }),
      });
      assert.equal(addRes.status, 200);
    }

    const sixthAttempt = await fetch(`${baseUrl1}/api/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `app_sid=${rotatedSid}; app_ag=${groupToken}`,
      },
      body: JSON.stringify({ usernameOrEmail: "extra4@example.com", password: "StrongPassword1!" }),
    });
    assert.equal(sixthAttempt.status, 400);

    // Unlink Account 2 and verify it is removed & its session revoked
    const unlinkRes = await fetch(`${baseUrl1}/api/auth/accounts/${secondUser.id}/remove`, {
      method: "POST",
      headers: {
        Origin: ALLOWED_WEB_ORIGIN,
        "X-CSRF-Token": groupCsrf,
        Cookie: `app_sid=${rotatedSid}; app_ag=${groupToken}`,
      },
    });
    assert.equal(unlinkRes.status, 200);
    const afterUnlinkAccounts = await (
      await fetch(`${baseUrl1}/api/auth/accounts`, {
        headers: { Cookie: `app_ag=${groupToken}` },
      })
    ).json();
    assert.equal(afterUnlinkAccounts.accounts.some((a) => a.id === secondUser.id), false);
    assert.equal(
      (await fetch(`${baseUrl1}/api/auth/me`, { headers: { Cookie: `app_sid=${currentSid}` } })).status,
      401
    );
  });
});
