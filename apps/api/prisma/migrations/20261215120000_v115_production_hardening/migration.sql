-- v1.15 生产就绪加固：停机采集、编号规则、发票开具与收款复核权限

ALTER TABLE `ex_worklog`
  ADD COLUMN `stop_hours` DECIMAL(14, 2) NULL AFTER `fuel_liters`,
  ADD COLUMN `stop_reason` VARCHAR(500) NULL AFTER `stop_hours`;

INSERT INTO `sys_number_rule`
  (`biz_type`, `prefix`, `date_pattern`, `seq_length`, `reset_cycle`, `current_seq`, `current_period`)
SELECT 'SITE', 'KQ', 'yyyyMMdd', 4, 'DAY', 0, NULL
WHERE NOT EXISTS (SELECT 1 FROM `sys_number_rule` WHERE `biz_type` = 'SITE');

INSERT INTO `sys_number_rule`
  (`biz_type`, `prefix`, `date_pattern`, `seq_length`, `reset_cycle`, `current_seq`, `current_period`)
SELECT 'CONTRACT_AMEND', 'BC', 'yyyyMMdd', 4, 'DAY', 0, NULL
WHERE NOT EXISTS (SELECT 1 FROM `sys_number_rule` WHERE `biz_type` = 'CONTRACT_AMEND');

INSERT INTO `sys_permission`
  (`parent_id`, `code`, `name`, `type`, `sort`, `status`, `created_at`, `updated_at`)
SELECT COALESCE((SELECT `id` FROM `sys_permission` WHERE `code` = 'finance' LIMIT 1), 0),
       'finance:invoice:issue', '发票开具回填', 'ACTION', 0, 'ENABLED', NOW(3), NOW(3)
WHERE NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code` = 'finance:invoice:issue');

INSERT INTO `sys_role_permission` (`role_id`, `permission_id`)
SELECT DISTINCT rp.`role_id`, issue_perm.`id`
FROM `sys_role_permission` rp
JOIN `sys_permission` red_perm ON red_perm.`id` = rp.`permission_id` AND red_perm.`code` = 'finance:invoice:red'
JOIN `sys_permission` issue_perm ON issue_perm.`code` = 'finance:invoice:issue'
WHERE NOT EXISTS (
  SELECT 1 FROM `sys_role_permission` exists_rp
  WHERE exists_rp.`role_id` = rp.`role_id` AND exists_rp.`permission_id` = issue_perm.`id`
);

ALTER TABLE `st_receipt`
  ADD COLUMN `confirmed_by` BIGINT UNSIGNED NULL AFTER `status`,
  ADD COLUMN `confirmed_at` DATETIME(3) NULL AFTER `confirmed_by`,
  ADD COLUMN `reject_reason` VARCHAR(500) NULL AFTER `confirmed_at`;

UPDATE `st_receipt`
SET `confirmed_at` = COALESCE(`confirmed_at`, `updated_at`, `created_at`),
    `confirmed_by` = COALESCE(`confirmed_by`, `updated_by`, `created_by`)
WHERE `status` = 'CONFIRMED' AND `confirmed_at` IS NULL;

ALTER TABLE `st_receipt`
  MODIFY COLUMN `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING';

INSERT INTO `sys_permission`
  (`parent_id`, `code`, `name`, `type`, `sort`, `status`, `created_at`, `updated_at`)
SELECT COALESCE((SELECT `id` FROM `sys_permission` WHERE `code` = 'finance' LIMIT 1), 0),
       'finance:receipt:confirm', '收款复核', 'ACTION', 0, 'ENABLED', NOW(3), NOW(3)
WHERE NOT EXISTS (SELECT 1 FROM `sys_permission` WHERE `code` = 'finance:receipt:confirm');

INSERT INTO `sys_role_permission` (`role_id`, `permission_id`)
SELECT DISTINCT rp.`role_id`, confirm_perm.`id`
FROM `sys_role_permission` rp
JOIN `sys_permission` review_source_perm ON review_source_perm.`id` = rp.`permission_id` AND review_source_perm.`code` = 'finance:writeoff'
JOIN `sys_permission` confirm_perm ON confirm_perm.`code` = 'finance:receipt:confirm'
WHERE NOT EXISTS (
  SELECT 1 FROM `sys_role_permission` exists_rp
  WHERE exists_rp.`role_id` = rp.`role_id` AND exists_rp.`permission_id` = confirm_perm.`id`
);
