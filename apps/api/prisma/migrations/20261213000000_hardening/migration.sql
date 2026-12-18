-- 生产加固迁移：设备占用唯一性、账号令牌版本、附件归属、业务唯一键
-- 1) 先加列并回填历史有效占用，再创建唯一索引（MySQL 唯一索引对 NULL 可重复）
ALTER TABLE `so_order_equipment` ADD COLUMN `active_flag` TINYINT NULL;

UPDATE `so_order_equipment` oe
JOIN `so_order` o ON o.id = oe.order_id
SET oe.active_flag = 1
WHERE oe.active_flag IS NULL
  AND oe.is_deleted = 0
  AND o.is_deleted = 0
  AND o.status NOT IN ('CANCELLED', 'COMPLETED', 'CLOSED', 'REJECTED')
  AND oe.status NOT IN ('CANCELLED', 'OUT', 'RETURNED');

ALTER TABLE `sys_file` ADD COLUMN `customer_id` BIGINT UNSIGNED NULL,
    ADD COLUMN `org_id` BIGINT UNSIGNED NULL;

ALTER TABLE `sys_user` ADD COLUMN `must_change_pwd` TINYINT NOT NULL DEFAULT 0,
    ADD COLUMN `token_version` INTEGER NOT NULL DEFAULT 0;

CREATE UNIQUE INDEX `uk_customer_credit` ON `crm_customer`(`credit_code`);
CREATE UNIQUE INDEX `uk_eq_sn` ON `eq_equipment`(`sn`);
CREATE UNIQUE INDEX `uk_eq_plate` ON `eq_equipment`(`plate_no`);
CREATE UNIQUE INDEX `uk_oe_active` ON `so_order_equipment`(`equipment_id`, `active_flag`);
CREATE INDEX `idx_file_org` ON `sys_file`(`org_id`);
CREATE INDEX `idx_file_customer` ON `sys_file`(`customer_id`);
CREATE UNIQUE INDEX `uk_user_phone` ON `sys_user`(`phone`);

-- 2) 清除历史测试账号/角色/组织（软删除也一并物理清除，避免生产环境出现“测试账号”）
DELETE FROM `sys_user_role` WHERE user_id IN (SELECT id FROM `sys_user` WHERE username IN ('test_ui_user', 'audit_test'));
DELETE FROM `sys_user_org` WHERE user_id IN (SELECT id FROM `sys_user` WHERE username IN ('test_ui_user', 'audit_test'));
DELETE FROM `sys_user` WHERE username IN ('test_ui_user', 'audit_test');
DELETE FROM `sys_role_permission` WHERE role_id IN (SELECT id FROM `sys_role` WHERE code = 'TEST_UI_ROLE');
DELETE FROM `sys_role_org` WHERE role_id IN (SELECT id FROM `sys_role` WHERE code = 'TEST_UI_ROLE');
DELETE FROM `sys_role` WHERE code = 'TEST_UI_ROLE';
DELETE FROM `sys_org` WHERE name IN ('界面测试组织', '审计测试组织');
