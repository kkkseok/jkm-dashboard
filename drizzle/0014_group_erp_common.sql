DROP INDEX "group_erp_code_brand_self_code_uniq";--> statement-breakpoint
ALTER TABLE "group_erp_code" ALTER COLUMN "self_code" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "group_erp_code_erp_code_uniq" ON "group_erp_code" USING btree ("erp_code");--> statement-breakpoint
CREATE INDEX "group_erp_code_self_code_idx" ON "group_erp_code" USING btree ("self_code");--> statement-breakpoint
ALTER TABLE "group_erp_code" DROP COLUMN "brand";