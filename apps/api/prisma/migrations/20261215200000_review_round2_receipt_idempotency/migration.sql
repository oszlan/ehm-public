-- 生产评审第二轮 P0/P1 修复：收款幂等键
-- 目的：移动端/前端弱网重试时，同一 client_request_id 只落一笔收款，服务端返回原单而不是 500。

ALTER TABLE `st_receipt`
  ADD COLUMN `client_request_id` VARCHAR(64) NULL AFTER `reject_reason`;

-- 唯一索引允许多个 NULL，历史数据无需回填。
CREATE UNIQUE INDEX `uk_rc_client_request` ON `st_receipt` (`client_request_id`);
