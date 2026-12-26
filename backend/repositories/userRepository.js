import { asc, count, eq, or, sql } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { getDrizzleDb } from "../db/index.js";
import { users } from "../db/schema/users.js";
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const DEFAULT_ADMIN_USERS_LIMIT = 50;
export const MAX_ADMIN_USERS_LIMIT = 100;

/**
 * Explicit non-sensitive column projection required by the admin user listing UI.
 * Never selects passwordHash, authVersion, internal lookup columns, or full focus preferences.
 */
export const ADMIN_USER_LIST_COLUMNS = {
  id: users.id,
  username: users.username,
  email: users.email,
  accountType: users.accountType,
  fullName: users.fullName,
  isEmailVerified: users.isEmailVerified,
  isActive: users.isActive,
  lastLoginAt: users.lastLoginAt,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
};

/**
 * Standard non-secret user column projection used for general profile/session lookups
 * where password verification is not performed.
 */
export const PUBLIC_USER_COLUMNS = {
  ...ADMIN_USER_LIST_COLUMNS,
  usernameLower: users.usernameLower,
  authVersion: users.authVersion,
  theme: users.theme,
  timezone: users.timezone,
  focusDurationSeconds: users.focusDurationSeconds,
  breakDurationSeconds: users.breakDurationSeconds,
  autoStartBreaks: users.autoStartBreaks,
  breaksNumber: users.breaksNumber,
  soundEnabled: users.soundEnabled,
  skipBreaks: users.skipBreaks,
  confirmReset: users.confirmReset,
  soundOnTransition: users.soundOnTransition,
  aiEnabled: users.aiEnabled,
};

function parsePositiveInteger(value) {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 1 ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
  }
  return null;
}

/**
 * Normalizes pagination query parameters consistently with backend pagination policy.
 * Non-positive or malformed values fall back to defaults; limit is clamped to [1, 100].
 */
export function parseAdminUsersPagination(
  query = {},
  { defaultLimit = DEFAULT_ADMIN_USERS_LIMIT, maxLimit = MAX_ADMIN_USERS_LIMIT } = {}
) {
  const effectiveDefault = Math.min(maxLimit, Math.max(1, defaultLimit));
  const parsedPage = parsePositiveInteger(query?.page);
  const parsedLimit = parsePositiveInteger(query?.limit);

  const page = parsedPage ?? 1;
  const limit = parsedLimit ? Math.min(maxLimit, parsedLimit) : effectiveDefault;

  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}

export function normalizeUserId(id) {
  if (!id) return null;
  const str = typeof id === "string" ? id.trim() : id.toString().trim();
  if (UUID_REGEX.test(str)) return str;
  return null;
}

/**
 * Maps a projected admin user listing row into the safe admin list DTO.
 *
 * @param {object} row
 * @returns {object|null}
 */
export function toAdminListUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    type: row.accountType || "user",
    accountType: row.accountType || "user",
    fullName: row.fullName,
    isEmailVerified: Boolean(row.isEmailVerified),
    isActive: Boolean(row.isActive),
    lastLogin: row.lastLoginAt ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Maps a raw PostgreSQL user row into the standard domain user object.
 * Password hash & comparePassword are attached only when passwordHash was explicitly fetched.
 *
 * @param {object} row
 * @returns {object|null}
 */
export function toDomainUser(row) {
  if (!row) return null;
  const domain = {
    id: row.id,
    username: row.username,
    usernameLower: row.usernameLower,
    email: row.email,
    type: row.accountType || "user",
    accountType: row.accountType || "user",
    fullName: row.fullName,
    isEmailVerified: Boolean(row.isEmailVerified),
    isActive: Boolean(row.isActive),
    authVersion: Number.isInteger(row.authVersion) ? row.authVersion : 1,
    lastLogin: row.lastLoginAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    settings: {
      theme: row.theme || "dark",
      timezone: row.timezone || "UTC",
      session: {
        focusDuration: row.focusDurationSeconds ?? 1500,
        breakDuration: row.breakDurationSeconds ?? 300,
        autoStartBreaks: row.autoStartBreaks ?? true,
        breaksNumber: row.breaksNumber ?? 4,
        isSoundEnabled: row.soundEnabled ?? false,
        skipBreaks: row.skipBreaks ?? true,
        confirmReset: row.confirmReset ?? true,
        soundOnTransition: row.soundOnTransition ?? false,
      },
      ai: {
        enabled: Boolean(row.aiEnabled),
      },
    },
  };

  if (row.passwordHash !== undefined) {
    domain.password = row.passwordHash;
    domain.comparePassword = async function comparePassword(candidatePassword) {
      if (!this.password || !candidatePassword) return false;
      return bcrypt.compare(candidatePassword, this.password);
    };
  }

  return domain;
}

class UserRepository {
  async findById(id, { includePasswordHash = false } = {}) {
    const cleanId = normalizeUserId(id);
    if (!cleanId) return null;
    const db = getDrizzleDb();
    const query = includePasswordHash
      ? db.select()
      : db.select(PUBLIC_USER_COLUMNS);
    const rows = await query
      .from(users)
      .where(eq(users.id, cleanId))
      .limit(1);
    return toDomainUser(rows[0]);
  }

  async findByEmail(email, { includePasswordHash = false } = {}) {
    if (!email) return null;
    const cleanEmail = email.trim().toLowerCase();
    const db = getDrizzleDb();
    const query = includePasswordHash
      ? db.select()
      : db.select(PUBLIC_USER_COLUMNS);
    const rows = await query
      .from(users)
      .where(eq(users.email, cleanEmail))
      .limit(1);
    return toDomainUser(rows[0]);
  }

  async findByUsernameLower(usernameLower, { includePasswordHash = false } = {}) {
    if (!usernameLower) return null;
    const clean = usernameLower.trim().toLowerCase();
    const db = getDrizzleDb();
    const query = includePasswordHash
      ? db.select()
      : db.select(PUBLIC_USER_COLUMNS);
    const rows = await query
      .from(users)
      .where(eq(users.usernameLower, clean))
      .limit(1);
    return toDomainUser(rows[0]);
  }

  async findByUsername(username, options = {}) {
    if (!username) return null;
    return this.findByUsernameLower(username.trim().toLowerCase(), options);
  }

  async findByEmailOrUsername(identifier) {
    if (!identifier) return null;
    const clean = identifier.trim();
    const cleanLower = clean.toLowerCase();
    const db = getDrizzleDb();
    const rows = await db
      .select()
      .from(users)
      .where(
        or(
          eq(users.email, cleanLower),
          eq(users.usernameLower, cleanLower),
          eq(users.username, clean)
        )
      )
      .limit(1);
    return toDomainUser(rows[0]);
  }

  async create(userData, dbClient = null) {
    const db = dbClient || getDrizzleDb();
    const cleanUsername = userData.username.trim();
    const usernameLower = cleanUsername.toLowerCase();
    const cleanEmail = userData.email.trim().toLowerCase();

    let passwordHash = userData.password;
    if (userData.password && !userData.password.startsWith("$2")) {
      passwordHash = await bcrypt.hash(userData.password, 12);
    }

    const sessionPrefs = userData.settings?.session || userData.focusPreferences || {};

    const values = {
      username: cleanUsername,
      usernameLower,
      email: cleanEmail,
      passwordHash,
      accountType: userData.type || userData.accountType || "user",
      fullName: userData.fullName.trim(),
      isEmailVerified: Boolean(userData.isEmailVerified),
      isActive: userData.isActive !== false,
      theme: (userData.settings?.theme || userData.theme || "dark").slice(0, 20),
      timezone: (userData.settings?.timezone || userData.timezone || "UTC").slice(0, 50),
      focusDurationSeconds: sessionPrefs.focusDuration ?? 1500,
      breakDurationSeconds: sessionPrefs.breakDuration ?? 300,
      autoStartBreaks: sessionPrefs.autoStartBreaks ?? true,
      breaksNumber: sessionPrefs.breaksNumber ?? 4,
      soundEnabled: sessionPrefs.isSoundEnabled ?? sessionPrefs.soundEnabled ?? false,
      skipBreaks: sessionPrefs.skipBreaks ?? true,
      confirmReset: sessionPrefs.confirmReset ?? true,
      soundOnTransition: sessionPrefs.soundOnTransition ?? false,
      aiEnabled: Boolean(userData.settings?.ai?.enabled ?? userData.aiEnabled ?? false),
    };

    if (userData.id || userData._id) {
      values.id = normalizeUserId(userData.id || userData._id);
    }

    const rows = await db.insert(users).values(values).returning();
    return toDomainUser(rows[0]);
  }

  async update(id, updateData, dbClient = null) {
    const cleanId = normalizeUserId(id);
    if (!cleanId || !updateData) return null;
    const db = dbClient && typeof dbClient.update === "function" ? dbClient : getDrizzleDb();
    const fieldsToSet = {
      updatedAt: new Date(),
    };

    let securitySensitiveChange = false;

    if (updateData.username !== undefined) {
      const cleanUsername = updateData.username.trim();
      fieldsToSet.username = cleanUsername;
      fieldsToSet.usernameLower = cleanUsername.toLowerCase();
    }
    if (updateData.fullName !== undefined) {
      fieldsToSet.fullName = updateData.fullName.trim();
    }
    if (updateData.accountType !== undefined || updateData.type !== undefined) {
      fieldsToSet.accountType = String(updateData.accountType || updateData.type).slice(0, 20);
      securitySensitiveChange = true;
    }
    if (updateData.isEmailVerified !== undefined) {
      fieldsToSet.isEmailVerified = Boolean(updateData.isEmailVerified);
    }
    if (updateData.isActive !== undefined) {
      fieldsToSet.isActive = Boolean(updateData.isActive);
      if (fieldsToSet.isActive === false) {
        securitySensitiveChange = true;
      }
    }
    if (updateData.lastLogin !== undefined || updateData.lastLoginAt !== undefined) {
      fieldsToSet.lastLoginAt = updateData.lastLogin || updateData.lastLoginAt;
    }
    if (updateData.password !== undefined) {
      let pwd = updateData.password;
      if (!pwd.startsWith("$2")) {
        pwd = await bcrypt.hash(pwd, 12);
      }
      fieldsToSet.passwordHash = pwd;
      securitySensitiveChange = true;
    }

    if (
      updateData.incrementAuthVersion === true ||
      (securitySensitiveChange && updateData.incrementAuthVersion !== false)
    ) {
      fieldsToSet.authVersion = sql`${users.authVersion} + 1`;
    }

    // Settings
    if (updateData.theme !== undefined) {
      fieldsToSet.theme = String(updateData.theme).slice(0, 20);
    }
    if (updateData.timezone !== undefined) {
      fieldsToSet.timezone = String(updateData.timezone).slice(0, 50);
    }
    if (updateData.focusDurationSeconds !== undefined) {
      fieldsToSet.focusDurationSeconds = Number(updateData.focusDurationSeconds);
    }
    if (updateData.breakDurationSeconds !== undefined) {
      fieldsToSet.breakDurationSeconds = Number(updateData.breakDurationSeconds);
    }
    if (updateData.autoStartBreaks !== undefined) {
      fieldsToSet.autoStartBreaks = Boolean(updateData.autoStartBreaks);
    }
    if (updateData.breaksNumber !== undefined) {
      fieldsToSet.breaksNumber = Number(updateData.breaksNumber);
    }
    if (updateData.soundEnabled !== undefined) {
      fieldsToSet.soundEnabled = Boolean(updateData.soundEnabled);
    }
    if (updateData.skipBreaks !== undefined) {
      fieldsToSet.skipBreaks = Boolean(updateData.skipBreaks);
    }
    if (updateData.confirmReset !== undefined) {
      fieldsToSet.confirmReset = Boolean(updateData.confirmReset);
    }
    if (updateData.soundOnTransition !== undefined) {
      fieldsToSet.soundOnTransition = Boolean(updateData.soundOnTransition);
    }
    if (updateData.aiEnabled !== undefined) {
      fieldsToSet.aiEnabled = Boolean(updateData.aiEnabled);
    }

    const rows = await db
      .update(users)
      .set(fieldsToSet)
      .where(eq(users.id, cleanId))
      .returning();
    return toDomainUser(rows[0]);
  }

  async findAll() {
    const db = getDrizzleDb();
    const rows = await db
      .select(ADMIN_USER_LIST_COLUMNS)
      .from(users)
      .orderBy(asc(users.createdAt), asc(users.id));
    return rows.map(toAdminListUser);
  }

  /**
   * Fetches a bounded, deterministic page of projected users for admin listing.
   * Executes only 2 SQL queries (COUNT + LIMIT/OFFSET column projection) and never selects passwordHash.
   */
  async findPaginated(query = {}) {
    const { page, limit, skip } = parseAdminUsersPagination(query);
    const db = getDrizzleDb();

    const [countRows, rows] = await Promise.all([
      db.select({ count: count() }).from(users),
      db
        .select(ADMIN_USER_LIST_COLUMNS)
        .from(users)
        .orderBy(asc(users.createdAt), asc(users.id))
        .limit(limit)
        .offset(skip),
    ]);

    const total = Number(countRows[0]?.count || 0);
    const totalPages = Math.max(1, Math.ceil(total / limit));

    return {
      users: rows.map(toAdminListUser),
      pagination: {
        page,
        limit,
        total,
        totalPages,
        pages: totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    };
  }

  async delete(id) {
    const cleanId = normalizeUserId(id);
    if (!cleanId) return null;
    const db = getDrizzleDb();
    const rows = await db.delete(users).where(eq(users.id, cleanId)).returning();
    return toDomainUser(rows[0]);
  }

  async updateLastLogin(id) {
    return this.update(id, { lastLoginAt: new Date() });
  }

  async updateTimezone(id, timezone) {
    return this.update(id, { timezone });
  }

  async incrementAuthVersion(id, dbClient = null) {
    return this.update(id, { incrementAuthVersion: true }, dbClient);
  }
}

export const userRepository = new UserRepository();
export default userRepository;
