import {
  pgTable,
  uuid,
  varchar,
  integer,
  boolean,
  numeric,
  date,
  timestamp,
  jsonb,
  pgEnum,
  index,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users.js";

export const adaptiveRecStatusEnum = pgEnum("adaptive_rec_status", [
  "generated",
  "presented",
  "accepted",
  "rejected",
  "dismissed",
  "superseded",
  "expired",
]);

export const adaptiveRecDirectionEnum = pgEnum("adaptive_rec_direction", [
  "increase",
  "decrease",
  "none",
]);

export const adaptiveRecommendations = pgTable(
  "adaptive_recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productDate: date("product_date").notNull(),
    algorithmKey: varchar("algorithm_key", { length: 64 })
      .notNull()
      .default("prod_target_engine_v1"),
    algorithmVersion: varchar("algorithm_version", { length: 64 })
      .notNull()
      .default("1.0.0"),
    status: adaptiveRecStatusEnum("status").notNull().default("generated"),
    direction: adaptiveRecDirectionEnum("direction").notNull(),
    reasonCode: varchar("reason_code", { length: 64 }).notNull(),
    previousTargetMinutes: integer("previous_target_minutes").notNull(),
    proposedTargetMinutes: integer("proposed_target_minutes").notNull(),
    appliedTargetMinutes: integer("applied_target_minutes"),
    confidence: numeric("confidence", { precision: 4, scale: 2 })
      .notNull()
      .default("0.00"),
    contextSnapshot: jsonb("context_snapshot").notNull(),
    presentationCount: integer("presentation_count").notNull().default(0),
    presentedAt: timestamp("presented_at", { withTimezone: true }),
    decisionAt: timestamp("decision_at", { withTimezone: true }),
    decisionSource: varchar("decision_source", { length: 32 }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("uq_adaptive_rec_user_active")
      .on(table.userId)
      .where(sql`status IN ('generated', 'presented')`),
    index("idx_adaptive_rec_user_date").on(
      table.userId,
      table.productDate,
      table.createdAt
    ),
    index("idx_adaptive_rec_user_status_decided").on(
      table.userId,
      table.status,
      table.decisionAt
    ),
  ]
);

export const adaptiveShadowRecommendations = pgTable(
  "adaptive_shadow_recommendations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    baselineRecommendationId: uuid("baseline_recommendation_id").references(
      () => adaptiveRecommendations.id,
      { onDelete: "set null" }
    ),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    productDate: date("product_date").notNull(),
    algorithmKey: varchar("algorithm_key", { length: 64 }).notNull(),
    algorithmVersion: varchar("algorithm_version", { length: 64 }).notNull(),
    actionCode: varchar("action_code", { length: 32 }).notNull(),
    direction: adaptiveRecDirectionEnum("direction").notNull(),
    previousTargetMinutes: integer("previous_target_minutes").notNull(),
    proposedTargetMinutes: integer("proposed_target_minutes").notNull(),
    reasonCode: varchar("reason_code", { length: 64 }).notNull(),
    wasEligible: boolean("was_eligible").notNull().default(true),
    contextSnapshot: jsonb("context_snapshot").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_adaptive_shadow_user_date_algo").on(
      table.userId,
      table.productDate,
      table.algorithmKey,
      table.algorithmVersion
    ),
    index("idx_adaptive_shadow_user_date").on(table.userId, table.productDate),
    index("idx_adaptive_shadow_baseline").on(table.baselineRecommendationId),
  ]
);
