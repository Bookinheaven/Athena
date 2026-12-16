CREATE TABLE "task_breakdown_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"parent_task_id" uuid NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"request_hash" varchar(64) NOT NULL,
	"response_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_task_breakdown_idem" UNIQUE("user_id","parent_task_id","idempotency_key"),
	CONSTRAINT "chk_task_breakdown_idem_key_nonempty" CHECK (char_length(trim(idempotency_key)) > 0),
	CONSTRAINT "chk_task_breakdown_hash_len" CHECK (char_length(request_hash) = 64)
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN "parent_task_id" uuid;--> statement-breakpoint
ALTER TABLE "task_occurrences" ADD COLUMN "excluded_from_streak" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "task_occurrences" ADD COLUMN "exclusion_reason" varchar(32);--> statement-breakpoint
ALTER TABLE "task_breakdown_requests" ADD CONSTRAINT "task_breakdown_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_breakdown_requests" ADD CONSTRAINT "task_breakdown_requests_parent_task_id_tasks_id_fk" FOREIGN KEY ("parent_task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_breakdown_requests" ADD CONSTRAINT "fk_task_breakdown_parent_owner" FOREIGN KEY ("parent_task_id","user_id") REFERENCES "public"."tasks"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_task_breakdown_expires_at" ON "task_breakdown_requests" USING btree ("expires_at");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "fk_tasks_parent_owner" FOREIGN KEY ("parent_task_id","user_id") REFERENCES "public"."tasks"("id","user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_tasks_user_parent_order" ON "tasks" USING btree ("user_id","parent_task_id","order_index") WHERE parent_task_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "chk_tasks_no_self_parent" CHECK (parent_task_id IS NULL OR parent_task_id <> id);--> statement-breakpoint
ALTER TABLE "task_occurrences" ADD CONSTRAINT "chk_task_occ_streak_exclusion" CHECK ((excluded_from_streak = false AND exclusion_reason IS NULL) OR (excluded_from_streak = true AND exclusion_reason IS NOT NULL AND char_length(trim(exclusion_reason)) > 0));--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."enforce_single_level_task_hierarchy"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_parent_user_id uuid;
  v_grandparent_id uuid;
BEGIN
  IF NEW.parent_task_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF NEW.parent_task_id = NEW.id THEN
    RAISE EXCEPTION 'A task cannot be its own parent'
      USING ERRCODE = '23514';
  END IF;

  -- Acquire FOR SHARE on prospective parent so concurrent reparenting of the parent
  -- serializes cleanly under READ COMMITTED and re-reads committed parent_task_id.
  SELECT user_id, parent_task_id
  INTO v_parent_user_id, v_grandparent_id
  FROM public.tasks
  WHERE id = NEW.parent_task_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent task does not exist'
      USING ERRCODE = '23503';
  END IF;

  IF v_parent_user_id <> NEW.user_id THEN
    RAISE EXCEPTION 'Child task and parent task must belong to the same user'
      USING ERRCODE = '23503';
  END IF;

  IF v_grandparent_id IS NOT NULL THEN
    RAISE EXCEPTION 'Task hierarchy depth cannot exceed 1: parent task is already a child'
      USING ERRCODE = '23514';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.tasks
    WHERE parent_task_id = NEW.id
  ) THEN
    RAISE EXCEPTION 'Cannot assign parent to a task that already has children'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "trg_tasks_single_level_hierarchy"
BEFORE INSERT OR UPDATE OF "parent_task_id" ON "public"."tasks"
FOR EACH ROW
EXECUTE FUNCTION "public"."enforce_single_level_task_hierarchy"();
