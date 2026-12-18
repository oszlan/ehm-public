-- BUILD-07：核销反核销（红冲）留痕字段
ALTER TABLE `st_writeoff`
  ADD COLUMN `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE' AFTER `remark`,
  ADD COLUMN `reversed_by` BIGINT UNSIGNED NULL AFTER `status`,
  ADD COLUMN `reversed_at` DATETIME NULL AFTER `reversed_by`,
  ADD COLUMN `reverse_reason` VARCHAR(500) NULL AFTER `reversed_at`;
