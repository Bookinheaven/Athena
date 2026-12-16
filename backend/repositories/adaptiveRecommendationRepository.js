import { and, desc, eq, gte, inArray, lt, lte, ne, or, sql } from "drizzle-orm";
import { getDrizzleDb } from "../db/index.js";
import {
  adaptiveRecommendations,
  adaptiveShadowRecommendations,
} from "../db/schema/adaptiveRecommendations.js";
import { sessions } from "../db/schema/sessions.js";
import { scheduleBlocks } from "../db/schema/scheduleBlocks.js";
import { streaks } from "../db/schema/streaks.js";
import { dailyStats } from "../db/schema/dailyStats.js";
import { normalizeUserId } from "./userRepository.js";
import { toDomainStreak } from "./streakRepository.js";
import {
  isValidTimezone,
  normalizeTimezone,
  productDateToStart,
  productDateToEnd,
  resolveUserTimezone,
} from "../utils/dateUtils.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function acquireUserAdaptiveLock(tx, cleanUserId) {
  const lockKey = `adaptive_target:${cleanUserId}`;
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`);
}

export function normalizeRecommendationId(id) {
  if (!id) return null;
  const trimmed = typeof id === "string" ? id.trim() : String(id).trim();
  return UUID_REGEX.test(trimmed) ? trimmed : null;
}

export function toDomainRecommendation(row) {
  if (!row) return null;
  const pDate =
    row.productDate instanceof Date
      ? row.productDate.toISOString().slice(0, 10)
      : String(row.productDate).slice(0, 10);

  return {
    id: row.id,
    userId: row.userId,
    productDate: pDate,
    algorithmKey: row.algorithmKey,
    algorithmVersion: row.algorithmVersion,
    status: row.status,
    direction: row.direction,
    reasonCode: row.reasonCode,
    previousTargetMinutes: row.previousTargetMinutes,
    proposedTargetMinutes: row.proposedTargetMinutes,
    appliedTargetMinutes: row.appliedTargetMinutes ?? null,
    confidence: Number(row.confidence ?? 0),
    contextSnapshot: row.contextSnapshot || {},
    presentationCount: row.presentationCount ?? 0,
    presentedAt: row.presentedAt ?? null,
    decisionAt: row.decisionAt ?? null,
    decisionSource: row.decisionSource ?? null,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function toDomainShadowRecommendation(row) {
  if (!row) return null;
  const pDate =
    row.productDate instanceof Date
      ? row.productDate.toISOString().slice(0, 10)
      : String(row.productDate).slice(0, 10);

  return {
    id: row.id,
    isShadow: true,
    baselineRecommendationId: row.baselineRecommendationId ?? null,
    userId: row.userId,
    productDate: pDate,
    algorithmKey: row.algorithmKey,
    algorithmVersion: row.algorithmVersion,
    actionCode: row.actionCode,
    direction: row.direction,
    previousTargetMinutes: row.previousTargetMinutes,
    proposedTargetMinutes: row.proposedTargetMinutes,
    reasonCode: row.reasonCode,
    wasEligible: Boolean(row.wasEligible),
    contextSnapshot: row.contextSnapshot || {},
    createdAt: row.createdAt,
  };
}

class AdaptiveRecommendationRepository {
  async findByIdForUser(userId, recId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanRecId = normalizeRecommendationId(recId);
    if (!cleanUserId || !cleanRecId) return null;

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(adaptiveRecommendations)
      .where(
        and(
          eq(adaptiveRecommendations.id, cleanRecId),
          eq(adaptiveRecommendations.userId, cleanUserId)
        )
      )
      .limit(1);
    return toDomainRecommendation(rows[0]);
  }

  async findOpenForUser(userId, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return null;

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(adaptiveRecommendations)
      .where(
        and(
          eq(adaptiveRecommendations.userId, cleanUserId),
          inArray(adaptiveRecommendations.status, ["generated", "presented"])
        )
      )
      .orderBy(desc(adaptiveRecommendations.createdAt))
      .limit(1);
    return toDomainRecommendation(rows[0]);
  }

  async findLatestForUserOnDate(userId, productDate, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId || !productDate) return null;

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .select()
      .from(adaptiveRecommendations)
      .where(
        and(
          eq(adaptiveRecommendations.userId, cleanUserId),
          eq(adaptiveRecommendations.productDate, String(productDate).slice(0, 10))
        )
      )
      .orderBy(desc(adaptiveRecommendations.createdAt))
      .limit(1);
    return toDomainRecommendation(rows[0]);
  }

  async listRecentForUser(
    userId,
    { limit = 30, startDate = null, endDate = null } = {},
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return [];

    const db = dbClient || getDrizzleDb();
    const conditions = [eq(adaptiveRecommendations.userId, cleanUserId)];
    if (startDate) {
      conditions.push(gte(adaptiveRecommendations.productDate, String(startDate).slice(0, 10)));
    }
    if (endDate) {
      conditions.push(lte(adaptiveRecommendations.productDate, String(endDate).slice(0, 10)));
    }

    const safeLimit = Math.max(1, Math.min(200, Number(limit) || 30));
    const rows = await db
      .select()
      .from(adaptiveRecommendations)
      .where(and(...conditions))
      .orderBy(desc(adaptiveRecommendations.createdAt))
      .limit(safeLimit);
    return rows.map(toDomainRecommendation);
  }

  async listShadowsForUser(
    userId,
    { limit = 60, startDate = null, endDate = null } = {},
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return [];

    const db = dbClient || getDrizzleDb();
    const conditions = [eq(adaptiveShadowRecommendations.userId, cleanUserId)];
    if (startDate) {
      conditions.push(gte(adaptiveShadowRecommendations.productDate, String(startDate).slice(0, 10)));
    }
    if (endDate) {
      conditions.push(lte(adaptiveShadowRecommendations.productDate, String(endDate).slice(0, 10)));
    }

    const safeLimit = Math.max(1, Math.min(400, Number(limit) || 60));
    const rows = await db
      .select()
      .from(adaptiveShadowRecommendations)
      .where(and(...conditions))
      .orderBy(desc(adaptiveShadowRecommendations.createdAt))
      .limit(safeLimit);
    return rows.map(toDomainShadowRecommendation);
  }

  async expireStaleForUser(userId, now = new Date(), currentProductDate = null, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return 0;

    const db = dbClient || getDrizzleDb();
    const expiryCondition = currentProductDate
      ? or(
          lt(adaptiveRecommendations.expiresAt, now),
          lt(adaptiveRecommendations.productDate, String(currentProductDate).slice(0, 10))
        )
      : lt(adaptiveRecommendations.expiresAt, now);

    const updated = await db
      .update(adaptiveRecommendations)
      .set({
        status: "expired",
        decisionAt: now,
        decisionSource: "system_expiry",
        updatedAt: now,
      })
      .where(
        and(
          eq(adaptiveRecommendations.userId, cleanUserId),
          inArray(adaptiveRecommendations.status, ["generated", "presented"]),
          expiryCondition
        )
      )
      .returning({ id: adaptiveRecommendations.id });
    return updated.length;
  }

  async supersedeOpenForUser(userId, source = "manual_setting_override", now = new Date(), dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return [];

    const db = dbClient || getDrizzleDb();
    const rows = await db
      .update(adaptiveRecommendations)
      .set({
        status: "superseded",
        decisionAt: now,
        decisionSource: source,
        updatedAt: now,
      })
      .where(
        and(
          eq(adaptiveRecommendations.userId, cleanUserId),
          inArray(adaptiveRecommendations.status, ["generated", "presented"])
        )
      )
      .returning();
    return rows.map(toDomainRecommendation);
  }

  /**
   * Atomically creates an open recommendation if none exists (or returns existing open/today-resolved row).
   * Partial unique index uq_adaptive_rec_user_active prevents concurrent duplicate generation.
   */
  async createOrReturnActive(payload, dbClient = null) {
    const cleanUserId = normalizeUserId(payload?.userId);
    if (!cleanUserId) return { recommendation: null, created: false };
    const db = dbClient || getDrizzleDb();
    const now = payload.now || new Date();

    return await db.transaction(async (tx) => {
      await acquireUserAdaptiveLock(tx, cleanUserId);

      // Expire any stale recommendations before generating today's
      await this.expireStaleForUser(cleanUserId, now, payload.productDate, tx);

      const openExisting = await this.findOpenForUser(cleanUserId, tx);
      if (openExisting) {
        if (
          openExisting.productDate === payload.productDate &&
          openExisting.previousTargetMinutes === payload.previousTargetMinutes &&
          openExisting.proposedTargetMinutes === payload.proposedTargetMinutes &&
          openExisting.direction === payload.direction
        ) {
          return { recommendation: openExisting, created: false };
        }
        // Context changed on same active date before user acted -> supersede stale open row cleanly
        await tx
          .update(adaptiveRecommendations)
          .set({
            status: "superseded",
            decisionAt: now,
            decisionSource: "system_superseded",
            updatedAt: now,
          })
          .where(
            and(
              eq(adaptiveRecommendations.id, openExisting.id),
              eq(adaptiveRecommendations.userId, cleanUserId),
              inArray(adaptiveRecommendations.status, ["generated", "presented"])
            )
          );
      }

      const latestToday = await this.findLatestForUserOnDate(cleanUserId, payload.productDate, tx);
      if (
        latestToday &&
        ["accepted", "rejected", "dismissed", "superseded"].includes(latestToday.status)
      ) {
        return { recommendation: latestToday, created: false, alreadySettledToday: true };
      }

      const inserted = await tx
        .insert(adaptiveRecommendations)
        .values({
          userId: cleanUserId,
          productDate: String(payload.productDate).slice(0, 10),
          algorithmKey: payload.algorithmKey || "prod_target_engine_v1",
          algorithmVersion: payload.algorithmVersion || "1.0.0",
          status: "generated",
          direction: payload.direction,
          reasonCode: payload.reasonCode,
          previousTargetMinutes: payload.previousTargetMinutes,
          proposedTargetMinutes: payload.proposedTargetMinutes,
          confidence: Number(payload.confidence ?? 0).toFixed(2),
          contextSnapshot: payload.contextSnapshot || {},
          expiresAt: payload.expiresAt,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing()
        .returning();

      if (inserted.length > 0) {
        return { recommendation: toDomainRecommendation(inserted[0]), created: true };
      }

      const concurrentWinner = await this.findOpenForUser(cleanUserId, tx);
      return { recommendation: concurrentWinner, created: false };
    });
  }

  /**
   * Idempotently marks an open recommendation as presented. Terminal rows remain immutable.
   */
  async markPresented(userId, recId, now = new Date(), dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    const cleanRecId = normalizeRecommendationId(recId);
    if (!cleanUserId || !cleanRecId) return { recommendation: null, notFound: true };

    const db = dbClient || getDrizzleDb();
    const updated = await db
      .update(adaptiveRecommendations)
      .set({
        status: "presented",
        presentedAt: sql`COALESCE(${adaptiveRecommendations.presentedAt}, ${now})`,
        presentationCount: sql`${adaptiveRecommendations.presentationCount} + 1`,
        updatedAt: now,
      })
      .where(
        and(
          eq(adaptiveRecommendations.id, cleanRecId),
          eq(adaptiveRecommendations.userId, cleanUserId),
          inArray(adaptiveRecommendations.status, ["generated", "presented"])
        )
      )
      .returning();

    if (updated.length > 0) {
      return { recommendation: toDomainRecommendation(updated[0]), alreadyResolved: false };
    }

    const existing = await this.findByIdForUser(cleanUserId, cleanRecId, db);
    if (!existing) {
      return { recommendation: null, notFound: true };
    }
    return { recommendation: existing, alreadyResolved: true };
  }

  /**
   * Atomically resolves a recommendation using per-user advisory lock and row-level FOR UPDATE locking.
   * Guarantees idempotent retries, atomic multi-table updates, and explicit 409 conflict rejection.
   */
  async resolveDecisionTransactional(
    {
      userId,
      recId,
      decision,
      requestedTargetMinutes = null,
      productDate,
      hasActiveSessionFn = null,
      onBeforeCommit = null,
      now = new Date(),
    },
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    const cleanRecId = normalizeRecommendationId(recId);
    if (!cleanUserId || !cleanRecId) {
      const err = new Error("Invalid recommendation identifier.");
      err.statusCode = 400;
      throw err;
    }

    const db = dbClient || getDrizzleDb();

    const outcome = await db.transaction(async (tx) => {
      await acquireUserAdaptiveLock(tx, cleanUserId);

      // Lock streak row first (consistent lock order: streaks -> adaptive_recommendations)
      const streakRows = await tx
        .select()
        .from(streaks)
        .where(eq(streaks.userId, cleanUserId))
        .for("update");

      const lockedRows = await tx
        .select()
        .from(adaptiveRecommendations)
        .where(
          and(
            eq(adaptiveRecommendations.id, cleanRecId),
            eq(adaptiveRecommendations.userId, cleanUserId)
          )
        )
        .for("update");

      if (lockedRows.length === 0) {
        return { notFound: true };
      }

      const rec = toDomainRecommendation(lockedRows[0]);
      const isOpen = rec.status === "generated" || rec.status === "presented";

      // Auto-expire if past expiry while still open (commit expiry status before throwing 409)
      if (isOpen && rec.expiresAt && new Date(rec.expiresAt).getTime() <= now.getTime()) {
        const expiredRows = await tx
          .update(adaptiveRecommendations)
          .set({
            status: "expired",
            decisionAt: now,
            decisionSource: "system_expiry",
            updatedAt: now,
          })
          .where(eq(adaptiveRecommendations.id, rec.id))
          .returning();

        return {
          expired: true,
          recommendation: toDomainRecommendation(expiredRows[0]),
        };
      }

      // Already resolved -> check idempotency vs conflict
      if (!isOpen) {
        if (rec.status === "expired") {
          return { expired: true, recommendation: rec };
        }
        const sameDecision = rec.status === decision;
        let sameTarget = true;
        if (sameDecision && decision === "accepted" && requestedTargetMinutes !== null && requestedTargetMinutes !== undefined) {
          sameTarget = Number(requestedTargetMinutes) === Number(rec.appliedTargetMinutes);
        }

        if (sameDecision && sameTarget) {
          return {
            recommendation: rec,
            idempotent: true,
            streak: toDomainStreak(streakRows[0]) || null,
          };
        }

        return {
          conflict: true,
          currentStatus: rec.status,
          recommendation: rec,
        };
      }

      let updatedStreak = null;
      let appliedTarget = null;

      if (decision === "accepted") {
        if (typeof hasActiveSessionFn === "function") {
          const hasActive = await hasActiveSessionFn(cleanUserId, tx);
          if (hasActive) {
            return { activeSessionConflict: true, recommendation: rec };
          }
        }

        let currentStreakRow = streakRows[0];
        if (!currentStreakRow) {
          const created = await tx
            .insert(streaks)
            .values({ userId: cleanUserId })
            .onConflictDoNothing({ target: streaks.userId })
            .returning();
          currentStreakRow = created[0] || (await tx.select().from(streaks).where(eq(streaks.userId, cleanUserId)).limit(1))[0];
        }

        const minT = currentStreakRow?.minTargetMinutes ?? 20;
        const maxT = currentStreakRow?.maxTargetMinutes ?? 90;
        const rawTarget =
          requestedTargetMinutes !== null && requestedTargetMinutes !== undefined
            ? Math.round(Number(requestedTargetMinutes))
            : rec.proposedTargetMinutes;

        if (!Number.isFinite(rawTarget) || rawTarget <= 0) {
          return { invalidTarget: true };
        }

        appliedTarget = Math.max(minT, Math.min(rawTarget, maxT));
        const reason =
          appliedTarget > (currentStreakRow?.dailyTargetMinutes ?? rec.previousTargetMinutes)
            ? "increase_consistency"
            : appliedTarget < (currentStreakRow?.dailyTargetMinutes ?? rec.previousTargetMinutes)
            ? "decrease_burnout"
            : "no_change";

        const updatedStreaks = await tx
          .update(streaks)
          .set({
            dailyTargetMinutes: appliedTarget,
            lastTargetReason: reason,
            updatedAt: now,
          })
          .where(eq(streaks.userId, cleanUserId))
          .returning();
        updatedStreak = toDomainStreak(updatedStreaks[0]);

        const cleanDate = String(productDate || rec.productDate).slice(0, 10);
        await tx
          .insert(dailyStats)
          .values({
            userId: cleanUserId,
            productDate: cleanDate,
            dailyTargetMinutes: appliedTarget,
          })
          .onConflictDoUpdate({
            target: [dailyStats.userId, dailyStats.productDate],
            set: {
              dailyTargetMinutes: appliedTarget,
              updatedAt: now,
            },
          });
      }

      const updatedRecRows = await tx
        .update(adaptiveRecommendations)
        .set({
          status: decision,
          appliedTargetMinutes: appliedTarget,
          decisionAt: now,
          decisionSource: "user_action",
          updatedAt: now,
        })
        .where(eq(adaptiveRecommendations.id, rec.id))
        .returning();

      if (typeof onBeforeCommit === "function") {
        await onBeforeCommit(tx);
      }

      return {
        recommendation: toDomainRecommendation(updatedRecRows[0]),
        idempotent: false,
        streak: updatedStreak,
      };
    });

    if (outcome.notFound) {
      const err = new Error("Recommendation not found.");
      err.statusCode = 404;
      err.code = "RECOMMENDATION_NOT_FOUND";
      throw err;
    }
    if (outcome.expired) {
      const err = new Error("Recommendation has expired and can no longer be decided.");
      err.statusCode = 409;
      err.code = "RECOMMENDATION_EXPIRED";
      err.recommendation = outcome.recommendation;
      throw err;
    }
    if (outcome.conflict) {
      const err = new Error(
        `Recommendation has already been finalized as '${outcome.currentStatus}' and cannot be changed to '${decision}'.`
      );
      err.statusCode = 409;
      err.code = "RECOMMENDATION_CONFLICT";
      throw err;
    }
    if (outcome.activeSessionConflict) {
      const err = new Error(
        "Daily focus target cannot be modified during an active Focus session."
      );
      err.statusCode = 409;
      err.code = "ACTIVE_SESSION_CONFLICT";
      throw err;
    }
    if (outcome.invalidTarget) {
      const err = new Error("Target minutes must be a positive integer.");
      err.statusCode = 400;
      throw err;
    }

    return outcome;
  }

  /**
   * Atomically updates manual target settings/opt-out and supersedes any open recommendation
   * under the same per-user lock order (advisory lock -> streaks -> adaptive_recommendations).
   */
  async updateTargetSettingsTransactional(
    {
      userId,
      settings = {},
      hasActiveSessionFn = null,
      now = new Date(),
    },
    dbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) {
      const err = new Error("Invalid user identifier.");
      err.statusCode = 400;
      throw err;
    }
    const db = dbClient || getDrizzleDb();

    const outcome = await db.transaction(async (tx) => {
      await acquireUserAdaptiveLock(tx, cleanUserId);

      if (typeof hasActiveSessionFn === "function") {
        const hasActive = await hasActiveSessionFn(cleanUserId, tx);
        if (hasActive) {
          return { activeSessionConflict: true };
        }
      }

      let streakRows = await tx
        .select()
        .from(streaks)
        .where(eq(streaks.userId, cleanUserId))
        .for("update");

      let streakRow = streakRows[0];
      if (!streakRow) {
        const created = await tx
          .insert(streaks)
          .values({ userId: cleanUserId })
          .onConflictDoNothing({ target: streaks.userId })
          .returning();
        streakRow = created[0] || (await tx.select().from(streaks).where(eq(streaks.userId, cleanUserId)).for("update"))[0];
      }

      const min =
        settings.minTargetMinutes !== undefined
          ? Math.max(5, Math.round(Number(settings.minTargetMinutes)))
          : (streakRow.minTargetMinutes ?? 20);

      const max =
        settings.maxTargetMinutes !== undefined
          ? Math.max(min, Math.round(Number(settings.maxTargetMinutes)))
          : (streakRow.maxTargetMinutes ?? 90);

      if (min > max) {
        return { invalidBounds: true };
      }

      const updateFields = {
        minTargetMinutes: min,
        maxTargetMinutes: max,
        updatedAt: now,
      };

      let manualTargetChanged = false;
      if (settings.dailyTargetMinutes !== undefined) {
        const requested = Math.round(Number(settings.dailyTargetMinutes));
        if (!Number.isFinite(requested) || requested <= 0) {
          return { invalidTarget: true };
        }
        const nextTarget = Math.max(min, Math.min(requested, max));
        updateFields.dailyTargetMinutes = nextTarget;
        manualTargetChanged = nextTarget !== streakRow.dailyTargetMinutes;
      } else {
        const clamped = Math.max(min, Math.min(streakRow.dailyTargetMinutes ?? 25, max));
        updateFields.dailyTargetMinutes = clamped;
        manualTargetChanged = clamped !== streakRow.dailyTargetMinutes;
      }

      let optedOutNow = false;
      if (typeof settings.adaptiveTargetEnabled === "boolean") {
        updateFields.adaptiveTargetEnabled = settings.adaptiveTargetEnabled;
        optedOutNow = settings.adaptiveTargetEnabled === false;
      }

      const updatedRows = await tx
        .update(streaks)
        .set(updateFields)
        .where(eq(streaks.userId, cleanUserId))
        .returning();

      let superseded = [];
      if (manualTargetChanged || optedOutNow) {
        superseded = await this.supersedeOpenForUser(
          cleanUserId,
          optedOutNow ? "user_opted_out" : "manual_setting_override",
          now,
          tx
        );
      }

      return {
        streak: toDomainStreak(updatedRows[0]),
        supersededCount: superseded.length,
      };
    });

    if (outcome.activeSessionConflict) {
      const err = new Error("Target settings cannot be modified during an active Focus session.");
      err.statusCode = 409;
      err.code = "ACTIVE_SESSION_CONFLICT";
      throw err;
    }
    if (outcome.invalidBounds) {
      const err = new Error("Minimum target cannot be greater than maximum target.");
      err.statusCode = 400;
      throw err;
    }
    if (outcome.invalidTarget) {
      const err = new Error("Target minutes must be a positive integer.");
      err.statusCode = 400;
      throw err;
    }

    return outcome.streak;
  }

  async listShadowKeysForUserOnDate(userId, productDate, dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId || !productDate) return [];

    const db = dbClient || getDrizzleDb();
    const cleanDate = String(productDate).slice(0, 10);
    return await db
      .select({
        algorithmKey: adaptiveShadowRecommendations.algorithmKey,
        algorithmVersion: adaptiveShadowRecommendations.algorithmVersion,
      })
      .from(adaptiveShadowRecommendations)
      .where(
        and(
          eq(adaptiveShadowRecommendations.userId, cleanUserId),
          eq(adaptiveShadowRecommendations.productDate, cleanDate)
        )
      );
  }

  async recordShadowsTransactional(userId, shadowRows = [], dbClient = null) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId || !Array.isArray(shadowRows) || shadowRows.length === 0) {
      return [];
    }
    const db = dbClient || getDrizzleDb();
    return await db.transaction(async (tx) => {
      await acquireUserAdaptiveLock(tx, cleanUserId);
      return await this.insertShadowBatch(shadowRows, tx);
    });
  }

  async insertShadowBatch(shadowRows = [], dbClient = null) {
    if (!shadowRows.length) return [];
    const db = dbClient || getDrizzleDb();
    const values = shadowRows.map((row) => ({
      baselineRecommendationId: row.baselineRecommendationId || null,
      userId: row.userId,
      productDate: String(row.productDate).slice(0, 10),
      algorithmKey: row.algorithmKey,
      algorithmVersion: row.algorithmVersion,
      actionCode: row.actionCode,
      direction: row.direction,
      previousTargetMinutes: row.previousTargetMinutes,
      proposedTargetMinutes: row.proposedTargetMinutes,
      reasonCode: row.reasonCode,
      wasEligible: Boolean(row.wasEligible),
      contextSnapshot: row.contextSnapshot || {},
    }));

    const inserted = await db
      .insert(adaptiveShadowRecommendations)
      .values(values)
      .onConflictDoNothing({
        target: [
          adaptiveShadowRecommendations.userId,
          adaptiveShadowRecommendations.productDate,
          adaptiveShadowRecommendations.algorithmKey,
          adaptiveShadowRecommendations.algorithmVersion,
        ],
      })
      .returning();
    return inserted.map(toDomainShadowRecommendation);
  }

  /**
   * Returns strictly minimized numerical execution totals over recent days (zero PII / text).
   * Uses the user's IANA timezone product-date boundaries, focus-only seconds, and non-skipped blocks.
   */
  async getBoundedExecutionSummary(
    userId,
    startDateStr,
    endDateStr,
    dbClientOrOptions = null,
    maybeDbClient = null
  ) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) {
      return { sessionSummary7d: {}, scheduleSummary7d: {} };
    }

    let db = maybeDbClient || null;
    let explicitTz = null;
    if (typeof dbClientOrOptions === "string") {
      explicitTz = dbClientOrOptions;
    } else if (
      dbClientOrOptions &&
      typeof dbClientOrOptions === "object" &&
      ("timezone" in dbClientOrOptions || "dbClient" in dbClientOrOptions)
    ) {
      explicitTz = dbClientOrOptions.timezone || null;
      db = dbClientOrOptions.dbClient || db;
    } else if (dbClientOrOptions) {
      db = dbClientOrOptions;
    }
    db = db || getDrizzleDb();

    const tz = isValidTimezone(explicitTz)
      ? normalizeTimezone(explicitTz)
      : await resolveUserTimezone(cleanUserId, db);

    const startPDate = String(startDateStr).slice(0, 10);
    const endPDate = String(endDateStr).slice(0, 10);
    const startTs = productDateToStart(startPDate, tz);
    const endTs = productDateToEnd(endPDate, tz);

    const [sessRows, schedRows] = await Promise.all([
      db
        .select({
          totalSessions: sql`COUNT(*)::int`,
          completedSessions: sql`SUM(CASE WHEN ${sessions.completionType} = 'completed' THEN 1 ELSE 0 END)::int`,
          totalPauseSeconds: sql`COALESCE(SUM(${sessions.totalPauseDurationSeconds}), 0)::int`,
          totalFocusSeconds: sql`COALESCE(SUM(${sessions.totalFocusSeconds}), 0)::int`,
          totalInterruptions: sql`COALESCE(SUM(${sessions.interruptions}), 0)::int`,
        })
        .from(sessions)
        .where(
          and(
            eq(sessions.userId, cleanUserId),
            eq(sessions.status, "completed"),
            gte(sessions.startedAt, startTs),
            lte(sessions.startedAt, endTs)
          )
        ),
      db
        .select({
          scheduledMinutes: sql`COALESCE(SUM(${scheduleBlocks.durationMinutes}), 0)::int`,
        })
        .from(scheduleBlocks)
        .where(
          and(
            eq(scheduleBlocks.userId, cleanUserId),
            ne(scheduleBlocks.status, "skipped"),
            gte(scheduleBlocks.productDate, startPDate),
            lte(scheduleBlocks.productDate, endPDate)
          )
        ),
    ]);

    return {
      sessionSummary7d: sessRows[0] || {
        totalSessions: 0,
        completedSessions: 0,
        totalPauseSeconds: 0,
        totalFocusSeconds: 0,
        totalInterruptions: 0,
      },
      scheduleSummary7d: schedRows[0] || { scheduledMinutes: 0 },
    };
  }
}

export const adaptiveRecommendationRepository = new AdaptiveRecommendationRepository();
export default adaptiveRecommendationRepository;
