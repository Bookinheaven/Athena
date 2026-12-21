import { and, eq, sql } from "drizzle-orm";
import { getDrizzleDb } from "../db/index.js";
import { userWorkspaceLayouts } from "../db/schema/userWorkspaceLayouts.js";
import { normalizeUserId } from "./userRepository.js";

function toDomainWorkspaceRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.userId,
    workspaceKey: row.workspaceKey,
    schemaVersion: row.schemaVersion,
    layoutJson: row.layoutJson,
    revision: row.revision,
    updatedAt: row.updatedAt,
  };
}

export class WorkspaceLayoutRepository {
  constructor(deps = {}) {
    this.getDb = deps.getDb || getDrizzleDb;
  }

  _resolveDb(dbClient = null) {
    if (
      dbClient &&
      typeof dbClient.select === "function" &&
      typeof dbClient.insert === "function" &&
      typeof dbClient.update === "function"
    ) {
      return dbClient;
    }
    return this.getDb();
  }

  async findByUserAndKey(userId, workspaceKey, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId || !workspaceKey) return null;
    const db = this._resolveDb(dbClient);
    const rows = await db
      .select()
      .from(userWorkspaceLayouts)
      .where(
        and(
          eq(userWorkspaceLayouts.userId, cleanUserId),
          eq(userWorkspaceLayouts.workspaceKey, workspaceKey)
        )
      )
      .limit(1);
    return toDomainWorkspaceRow(rows[0]);
  }

  /**
   * Atomically creates (when expectedRevision === 0) or updates (when revision === expectedRevision)
   * a user's workspace layout, guaranteeing concurrent writes cannot silently overwrite one another.
   */
  async upsertWithRevision(
    { userId, workspaceKey, schemaVersion = 1, layoutJson, expectedRevision = 0 },
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) {
      throw new Error("Invalid userId for workspace layout persistence.");
    }

    const db = this._resolveDb(dbClient);
    const now = new Date();

    if (expectedRevision === 0) {
      const inserted = await db
        .insert(userWorkspaceLayouts)
        .values({
          userId: cleanUserId,
          workspaceKey,
          schemaVersion,
          layoutJson,
          revision: 1,
          updatedAt: now,
        })
        .onConflictDoNothing({
          target: [userWorkspaceLayouts.userId, userWorkspaceLayouts.workspaceKey],
        })
        .returning();

      if (inserted.length > 0) {
        return { ok: true, row: toDomainWorkspaceRow(inserted[0]) };
      }

      const current = await this.findByUserAndKey(cleanUserId, workspaceKey, db);
      return { ok: false, conflict: true, current };
    }

    const updated = await db
      .update(userWorkspaceLayouts)
      .set({
        schemaVersion,
        layoutJson,
        revision: sql`${userWorkspaceLayouts.revision} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(userWorkspaceLayouts.userId, cleanUserId),
          eq(userWorkspaceLayouts.workspaceKey, workspaceKey),
          eq(userWorkspaceLayouts.revision, expectedRevision)
        )
      )
      .returning();

    if (updated.length > 0) {
      return { ok: true, row: toDomainWorkspaceRow(updated[0]) };
    }

    const current = await this.findByUserAndKey(cleanUserId, workspaceKey, db);
    return { ok: false, conflict: true, current };
  }
}

export const workspaceLayoutRepository = new WorkspaceLayoutRepository();
export default workspaceLayoutRepository;
