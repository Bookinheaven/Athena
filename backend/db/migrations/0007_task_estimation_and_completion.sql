ALTER TABLE "users" ADD COLUMN "focus_duration_seconds" integer DEFAULT 1500 NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "estimated_minutes" integer;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "completed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "task_occurrences" ADD COLUMN "snapshot_estimated_minutes" integer;--> statement-breakpoint
CREATE INDEX "idx_tasks_user_completed_at" ON "tasks" USING btree ("user_id","completed_at");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "chk_users_focus_duration_range" CHECK (focus_duration_seconds >= 300 AND focus_duration_seconds <= 14400);--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "chk_tasks_estimated_minutes_range" CHECK (estimated_minutes IS NULL OR (estimated_minutes >= 1 AND estimated_minutes <= 1440));--> statement-breakpoint
ALTER TABLE "task_occurrences" ADD CONSTRAINT "chk_task_occ_snapshot_est_range" CHECK (snapshot_estimated_minutes IS NULL OR (snapshot_estimated_minutes >= 1 AND snapshot_estimated_minutes <= 1440));--> statement-breakpoint
UPDATE "tasks" AS t
SET "completed_at" = occ_agg."verified_completed_at"
FROM (
  SELECT "task_id", MAX("completed_at") AS "verified_completed_at"
  FROM "task_occurrences"
  WHERE "outcome" = 'completed'
    AND "completed_at" IS NOT NULL
  GROUP BY "task_id"
) AS occ_agg
WHERE t."id" = occ_agg."task_id"
  AND t."status" = 'completed'
  AND t."completed_at" IS NULL;