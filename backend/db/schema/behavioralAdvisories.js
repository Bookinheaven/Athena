import {
  pgTable,
  uuid,
  integer,
  date,
  timestamp,
  jsonb,
  pgEnum,
  index,
  uniqueIndex,
  check,
  foreignKey,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { users } from "./users.js";
import { tasks } from "./tasks.js";

export const behavioralAdvisoryTypeEnum = pgEnum("behavioral_advisory_type", [
  "task_friction",
  "capacity_overload",
]);

export const behavioralAdvisoryStatusEnum = pgEnum(
  "behavioral_advisory_status",
  ["active", "dismissed", "snoozed"]
);

export const behavioralAdvisories = pgTable(
  "behavioral_advisories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    advisoryType: behavioralAdvisoryTypeEnum("advisory_type").notNull(),
    taskId: uuid("task_id").references(() => tasks.id, { onDelete: "cascade" }),
    productDate: date("product_date"),
    status: behavioralAdvisoryStatusEnum("status")
      .notNull()
      .default("dismissed"),
    triggerSnapshot: jsonb("trigger_snapshot")
      .notNull()
      .default(sql`'{}'::jsonb`),
    cooldownUntil: timestamp("cooldown_until", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
    dismissalCount: integer("dismissal_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // DB-level cross-user reference guard: when task_id IS NOT NULL, its owner MUST match user_id
    foreignKey({
      name: "fk_behavioral_adv_task_owner",
      columns: [table.taskId, table.userId],
      foreignColumns: [tasks.id, tasks.userId],
    }).onDelete("cascade"),

    // Scope exclusivity invariants per advisory_type
    uniqueIndex("uq_behavioral_adv_user_task")
      .on(table.userId, table.taskId)
      .where(sql`advisory_type = 'task_friction'`),
    uniqueIndex("uq_behavioral_adv_user_date")
      .on(table.userId, table.productDate)
      .where(sql`advisory_type = 'capacity_overload'`),
    index("idx_behavioral_adv_user_type_status").on(
      table.userId,
      table.advisoryType,
      table.status,
      table.cooldownUntil
    ),

    check(
      "chk_behavioral_adv_scope",
      sql`(advisory_type = 'task_friction' AND task_id IS NOT NULL AND product_date IS NULL) OR (advisory_type = 'capacity_overload' AND product_date IS NOT NULL AND task_id IS NULL)`
    ),
    check("chk_behavioral_adv_dismissal_count", sql`dismissal_count >= 0`),
    check(
      "chk_behavioral_adv_snooze_cooldown",
      sql`status <> 'snoozed' OR cooldown_until IS NOT NULL`
    ),
  ]
);
