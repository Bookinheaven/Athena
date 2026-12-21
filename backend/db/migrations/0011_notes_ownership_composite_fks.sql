-- Pre-flight integrity check: never silently reassign or delete notes.
-- Fails loudly if any environment has cross-user note references.
DO $$
DECLARE
  cross_goal_count integer;
  cross_task_count integer;
BEGIN
  SELECT COUNT(*) INTO cross_goal_count
  FROM "notes" n
  JOIN "goals" g ON g."id" = n."goal_id"
  WHERE n."user_id" <> g."user_id";

  SELECT COUNT(*) INTO cross_task_count
  FROM "notes" n
  JOIN "tasks" t ON t."id" = n."task_id"
  WHERE n."user_id" <> t."user_id";

  IF cross_goal_count > 0 OR cross_task_count > 0 THEN
    RAISE EXCEPTION
      'Cannot apply notes composite FK migration: found % cross-user goal reference(s) and % cross-user task reference(s). Resolve manually without deleting user notes.',
      cross_goal_count, cross_task_count;
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "uq_goals_id_user" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "notes" DROP CONSTRAINT "notes_goal_id_goals_id_fk";--> statement-breakpoint
ALTER TABLE "notes" DROP CONSTRAINT "notes_task_id_tasks_id_fk";--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "fk_notes_goal_owner" FOREIGN KEY ("goal_id","user_id") REFERENCES "public"."goals"("id","user_id") ON DELETE SET NULL ("goal_id") ON UPDATE NO ACTION;--> statement-breakpoint
ALTER TABLE "notes" ADD CONSTRAINT "fk_notes_task_owner" FOREIGN KEY ("task_id","user_id") REFERENCES "public"."tasks"("id","user_id") ON DELETE SET NULL ("task_id") ON UPDATE NO ACTION;