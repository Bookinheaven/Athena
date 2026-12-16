import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  unique,
  index,
  check,
  foreignKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users.js";
import { tasks } from "./tasks.js";

export const taskBreakdownRequests = pgTable(
  "task_breakdown_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    parentTaskId: uuid("parent_task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "cascade" }),
    idempotencyKey: varchar("idempotency_key", { length: 128 }).notNull(),
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    responseSnapshot: jsonb("response_snapshot")
      .notNull()
      .default(sql`'{}'::jsonb`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_task_breakdown_parent_owner",
      columns: [table.parentTaskId, table.userId],
      foreignColumns: [tasks.id, tasks.userId],
    }).onDelete("cascade"),
    unique("uq_task_breakdown_idem").on(
      table.userId,
      table.parentTaskId,
      table.idempotencyKey
    ),
    index("idx_task_breakdown_expires_at").on(table.expiresAt),
    check(
      "chk_task_breakdown_idem_key_nonempty",
      sql`char_length(trim(idempotency_key)) > 0`
    ),
    check(
      "chk_task_breakdown_hash_len",
      sql`char_length(request_hash) = 64`
    ),
  ]
);
