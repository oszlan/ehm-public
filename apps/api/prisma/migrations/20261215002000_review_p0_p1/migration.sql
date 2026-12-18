-- 严格评审整改（docs/17）：押金/发票补关联字段；核心业务与财务链路补外键（评审前已核对无孤儿引用）
ALTER TABLE `st_deposit`
  ADD COLUMN `source_id` BIGINT UNSIGNED NULL COMMENT '退款单指向的原押金收款单' AFTER `receipt_id`,
  ADD COLUMN `used_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00 COMMENT '已退还/已抵扣金额' AFTER `amount`;

ALTER TABLE `st_deposit`
  ADD INDEX `idx_dep_source` (`source_id`);

ALTER TABLE `st_invoice`
  ADD COLUMN `red_for_id` BIGINT UNSIGNED NULL COMMENT '红冲指向的原蓝票' AFTER `settlement_id`;

ALTER TABLE `st_invoice`
  ADD INDEX `idx_inv_red_for` (`red_for_id`);

-- ---------- 外键：订单主链 ----------
ALTER TABLE `so_order_clause_snapshot`
  ADD CONSTRAINT `fk_snapshot_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `so_order_equipment`
  ADD CONSTRAINT `fk_oeq_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_oeq_equipment` FOREIGN KEY (`equipment_id`) REFERENCES `eq_equipment` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `so_order_addon`
  ADD CONSTRAINT `fk_addon_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `so_order_change`
  ADD CONSTRAINT `fk_change_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_change_bill` FOREIGN KEY (`bill_id`) REFERENCES `biz_bill` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `so_acceptance`
  ADD CONSTRAINT `fk_accept_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_accept_bill` FOREIGN KEY (`bill_id`) REFERENCES `biz_bill` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `so_order`
  ADD CONSTRAINT `fk_order_bill` FOREIGN KEY (`bill_id`) REFERENCES `biz_bill` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `ex_worklog`
  ADD CONSTRAINT `fk_worklog_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `ex_service_request`
  ADD CONSTRAINT `fk_sr_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_sr_bill` FOREIGN KEY (`bill_id`) REFERENCES `biz_bill` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `eq_repair_order`
  ADD CONSTRAINT `fk_repair_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------- 外键：结算与财务 ----------
ALTER TABLE `st_settlement`
  ADD CONSTRAINT `fk_settlement_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `st_settlement_line`
  ADD CONSTRAINT `fk_line_settlement` FOREIGN KEY (`settlement_id`) REFERENCES `st_settlement` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `st_receivable`
  ADD CONSTRAINT `fk_receivable_settlement` FOREIGN KEY (`settlement_id`) REFERENCES `st_settlement` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_receivable_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_receivable_customer` FOREIGN KEY (`customer_id`) REFERENCES `crm_customer` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `st_receipt`
  ADD CONSTRAINT `fk_receipt_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_receipt_customer` FOREIGN KEY (`customer_id`) REFERENCES `crm_customer` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `st_writeoff`
  ADD CONSTRAINT `fk_writeoff_receivable` FOREIGN KEY (`receivable_id`) REFERENCES `st_receivable` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_writeoff_receipt` FOREIGN KEY (`receipt_id`) REFERENCES `st_receipt` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `st_deposit`
  ADD CONSTRAINT `fk_deposit_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_deposit_customer` FOREIGN KEY (`customer_id`) REFERENCES `crm_customer` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_deposit_source` FOREIGN KEY (`source_id`) REFERENCES `st_deposit` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_deposit_bill` FOREIGN KEY (`bill_id`) REFERENCES `biz_bill` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `st_invoice`
  ADD CONSTRAINT `fk_invoice_customer` FOREIGN KEY (`customer_id`) REFERENCES `crm_customer` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_invoice_order` FOREIGN KEY (`order_id`) REFERENCES `so_order` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_invoice_red_for` FOREIGN KEY (`red_for_id`) REFERENCES `st_invoice` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

-- ---------- 外键：流程引擎 ----------
ALTER TABLE `wf_instance`
  ADD CONSTRAINT `fk_instance_bill` FOREIGN KEY (`bill_id`) REFERENCES `biz_bill` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `wf_task`
  ADD CONSTRAINT `fk_task_instance` FOREIGN KEY (`instance_id`) REFERENCES `wf_instance` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT `fk_task_bill` FOREIGN KEY (`bill_id`) REFERENCES `biz_bill` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE `biz_bill`
  ADD CONSTRAINT `fk_bill_instance` FOREIGN KEY (`current_instance_id`) REFERENCES `wf_instance` (`id`) ON DELETE RESTRICT ON UPDATE RESTRICT;
