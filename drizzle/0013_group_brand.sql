DROP INDEX "group_bundle_item_bundle_seq_uniq";--> statement-breakpoint
DROP INDEX "group_bundle_item_bundle_idx";--> statement-breakpoint
DROP INDEX "group_erp_code_self_code_uniq";--> statement-breakpoint
ALTER TABLE "group_bundle_item" ADD COLUMN "brand" text DEFAULT 'cj' NOT NULL;--> statement-breakpoint
ALTER TABLE "group_erp_code" ADD COLUMN "brand" text DEFAULT 'cj' NOT NULL;--> statement-breakpoint
ALTER TABLE "group_market_map" ADD COLUMN "brand" text DEFAULT 'cj' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "group_bundle_item_brand_bundle_seq_uniq" ON "group_bundle_item" USING btree ("brand","bundle_sabangnet_code","seq");--> statement-breakpoint
CREATE INDEX "group_bundle_item_brand_bundle_idx" ON "group_bundle_item" USING btree ("brand","bundle_sabangnet_code");--> statement-breakpoint
CREATE UNIQUE INDEX "group_erp_code_brand_self_code_uniq" ON "group_erp_code" USING btree ("brand","self_code");--> statement-breakpoint
CREATE INDEX "group_market_map_brand_idx" ON "group_market_map" USING btree ("brand");