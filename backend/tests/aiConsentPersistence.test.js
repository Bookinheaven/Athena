import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_m2_b1_test_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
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

const dbModule = await import("../db/index.js");
const userRepository = (await import("../repositories/userRepository.js")).default;
const userService = (await import("../services/userService.js")).default;
const { createUserConsentResolver } = await import("../services/ai/aiPrivacy.js");

describe("M2 Batch 1 — Persistent AI Consent (PostgreSQL + UserService)", () => {
  let userA;
  let userB;
  let consentResolver;

  before(async () => {
    const db = dbModule.getDrizzleDb();
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "../db/migrations"),
    });

    userA = await userRepository.create({
      username: "ai_consent_a",
      email: "ai_consent_a@example.com",
      password: "StrongPassword1!",
      fullName: "Consent Alice",
      isEmailVerified: true,
    });
    userB = await userRepository.create({
      username: "ai_consent_b",
      email: "ai_consent_b@example.com",
      password: "StrongPassword1!",
      fullName: "Consent Bob",
      isEmailVerified: true,
    });
    consentResolver = createUserConsentResolver({ userRepository });
  });

  after(async () => {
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

  it("defaults users.ai_enabled to false and denies consent for new and unknown users", async () => {
    const profile = await userService.getProfile(userA.id);
    assert.deepEqual(profile.settings.ai, { enabled: false });
    assert.deepEqual(await userService.getSettings(userA.id, "ai"), { enabled: false });

    assert.deepEqual(await consentResolver({ userId: userA.id }), {
      consented: false,
      source: "user_settings_denied",
    });
    assert.deepEqual(
      await consentResolver({ userId: "00000000-0000-0000-0000-000000000000" }),
      {
        consented: false,
        source: "user_not_found",
      }
    );
  });

  it("strictly validates boolean consent updates, isolates users, and resets back to false", async () => {
    await assert.rejects(
      () => userService.updateSettings(userA.id, "ai", { enabled: "true" }),
      /ai\.enabled must be a boolean/
    );
    await assert.rejects(
      () => userService.updateSettings(userA.id, "ai", { enabled: 1 }),
      /ai\.enabled must be a boolean/
    );
    await assert.rejects(
      () => userService.updateSettings(userA.id, "ai", { enabled: true, extra: true }),
      /Invalid AI setting key/
    );

    const updated = await userService.updateSettings(userA.id, "ai", { enabled: true });
    assert.deepEqual(updated, { enabled: true });

    // User A consented; User B remains strictly denied
    assert.deepEqual(await consentResolver({ userId: userA.id }), {
      consented: true,
      source: "user_settings",
    });
    assert.deepEqual(await consentResolver({ userId: userB.id }), {
      consented: false,
      source: "user_settings_denied",
    });

    // Resetting AI settings revokes consent back to false
    const resetRes = await userService.resetSettings(userA.id, "ai");
    assert.deepEqual(resetRes, { enabled: false });
    assert.deepEqual(await consentResolver({ userId: userA.id }), {
      consented: false,
      source: "user_settings_denied",
    });
  });
});
