-- v1.15 历史数据兼容：草稿/驳回订单不得长期占用设备活跃槽位。
-- 新代码在创建草稿时写入 status=DRAFT、active_flag=NULL；旧种子或旧版本可能仍为 RESERVED/1。
UPDATE `so_order_equipment` oe
INNER JOIN `so_order` o ON o.`id` = oe.`order_id`
SET
  oe.`status` = 'DRAFT',
  oe.`active_flag` = NULL,
  oe.`updated_at` = NOW(3)
WHERE o.`is_deleted` = 0
  AND oe.`is_deleted` = 0
  AND oe.`in_at` IS NULL
  AND o.`status` IN ('DRAFT', 'REJECTED')
  AND (oe.`active_flag` IS NOT NULL OR oe.`status` <> 'DRAFT');

-- 设备主数据中可能残留旧草稿预占的 RESERVED 状态；仅释放已无任何活跃设备行的设备。
UPDATE `eq_equipment` e
LEFT JOIN `so_order_equipment` oe
  ON oe.`equipment_id` = e.`id`
 AND oe.`active_flag` = 1
 AND oe.`is_deleted` = 0
SET
  e.`status` = 'IDLE',
  e.`updated_at` = NOW(3)
WHERE e.`is_deleted` = 0
  AND e.`status` = 'RESERVED'
  AND oe.`id` IS NULL;
