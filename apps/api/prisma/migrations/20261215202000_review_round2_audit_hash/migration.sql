-- 生产评审 P1-7：审计防篡改与请求链路信息
-- row_hash：按固定字段顺序计算的 SHA-256，用于抽样校验审计行是否被直接改库篡改。
-- 历史行不回填，校验脚本只校验 row_hash 非空的行。

ALTER TABLE `sys_audit_log`
  ADD COLUMN `row_hash` VARCHAR(64) NULL AFTER `trace_id`;
