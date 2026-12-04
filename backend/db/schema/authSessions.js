import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  boolean,
  integer,
  timestamp,
  index,
} from "drizzle-orm/pg-core";
import { users } from "./users.js";

export const authClientTypeEnum = pgEnum("auth_client_type", ["web", "electron"]);

/**
 * Durable device/session registry (metadata only; never stores raw credentials or token hashes).
 * Distinct from `sessions`, which tracks Pomodoro/focus execution telemetry.
 */
export const authSessions = pgTable(
  "auth_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deviceGroupId: uuid("device_group_id"),
    clientType: authClientTypeEnum("client_type").notNull(),
    deviceLabel: varchar("device_label", { length: 100 })
      .notNull()
      .default("Unknown device"),
    rememberMe: boolean("remember_me").notNull().default(false),
    idleTtlSeconds: integer("idle_ttl_seconds").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokeReason: varchar("revoke_reason", { length: 50 }),
  },
  (table) => [
    index("idx_auth_sessions_user_active").on(
      table.userId,
      table.revokedAt,
      table.lastActiveAt
    ),
    index("idx_auth_sessions_user_cleanup").on(table.userId, table.expiresAt),
    index("idx_auth_sessions_expires_at").on(table.expiresAt),
  ]
);
