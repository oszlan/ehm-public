-- BUILD-09：字段权限第三层“下载”。查看/编辑既有；下载默认不可见，由角色显式授予。
ALTER TABLE `sys_role_field`
  ADD COLUMN `can_download` TINYINT NOT NULL DEFAULT 0 COMMENT '是否可下载该敏感字段' AFTER `can_edit`;
