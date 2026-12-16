CREATE TYPE "public"."behavioral_advisory_status" AS ENUM('active', 'dismissed', 'snoozed');--> statement-breakpoint
CREATE TYPE "public"."behavioral_advisory_type" AS ENUM('task_friction', 'capacity_overload');--> statement-breakpoint
CREATE TABLE "behavioral_advisories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"advisory_type" "behavioral_advisory_type" NOT NULL,
	"task_id" uuid,
	"product_date" date,
	"status" "behavioral_advisory_status" DEFAULT 'dismissed' NOT NULL,
	"trigger_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"cooldown_until" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"dismissal_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_behavioral_adv_scope" CHECK ((advisory_type = 'task_friction' AND task_id IS NOT NULL AND product_date IS NULL) OR (advisory_type = 'capacity_overload' AND product_date IS NOT NULL AND task_id IS NULL)),
	CONSTRAINT "chk_behavioral_adv_dismissal_count" CHECK (dismissal_count >= 0),
	CONSTRAINT "chk_behavioral_adv_snooze_cooldown" CHECK (status <> 'snoozed' OR cooldown_until IS NOT NULL)
);
--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "uq_tasks_id_user" UNIQUE("id","user_id");--> statement-breakpoint
ALTER TABLE "behavioral_advisories" ADD CONSTRAINT "behavioral_advisories_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "behavioral_advisories" ADD CONSTRAINT "behavioral_advisories_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "behavioral_advisories" ADD CONSTRAINT "fk_behavioral_adv_task_owner" FOREIGN KEY ("task_id","user_id") REFERENCES "public"."tasks"("id","user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_behavioral_adv_user_task" ON "behavioral_advisories" USING btree ("user_id","task_id") WHERE advisory_type = 'task_friction';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_behavioral_adv_user_date" ON "behavioral_advisories" USING btree ("user_id","product_date") WHERE advisory_type = 'capacity_overload';--> statement-breakpoint
CREATE INDEX "idx_behavioral_adv_user_type_status" ON "behavioral_advisories" USING btree ("user_id","advisory_type","status","cooldown_until");