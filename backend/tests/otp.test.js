import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";

process.env.NODE_ENV = "test";
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const { createRedisAdapter, RedisUnavailableError } = await import(
  "../infrastructure/redis/redisClient.js"
);
const {
  OtpStore,
  computeOtpHmac,
  verifyOtpHmacConstantTime,
  buildOtpKeys,
} = await import("../infrastructure/redis/otpStore.js");
const AuthService = (await import("../services/authService.js")).default;
const EmailService = (await import("../services/emailService.js")).default;
const userRepository = (await import("../repositories/userRepository.js")).default;
const streakRepository = (await import("../repositories/streakRepository.js")).default;
const dbModule = await import("../db/index.js");

const TEST_PREFIX = `test_otp_${crypto.randomUUID().slice(0, 8)}`;

describe("OTP Store Integration Against Local Docker Redis", () => {
  let redisClient;
  let store;

  before(async () => {
    redisClient = createRedisAdapter({
      NODE_ENV: "test",
      REDIS_URL: process.env.REDIS_URL,
    });
    const pong = await redisClient.ping();
    assert.equal(pong, "PONG");

    store = new OtpStore({
      getClient: () => redisClient,
      keyPrefix: TEST_PREFIX,
      hmacSecret: "integration_test_hmac_secret_12345",
    });
  });

  after(async () => {
    if (redisClient) {
      await redisClient.close();
    }
  });

  it("computes keyed HMAC-SHA256 bound to purpose + email + otp and verifies constant-time", () => {
    const secret = "dedicated_hmac_secret_123456";
    const h1 = computeOtpHmac({ purpose: "verify", email: "Alice@Example.com", otp: "123456", secret });
    const h2 = computeOtpHmac({ purpose: "reset", email: "alice@example.com", otp: "123456", secret });

    assert.notEqual(h1, h2);
    assert.equal(
      verifyOtpHmacConstantTime({
        storedHash: h1,
        purpose: "verify",
        email: "alice@example.com",
        otp: "123456",
        secret,
      }),
      true
    );
    assert.equal(
      verifyOtpHmacConstantTime({
        storedHash: h1,
        purpose: "verify",
        email: "alice@example.com",
        otp: "999999",
        secret,
      }),
      false
    );
  });

  it("verifies and consumes valid OTP exactly once, preventing reuse", async () => {
    const email = "singleuse@example.com";
    await store.issueOtp({ purpose: "verify", email, otp: "654321", cooldownSeconds: 0 });

    const first = await store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "654321" });
    const reuse = await store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "654321" });

    assert.equal(first, "OK");
    assert.equal(reuse, "MISSING");
  });

  it("handles incorrect OTP and invalidates OTP upon reaching max attempts", async () => {
    const email = "attempts@example.com";
    await store.issueOtp({ purpose: "verify", email, otp: "111222", cooldownSeconds: 0 });

    assert.equal(
      await store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "000001", maxAttempts: 3 }),
      "INVALID"
    );
    assert.equal(
      await store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "000002", maxAttempts: 3 }),
      "INVALID"
    );
    assert.equal(
      await store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "000003", maxAttempts: 3 }),
      "MAX_ATTEMPTS"
    );

    // Even the correct code cannot be used once max attempts deleted the OTP
    assert.equal(
      await store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "111222", maxAttempts: 3 }),
      "MISSING"
    );
  });

  it("expires OTPs automatically after TTL", async () => {
    const email = "expiry@example.com";
    await store.issueOtp({
      purpose: "reset",
      email,
      otp: "777888",
      ttlSeconds: 1,
      cooldownSeconds: 0,
    });

    await new Promise((r) => setTimeout(r, 1200));

    const result = await store.verifyAndConsumeOtp({ purpose: "reset", email, otp: "777888" });
    assert.equal(result, "MISSING");
  });

  it("permits only one winner under concurrent verification with real Redis Lua atomicity", async () => {
    const email = "concurrent@example.com";
    await store.issueOtp({ purpose: "verify", email, otp: "333444", cooldownSeconds: 0 });

    const outcomes = await Promise.all(
      Array.from({ length: 10 }, () =>
        store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "333444" })
      )
    );

    const okCount = outcomes.filter((o) => o === "OK").length;
    const missingCount = outcomes.filter((o) => o === "MISSING").length;

    assert.equal(okCount, 1);
    assert.equal(missingCount, 9);
  });

  it("enforces resend cooldown and isolates verify vs reset namespaces", async () => {
    const email = "ns-cooldown@example.com";

    await store.issueOtp({
      purpose: "verify",
      email,
      otp: "112233",
      cooldownSeconds: 30,
      enforceCooldown: true,
    });

    await assert.rejects(
      () =>
        store.issueOtp({
          purpose: "verify",
          email,
          otp: "445566",
          cooldownSeconds: 30,
          enforceCooldown: true,
        }),
      (err) => err.statusCode === 429 && err.code === "OTP_COOLDOWN"
    );

    // Separate 'reset' namespace is unaffected by 'verify' cooldown and keys do not collide
    const verifyKeys = buildOtpKeys({ purpose: "verify", email, keyPrefix: TEST_PREFIX });
    const resetKeys = buildOtpKeys({ purpose: "reset", email, keyPrefix: TEST_PREFIX });
    assert.notEqual(verifyKeys.otpKey, resetKeys.otpKey);
    assert.equal(verifyKeys.otpKey.includes(email), false);

    await store.issueOtp({
      purpose: "reset",
      email,
      otp: "998877",
      cooldownSeconds: 30,
      enforceCooldown: true,
    });

    // Cross-namespace verification must fail
    assert.equal(
      await store.verifyAndConsumeOtp({ purpose: "reset", email, otp: "112233" }),
      "INVALID"
    );
    assert.equal(
      await store.verifyAndConsumeOtp({ purpose: "verify", email, otp: "112233" }),
      "OK"
    );
    assert.equal(
      await store.verifyAndConsumeOtp({ purpose: "reset", email, otp: "998877" }),
      "OK"
    );
  });
});

describe("AuthService OTP Failure Handling (Redis Down & Brevo Failure)", () => {
  it("fails closed on verifyEmail and resetPassword when Redis is unavailable", async () => {
    const otpStoreModule = await import("../infrastructure/redis/otpStore.js");
    const origVerify = otpStoreModule.default.verifyAndConsumeOtp;

    otpStoreModule.default.verifyAndConsumeOtp = async () => {
      throw new RedisUnavailableError();
    };

    try {
      await assert.rejects(
        () => AuthService.verifyEmail("user@example.com", "123456"),
        (err) => err.statusCode === 503 && err.code === "REDIS_UNAVAILABLE"
      );

      await assert.rejects(
        () => AuthService.resetPassword("user@example.com", "123456", "NewStrong1!"),
        (err) => err.statusCode === 503 && err.code === "REDIS_UNAVAILABLE"
      );
    } finally {
      otpStoreModule.default.verifyAndConsumeOtp = origVerify;
    }
  });

  it("does not silently report success when Brevo email delivery fails during registration or reset", async () => {
    const otpStoreModule = await import("../infrastructure/redis/otpStore.js");
    const db = dbModule.getDrizzleDb();

    const origFindByEmail = userRepository.findByEmail;
    const origFindByUsernameLower = userRepository.findByUsernameLower;
    const origCreate = userRepository.create;
    const origDelete = userRepository.delete;
    const origStreakCreate = streakRepository.createForUser;
    const origTx = db.transaction;
    const origSendVerify = EmailService.sendVerificationOTP;
    const origSendReset = EmailService.sendPasswordResetOTP;
    const origIssue = otpStoreModule.default.issueOtp;
    const origAcquire = otpStoreModule.default.acquireCooldown;
    const origRevoke = otpStoreModule.default.revokeOtp;

    let deletedUserId = null;
    let revokedPurposes = [];

    otpStoreModule.default.issueOtp = async () => ({});
    otpStoreModule.default.acquireCooldown = async () => {};
    otpStoreModule.default.revokeOtp = async ({ purpose }) => {
      revokedPurposes.push(purpose);
    };
    userRepository.findByUsernameLower = async () => null;
    userRepository.create = async (data) => ({
      id: "99999999-9999-4999-8999-999999999999",
      ...data,
    });
    userRepository.delete = async (id) => {
      deletedUserId = id;
    };
    streakRepository.createForUser = async () => ({});
    db.transaction = async (cb) => cb({});

    EmailService.sendVerificationOTP = async () => {
      throw new Error("Brevo API timeout");
    };
    EmailService.sendPasswordResetOTP = async () => {
      throw new Error("Brevo API 500");
    };

    try {
      userRepository.findByEmail = async () => null;
      await assert.rejects(
        () =>
          AuthService.registerUser({
            username: "brevo_fail",
            email: "brevofail@example.com",
            password: "StrongPassword1!",
            fullName: "Test User",
          }),
        (err) => err.statusCode === 503 && /Unable to send verification email/.test(err.message)
      );
      assert.equal(deletedUserId, "99999999-9999-4999-8999-999999999999");
      assert.ok(revokedPurposes.includes("verify"));

      userRepository.findByEmail = async () => ({
        id: "88888888-8888-4888-8888-888888888888",
        email: "active@example.com",
        fullName: "Active User",
        isActive: true,
      });
      await assert.rejects(
        () => AuthService.requestPasswordReset("active@example.com"),
        (err) => err.statusCode === 503 && /Unable to send password reset email/.test(err.message)
      );
      assert.ok(revokedPurposes.includes("reset"));
    } finally {
      userRepository.findByEmail = origFindByEmail;
      userRepository.findByUsernameLower = origFindByUsernameLower;
      userRepository.create = origCreate;
      userRepository.delete = origDelete;
      streakRepository.createForUser = origStreakCreate;
      db.transaction = origTx;
      EmailService.sendVerificationOTP = origSendVerify;
      EmailService.sendPasswordResetOTP = origSendReset;
      otpStoreModule.default.issueOtp = origIssue;
      otpStoreModule.default.acquireCooldown = origAcquire;
      otpStoreModule.default.revokeOtp = origRevoke;
      await dbModule.closePgPool();
    }
  });

  it("executes full register -> verifyEmail -> credential auth -> password reset workflow with real Docker Redis", async () => {
    const otpStoreModule = await import("../infrastructure/redis/otpStore.js");
    const sessionStoreModule = await import("../infrastructure/redis/sessionStore.js");
    const db = dbModule.getDrizzleDb();

    const origClientGetter = otpStoreModule.default.getClient;
    const origPrefix = otpStoreModule.default.keyPrefix;
    const origSessClientGetter = sessionStoreModule.default.getClient;
    const origSessPrefix = sessionStoreModule.default.keyPrefix;
    const origFindByEmail = userRepository.findByEmail;
    const origFindByUsernameLower = userRepository.findByUsernameLower;
    const origFindByEmailOrUsername = userRepository.findByEmailOrUsername;
    const origCreate = userRepository.create;
    const origUpdate = userRepository.update;
    const origUpdateLastLogin = userRepository.updateLastLogin;
    const origStreakCreate = streakRepository.createForUser;
    const origTx = db.transaction;
    const origSendVerify = EmailService.sendVerificationOTP;
    const origSendReset = EmailService.sendPasswordResetOTP;

    let capturedVerifyOtp = null;
    let capturedResetOtp = null;
    const userState = {
      id: "77777777-7777-4777-8777-777777777777",
      username: "flowuser",
      email: "flow@example.com",
      fullName: "Flow User",
      isEmailVerified: false,
      isActive: true,
      type: "user",
      settings: { theme: "dark", timezone: "UTC" },
      async comparePassword(pwd) {
        return pwd === "StrongPassword1!";
      },
    };
    let createdInDb = false;

    const workflowRedis = createRedisAdapter({
      NODE_ENV: "test",
      REDIS_URL: process.env.REDIS_URL,
    });

    otpStoreModule.default.getClient = () => workflowRedis;
    otpStoreModule.default.keyPrefix = `${TEST_PREFIX}_e2e`;
    sessionStoreModule.default.getClient = () => workflowRedis;
    sessionStoreModule.default.keyPrefix = `${TEST_PREFIX}_e2e_sess`;

    userRepository.findByEmail = async () => (createdInDb ? userState : null);
    userRepository.findByUsernameLower = async () => null;
    userRepository.findByEmailOrUsername = async () => (createdInDb ? userState : null);
    userRepository.create = async () => {
      createdInDb = true;
      return userState;
    };
    userRepository.update = async (_id, patch) => {
      if (patch.isEmailVerified !== undefined) userState.isEmailVerified = patch.isEmailVerified;
      return userState;
    };
    userRepository.updateLastLogin = async () => userState;
    streakRepository.createForUser = async () => ({});
    db.transaction = async (cb) => cb({});
    EmailService.sendVerificationOTP = async (_email, otp) => {
      capturedVerifyOtp = otp;
    };
    EmailService.sendPasswordResetOTP = async (_email, otp) => {
      capturedResetOtp = otp;
    };

    try {
      const regRes = await AuthService.registerUser({
        username: "flowuser",
        email: "flow@example.com",
        password: "StrongPassword1!",
        fullName: "Flow User",
      });
      assert.match(regRes.message, /Registration successful/);
      assert.match(capturedVerifyOtp, /^\d{6}$/);

      const verifyRes = await AuthService.verifyEmail("flow@example.com", capturedVerifyOtp);
      assert.equal(verifyRes.message, "Email verified successfully");
      assert.equal(userState.isEmailVerified, true);

      const authRes = await AuthService.authenticateCredentials("flow@example.com", "StrongPassword1!");
      assert.equal(authRes.authenticated, true);
      assert.equal(authRes.user.id, userState.id);

      const resetReqRes = await AuthService.requestPasswordReset("flow@example.com");
      assert.match(resetReqRes.message, /password reset code/);
      assert.match(capturedResetOtp, /^\d{6}$/);

      const resetRes = await AuthService.resetPassword(
        "flow@example.com",
        capturedResetOtp,
        "NewStrongPass2!"
      );
      assert.equal(resetRes.message, "Password reset successfully");
    } finally {
      otpStoreModule.default.getClient = origClientGetter;
      otpStoreModule.default.keyPrefix = origPrefix;
      sessionStoreModule.default.getClient = origSessClientGetter;
      sessionStoreModule.default.keyPrefix = origSessPrefix;
      userRepository.findByEmail = origFindByEmail;
      userRepository.findByUsernameLower = origFindByUsernameLower;
      userRepository.findByEmailOrUsername = origFindByEmailOrUsername;
      userRepository.create = origCreate;
      userRepository.update = origUpdate;
      userRepository.updateLastLogin = origUpdateLastLogin;
      streakRepository.createForUser = origStreakCreate;
      db.transaction = origTx;
      EmailService.sendVerificationOTP = origSendVerify;
      EmailService.sendPasswordResetOTP = origSendReset;
      await workflowRedis.close();
      await dbModule.closePgPool();
    }
  });
});
