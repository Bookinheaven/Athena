import {
  pgTable,
  uuid,
  varchar,
  integer,
  jsonb,
  timestamp,
  unique,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users.js";

/**
 * Durable account-scoped workspace layout storage (configuration JSON only).
 * Supports optimistic concurrency control via monotonically increasing `revision`.
 */
export const userWorkspaceLayouts = pgTable(
  "user_workspace_layouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    workspaceKey: varchar("workspace_key", { length: 40 }).notNull(),
    schemaVersion: integer("schema_version").notNull().default(1),
    layoutJson: jsonb("layout_json").notNull(),
    revision: integer("revision").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_user_workspace_layouts_user_key").on(
      table.userId,
      table.workspaceKey
    ),
    index("idx_user_workspace_layouts_user").on(table.userId),
    check("chk_user_workspace_layouts_revision_non_neg", sql`revision >= 0`),
    check(
      "chk_user_workspace_layouts_schema_ver_pos",
      sql`schema_version >= 1`
    ),
    check(
      "chk_user_workspace_layouts_key_nonempty",
      sql`char_length(trim(workspace_key)) > 0`
    ),
  ]
);
