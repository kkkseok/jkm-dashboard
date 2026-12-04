-- 품절 관리를 lowest-price-monitor 로 이관(2026-12-04). 데이터 백업: Drive 10_projects/jkm-dashboard/261204_backup_soldout_*.csv
DROP TABLE "soldout_run" CASCADE;--> statement-breakpoint
DROP TABLE "soldout_target" CASCADE;