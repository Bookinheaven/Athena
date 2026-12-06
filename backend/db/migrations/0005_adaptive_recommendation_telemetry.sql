CREATE TYPE "public"."adaptive_rec_direction" AS ENUM('increase', 'decrease', 'none');--> statement-breakpoint
CREATE TYPE "public"."adaptive_rec_status" AS ENUM('generated', 'presented', 'accepted', 'rejected', 'dismissed', 'superseded', 'expired');--> statement-breakpoint
CREATE TABLE "adaptive_recommendations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"product_date" date NOT NULL,
	"algorithm_key" varchar(64) DEFAULT 'prod_target_engine_v1' NOT NULL,
	"algorithm_version" varchar(64) DEFAULT '1.0.0' NOT NULL,
	"status" "adaptive_rec_status" DEFAULT 'generated' NOT NULL,
	"direction" "adaptive_rec_direction" NOT NULL,
	"reason_code" varchar(64) NOT NULL,
	"previous_target_minutes" integer NOT NULL,
	"proposed_target_minutes" integer NOT NULL,
	"applied_target_minutes" integer,
	"confidence" numeric(4, 2) DEFAULT '0.00' NOT NULL,
	"context_snapshot" jsonb NOT NULL,
	"presentation_count" integer DEFAULT 0 NOT NULL,
	"presented_at" timestamp with time zone,
	"decision_at" timestamp with time zone,
	"decision_source" varchar(32),
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "adaptive_shadow_recommendations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"baseline_recommendation_id" uuid,
	"user_id" uuid NOT NULL,
	"product_date" date NOT NULL,
	"algorithm_key" varchar(64) NOT NULL,
	"algorithm_version" varchar(64) NOT NULL,
	"action_code" varchar(32) NOT NULL,
	"direction" "adaptive_rec_direction" NOT NULL,
	"previous_target_minutes" integer NOT NULL,
	"proposed_target_minutes" integer NOT NULL,
	"reason_code" varchar(64) NOT NULL,
	"was_eligible" boolean DEFAULT true NOT NULL,
	"context_snapshot" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_adaptive_shadow_user_date_algo" UNIQUE("user_id","product_date","algorithm_key","algorithm_version")
);
--> statement-breakpoint
ALTER TABLE "streaks" ADD COLUMN "adaptive_target_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "adaptive_recommendations" ADD CONSTRAINT "adaptive_recommendations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adaptive_shadow_recommendations" ADD CONSTRAINT "adaptive_shadow_recommendations_baseline_recommendation_id_adaptive_recommendations_id_fk" FOREIGN KEY ("baseline_recommendation_id") REFERENCES "public"."adaptive_recommendations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "adaptive_shadow_recommendations" ADD CONSTRAINT "adaptive_shadow_recommendations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_adaptive_rec_user_active" ON "adaptive_recommendations" USING btree ("user_id") WHERE status IN ('generated', 'presented');--> statement-breakpoint
CREATE INDEX "idx_adaptive_rec_user_date" ON "adaptive_recommendations" USING btree ("user_id","product_date","created_at");--> statement-breakpoint
CREATE INDEX "idx_adaptive_rec_user_status_decided" ON "adaptive_recommendations" USING btree ("user_id","status","decision_at");--> statement-breakpoint
CREATE INDEX "idx_adaptive_shadow_user_date" ON "adaptive_shadow_recommendations" USING btree ("user_id","product_date");--> statement-breakpoint
CREATE INDEX "idx_adaptive_shadow_baseline" ON "adaptive_shadow_recommendations" USING btree ("baseline_recommendation_id");