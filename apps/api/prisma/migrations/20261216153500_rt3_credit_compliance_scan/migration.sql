-- R18 / RT3：授信三态字段（D-002）、附件查杀状态字段（D-005/安全基线）、场地项目类型（D-005）。
-- 执行前请先备份 crm_customer、sys_file、biz_site。回滚见同目录 rollback.sql。

ALTER TABLE `crm_customer`
  ADD COLUMN `credit_status` VARCHAR(16) NOT NULL DEFAULT 'NONE' COMMENT '授信状态 NONE/LIMITED/UNLIMITED' AFTER `credit_limit`,
  ADD COLUMN `credit_days` INT NOT NULL DEFAULT 30 COMMENT '账期天数' AFTER `credit_status`,
  ADD COLUMN `credit_locked` TINYINT NOT NULL DEFAULT 0 COMMENT '是否冻结 0/1' AFTER `credit_days`,
  ADD COLUMN `last_overdue_days` INT NOT NULL DEFAULT 0 COMMENT '最近逾期天数' AFTER `credit_locked`;

ALTER TABLE `sys_file`
  ADD COLUMN `scan_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING' COMMENT '查杀状态 PENDING/CLEAN/INFECTED/FAILED' AFTER `source_note`;

ALTER TABLE `biz_site`
  ADD COLUMN `project_type` VARCHAR(16) NULL COMMENT '项目类型 MINE/CIVIL/ROAD（D-005 证照阻断强度）' AFTER `road_desc`;
