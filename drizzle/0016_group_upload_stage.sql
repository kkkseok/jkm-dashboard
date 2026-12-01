CREATE TABLE "group_upload_stage" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"upload_id" text NOT NULL,
	"kind" text NOT NULL,
	"seq" integer NOT NULL,
	"rows" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "group_upload_stage_upload_kind_seq_uniq" ON "group_upload_stage" USING btree ("upload_id","kind","seq");--> statement-breakpoint
CREATE INDEX "group_upload_stage_created_at_idx" ON "group_upload_stage" USING btree ("created_at");