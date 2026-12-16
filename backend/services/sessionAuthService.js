import crypto from "crypto";
import env from "../config/env.js";
import { getDrizzleDb } from "../db/index.js";
import {
  calculateSessionPolicy,
  computeEffectiveTtlSeconds,
  MAX_LINKED_ACCOUNTS,
  MAX_SESSION_ABSOLUTE_SECONDS,
  SESSION_POLICIES,
} from "../config/sessionPolicy.js";
import { sessionStore as defaultSessionStore } from "../infrastructure/redis/sessionStore.js";
import { RedisUnavailableError } from "../infrastructure/redis/redisClient.js";
import {
  deriveGroupCsrfToken,
  deriveSessionCsrfToken,
  generateAccountGroupToken,
  generateSessionToken,
  hashAccountGroupToken,
  hashSessionToken,
  isValidAccountGroupTokenFormat,
  isValidSessionTokenFormat,
} from "../infrastructure/security/sessionCrypto.js";
import {
  authSessionRepository as defaultAuthSessionRepository,
  formatDeviceLabel,
  normalizeSessionUuid,
} from "../repositories/authSessionRepository.js";
import defaultUserRepository, { normalizeUserId } from "../repositories/userRepository.js";

const VALID_CLIENT_TYPES = new Set(["web", "electron"]);

function createServiceError(message, statusCode = 400, code = "SESSION_AUTH_ERROR") {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

/**
 * Validates the compact Redis session record structure without trusting role or active status.
 *
 * @param {unknown} parsed
 * @returns {object|null}
 */
export function validateSessionRecord(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const sid = normalizeSessionUuid(parsed.sid);
  const uid = normalizeUserId(parsed.uid);
  const gid = parsed.gid === null || parsed.gid === undefined ? null : normalizeSessionUuid(parsed.gid);

  if (!sid || !uid) return null;
  if (parsed.gid !== null && parsed.gid !== undefined && !gid) return null;
  if (!VALID_CLIENT_TYPES.has(parsed.ct)) return null;
  if (typeof parsed.rm !== "boolean") return null;

  const av = parsed.av;
  const iat = parsed.iat;
  const abs = parsed.abs;
  const seen = parsed.seen;

  if (
    !Number.isInteger(av) || av < 1 ||
    !Number.isInteger(iat) || iat <= 0 ||
    !Number.isInteger(abs) || abs <= iat ||
    !Number.isInteger(seen) || seen <= 0
  ) {
    return null;
  }

  return {
    sid,
    uid,
    av,
    ct: parsed.ct,
    rm: parsed.rm,
    gid,
    iat,
    abs,
    seen,
  };
}

export class SessionAuthService {
  constructor(deps = {}) {
    this.sessionStore = deps.sessionStore || defaultSessionStore;
    this.authSessionRepository = deps.authSessionRepository || defaultAuthSessionRepository;
    this.userRepository = deps.userRepository || defaultUserRepository;
    this.getDb = deps.getDb || getDrizzleDb;
    this.hmacSecret = deps.hmacSecret || env.SESSION_HMAC_SECRET;
    this.maxLinkedAccounts =
      Number.isInteger(deps.maxLinkedAccounts) && deps.maxLinkedAccounts > 0
        ? deps.maxLinkedAccounts
        : MAX_LINKED_ACCOUNTS;
    this.renewalIntervalSeconds =
      Number.isInteger(deps.renewalIntervalSeconds) && deps.renewalIntervalSeconds > 0
        ? deps.renewalIntervalSeconds
        : env.SESSION_RENEWAL_INTERVAL_SECONDS;
    this.nowFn = deps.nowFn || Date.now;
  }

  nowSeconds() {
    return Math.floor(this.nowFn() / 1000);
  }

  calculateExpiryPolicy(rememberMe = false) {
    return calculateSessionPolicy(
      Boolean(rememberMe),
      this.nowFn(),
      this.renewalIntervalSeconds
    );
  }

  shouldRenewSession(session, nowSec = this.nowSeconds()) {
    if (!session || !Number.isInteger(session.seen)) return false;
    return nowSec - session.seen >= this.renewalIntervalSeconds;
  }

  /**
   * Creates a durable PG registry row first, then writes the hashed opaque credential
   * into Redis atomically via CREATE_SESSION_LUA. Compensates on Redis failure.
   */
  async createSession({
    userId,
    authVersion = 1,
    clientType,
    rememberMe = false,
    deviceGroupId = null,
    deviceLabel = "",
    userAgent = "",
    platform = "",
  }) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) {
      throw createServiceError("Invalid userId.", 400, "INVALID_USER_ID");
    }
    if (!VALID_CLIENT_TYPES.has(clientType)) {
      throw createServiceError("Invalid clientType.", 400, "INVALID_CLIENT_TYPE");
    }
    if (!Number.isInteger(authVersion) || authVersion < 1) {
      throw createServiceError("Invalid authVersion.", 400, "INVALID_AUTH_VERSION");
    }
    const cleanGroupId = deviceGroupId ? normalizeSessionUuid(deviceGroupId) : null;
    if (deviceGroupId && !cleanGroupId) {
      throw createServiceError("Invalid deviceGroupId.", 400, "INVALID_GROUP_ID");
    }

    const policy = this.calculateExpiryPolicy(rememberMe);
    const expiresAtDate = new Date(policy.absoluteExpiresAt * 1000);
    const issuedAtDate = new Date(policy.issuedAt * 1000);
    const coarseLabel = formatDeviceLabel({
      deviceLabel,
      userAgent,
      platform,
      clientType,
    });

    const registryRow = await this.authSessionRepository.create({
      userId: cleanUserId,
      deviceGroupId: cleanGroupId,
      clientType,
      deviceLabel: coarseLabel,
      rememberMe: policy.rememberMe,
      idleTtlSeconds: policy.idleTtlSeconds,
      createdAt: issuedAtDate,
      lastActiveAt: issuedAtDate,
      expiresAt: expiresAtDate,
    });

    const rawToken = generateSessionToken();
    const digest = hashSessionToken(rawToken, this.hmacSecret);

    const redisPayload = {
      sid: registryRow.id,
      uid: cleanUserId,
      av: authVersion,
      ct: clientType,
      rm: policy.rememberMe,
      gid: cleanGroupId,
      iat: policy.issuedAt,
      abs: policy.absoluteExpiresAt,
      seen: policy.issuedAt,
    };

    try {
      const outcome = await this.sessionStore.createSession({
        digest,
        sessionId: registryRow.id,
        userId: cleanUserId,
        payload: redisPayload,
        ttlSeconds: policy.initialTtlSeconds,
      });

      if (outcome !== "OK") {
        await this.authSessionRepository
          .markRevoked(registryRow.id, cleanUserId, "redis_create_conflict", new Date(this.nowFn()))
          .catch(() => null);
        throw createServiceError(
          `Failed to register session in Redis (${outcome}).`,
          503,
          "SESSION_STORE_CONFLICT"
        );
      }
    } catch (err) {
      await this.authSessionRepository
        .markRevoked(registryRow.id, cleanUserId, "redis_init_failed", new Date(this.nowFn()))
        .catch(() => null);
      if (err instanceof RedisUnavailableError) {
        throw err;
      }
      throw err;
    }

    return {
      token: rawToken,
      sessionId: registryRow.id,
      userId: cleanUserId,
      authVersion,
      clientType,
      rememberMe: policy.rememberMe,
      deviceGroupId: cleanGroupId,
      deviceLabel: registryRow.deviceLabel,
      issuedAt: policy.issuedAt,
      idleTtlSeconds: policy.idleTtlSeconds,
      absoluteExpiresAt: policy.absoluteExpiresAt,
    };
  }

  /**
   * Validates raw credential syntax, looks up Redis record, checks schema and absolute expiry.
   * Does NOT query PG users or infer authorization roles.
   */
  async resolveCredential(rawToken) {
    if (!isValidSessionTokenFormat(rawToken)) {
      return { valid: false, reason: "INVALID_FORMAT" };
    }

    const digest = hashSessionToken(rawToken, this.hmacSecret);
    const rawJson = await this.sessionStore.findRawByDigest(digest);
    if (!rawJson) {
      return { valid: false, reason: "MISSING" };
    }

    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      await this.sessionStore.deleteDirectKeyByDigest(digest).catch(() => null);
      return { valid: false, reason: "CORRUPTED" };
    }

    const session = validateSessionRecord(parsed);
    if (!session) {
      const uidHint = parsed?.uid && normalizeUserId(parsed.uid) ? String(parsed.uid) : "";
      await this.sessionStore.deleteDirectKeyByDigest(digest, uidHint).catch(() => null);
      return { valid: false, reason: "CORRUPTED" };
    }

    const nowSec = this.nowSeconds();
    const policyTier = session.rm ? SESSION_POLICIES.rememberMe : SESSION_POLICIES.standard;
    const effectiveTtl = computeEffectiveTtlSeconds(policyTier.idleTtlSeconds, session.abs, nowSec);

    if (session.abs <= nowSec || effectiveTtl <= 0) {
      await this.sessionStore.revokeBySessionId(session.sid, session.uid).catch(() => null);
      await this.sessionStore.deleteDirectKeyByDigest(digest, session.uid).catch(() => null);
      return { valid: false, reason: "EXPIRED" };
    }

    return {
      valid: true,
      session,
      digest,
      idleTtlSeconds: policyTier.idleTtlSeconds,
      remainingAbsoluteSeconds: session.abs - nowSec,
      shouldRenew: this.shouldRenewSession(session, nowSec),
    };
  }

  /**
   * Renews an active session in-place only if `nowSec - session.seen >= renewalIntervalSeconds`.
   */
  async renewSessionIfNeeded({ rawToken, resolved = null }) {
    const target = resolved || (await this.resolveCredential(rawToken));
    if (!target?.valid) {
      return { renewed: false, reason: target?.reason || "INVALID" };
    }

    const { session, digest, idleTtlSeconds } = target;
    const nowSec = this.nowSeconds();

    if (!this.shouldRenewSession(session, nowSec)) {
      return {
        renewed: false,
        reason: "WITHIN_INTERVAL",
        session,
      };
    }

    const updatedPayload = {
      ...session,
      seen: nowSec,
    };

    const touchResult = await this.sessionStore.touchSession({
      digest,
      sessionId: session.sid,
      userId: session.uid,
      nowSec,
      absSec: session.abs,
      idleTtlSeconds,
      updatedPayload,
    });

    if (touchResult.status !== "OK") {
      return {
        renewed: false,
        reason: touchResult.status,
      };
    }

    try {
      await this.authSessionRepository.touchLastActive(
        session.sid,
        session.uid,
        new Date(nowSec * 1000)
      );
    } catch (pgErr) {
      console.error("[SessionAuthService] Non-fatal PG lastActiveAt update failed:", pgErr?.message);
    }

    return {
      renewed: true,
      ttlSeconds: touchResult.ttlSeconds,
      session: updatedPayload,
    };
  }

  /**
   * Atomically replaces an existing session credential with a newly minted opaque token,
   * preserving `sessionId` and original `abs` expiry.
   */
  async rotateSessionCredential({ sessionId, expectedDigest = "", rawOldToken = "" }) {
    const cleanSid = normalizeSessionUuid(sessionId);
    if (!cleanSid) {
      return { rotated: false, reason: "INVALID_SESSION_ID" };
    }

    let oldDigest = expectedDigest;
    if (!oldDigest) {
      if (!isValidSessionTokenFormat(rawOldToken)) {
        return { rotated: false, reason: "INVALID_FORMAT" };
      }
      oldDigest = hashSessionToken(rawOldToken, this.hmacSecret);
    }

    const rawJson = await this.sessionStore.findRawByDigest(oldDigest);
    if (!rawJson) {
      return { rotated: false, reason: "MISSING" };
    }

    let parsed;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return { rotated: false, reason: "CORRUPTED" };
    }

    const session = validateSessionRecord(parsed);
    if (!session || session.sid !== cleanSid) {
      return { rotated: false, reason: "CONFLICT" };
    }

    const nowSec = this.nowSeconds();
    if (session.abs <= nowSec) {
      await this.sessionStore.revokeBySessionId(session.sid, session.uid).catch(() => null);
      return { rotated: false, reason: "EXPIRED" };
    }

    const policyTier = session.rm ? SESSION_POLICIES.rememberMe : SESSION_POLICIES.standard;
    const newToken = generateSessionToken();
    const newDigest = hashSessionToken(newToken, this.hmacSecret);

    const newPayload = {
      ...session,
      seen: nowSec,
    };

    const outcome = await this.sessionStore.rotateCredential({
      oldDigest,
      newDigest,
      sessionId: session.sid,
      userId: session.uid,
      newPayload,
      nowSec,
      absSec: session.abs,
      idleTtlSeconds: policyTier.idleTtlSeconds,
    });

    if (outcome !== "OK") {
      return { rotated: false, reason: outcome };
    }

    try {
      await this.authSessionRepository.touchLastActive(
        session.sid,
        session.uid,
        new Date(nowSec * 1000)
      );
    } catch (pgErr) {
      console.error("[SessionAuthService] Non-fatal PG touch after rotation failed:", pgErr?.message);
    }

    return {
      rotated: true,
      token: newToken,
      sessionId: session.sid,
      userId: session.uid,
      absoluteExpiresAt: session.abs,
      idleTtlSeconds: policyTier.idleTtlSeconds,
      remainingSeconds: computeEffectiveTtlSeconds(policyTier.idleTtlSeconds, session.abs, nowSec),
      session: newPayload,
    };
  }

  /**
   * Single-device revocation scoped strictly to session owner.
   * Order: verify ownership -> revoke in Redis first -> mark revoked in PG.
   */
  async revokeSession({ sessionId, userId, reason = "user_revoked_device" }) {
    const cleanSid = normalizeSessionUuid(sessionId);
    const cleanUid = normalizeUserId(userId);
    if (!cleanSid || !cleanUid) {
      return { revoked: false, reason: "INVALID_INPUT" };
    }

    const owned = await this.authSessionRepository.findByIdAndUser(cleanSid, cleanUid);
    if (!owned) {
      return { revoked: false, reason: "NOT_FOUND" };
    }

    // Authoritative Redis revocation must succeed before reporting success
    const redisOutcome = await this.sessionStore.revokeBySessionId(cleanSid, cleanUid);

    await this.authSessionRepository.markRevoked(
      cleanSid,
      cleanUid,
      reason,
      new Date(this.nowFn())
    );

    return {
      revoked: true,
      sessionId: cleanSid,
      redisOutcome,
    };
  }

  /**
   * Revokes a session directly from its presented raw opaque token (e.g., active logout).
   */
  async revokeByToken(rawToken, reason = "logout") {
    if (!isValidSessionTokenFormat(rawToken)) {
      return { revoked: false, reason: "INVALID_FORMAT" };
    }

    const digest = hashSessionToken(rawToken, this.hmacSecret);
    const rawJson = await this.sessionStore.findRawByDigest(digest);
    if (!rawJson) {
      return { revoked: false, reason: "MISSING" };
    }

    let parsed = null;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      await this.sessionStore.deleteDirectKeyByDigest(digest);
      return { revoked: true, reason: "CORRUPTED_REMOVED" };
    }

    const sid = normalizeSessionUuid(parsed?.sid);
    const uid = normalizeUserId(parsed?.uid);

    if (sid && uid) {
      await this.sessionStore.revokeBySessionId(sid, uid);
      await this.authSessionRepository.markRevoked(sid, uid, reason, new Date(this.nowFn()));
      return { revoked: true, sessionId: sid, userId: uid };
    }

    await this.sessionStore.deleteDirectKeyByDigest(digest, uid || "");
    return { revoked: true, reason: "CLEANED_UNSTRUCTURED" };
  }

  /**
   * Global user-session revocation primitive for future password/role/deactivation/logout-all callers.
   * Callers own the transactional `users.auth_version` increment.
   */
  async revokeAllUserSessions({ userId, reason = "logout_all", dbClient = null } = {}) {
    const cleanUid = normalizeUserId(userId);
    if (!cleanUid) {
      return { revokedRedisCount: 0, revokedRegistryCount: 0 };
    }

    const [{ revokedCount }, revokedRegistryCount] = await Promise.all([
      this.sessionStore.revokeAllForUser(cleanUid),
      this.authSessionRepository.markAllRevokedForUser(
        cleanUid,
        reason,
        { at: new Date(this.nowFn()) },
        dbClient
      ),
    ]);

    return {
      revokedRedisCount: revokedCount,
      revokedRegistryCount,
    };
  }

  /**
   * Lists a user's active sessions from PostgreSQL and lazily reconciles expired/orphaned Redis keys.
   */
  async listUserSessions(userId, { page = 1, limit = 20, currentSessionId = null } = {}) {
    const cleanUid = normalizeUserId(userId);
    if (!cleanUid) {
      return { sessions: [], pagination: { page: 1, limit: 20, total: 0, pages: 0 } };
    }

    const nowDate = new Date(this.nowFn());
    const result = await this.authSessionRepository.listByUser(cleanUid, {
      page,
      limit,
      includeRevoked: false,
      now: nowDate,
    });

    if (result.sessions.length === 0) {
      return result;
    }

    const existenceChecks = await Promise.all(
      result.sessions.map(async (sess) => ({
        session: sess,
        aliveInRedis: await this.sessionStore.existsBySessionId(sess.id),
      }))
    );

    const orphanedIds = existenceChecks
      .filter((item) => !item.aliveInRedis)
      .map((item) => item.session.id);

    if (orphanedIds.length > 0) {
      await this.authSessionRepository.markManyRevokedByIds(orphanedIds, "expired", nowDate);
    }

    const active = existenceChecks
      .filter((item) => item.aliveInRedis)
      .map((item) => ({
        ...item.session,
        isCurrent: Boolean(currentSessionId && item.session.id === currentSessionId),
      }));

    return {
      sessions: active,
      pagination: {
        ...result.pagination,
        reconciledCount: orphanedIds.length,
      },
    };
  }

  async cleanupUserRegistryHistory(userId, options = {}) {
    return this.authSessionRepository.cleanupExpiredOrRevokedForUser(userId, {
      ...options,
      now: new Date(this.nowFn()),
    });
  }

  /**
   * Resolves an existing account group from cookie token, pruning expired or dead slots.
   */
  async resolveAccountGroup(rawGroupToken) {
    if (!isValidAccountGroupTokenFormat(rawGroupToken)) {
      return null;
    }

    const groupDigest = hashAccountGroupToken(rawGroupToken, this.hmacSecret);
    const groupData = await this.sessionStore.readAccountGroup(groupDigest);
    if (!groupData || !groupData.meta) {
      return null;
    }

    const gid = normalizeSessionUuid(groupData.meta.gid);
    if (!gid) {
      await this.sessionStore.deleteAccountGroup(groupDigest).catch(() => null);
      return null;
    }

    const nowSec = this.nowSeconds();
    const entries = Object.entries(groupData.members || {});
    const liveMembers = {};

    const checks = await Promise.all(
      entries.map(async ([uid, entry]) => {
        const cleanUid = normalizeUserId(uid);
        const sid = normalizeSessionUuid(entry?.sid);
        const abs = Number(entry?.abs || 0);
        if (!cleanUid || !sid || !Number.isInteger(abs) || abs <= nowSec) {
          return { uid, alive: false };
        }
        const exists = await this.sessionStore.existsBySessionId(sid);
        return {
          uid: cleanUid,
          rawField: uid,
          alive: exists,
          entry: {
            sid,
            addedAt: Number.isInteger(entry.addedAt) ? entry.addedAt : nowSec,
            abs,
          },
        };
      })
    );

    for (const check of checks) {
      if (check.alive) {
        liveMembers[check.uid] = check.entry;
      } else {
        await this.sessionStore
          .removeGroupMember(groupDigest, check.rawField || check.uid)
          .catch(() => null);
      }
    }

    const memberIds = Object.keys(liveMembers);
    return {
      rawGroupToken,
      groupDigest,
      gid,
      groupCsrfToken: deriveGroupCsrfToken(gid, this.hmacSecret),
      members: liveMembers,
      empty: memberIds.length === 0,
    };
  }

  /**
   * Checks group membership capacity before creating a new browser session.
   * Reuses an existing group cookie when present and non-full, or prepares a new group token.
   */
  async prepareWebGroupForLogin(rawGroupToken, userId) {
    const cleanUid = normalizeUserId(userId);
    const existing = await this.resolveAccountGroup(rawGroupToken);
    if (existing && !existing.empty) {
      const alreadyMember = Boolean(existing.members[cleanUid]);
      const activeCount = Object.keys(existing.members).length;
      if (!alreadyMember && activeCount >= this.maxLinkedAccounts) {
        throw createServiceError(
          `Maximum of ${this.maxLinkedAccounts} linked accounts reached. Remove an existing account before adding another.`,
          400,
          "MAX_LINKED_ACCOUNTS_EXCEEDED"
        );
      }
      return {
        rawGroupToken: existing.rawGroupToken,
        groupDigest: existing.groupDigest,
        gid: existing.gid,
        groupCsrfToken: existing.groupCsrfToken,
        isNew: false,
      };
    }

    const newRawToken = generateAccountGroupToken();
    const newGroupDigest = hashAccountGroupToken(newRawToken, this.hmacSecret);
    const newGid = crypto.randomUUID();
    return {
      rawGroupToken: newRawToken,
      groupDigest: newGroupDigest,
      gid: newGid,
      groupCsrfToken: deriveGroupCsrfToken(newGid, this.hmacSecret),
      isNew: true,
    };
  }

  async attachSessionToAccountGroup({
    groupDigest,
    gid,
    userId,
    sessionId,
    addedAt,
    absoluteExpiresAt,
  }) {
    const cleanUid = normalizeUserId(userId);
    const cleanSid = normalizeSessionUuid(sessionId);
    if (!groupDigest || !gid || !cleanUid || !cleanSid) {
      throw createServiceError("Invalid account group binding input.", 400, "INVALID_GROUP_INPUT");
    }

    const outcome = await this.sessionStore.upsertGroupMember({
      groupDigest,
      userId: cleanUid,
      memberPayload: {
        sid: cleanSid,
        addedAt: Number.isInteger(addedAt) ? addedAt : this.nowSeconds(),
        abs: absoluteExpiresAt,
      },
      gid,
      maxAccounts: this.maxLinkedAccounts,
      ttlSeconds: MAX_SESSION_ABSOLUTE_SECONDS,
    });

    if (outcome === "GROUP_LIMIT_EXCEEDED") {
      throw createServiceError(
        `Maximum of ${this.maxLinkedAccounts} linked accounts reached.`,
        400,
        "MAX_LINKED_ACCOUNTS_EXCEEDED"
      );
    }

    return { attached: true, outcome };
  }

  async listGroupAccounts(rawGroupToken, { currentUserId = null, userRepo = this.userRepository } = {}) {
    const resolved = await this.resolveAccountGroup(rawGroupToken);
    if (!resolved || resolved.empty) {
      return { accounts: [], groupCsrfToken: null, empty: true };
    }

    const accounts = [];
    for (const [uid, entry] of Object.entries(resolved.members)) {
      const user = await userRepo.findById(uid);
      if (!user || !user.isActive || !user.isEmailVerified) {
        await this.sessionStore.removeGroupMember(resolved.groupDigest, uid).catch(() => null);
        continue;
      }

      accounts.push({
        id: user.id,
        username: user.username,
        email: user.email,
        fullName: user.fullName,
        type: user.type,
        accountType: user.accountType || user.type,
        isActiveSession: Boolean(currentUserId && user.id === currentUserId),
        addedAt: new Date(entry.addedAt * 1000).toISOString(),
        expiresAt: new Date(entry.abs * 1000).toISOString(),
      });
    }

    return {
      accounts,
      groupCsrfToken: resolved.groupCsrfToken,
      gid: resolved.gid,
      empty: accounts.length === 0,
    };
  }

  async switchGroupAccount({
    rawGroupToken,
    targetUserId,
    userRepo = this.userRepository,
  }) {
    const cleanTargetId = normalizeUserId(targetUserId);
    if (!cleanTargetId) {
      return { switched: false, reason: "INVALID_TARGET", statusCode: 400, requireLogin: true };
    }

    const resolved = await this.resolveAccountGroup(rawGroupToken);
    if (!resolved || resolved.empty) {
      return { switched: false, reason: "GROUP_MISSING", statusCode: 401, requireLogin: true };
    }

    const entry = resolved.members[cleanTargetId];
    if (!entry) {
      return { switched: false, reason: "NOT_LINKED", statusCode: 403, requireLogin: true };
    }

    const targetUser = await userRepo.findById(cleanTargetId);
    if (!targetUser || !targetUser.isActive || !targetUser.isEmailVerified) {
      await this.sessionStore.removeGroupMember(resolved.groupDigest, cleanTargetId).catch(() => null);
      return { switched: false, reason: "ACCOUNT_UNAVAILABLE", statusCode: 401, requireLogin: true };
    }

    const found = await this.sessionStore.findSessionBySessionId(entry.sid);
    if (!found) {
      await this.sessionStore.removeGroupMember(resolved.groupDigest, cleanTargetId).catch(() => null);
      return { switched: false, reason: "SESSION_EXPIRED", statusCode: 401, requireLogin: true };
    }

    let parsed = null;
    try {
      parsed = JSON.parse(found.rawJson);
    } catch {
      await this.sessionStore.removeGroupMember(resolved.groupDigest, cleanTargetId).catch(() => null);
      return { switched: false, reason: "SESSION_CORRUPTED", statusCode: 401, requireLogin: true };
    }

    const validated = validateSessionRecord(parsed);
    const nowSec = this.nowSeconds();
    if (
      !validated ||
      validated.uid !== cleanTargetId ||
      validated.av !== (targetUser.authVersion || 1) ||
      validated.abs <= nowSec
    ) {
      await this.sessionStore.revokeBySessionId(entry.sid, cleanTargetId).catch(() => null);
      await this.sessionStore.removeGroupMember(resolved.groupDigest, cleanTargetId).catch(() => null);
      return { switched: false, reason: "SESSION_EXPIRED", statusCode: 401, requireLogin: true };
    }

    const rotated = await this.rotateSessionCredential({
      expectedDigest: found.digest,
      sessionId: validated.sid,
    });

    if (!rotated.rotated) {
      await this.sessionStore.removeGroupMember(resolved.groupDigest, cleanTargetId).catch(() => null);
      return { switched: false, reason: rotated.reason || "ROTATION_FAILED", statusCode: 401, requireLogin: true };
    }

    await this.sessionStore.upsertGroupMember({
      groupDigest: resolved.groupDigest,
      userId: cleanTargetId,
      memberPayload: {
        sid: rotated.sessionId,
        addedAt: entry.addedAt,
        abs: rotated.absoluteExpiresAt,
      },
      gid: resolved.gid,
      maxAccounts: this.maxLinkedAccounts,
      ttlSeconds: MAX_SESSION_ABSOLUTE_SECONDS,
    });

    await userRepo.updateLastLogin(targetUser.id).catch(() => null);

    return {
      switched: true,
      token: rotated.token,
      csrfToken: deriveSessionCsrfToken(rotated.sessionId, this.hmacSecret),
      groupCsrfToken: resolved.groupCsrfToken,
      session: rotated.session,
      sessionId: rotated.sessionId,
      clientType: rotated.session.ct,
      rememberMe: rotated.session.rm,
      absoluteExpiresAt: rotated.absoluteExpiresAt,
      cookieMaxAgeSec: Math.max(0, rotated.absoluteExpiresAt - nowSec),
      user: targetUser,
    };
  }

  async unlinkGroupAccount({ rawGroupToken, targetUserId }) {
    const cleanTargetId = normalizeUserId(targetUserId);
    if (!cleanTargetId) {
      return { removed: false, reason: "INVALID_TARGET" };
    }

    const resolved = await this.resolveAccountGroup(rawGroupToken);
    if (!resolved) {
      return { removed: false, reason: "GROUP_MISSING" };
    }

    const entry = resolved.members[cleanTargetId];
    const outcome = await this.sessionStore.removeGroupMember(resolved.groupDigest, cleanTargetId);

    if (entry?.sid) {
      await this.revokeSession({
        sessionId: entry.sid,
        userId: cleanTargetId,
        reason: "account_unlinked",
      }).catch(() => null);
    }

    return {
      removed: true,
      empty: outcome === "EMPTY",
      unlinkedSessionId: entry?.sid || null,
    };
  }

  async removeUserFromGroupOnly(rawGroupToken, userId) {
    const cleanUid = normalizeUserId(userId);
    if (!cleanUid || !isValidAccountGroupTokenFormat(rawGroupToken)) {
      return { removed: false, empty: false };
    }
    const groupDigest = hashAccountGroupToken(rawGroupToken, this.hmacSecret);
    const outcome = await this.sessionStore.removeGroupMember(groupDigest, cleanUid);
    return { removed: outcome !== "MISSING", empty: outcome === "EMPTY" };
  }

  async logoutAll({
    userId,
    rawGroupToken = null,
    reason = "logout_all",
    userRepo = this.userRepository,
    db = this.getDb(),
  }) {
    const cleanUid = normalizeUserId(userId);
    if (!cleanUid) {
      throw createServiceError("Invalid userId.", 400, "INVALID_USER_ID");
    }

    await db.transaction(async (tx) => {
      await userRepo.incrementAuthVersion(cleanUid, tx);
      await this.authSessionRepository.markAllRevokedForUser(
        cleanUid,
        reason,
        { at: new Date(this.nowFn()) },
        tx
      );
    });

    await this.sessionStore.revokeAllForUser(cleanUid).catch((err) => {
      console.error("[SessionAuthService] Non-fatal Redis cleanup error during logoutAll:", err?.message);
    });

    let groupEmpty = false;
    if (isValidAccountGroupTokenFormat(rawGroupToken)) {
      const removed = await this.removeUserFromGroupOnly(rawGroupToken, cleanUid).catch(() => ({
        empty: false,
      }));
      groupEmpty = Boolean(removed?.empty);
    }

    return { success: true, groupEmpty };
  }

  async changePassword({
    userId,
    currentPassword,
    newPassword,
    userRepo = this.userRepository,
    db = this.getDb(),
  }) {
    if (!currentPassword || !newPassword) {
      throw createServiceError("Current password and new password are required", 400, "VALIDATION_ERROR");
    }

    const user = await userRepo.findById(userId, { includePasswordHash: true });
    if (!user) {
      throw createServiceError("User not found", 404, "USER_NOT_FOUND");
    }

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      throw createServiceError("Current password is incorrect", 400, "INVALID_PASSWORD");
    }

    if (currentPassword === newPassword) {
      throw createServiceError(
        "New password must be different from current password",
        400,
        "SAME_PASSWORD"
      );
    }

    await db.transaction(async (tx) => {
      await userRepo.update(
        user.id,
        { password: newPassword, incrementAuthVersion: true },
        tx
      );
      await this.authSessionRepository.markAllRevokedForUser(
        user.id,
        "password_change",
        { at: new Date(this.nowFn()) },
        tx
      );
    });

    await this.sessionStore.revokeAllForUser(user.id).catch((err) => {
      console.error("[SessionAuthService] Non-fatal Redis cleanup error during changePassword:", err?.message);
    });

    return { message: "Password changed successfully" };
  }
}

export function createSessionAuthService(deps = {}) {
  return new SessionAuthService(deps);
}

export const sessionAuthService = new SessionAuthService();
export default sessionAuthService;
