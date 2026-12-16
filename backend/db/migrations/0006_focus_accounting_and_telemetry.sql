ALTER TABLE "sessions" ADD COLUMN "total_focus_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "total_break_seconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "session_tasks" ADD COLUMN "allocated_focus_seconds" integer;--> statement-breakpoint
ALTER TABLE "session_tasks" ADD COLUMN "allocation_source" varchar(32);--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "chk_sessions_focus_seconds_non_neg" CHECK (total_focus_seconds >= 0);--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "chk_sessions_break_seconds_non_neg" CHECK (total_break_seconds >= 0);--> statement-breakpoint
ALTER TABLE "session_tasks" ADD CONSTRAINT "chk_session_tasks_alloc_non_neg" CHECK (allocated_focus_seconds IS NULL OR allocated_focus_seconds >= 0);--> statement-breakpoint
ALTER TABLE "session_tasks" ADD CONSTRAINT "chk_session_tasks_alloc_source" CHECK (allocated_focus_seconds IS NULL OR allocation_source IS NOT NULL);--> statement-breakpoint
UPDATE "sessions" AS s
SET
  "total_focus_seconds" = seg_agg."focus_sec",
  "total_break_seconds" = seg_agg."break_sec",
  "total_focus_minutes" = FLOOR(seg_agg."focus_sec" / 60.0)::int,
  "total_break_minutes" = FLOOR(seg_agg."break_sec" / 60.0)::int
FROM (
  SELECT
    "session_id",
    COALESCE(SUM("duration_seconds") FILTER (WHERE "type" = 'focus'), 0)::int AS "focus_sec",
    COALESCE(SUM("duration_seconds") FILTER (WHERE "type" = 'break'), 0)::int AS "break_sec",
    COALESCE(SUM("duration_seconds"), 0)::int AS "total_sec"
  FROM "session_segments"
  GROUP BY "session_id"
) AS seg_agg
WHERE s."id" = seg_agg."session_id"
  AND seg_agg."total_sec" > 0;--> statement-breakpoint
UPDATE "sessions" AS s
SET
  "total_focus_seconds" = GREATEST(0, s."total_focus_minutes") * 60,
  "total_break_seconds" = GREATEST(0, s."total_break_minutes") * 60
WHERE NOT EXISTS (
    SELECT 1 FROM "session_segments" AS seg WHERE seg."session_id" = s."id"
  )
  AND s."status" = 'completed'
  AND s."duration_seconds" > 0
  AND s."total_focus_minutes" > 0
  AND (s."total_focus_minutes" * 60) <= (s."duration_seconds" + 60)
  AND ABS(((s."total_focus_minutes" + GREATEST(0, s."total_break_minutes")) * 60) - s."duration_seconds") <= 120;--> statement-breakpoint
UPDATE "sessions" AS s
SET
  "total_focus_minutes" = FLOOR(s."total_focus_seconds" / 60.0)::int,
  "total_break_minutes" = FLOOR(s."total_break_seconds" / 60.0)::int
WHERE s."total_focus_seconds" = 0
  AND s."total_break_seconds" = 0
  AND (s."total_focus_minutes" <> 0 OR s."total_break_minutes" <> 0);--> statement-breakpoint
UPDATE "session_tasks" AS st
SET
  "snapshot_title" = t."title",
  "snapshot_priority" = t."priority"
FROM "tasks" AS t
WHERE st."task_id" = t."id"
  AND st."snapshot_title" = 'Task'
  AND st."snapshot_priority" = 'medium'
  AND (t."title" <> 'Task' OR t."priority" <> 'medium');