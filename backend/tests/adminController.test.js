import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";

const { adminCreateUserValidation } = await import("../middlewares/validation.js");
const AdminController = (await import("../controllers/adminController.js")).default;
const userRepository = (await import("../repositories/userRepository.js")).default;
const streakRepository = (await import("../repositories/streakRepository.js")).default;
const dbModule = await import("../db/index.js");

async function runMiddlewares(middlewares, req) {
  for (const mw of middlewares) {
    await new Promise((resolve, reject) => {
      mw(req, {}, (err) => (err ? reject(err) : resolve()));
    });
  }
}

function createMockRes() {
  return {
    statusCode: 200,
    body: null,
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

describe("Admin User Creation Fix (Validation + Atomic User & Streak)", () => {
  it("validates admin add payload without requiring confirmPassword", async () => {
    const validReq = {
      body: {
        username: "new_admin_user",
        fullName: "Ada Lovelace",
        email: "ada@example.com",
        password: "StrongPassword1!",
        type: "admin",
      },
    };
    await runMiddlewares(adminCreateUserValidation, validReq);
    const res = createMockRes();

    const pool = dbModule.getPgPool();
    const fakeTx = { __isTx: true };
    const origFindEmail = userRepository.findByEmail;
    const origFindUser = userRepository.findByUsername;
    const origCreate = userRepository.create;
    const origStreakCreateForUser = streakRepository.createForUser;

    // Ensure getDrizzleDb().transaction runs callback with fakeTx
    const db = dbModule.getDrizzleDb();
    const origTx = db.transaction;

    try {
      userRepository.findByEmail = async () => null;
      userRepository.findByUsername = async () => null;

      let receivedTxInUser = null;
      let receivedTxInStreak = null;
      userRepository.create = async (data, tx) => {
        receivedTxInUser = tx;
        return {
          id: "11111111-1111-4111-8111-111111111111",
          username: data.username,
          email: data.email,
          fullName: data.fullName,
          type: data.accountType,
          password: "hashed_password_should_be_stripped",
        };
      };
      streakRepository.createForUser = async (userId, _data, tx) => {
        receivedTxInStreak = tx;
        return { id: "22222222-2222-4222-8222-222222222222", userId };
      };
      db.transaction = async (cb) => cb(fakeTx);

      await AdminController.addUsers(validReq, res);

      assert.equal(res.statusCode, 201);
      assert.equal(res.body.success, true);
      assert.equal(res.body.user.password, undefined);
      assert.equal(receivedTxInUser, fakeTx);
      assert.equal(receivedTxInStreak, fakeTx);
    } finally {
      userRepository.findByEmail = origFindEmail;
      userRepository.findByUsername = origFindUser;
      userRepository.create = origCreate;
      streakRepository.createForUser = origStreakCreateForUser;
      db.transaction = origTx;
      await dbModule.closePgPool();
    }
  });

  it("rejects invalid admin user payload with 400 validation failure", async () => {
    const invalidReq = {
      body: {
        username: "ab", // too short
        fullName: "A",
        email: "invalid-email",
        password: "weak",
        type: "superuser",
      },
    };
    await runMiddlewares(adminCreateUserValidation, invalidReq);
    const res = createMockRes();

    await AdminController.addUsers(invalidReq, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.success, false);
    assert.equal(res.body.message, "Validation failed");
    assert.ok(Array.isArray(res.body.errors) && res.body.errors.length >= 4);
  });

  it("fails cleanly if streak creation inside the transaction throws", async () => {
    const validReq = {
      body: {
        username: "atomic_user",
        fullName: "Grace Hopper",
        email: "grace@example.com",
        password: "StrongPassword1!",
        type: "user",
      },
    };
    await runMiddlewares(adminCreateUserValidation, validReq);
    const res = createMockRes();

    const db = dbModule.getDrizzleDb();
    const origFindEmail = userRepository.findByEmail;
    const origFindUser = userRepository.findByUsername;
    const origCreate = userRepository.create;
    const origStreakCreateForUser = streakRepository.createForUser;
    const origTx = db.transaction;

    try {
      userRepository.findByEmail = async () => null;
      userRepository.findByUsername = async () => null;
      userRepository.create = async (data) => ({
        id: "11111111-1111-4111-8111-111111111111",
        ...data,
      });
      streakRepository.createForUser = async () => {
        throw new Error("Simulated streak insert failure");
      };
      db.transaction = async (cb) => cb({});

      await AdminController.addUsers(validReq, res);
      assert.equal(res.statusCode, 500);
      assert.equal(res.body.success, false);
      assert.equal(res.body.message, "Failed to create user.");
      assert.equal(res.body.message.includes("Simulated streak insert failure"), false);
    } finally {
      userRepository.findByEmail = origFindEmail;
      userRepository.findByUsername = origFindUser;
      userRepository.create = origCreate;
      streakRepository.createForUser = origStreakCreateForUser;
      db.transaction = origTx;
      await dbModule.closePgPool();
    }
  });
});
