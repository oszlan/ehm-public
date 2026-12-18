-- D-370 订单级结算方式：赊销（CREDIT，占授信）/ 预付（PREPAY）/ 现结（CASH）
-- 历史订单一律回填 CREDIT，保持既有"全部走授信门禁"的行为不变，避免旧数据被静默放行。
ALTER TABLE `so_order`
  ADD COLUMN `settle_mode` VARCHAR(16) NOT NULL DEFAULT 'CREDIT' AFTER `rent_type`;

UPDATE `so_order` SET `settle_mode` = 'CREDIT' WHERE `settle_mode` = '' OR `settle_mode` IS NULL;
