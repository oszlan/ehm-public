-- 回滚：移除 R18/RT3 新增列（执行前备份）。
ALTER TABLE `crm_customer` DROP COLUMN `last_overdue_days`;
ALTER TABLE `crm_customer` DROP COLUMN `credit_locked`;
ALTER TABLE `crm_customer` DROP COLUMN `credit_days`;
ALTER TABLE `crm_customer` DROP COLUMN `credit_status`;
ALTER TABLE `sys_file` DROP COLUMN `scan_status`;
ALTER TABLE `biz_site` DROP COLUMN `project_type`;
