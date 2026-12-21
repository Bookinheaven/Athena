CREATE TABLE "user_workspace_layouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"workspace_key" varchar(40) NOT NULL,
	"schema_version" integer DEFAULT 1 NOT NULL,
	"layout_json" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_user_workspace_layouts_user_key" UNIQUE("user_id","workspace_key"),
	CONSTRAINT "chk_user_workspace_layouts_revision_non_neg" CHECK (revision >= 0),
	CONSTRAINT "chk_user_workspace_layouts_schema_ver_pos" CHECK (schema_version >= 1),
	CONSTRAINT "chk_user_workspace_layouts_key_nonempty" CHECK (char_length(trim(workspace_key)) > 0)
);
--> statement-breakpoint
ALTER TABLE "user_workspace_layouts" ADD CONSTRAINT "user_workspace_layouts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_workspace_layouts_user" ON "user_workspace_layouts" USING btree ("user_id");