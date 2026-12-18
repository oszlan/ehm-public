-- P1-6：角色内/外部分区。INTERNAL 内部角色；EXTERNAL 外部角色（客户、合作方等非内部身份）。
-- 现有角色默认归为内部；客户类角色由种子数据回填为 EXTERNAL。
ALTER TABLE `sys_role`
  ADD COLUMN `category` VARCHAR(16) NOT NULL DEFAULT 'INTERNAL' COMMENT '角色分区：INTERNAL 内部 / EXTERNAL 外部' AFTER `data_scope`;

UPDATE `sys_role` SET `category` = 'EXTERNAL' WHERE `code` IN ('CUSTOMER_ADMIN', 'CUSTOMER_CONTACT');
