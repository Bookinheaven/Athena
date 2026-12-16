import { and, count, desc, eq, gt, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDrizzleDb } from "../db/index.js";
import { authSessions } from "../db/schema/authSessions.js";
import {
  AUTH_SESSION_RETENTION_DAYS,
  DEFAULT_SESSION_PAGE_LIMIT,
  MAX_SESSION_PAGE_LIMIT,
} from "../config/sessionPolicy.js";
import { normalizeUserId } from "./userRepository.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VALID_CLIENT_TYPES = new Set(["web", "electron"]);

export function normalizeSessionUuid(id) {
  if (!id) return null;
  const str = typeof id === "string" ? id.trim() : id.toString().trim();
  if (UUID_REGEX.test(str)) return str;
  return null;
}

/**
 * Produces a privacy-preserving coarse device label (never stores raw User-Agent strings or IPs).
 *
 * @param {object} [opts]
 * @returns {string}
 */
export function formatDeviceLabel({
  deviceLabel = "",
  userAgent = "",
  platform = "",
  clientType = "web",
} = {}) {
  const cleanDirect = typeof deviceLabel === "string" ? deviceLabel.trim() : "";
  if (cleanDirect && !cleanDirect.includes("Mozilla/")) {
    return cleanDirect.slice(0, 100);
  }

  const platLower = String(platform || "").toLowerCase();
  const ua = String(userAgent || "");

  let os = "";
  if (platLower.includes("win") || /Windows/i.test(ua)) os = "Windows";
  else if (platLower === "darwin" || /Macintosh|Mac OS X/i.test(ua)) os = "macOS";
  else if (platLower.includes("android") || /Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iOS/i.test(ua)) os = "iOS";
  else if (platLower.includes("linux") || /Linux/i.test(ua)) os = "Linux";

  if (clientType === "electron") {
    return (os ? `Desktop Client on ${os}` : "Desktop Client").slice(0, 100);
  }

  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";

  return (os ? `${browser} on ${os}` : browser === "Browser" ? "Web Browser" : browser).slice(0, 100);
}

/**
 * Maps a raw PostgreSQL `auth_sessions` row into a safe domain object (never holds secrets).
 *
 * @param {object|null} row
 * @returns {object|null}
 */
export function toDomainAuthSession(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    deviceGroupId: row.deviceGroupId || null,
    clientType: row.clientType,
    deviceLabel: row.deviceLabel,
    rememberMe: Boolean(row.rememberMe),
    idleTtlSeconds: row.idleTtlSeconds,
    createdAt: row.createdAt,
    lastActiveAt: row.lastActiveAt,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt || null,
    revokeReason: row.revokeReason || null,
  };
}

export class AuthSessionRepository {
  constructor(deps = {}) {
    this.getDb = deps.getDb || getDrizzleDb;
  }

  _resolveDb(dbClient = null) {
    if (dbClient && typeof dbClient.select === "function" && typeof dbClient.update === "function") {
      return dbClient;
    }
    return this.getDb();
  }

  async create(data, dbClient = null) {
    const cleanUserId = normalizeUserId(data?.userId);
    if (!cleanUserId) {
      throw new Error("Invalid userId for auth session creation.");
    }
    if (!VALID_CLIENT_TYPES.has(data?.clientType)) {
      throw new Error(`Invalid clientType: ${data?.clientType}`);
    }
    const cleanGroupId = data.deviceGroupId ? normalizeSessionUuid(data.deviceGroupId) : null;
    if (data.deviceGroupId && !cleanGroupId) {
      throw new Error("Invalid deviceGroupId UUID.");
    }

    const db = this._resolveDb(dbClient);
    const values = {
      userId: cleanUserId,
      deviceGroupId: cleanGroupId,
      clientType: data.clientType,
      deviceLabel: formatDeviceLabel({
        deviceLabel: data.deviceLabel,
        userAgent: data.userAgent,
        platform: data.platform,
        clientType: data.clientType,
      }),
      rememberMe: Boolean(data.rememberMe),
      idleTtlSeconds: Number(data.idleTtlSeconds),
      expiresAt: data.expiresAt instanceof Date ? data.expiresAt : new Date(data.expiresAt),
    };

    if (data.id) {
      const cleanId = normalizeSessionUuid(data.id);
      if (!cleanId) throw new Error("Invalid session id UUID.");
      values.id = cleanId;
    }
    if (data.createdAt instanceof Date) values.createdAt = data.createdAt;
    if (data.lastActiveAt instanceof Date) values.lastActiveAt = data.lastActiveAt;

    const rows = await db.insert(authSessions).values(values).returning();
    return toDomainAuthSession(rows[0]);
  }

  async findById(sessionId, dbClient = null) {
    const cleanId = normalizeSessionUuid(sessionId);
    if (!cleanId) return null;
    const db = this._resolveDb(dbClient);
    const rows = await db
      .select()
      .from(authSessions)
      .where(eq(authSessions.id, cleanId))
      .limit(1);
    return toDomainAuthSession(rows[0]);
  }

  async findByIdAndUser(sessionId, userId, dbClient = null) {
    const cleanId = normalizeSessionUuid(sessionId);
    const cleanUserId = normalizeUserId(userId);
    if (!cleanId || !cleanUserId) return null;
    const db = this._resolveDb(dbClient);
    const rows = await db
      .select()
      .from(authSessions)
      .where(and(eq(authSessions.id, cleanId), eq(authSessions.userId, cleanUserId)))
      .limit(1);
    return toDomainAuthSession(rows[0]);
  }

  async listByUser(
    userId,
    { page = 1, limit = DEFAULT_SESSION_PAGE_LIMIT, includeRevoked = false, now = new Date() } = {},
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) {
      return {
        sessions: [],
        pagination: { page: 1, limit: DEFAULT_SESSION_PAGE_LIMIT, total: 0, pages: 0 },
      };
    }

    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(
      MAX_SESSION_PAGE_LIMIT,
      Math.max(1, Number.parseInt(limit, 10) || DEFAULT_SESSION_PAGE_LIMIT)
    );
    const offset = (safePage - 1) * safeLimit;
    const nowDate = now instanceof Date ? now : new Date(now);

    const condition = includeRevoked
      ? eq(authSessions.userId, cleanUserId)
      : and(
          eq(authSessions.userId, cleanUserId),
          isNull(authSessions.revokedAt),
          gt(authSessions.expiresAt, nowDate)
        );

    const db = this._resolveDb(dbClient);
    const [countRows, rows] = await Promise.all([
      db.select({ total: count() }).from(authSessions).where(condition),
      db
        .select()
        .from(authSessions)
        .where(condition)
        .orderBy(desc(authSessions.lastActiveAt), desc(authSessions.createdAt))
        .offset(offset)
        .limit(safeLimit),
    ]);

    const total = Number(countRows[0]?.total || 0);
    return {
      sessions: rows.map(toDomainAuthSession),
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: total === 0 ? 0 : Math.ceil(total / safeLimit),
      },
    };
  }

  async touchLastActive(sessionId, userId = null, at = new Date(), dbClient = null) {
    const cleanId = normalizeSessionUuid(sessionId);
    if (!cleanId) return null;
    const cleanUserId = userId ? normalizeUserId(userId) : null;
    if (userId && !cleanUserId) return null;

    const atDate = at instanceof Date ? at : new Date(at);
    const whereClause = cleanUserId
      ? and(
          eq(authSessions.id, cleanId),
          eq(authSessions.userId, cleanUserId),
          isNull(authSessions.revokedAt)
        )
      : and(eq(authSessions.id, cleanId), isNull(authSessions.revokedAt));

    const db = this._resolveDb(dbClient);
    const rows = await db
      .update(authSessions)
      .set({ lastActiveAt: atDate })
      .where(whereClause)
      .returning();
    return toDomainAuthSession(rows[0]);
  }

  async markRevoked(sessionId, userId, reason = "revoked", at = new Date(), dbClient = null) {
    const cleanId = normalizeSessionUuid(sessionId);
    const cleanUserId = normalizeUserId(userId);
    if (!cleanId || !cleanUserId) return null;

    const atDate = at instanceof Date ? at : new Date(at);
    const cleanReason = String(reason || "revoked").slice(0, 50);

    const db = this._resolveDb(dbClient);
    const rows = await db
      .update(authSessions)
      .set({
        revokedAt: atDate,
        revokeReason: cleanReason,
      })
      .where(
        and(
          eq(authSessions.id, cleanId),
          eq(authSessions.userId, cleanUserId),
          isNull(authSessions.revokedAt)
        )
      )
      .returning();

    return toDomainAuthSession(rows[0]);
  }

  async markManyRevokedByIds(sessionIds, reason = "expired", at = new Date(), dbClient = null) {
    if (!Array.isArray(sessionIds) || sessionIds.length === 0) return 0;
    const cleanIds = sessionIds.map(normalizeSessionUuid).filter(Boolean);
    if (cleanIds.length === 0) return 0;

    const atDate = at instanceof Date ? at : new Date(at);
    const cleanReason = String(reason || "expired").slice(0, 50);

    const db = this._resolveDb(dbClient);
    const rows = await db
      .update(authSessions)
      .set({
        revokedAt: atDate,
        revokeReason: cleanReason,
      })
      .where(and(inArray(authSessions.id, cleanIds), isNull(authSessions.revokedAt)))
      .returning({ id: authSessions.id });

    return rows.length;
  }

  async markAllRevokedForUser(
    userId,
    reason = "logout_all",
    { exceptSessionId = null, at = new Date() } = {},
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return 0;
    const cleanExceptId = exceptSessionId ? normalizeSessionUuid(exceptSessionId) : null;
    if (exceptSessionId && !cleanExceptId) {
      throw new Error("Invalid exceptSessionId UUID.");
    }

    const atDate = at instanceof Date ? at : new Date(at);
    const cleanReason = String(reason || "logout_all").slice(0, 50);
    const whereClause = cleanExceptId
      ? and(
          eq(authSessions.userId, cleanUserId),
          ne(authSessions.id, cleanExceptId),
          isNull(authSessions.revokedAt)
        )
      : and(eq(authSessions.userId, cleanUserId), isNull(authSessions.revokedAt));

    const db = this._resolveDb(dbClient);
    const rows = await db
      .update(authSessions)
      .set({
        revokedAt: atDate,
        revokeReason: cleanReason,
      })
      .where(whereClause)
      .returning({ id: authSessions.id });

    return rows.length;
  }

  async cleanupExpiredOrRevokedForUser(
    userId,
    { retentionDays = AUTH_SESSION_RETENTION_DAYS, limit = 50, now = new Date() } = {},
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return 0;

    const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
    const safeDays = Math.max(1, Number(retentionDays) || AUTH_SESSION_RETENTION_DAYS);
    const nowDate = now instanceof Date ? now : new Date(now);
    const cutoff = new Date(nowDate.getTime() - safeDays * 24 * 60 * 60 * 1000);

    const db = this._resolveDb(dbClient);
    const candidates = await db
      .select({ id: authSessions.id })
      .from(authSessions)
      .where(
        and(
          eq(authSessions.userId, cleanUserId),
          or(
            lt(authSessions.expiresAt, cutoff),
            and(sql`${authSessions.revokedAt} IS NOT NULL`, lt(authSessions.revokedAt, cutoff))
          )
        )
      )
      .limit(safeLimit);

    if (candidates.length === 0) return 0;

    const ids = candidates.map((row) => row.id);
    const deleted = await db
      .delete(authSessions)
      .where(and(eq(authSessions.userId, cleanUserId), inArray(authSessions.id, ids)))
      .returning({ id: authSessions.id });

    return deleted.length;
  }
}

export const authSessionRepository = new AuthSessionRepository();
export default authSessionRepository;
