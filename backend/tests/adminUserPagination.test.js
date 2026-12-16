import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq, sql } from "drizzle-orm";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_p4d3_test_${Date.now()}`;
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
const { createApp } = await import("../app.js");
const { createRedisAdapter } = await import("../infrastructure/redis/redisClient.js");
const sessionStoreDefault = (await import("../infrastructure/redis/sessionStore.js")).default;
const { AuthSessionRepository } = await import("../repositories/authSessionRepository.js");
const {
  default: userRepository,
  parseAdminUsersPagination,
} = await import("../repositories/userRepository.js");

const TEST_PREFIX = `test_p4d3_${crypto.randomUUID().slice(0, 8)}`;

function instrumentPoolQueries(pool) {
  const executed = [];
  const origQuery = pool.query.bind(pool);
  pool.query = (...args) => {
    const sqlText = typeof args[0] === "string" ? args[0] : args[0]?.text || "";
    executed.push(sqlText.trim());
    return origQuery(...args);
  };
  return {
    get queries() {
      return executed;
    },
    get count() {
      return executed.length;
    },
    reset() {
      executed.length = 0;
    },
    restore() {
      pool.query = origQuery;
    },
  };
}

describe("Phase 4D.3 — Admin User Query Projection, Bounded Pagination & AuthZ", () => {
  let pool;
  let db;
  let redisClient;
  let server;
  let baseUrl;
  let adminUser;
  let standardUser;
  let adminSessionCookie;
  let userSessionCookie;
  const origSessionStoreClient = sessionStoreDefault.getClient;
  const origSessionStorePrefix = sessionStoreDefault.keyPrefix;
  const equalTsIds = [];
  const TOTAL_USERS = 125;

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
    const authSessionRepo = new AuthSessionRepository({ getDb: () => db });

    // 1. Create empty-table verification before seeding users
    const emptyPage = await userRepository.findPaginated({ page: 1, limit: 50 });
    assert.deepEqual(emptyPage.users, []);
    assert.deepEqual(emptyPage.pagination, {
      page: 1,
      limit: 50,
      total: 0,
      totalPages: 1,
      pages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    });

    // 2. Seed admin user, standard user, 15 equal-createdAt users, and 108 staggered users = 125 users total
    adminUser = await userRepository.create({
      username: "p4d3_admin",
      email: "p4d3_admin@test.local",
      password: "AdminPassword1!",
      fullName: "Admin Tester",
      accountType: "admin",
      isEmailVerified: true,
    });
    standardUser = await userRepository.create({
      username: "p4d3_user",
      email: "p4d3_user@test.local",
      password: "UserPassword1!",
      fullName: "Standard Tester",
      accountType: "user",
      isEmailVerified: true,
    });

    const equalTimestamp = new Date("2026-10-15T12:00:00.000Z");
    const precomputedHash = "$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012";
    const batchRows = [];

    for (let i = 0; i < 15; i++) {
      batchRows.push({
        username: `eq_user_${i}`,
        usernameLower: `eq_user_${i}`,
        email: `eq_user_${i}@test.local`,
        passwordHash: precomputedHash,
        accountType: "user",
        fullName: `Equal Ts User ${i}`,
        isEmailVerified: true,
        isActive: i % 2 === 0,
        createdAt: equalTimestamp,
        updatedAt: equalTimestamp,
      });
    }

    for (let i = 0; i < 108; i++) {
      const createdAt = new Date(Date.UTC(2026, 10, 1, 0, i, 0));
      batchRows.push({
        username: `seed_u_${i}`,
        usernameLower: `seed_u_${i}`,
        email: `seed_u_${i}@test.local`,
        passwordHash: precomputedHash,
        accountType: "user",
        fullName: `Seeded User ${i}`,
        isEmailVerified: i % 3 !== 0,
        isActive: true,
        lastLoginAt: i % 4 === 0 ? createdAt : null,
        createdAt,
        updatedAt: createdAt,
      });
    }

    const inserted = await db
      .insert(schema.users)
      .values(batchRows)
      .returning({ id: schema.users.id, createdAt: schema.users.createdAt });

    for (const row of inserted) {
      if (row.createdAt.getTime() === equalTimestamp.getTime()) {
        equalTsIds.push(row.id);
      }
    }
    assert.equal(equalTsIds.length, 15);

    const app = createApp({
      env: {
        NODE_ENV: "test",
        CLIENT_URL: "http://localhost:5173",
        ALLOWED_ORIGINS: "http://localhost:5173",
        SESSION_HMAC_SECRET: process.env.SESSION_HMAC_SECRET,
        OTP_HMAC_SECRET: process.env.OTP_HMAC_SECRET,
        REDIS_KEY_PREFIX: TEST_PREFIX,
        SESSION_RENEWAL_INTERVAL_SECONDS: 900,
      },
      getRedisClient: () => redisClient,
      getPool: () => pool,
      getDb: () => db,
      userRepository,
      authSessionRepository: authSessionRepo,
      redisKeyPrefix: TEST_PREFIX,
    });
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const loginForCookie = async (usernameOrEmail, password) => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 Chrome/129.0 Linux",
        },
        body: JSON.stringify({ usernameOrEmail, password, rememberMe: false }),
      });
      assert.equal(res.status, 200);
      const cookies = res.headers.getSetCookie();
      return cookies.map((c) => c.split(";")[0]).join("; ");
    };

    [adminSessionCookie, userSessionCookie] = await Promise.all([
      loginForCookie("p4d3_admin@test.local", "AdminPassword1!"),
      loginForCookie("p4d3_user@test.local", "UserPassword1!"),
    ]);
  });

  after(async () => {
    sessionStoreDefault.getClient = origSessionStoreClient;
    sessionStoreDefault.keyPrefix = origSessionStorePrefix;

    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    try {
      await redisClient?.close();
    } catch {}
    try {
      await dbModule.closeDbConnections();
    } catch {}
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}" WITH (FORCE)`);
    await bootstrapAdminPool.end();
  });

  async function apiGetUsers(queryString = "", cookie = adminSessionCookie) {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(`${baseUrl}/api/admin/users${queryString}`, {
      method: "GET",
      headers,
    });
    const body = await res.json();
    return { status: res.status, body, byteLength: Buffer.byteLength(JSON.stringify(body), "utf8") };
  }

  it("enforces admin authorization (401 unauthenticated, 403 non-admin, 200 admin)", async () => {
    const unauth = await apiGetUsers("", null);
    assert.equal(unauth.status, 401);

    const nonAdmin = await apiGetUsers("", userSessionCookie);
    assert.equal(nonAdmin.status, 403);

    const adminRes = await apiGetUsers("", adminSessionCookie);
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.body.success, true);
  });

  it("never selects passwordHash in admin listing or public queries while preserving auth password verification", async () => {
    const tracker = instrumentPoolQueries(pool);
    try {
      // 1. Repository paginated list SQL projection check
      tracker.reset();
      const { body } = await apiGetUsers("?page=1&limit=10", adminSessionCookie);
      assert.equal(body.users.length, 10);

      const userSelectQueries = tracker.queries.filter(
        (q) => q.startsWith("select ") && q.includes('from "users"') && !q.includes("count(")
      );
      assert.ok(userSelectQueries.length >= 1);
      for (const q of userSelectQueries) {
        assert.ok(
          !q.includes('"password_hash"'),
          `Non-auth query leaked password_hash in SQL SELECT list: ${q}`
        );
      }

      // Check API response objects contain zero secret keys and include all required UI fields
      for (const u of body.users) {
        assert.equal("password" in u, false);
        assert.equal("passwordHash" in u, false);
        assert.equal("authVersion" in u, false);
        assert.equal("usernameLower" in u, false);
        for (const field of [
          "id",
          "username",
          "email",
          "type",
          "accountType",
          "fullName",
          "isEmailVerified",
          "isActive",
          "lastLogin",
          "createdAt",
          "updatedAt",
        ]) {
          assert.ok(field in u, `Missing required UI field: ${field}`);
        }
      }

      // 2. General non-auth lookups (findById / findByEmail / findByUsernameLower) also skip password_hash
      tracker.reset();
      const pubById = await userRepository.findById(standardUser.id);
      const pubByEmail = await userRepository.findByEmail(standardUser.email);
      assert.equal(pubById.password, undefined);
      assert.equal(pubByEmail.password, undefined);
      for (const q of tracker.queries) {
        assert.ok(!q.includes('"password_hash"'), `Public lookup selected password_hash: ${q}`);
      }

      // 3. Explicit auth lookups still fetch passwordHash and verify passwords cleanly
      const authUser = await userRepository.findByEmailOrUsername(standardUser.email);
      assert.equal(await authUser.comparePassword("UserPassword1!"), true);
      assert.equal(await authUser.comparePassword("WrongPassword!"), false);

      const pwChangeUser = await userRepository.findById(standardUser.id, {
        includePasswordHash: true,
      });
      assert.equal(await pwChangeUser.comparePassword("UserPassword1!"), true);
    } finally {
      tracker.restore();
    }
  });

  it("supports default, custom, max-clamped, out-of-range, invalid pagination, and deterministic equal-createdAt ordering", async () => {
    // 1. Default pagination -> page=1, limit=50
    const def = await apiGetUsers("", adminSessionCookie);
    assert.equal(def.status, 200);
    assert.equal(def.body.users.length, 50);
    assert.deepEqual(def.body.pagination, {
      page: 1,
      limit: 50,
      total: TOTAL_USERS,
      totalPages: 3,
      pages: 3,
      hasNextPage: true,
      hasPrevPage: false,
    });

    // 2. Custom page & limit
    const p2 = await apiGetUsers("?page=2&limit=20", adminSessionCookie);
    assert.equal(p2.body.users.length, 20);
    assert.deepEqual(p2.body.pagination, {
      page: 2,
      limit: 20,
      total: TOTAL_USERS,
      totalPages: 7,
      pages: 7,
      hasNextPage: true,
      hasPrevPage: true,
    });

    // 3. Maximum limit enforcement (?limit=500 -> clamped to 100)
    const maxPage = await apiGetUsers("?page=1&limit=500", adminSessionCookie);
    assert.equal(maxPage.body.users.length, 100);
    assert.equal(maxPage.body.pagination.limit, 100);
    assert.equal(maxPage.body.pagination.totalPages, 2);
    assert.equal(maxPage.body.pagination.hasNextPage, true);

    // 4. Invalid page & limit normalization
    assert.deepEqual(parseAdminUsersPagination({ page: "-5", limit: "0" }), {
      page: 1,
      limit: 50,
      skip: 0,
    });
    assert.deepEqual(parseAdminUsersPagination({ page: "1abc", limit: "999" }), {
      page: 1,
      limit: 100,
      skip: 0,
    });
    const invalidRes = await apiGetUsers("?page=abc&limit=-10", adminSessionCookie);
    assert.equal(invalidRes.status, 200);
    assert.equal(invalidRes.body.pagination.page, 1);
    assert.equal(invalidRes.body.pagination.limit, 50);
    assert.equal(invalidRes.body.users.length, 50);

    // 5. Out-of-range page returns empty users with accurate metadata
    const emptyOutOfRange = await apiGetUsers("?page=99&limit=50", adminSessionCookie);
    assert.equal(emptyOutOfRange.status, 200);
    assert.deepEqual(emptyOutOfRange.body.users, []);
    assert.equal(emptyOutOfRange.body.pagination.total, TOTAL_USERS);
    assert.equal(emptyOutOfRange.body.pagination.hasPrevPage, true);
    assert.equal(emptyOutOfRange.body.pagination.hasNextPage, false);

    // 6. Deterministic equal-createdAt ordering across pages (zero duplicates/omissions)
    // Equal-createdAt users occupy rows after admin & standard? Note 2026-10-15 < Dec 2026, so they come FIRST!
    const pg1 = await apiGetUsers("?page=1&limit=5", adminSessionCookie);
    const pg2 = await apiGetUsers("?page=2&limit=5", adminSessionCookie);
    const pg3 = await apiGetUsers("?page=3&limit=5", adminSessionCookie);
    const seenEqual = [
      ...pg1.body.users.map((u) => u.id),
      ...pg2.body.users.map((u) => u.id),
      ...pg3.body.users.map((u) => u.id),
    ];
    assert.equal(new Set(seenEqual).size, 15);
    assert.deepEqual(new Set(seenEqual), new Set(equalTsIds));
  });

  it("executes constant 2 SQL queries cleanly and bounds rows/bytes returned across page sizes", async () => {
    const tracker = instrumentPoolQueries(pool);
    const metrics = [];

    try {
      for (const limit of [10, 50, 100]) {
        tracker.reset();
        const t0 = performance.now();
        const result = await userRepository.findPaginated({ page: 1, limit });
        const repoMs = performance.now() - t0;

        // Exactly 2 queries inside repository: count + paginated projection
        assert.equal(tracker.count, 2, `Expected 2 SQL queries for findPaginated(limit=${limit}), got ${tracker.count}`);
        assert.equal(result.users.length, limit);
        const bytes = Buffer.byteLength(JSON.stringify(result), "utf8");
        metrics.push({
          limit,
          sqlQueries: tracker.count,
          rowsReturned: result.users.length,
          responseBytes: bytes,
          latencyMs: Number(repoMs.toFixed(2)),
        });
      }
    } finally {
      tracker.restore();
    }

    await pool.query("ANALYZE users;");
    const explainRes = await pool.query(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT)
       SELECT "id", "username", "email", "account_type", "full_name", "is_email_verified", "is_active", "last_login_at", "created_at", "updated_at"
       FROM "users"
       ORDER BY "created_at" ASC, "id" ASC
       LIMIT 50 OFFSET 0`
    );
    const explainText = explainRes.rows.map((r) => r["QUERY PLAN"]).join("\n");
    assert.ok(explainText.length > 0);
    console.log("PHASE_4D3_BENCHMARK_JSON=" + JSON.stringify(metrics));
    console.log("PHASE_4D3_EXPLAIN_USERS=\n" + explainText);
  });
});
