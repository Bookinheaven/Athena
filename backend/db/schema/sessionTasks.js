import {
  pgTable,
  uuid,
  varchar,
  integer,
  timestamp,
  unique,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { sessions } from "./sessions.js";
import { tasks, taskPriorityEnum } from "./tasks.js";

export const sessionTasks = pgTable(
  "session_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    taskId: uuid("task_id")
      .notNull()
      .references(() => tasks.id, { onDelete: "restrict" }),
    sortOrder: integer("sort_order").notNull().default(0),

    // Immutable snapshot preserved if task is altered/deleted
    snapshotTitle: varchar("snapshot_title", { length: 200 }).notNull(),
    snapshotPriority: taskPriorityEnum("snapshot_priority")
      .notNull()
      .default("medium"),

    // Optional explicit allocation when multi-task session focus split is explicitly recorded
    allocatedFocusSeconds: integer("allocated_focus_seconds"),
    allocationSource: varchar("allocation_source", { length: 32 }),

    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("uq_session_task").on(table.sessionId, table.taskId),
    index("idx_session_tasks_session").on(table.sessionId),
    index("idx_session_tasks_task").on(table.taskId),
    check(
      "chk_session_tasks_alloc_non_neg",
      sql`allocated_focus_seconds IS NULL OR allocated_focus_seconds >= 0`
    ),
    check(
      "chk_session_tasks_alloc_source",
      sql`allocated_focus_seconds IS NULL OR allocation_source IS NOT NULL`
    ),
  ]
);
