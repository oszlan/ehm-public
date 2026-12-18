-- BUILD-09：统一附件元数据模型。类别、证照编号/发证机关/生效到期日期、来源说明均为可空，
-- 旧附件不受影响；类别码由共享目录 attachment-catalog 受控登记。
ALTER TABLE `sys_file`
  ADD COLUMN `attachment_category` VARCHAR(32) NULL COMMENT '附件类别（受控目录）' AFTER `uploader_id`,
  ADD COLUMN `cert_no` VARCHAR(64) NULL COMMENT '证照编号' AFTER `attachment_category`,
  ADD COLUMN `cert_issuer` VARCHAR(128) NULL COMMENT '发证机关' AFTER `cert_no`,
  ADD COLUMN `valid_from` DATETIME NULL COMMENT '证照生效日期' AFTER `cert_issuer`,
  ADD COLUMN `valid_until` DATETIME NULL COMMENT '证照到期日期' AFTER `valid_from`,
  ADD COLUMN `source_note` VARCHAR(500) NULL COMMENT '来源说明' AFTER `valid_until`;
