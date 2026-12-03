CREATE TABLE "soldout_run" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"total" integer DEFAULT 0 NOT NULL,
	"soldout" integer DEFAULT 0 NOT NULL,
	"failed" integer DEFAULT 0 NOT NULL,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "soldout_target" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"mat_code" text NOT NULL,
	"product_name" text NOT NULL,
	"channel" text NOT NULL,
	"url" text NOT NULL,
	"sort_order" integer NOT NULL,
	"status" text,
	"status_since" timestamp with time zone,
	"last_checked_at" timestamp with time zone,
	"evidence" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "soldout_target_url_uniq" ON "soldout_target" USING btree ("url");