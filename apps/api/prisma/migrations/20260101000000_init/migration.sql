-- CreateTable
CREATE TABLE `biz_bill` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `type_code` VARCHAR(64) NOT NULL,
    `title` VARCHAR(200) NOT NULL,
    `ref_type` VARCHAR(24) NOT NULL DEFAULT 'NONE',
    `ref_id` BIGINT UNSIGNED NULL,
    `customer_id` BIGINT UNSIGNED NULL,
    `amount` DECIMAL(18, 2) NULL,
    `state` VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    `current_instance_id` BIGINT UNSIGNED NULL,
    `initiator_type` VARCHAR(16) NOT NULL DEFAULT 'INTERNAL',
    `initiator_id` BIGINT UNSIGNED NOT NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `owner_user_id` BIGINT UNSIGNED NULL,
    `form_schema_version` INTEGER NULL,
    `form_data` JSON NULL,
    `accepted_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `remark` VARCHAR(1000) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_bill_code`(`code`),
    INDEX `idx_bill_org`(`org_id`),
    INDEX `idx_bill_owner`(`owner_user_id`),
    INDEX `idx_bill_ref`(`ref_type`, `ref_id`),
    INDEX `idx_bill_state`(`state`),
    INDEX `idx_bill_type`(`type_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biz_bill_ext` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `bill_id` BIGINT UNSIGNED NOT NULL,
    `field_code` VARCHAR(64) NOT NULL,
    `field_type` VARCHAR(16) NOT NULL,
    `value_text` VARCHAR(1000) NULL,
    `value_num` DECIMAL(18, 4) NULL,
    `value_date` DATE NULL,

    INDEX `idx_be_bill`(`bill_id`),
    INDEX `idx_be_field`(`field_code`, `value_text`(512)),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biz_bill_type` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `domain` VARCHAR(32) NOT NULL,
    `ref_type` VARCHAR(24) NOT NULL DEFAULT 'NONE',
    `form_schema_id` BIGINT UNSIGNED NULL,
    `customer_form_schema_id` BIGINT UNSIGNED NULL,
    `flow_schema_id` BIGINT UNSIGNED NULL,
    `state_machine` VARCHAR(48) NOT NULL DEFAULT 'DEFAULT9',
    `number_rule_code` VARCHAR(64) NULL,
    `is_money` TINYINT NOT NULL DEFAULT 0,
    `permission_group` VARCHAR(64) NULL,
    `hooks` JSON NULL,
    `initiators` JSON NULL,
    `acceptor_rule` JSON NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_bill_type_code`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biz_flow_schema` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `schema_json` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `remark` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_flow_code_ver`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biz_form_schema` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `schema_json` JSON NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
    `remark` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_form_code_ver`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biz_hook_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `bill_id` BIGINT UNSIGNED NOT NULL,
    `hook_code` VARCHAR(64) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'SUCCESS',
    `request` JSON NULL,
    `response` JSON NULL,
    `error_msg` VARCHAR(1000) NULL,
    `retry_count` INTEGER NOT NULL DEFAULT 0,
    `executed_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_hook_status`(`status`),
    UNIQUE INDEX `uk_hook_bill`(`bill_id`, `hook_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biz_site` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `customer_id` BIGINT UNSIGNED NULL,
    `province` VARCHAR(32) NULL,
    `city` VARCHAR(32) NULL,
    `address` VARCHAR(255) NULL,
    `lng` DECIMAL(10, 6) NULL,
    `lat` DECIMAL(10, 6) NULL,
    `road_desc` VARCHAR(500) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_site_code`(`code`),
    INDEX `idx_site_customer`(`customer_id`),
    INDEX `idx_site_org`(`org_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `biz_supplier` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `type` VARCHAR(24) NOT NULL DEFAULT 'PEER',
    `contact_name` VARCHAR(64) NULL,
    `contact_phone` VARCHAR(20) NULL,
    `settle_type` VARCHAR(24) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_supplier_code`(`code`),
    INDEX `idx_supplier_name`(`name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_assign_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `from_user_id` BIGINT UNSIGNED NULL,
    `to_user_id` BIGINT UNSIGNED NULL,
    `operator_id` BIGINT UNSIGNED NOT NULL,
    `reason` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_assign_customer`(`customer_id`),
    INDEX `idx_assign_time`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_contact` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `phone` VARCHAR(20) NOT NULL,
    `position` VARCHAR(64) NULL,
    `role` VARCHAR(16) NOT NULL DEFAULT 'STAFF',
    `wx_openid` VARCHAR(64) NULL,
    `user_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_contact_phone`(`phone`),
    INDEX `idx_contact_customer`(`customer_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_customer` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `short_name` VARCHAR(64) NULL,
    `credit_code` VARCHAR(32) NULL,
    `level` VARCHAR(8) NOT NULL DEFAULT 'C',
    `status` VARCHAR(24) NOT NULL DEFAULT 'ADMITTED',
    `owner_user_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `province` VARCHAR(32) NULL,
    `city` VARCHAR(32) NULL,
    `address` VARCHAR(255) NULL,
    `invoice_title` VARCHAR(128) NULL,
    `invoice_tax_no` VARCHAR(32) NULL,
    `invoice_bank` VARCHAR(128) NULL,
    `invoice_account` VARCHAR(64) NULL,
    `credit_limit` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `settled_cycle` VARCHAR(24) NULL,
    `admitted_at` DATETIME(3) NULL,
    `first_order_at` DATETIME(3) NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_customer_code`(`code`),
    INDEX `idx_customer_name`(`name`),
    INDEX `idx_customer_org`(`org_id`),
    INDEX `idx_customer_owner`(`owner_user_id`),
    INDEX `idx_customer_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_follow` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `customer_id` BIGINT UNSIGNED NULL,
    `lead_id` BIGINT UNSIGNED NULL,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `follow_type` VARCHAR(24) NOT NULL DEFAULT 'PHONE',
    `content` VARCHAR(1000) NOT NULL,
    `next_time` DATETIME(3) NULL,
    `lng` DECIMAL(10, 6) NULL,
    `lat` DECIMAL(10, 6) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,

    INDEX `idx_follow_customer`(`customer_id`),
    INDEX `idx_follow_time`(`created_at`),
    INDEX `idx_follow_user`(`user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_lead` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `credit_code` VARCHAR(32) NULL,
    `legal_person` VARCHAR(64) NULL,
    `contact_name` VARCHAR(64) NULL,
    `contact_phone` VARCHAR(20) NULL,
    `province` VARCHAR(32) NULL,
    `city` VARCHAR(32) NULL,
    `address` VARCHAR(255) NULL,
    `source` VARCHAR(32) NULL,
    `submitter_id` BIGINT UNSIGNED NOT NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'SUBMITTED',
    `bill_id` BIGINT UNSIGNED NULL,
    `customer_id` BIGINT UNSIGNED NULL,
    `reject_reason` VARCHAR(500) NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_lead_code`(`code`),
    INDEX `idx_lead_credit`(`credit_code`),
    INDEX `idx_lead_status`(`status`),
    INDEX `idx_lead_submitter`(`submitter_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ct_clause` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `category` VARCHAR(32) NOT NULL,
    `rule_type` VARCHAR(48) NOT NULL,
    `value_type` VARCHAR(24) NOT NULL DEFAULT 'AMOUNT',
    `default_value` VARCHAR(255) NULL,
    `params_schema` JSON NULL,
    `description` VARCHAR(1000) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_clause_code`(`code`),
    INDEX `idx_clause_category`(`category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ct_contract` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `template_id` BIGINT UNSIGNED NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `sign_date` DATE NULL,
    `start_date` DATE NULL,
    `end_date` DATE NULL,
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `deposit_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `pay_terms` VARCHAR(500) NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    `file_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_contract_code`(`code`),
    INDEX `idx_contract_customer`(`customer_id`),
    INDEX `idx_contract_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ct_price_policy` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(128) NOT NULL,
    `customer_id` BIGINT UNSIGNED NULL,
    `category` VARCHAR(32) NULL,
    `model` VARCHAR(64) NULL,
    `rent_type` VARCHAR(16) NOT NULL,
    `unit_price` DECIMAL(18, 2) NOT NULL,
    `unit` VARCHAR(16) NOT NULL DEFAULT '台/月',
    `min_period` DECIMAL(14, 2) NULL,
    `discount_rate` DECIMAL(8, 4) NOT NULL DEFAULT 1.0000,
    `effective_from` DATE NULL,
    `effective_to` DATE NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_pp_customer`(`customer_id`),
    INDEX `idx_pp_type`(`rent_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ct_template` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `type` VARCHAR(24) NOT NULL DEFAULT 'LEASE',
    `content` LONGTEXT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_tpl_code_ver`(`code`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ct_upstream_contract` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `supplier_id` BIGINT UNSIGNED NOT NULL,
    `equipment_id` BIGINT UNSIGNED NULL,
    `rent_type` VARCHAR(16) NOT NULL DEFAULT 'MONTH',
    `unit_price` DECIMAL(18, 2) NOT NULL,
    `deposit_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,
    `settle_type` VARCHAR(24) NOT NULL DEFAULT 'MONTH',
    `payable_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `paid_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `status` VARCHAR(24) NOT NULL DEFAULT 'ACTIVE',
    `file_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_up_code`(`code`),
    INDEX `idx_up_end`(`end_date`),
    INDEX `idx_up_eq`(`equipment_id`),
    INDEX `idx_up_supplier`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_attachment_item` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `type` VARCHAR(32) NOT NULL,
    `equipment_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'IDLE',
    `purchase_date` DATE NULL,
    `price` DECIMAL(18, 2) NULL,
    `remark` VARCHAR(255) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_att_code`(`code`),
    INDEX `idx_att_eq`(`equipment_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_cert` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `cert_type` VARCHAR(32) NOT NULL,
    `cert_no` VARCHAR(64) NULL,
    `issue_org` VARCHAR(128) NULL,
    `start_date` DATE NULL,
    `expire_date` DATE NULL,
    `warn_days` INTEGER NOT NULL DEFAULT 30,
    `file_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'VALID',
    `remark` VARCHAR(255) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_cert_eq`(`equipment_id`),
    INDEX `idx_cert_expire`(`expire_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_data_source` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `source_type` VARCHAR(24) NOT NULL DEFAULT 'GPS',
    `vendor` VARCHAR(64) NULL,
    `device_no` VARCHAR(64) NULL,
    `protocol` VARCHAR(32) NULL,
    `sync_interval_min` INTEGER NOT NULL DEFAULT 5,
    `last_sync_at` DATETIME(3) NULL,
    `last_online_at` DATETIME(3) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ONLINE',
    `config` JSON NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_ds_status`(`status`),
    UNIQUE INDEX `uk_ds_eq_type`(`equipment_id`, `source_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_dispatch` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `order_equipment_id` BIGINT UNSIGNED NULL,
    `from_site_id` BIGINT UNSIGNED NULL,
    `to_site_id` BIGINT UNSIGNED NULL,
    `transport_type` VARCHAR(24) NOT NULL DEFAULT 'TRAILER',
    `transport_fee` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `fee_bearer` VARCHAR(16) NOT NULL DEFAULT 'SELF',
    `plan_at` DATETIME(3) NULL,
    `actual_start_at` DATETIME(3) NULL,
    `actual_end_at` DATETIME(3) NULL,
    `distance_km` DECIMAL(10, 2) NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'PLANNED',
    `remark` VARCHAR(500) NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_dispatch_code`(`code`),
    INDEX `idx_dispatch_eq`(`equipment_id`),
    INDEX `idx_dispatch_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_equipment` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `category` VARCHAR(32) NOT NULL,
    `brand` VARCHAR(64) NULL,
    `model` VARCHAR(64) NULL,
    `tonnage` DECIMAL(10, 2) NULL,
    `factory_year` SMALLINT NULL,
    `sn` VARCHAR(64) NULL,
    `plate_no` VARCHAR(32) NULL,
    `ownership_type` VARCHAR(16) NOT NULL DEFAULT 'OWN',
    `supplier_id` BIGINT UNSIGNED NULL,
    `lease_in_price` DECIMAL(18, 2) NULL,
    `lease_in_unit` VARCHAR(16) NULL,
    `upstream_contract_id` BIGINT UNSIGNED NULL,
    `purchase_date` DATE NULL,
    `purchase_price` DECIMAL(18, 2) NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'IDLE',
    `org_id` BIGINT UNSIGNED NOT NULL,
    `current_site_id` BIGINT UNSIGNED NULL,
    `gps_no` VARCHAR(64) NULL,
    `hour_meter_total` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `hour_meter_updated_at` DATETIME(3) NULL,
    `driver_name` VARCHAR(64) NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_eq_code`(`code`),
    INDEX `idx_eq_category`(`category`),
    INDEX `idx_eq_org`(`org_id`),
    INDEX `idx_eq_site`(`current_site_id`),
    INDEX `idx_eq_status`(`status`),
    INDEX `idx_eq_supplier`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_idle_gap` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NOT NULL,
    `days` INTEGER NOT NULL,
    `reason` VARCHAR(32) NOT NULL DEFAULT 'IDLE',
    `source` VARCHAR(16) NOT NULL DEFAULT 'AUTO',
    `remark` VARCHAR(255) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_gap_eq`(`equipment_id`, `start_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_maintenance_plan` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `plan_name` VARCHAR(64) NOT NULL,
    `cycle_type` VARCHAR(16) NOT NULL DEFAULT 'HOUR',
    `cycle_value` DECIMAL(14, 2) NOT NULL,
    `last_done_at` DATETIME(3) NULL,
    `last_done_hours` DECIMAL(14, 2) NULL,
    `next_due_at` DATETIME(3) NULL,
    `next_due_hours` DECIMAL(14, 2) NULL,
    `warn_before` DECIMAL(14, 2) NOT NULL DEFAULT 20.00,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_mp_due`(`next_due_at`),
    INDEX `idx_mp_eq`(`equipment_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_maintenance_record` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `plan_id` BIGINT UNSIGNED NULL,
    `record_type` VARCHAR(16) NOT NULL DEFAULT 'MAINTAIN',
    `done_at` DATETIME(3) NOT NULL,
    `hour_meter` DECIMAL(14, 2) NULL,
    `cost` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `cost_bearer` VARCHAR(24) NULL,
    `handler` VARCHAR(64) NULL,
    `content` VARCHAR(1000) NULL,
    `file_ids` VARCHAR(500) NULL,
    `repair_order_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_mr_eq`(`equipment_id`),
    INDEX `idx_mr_time`(`done_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_operator` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(64) NOT NULL,
    `phone` VARCHAR(20) NULL,
    `id_no` VARCHAR(32) NULL,
    `cert_no` VARCHAR(64) NULL,
    `cert_expire` DATE NULL,
    `cert_file_id` BIGINT UNSIGNED NULL,
    `belong_type` VARCHAR(16) NOT NULL DEFAULT 'SELF',
    `supplier_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `daily_wage` DECIMAL(18, 2) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_op_org`(`org_id`),
    INDEX `idx_op_phone`(`phone`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_operator_bind` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `operator_id` BIGINT UNSIGNED NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,

    INDEX `idx_ob_eq`(`equipment_id`),
    INDEX `idx_ob_op`(`operator_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_reading` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `source_type` VARCHAR(24) NOT NULL,
    `read_at` DATETIME(3) NOT NULL,
    `hour_meter` DECIMAL(14, 2) NULL,
    `run_hours` DECIMAL(14, 2) NULL,
    `fuel_liters` DECIMAL(14, 2) NULL,
    `lng` DECIMAL(10, 6) NULL,
    `lat` DECIMAL(10, 6) NULL,
    `speed` DECIMAL(8, 2) NULL,
    `online` TINYINT NOT NULL DEFAULT 1,
    `raw` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_reading_eq_time`(`equipment_id`, `read_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_repair_order` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `bill_id` BIGINT UNSIGNED NULL,
    `source` VARCHAR(24) NOT NULL DEFAULT 'CUSTOMER',
    `reporter_name` VARCHAR(64) NULL,
    `reporter_phone` VARCHAR(20) NULL,
    `fault_desc` VARCHAR(1000) NOT NULL,
    `fault_level` VARCHAR(16) NOT NULL DEFAULT 'NORMAL',
    `occurred_at` DATETIME(3) NULL,
    `photo_ids` VARCHAR(1000) NULL,
    `judge_result` VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    `judge_remark` VARCHAR(500) NULL,
    `cost_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `cost_bearer` VARCHAR(24) NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'REPORTED',
    `start_at` DATETIME(3) NULL,
    `finish_at` DATETIME(3) NULL,
    `downtime_hours` DECIMAL(14, 2) NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_repair_code`(`code`),
    INDEX `idx_repair_eq`(`equipment_id`),
    INDEX `idx_repair_order`(`order_id`),
    INDEX `idx_repair_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ex_service_request` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `request_type` VARCHAR(24) NOT NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `order_equipment_id` BIGINT UNSIGNED NULL,
    `equipment_id` BIGINT UNSIGNED NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `requester_type` VARCHAR(16) NOT NULL DEFAULT 'CUSTOMER',
    `requester_id` BIGINT UNSIGNED NULL,
    `requester_name` VARCHAR(64) NULL,
    `requester_phone` VARCHAR(20) NULL,
    `content` VARCHAR(1000) NOT NULL,
    `urgency` VARCHAR(16) NOT NULL DEFAULT 'NORMAL',
    `expect_at` DATETIME(3) NULL,
    `photo_ids` VARCHAR(2000) NULL,
    `lng` DECIMAL(10, 6) NULL,
    `lat` DECIMAL(10, 6) NULL,
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `cost_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `bearer` VARCHAR(16) NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'SUBMITTED',
    `bill_id` BIGINT UNSIGNED NULL,
    `repair_order_id` BIGINT UNSIGNED NULL,
    `accepted_by` BIGINT UNSIGNED NULL,
    `accepted_at` DATETIME(3) NULL,
    `finished_at` DATETIME(3) NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `owner_user_id` BIGINT UNSIGNED NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_sr_code`(`code`),
    INDEX `idx_sr_customer`(`customer_id`),
    INDEX `idx_sr_order`(`order_id`),
    INDEX `idx_sr_status`(`status`),
    INDEX `idx_sr_type`(`request_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ex_worklog` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `order_equipment_id` BIGINT UNSIGNED NOT NULL,
    `biz_date` DATE NOT NULL,
    `period_start` DATETIME(3) NULL,
    `period_end` DATETIME(3) NULL,
    `source` VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
    `hours` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `volume` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `trips` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `ton_km` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `fuel_liters` DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    `confirm_customer_at` DATETIME(3) NULL,
    `confirm_customer_by` VARCHAR(64) NULL,
    `confirm_company_at` DATETIME(3) NULL,
    `confirm_company_by` BIGINT UNSIGNED NULL,
    `client_request_id` VARCHAR(64) NULL,
    `reading_id` BIGINT UNSIGNED NULL,
    `diff_flag` TINYINT NOT NULL DEFAULT 0,
    `diff_rate` DECIMAL(8, 4) NULL,
    `photo_ids` VARCHAR(1000) NULL,
    `reported_by` BIGINT UNSIGNED NULL,
    `is_backfill` TINYINT NOT NULL DEFAULT 0,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_wl_client_req`(`client_request_id`),
    INDEX `idx_wl_oe_date`(`order_equipment_id`, `biz_date`),
    INDEX `idx_wl_order_date`(`order_id`, `biz_date`),
    INDEX `idx_wl_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ex_worklog_dispute` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `worklog_id` BIGINT UNSIGNED NOT NULL,
    `raise_by` VARCHAR(16) NOT NULL,
    `raise_id` BIGINT UNSIGNED NULL,
    `reason` VARCHAR(1000) NOT NULL,
    `photo_ids` VARCHAR(1000) NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'OPEN',
    `handle_result` VARCHAR(1000) NULL,
    `handled_by` BIGINT UNSIGNED NULL,
    `handled_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_dispute_wl`(`worklog_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fin_account_mapping` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `biz_type` VARCHAR(32) NOT NULL,
    `account_code` VARCHAR(64) NOT NULL,
    `account_name` VARCHAR(128) NULL,
    `tax_rate` DECIMAL(8, 4) NULL,
    `remark` VARCHAR(255) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',

    UNIQUE INDEX `uk_map_biz`(`biz_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fin_reconcile` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `reconcile_date` DATE NOT NULL,
    `object_type` VARCHAR(32) NOT NULL,
    `platform_count` INTEGER NOT NULL DEFAULT 0,
    `external_count` INTEGER NOT NULL DEFAULT 0,
    `diff_count` INTEGER NOT NULL DEFAULT 0,
    `diff_json` JSON NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'MATCHED',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_rec_date_obj`(`reconcile_date`, `object_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `fin_sync_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `direction` VARCHAR(8) NOT NULL,
    `object_type` VARCHAR(32) NOT NULL,
    `object_id` BIGINT UNSIGNED NULL,
    `biz_code` VARCHAR(64) NULL,
    `request` JSON NULL,
    `response` JSON NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `retry_count` INTEGER NOT NULL DEFAULT 0,
    `next_retry_at` DATETIME(3) NULL,
    `error_msg` VARCHAR(1000) NULL,
    `org_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_fin_sync_obj`(`object_type`, `object_id`),
    INDEX `idx_fin_sync_status`(`status`, `next_retry_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `so_acceptance` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `order_equipment_id` BIGINT UNSIGNED NOT NULL,
    `accept_type` VARCHAR(8) NOT NULL,
    `accept_at` DATETIME(3) NOT NULL,
    `checker_id` BIGINT UNSIGNED NULL,
    `checker_name` VARCHAR(64) NULL,
    `checker_role` VARCHAR(24) NULL,
    `check_items` JSON NULL,
    `hour_meter` DECIMAL(14, 2) NULL,
    `fuel_level` DECIMAL(8, 2) NULL,
    `photo_ids` VARCHAR(2000) NULL,
    `signature_file_id` BIGINT UNSIGNED NULL,
    `result` VARCHAR(16) NOT NULL DEFAULT 'PASS',
    `issue_desc` VARCHAR(1000) NULL,
    `bill_id` BIGINT UNSIGNED NULL,
    `remark` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,

    INDEX `idx_acc_oe`(`order_equipment_id`),
    INDEX `idx_acc_order`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `so_order` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `site_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `owner_user_id` BIGINT UNSIGNED NULL,
    `rent_type` VARCHAR(16) NOT NULL,
    `start_date` DATE NOT NULL,
    `end_date` DATE NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    `clause_snapshot_id` BIGINT UNSIGNED NULL,
    `total_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `settled_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `received_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `deposit_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `deposit_received` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `sign_date` DATE NULL,
    `signed_at` DATETIME(3) NULL,
    `actual_start_date` DATE NULL,
    `actual_end_date` DATE NULL,
    `change_from_id` BIGINT UNSIGNED NULL,
    `bill_id` BIGINT UNSIGNED NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_order_code`(`code`),
    INDEX `idx_order_customer`(`customer_id`),
    INDEX `idx_order_date`(`start_date`, `end_date`),
    INDEX `idx_order_org`(`org_id`),
    INDEX `idx_order_owner`(`owner_user_id`),
    INDEX `idx_order_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `so_order_addon` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `order_equipment_id` BIGINT UNSIGNED NULL,
    `addon_type` VARCHAR(24) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `price_type` VARCHAR(16) NOT NULL DEFAULT 'FIXED',
    `unit_price` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `quantity` DECIMAL(14, 2) NOT NULL DEFAULT 1.00,
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `settle_mode` VARCHAR(16) NOT NULL DEFAULT 'BILL',
    `cost_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_addon_oe`(`order_equipment_id`),
    INDEX `idx_addon_order`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `so_order_change` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `change_type` VARCHAR(24) NOT NULL,
    `before_json` JSON NULL,
    `after_json` JSON NULL,
    `effective_date` DATE NULL,
    `bill_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    `reason` VARCHAR(500) NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_change_code`(`code`),
    INDEX `idx_change_order`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `so_order_clause_snapshot` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `snapshot` JSON NOT NULL,
    `hash` CHAR(64) NOT NULL,
    `source_template_id` BIGINT UNSIGNED NULL,
    `effective_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_snap_order_ver`(`order_id`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `so_order_equipment` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_provided` TINYINT NOT NULL DEFAULT 0,
    `start_date` DATE NOT NULL,
    `end_date` DATE NULL,
    `rent_type` VARCHAR(16) NOT NULL,
    `unit_price` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `deposit_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    `in_at` DATETIME(3) NULL,
    `out_at` DATETIME(3) NULL,
    `in_acceptance_id` BIGINT UNSIGNED NULL,
    `out_acceptance_id` BIGINT UNSIGNED NULL,
    `settle_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `version` INTEGER NOT NULL DEFAULT 1,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_oe_eq`(`equipment_id`),
    INDEX `idx_oe_order`(`order_id`),
    INDEX `idx_oe_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_deposit` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `direction` VARCHAR(16) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `pay_method` VARCHAR(24) NULL,
    `pay_at` DATETIME(3) NULL,
    `refund_at` DATETIME(3) NULL,
    `refund_account` VARCHAR(128) NULL,
    `receipt_id` BIGINT UNSIGNED NULL,
    `bill_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_dep_code`(`code`),
    INDEX `idx_dep_customer`(`customer_id`),
    INDEX `idx_dep_order`(`order_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_invoice` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `settlement_id` BIGINT UNSIGNED NULL,
    `invoice_type` VARCHAR(8) NOT NULL DEFAULT 'BLUE',
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `tax_rate` DECIMAL(8, 4) NOT NULL DEFAULT 0.0900,
    `tax_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `invoice_no` VARCHAR(64) NULL,
    `invoice_date` DATE NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'APPLIED',
    `apply_by` BIGINT UNSIGNED NULL,
    `file_id` BIGINT UNSIGNED NULL,
    `sync_status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_inv_code`(`code`),
    INDEX `idx_inv_customer`(`customer_id`),
    INDEX `idx_inv_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_payable` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `supplier_id` BIGINT UNSIGNED NOT NULL,
    `upstream_contract_id` BIGINT UNSIGNED NULL,
    `equipment_id` BIGINT UNSIGNED NULL,
    `period_start` DATE NULL,
    `period_end` DATE NULL,
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `paid_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `status` VARCHAR(24) NOT NULL DEFAULT 'UNPAID',
    `due_date` DATE NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_pay_code`(`code`),
    INDEX `idx_pay_status`(`status`),
    INDEX `idx_pay_supplier`(`supplier_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_receipt` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `pay_method` VARCHAR(24) NOT NULL DEFAULT 'TRANSFER',
    `pay_at` DATETIME(3) NOT NULL,
    `voucher_file_id` BIGINT UNSIGNED NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'CONFIRMED',
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_rc_code`(`code`),
    INDEX `idx_rc_customer`(`customer_id`),
    INDEX `idx_rc_time`(`pay_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_receivable` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `customer_id` BIGINT UNSIGNED NOT NULL,
    `order_id` BIGINT UNSIGNED NULL,
    `settlement_id` BIGINT UNSIGNED NULL,
    `receivable_type` VARCHAR(24) NOT NULL DEFAULT 'RENT',
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `received_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `status` VARCHAR(24) NOT NULL DEFAULT 'UNPAID',
    `due_date` DATE NULL,
    `invoice_status` VARCHAR(24) NOT NULL DEFAULT 'NONE',
    `org_id` BIGINT UNSIGNED NOT NULL,
    `owner_user_id` BIGINT UNSIGNED NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_rec_code`(`code`),
    INDEX `idx_rec_customer`(`customer_id`),
    INDEX `idx_rec_due`(`due_date`),
    INDEX `idx_rec_order`(`order_id`),
    INDEX `idx_rec_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_settlement` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `order_id` BIGINT UNSIGNED NOT NULL,
    `period_start` DATE NOT NULL,
    `period_end` DATE NOT NULL,
    `calc_version` INTEGER NOT NULL DEFAULT 1,
    `status` VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    `system_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `adjust_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `final_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `tax_rate` DECIMAL(8, 4) NOT NULL DEFAULT 0.0900,
    `tax_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `total_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `confirmed_by` BIGINT UNSIGNED NULL,
    `confirmed_at` DATETIME(3) NULL,
    `bill_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    INDEX `idx_st_order`(`order_id`),
    INDEX `idx_st_period`(`period_start`, `period_end`),
    INDEX `idx_st_status`(`status`),
    UNIQUE INDEX `uk_st_code_ver`(`code`, `calc_version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_settlement_line` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `settlement_id` BIGINT UNSIGNED NOT NULL,
    `order_equipment_id` BIGINT UNSIGNED NULL,
    `equipment_id` BIGINT UNSIGNED NULL,
    `clause_code` VARCHAR(64) NULL,
    `item_type` VARCHAR(32) NOT NULL,
    `item_name` VARCHAR(128) NOT NULL,
    `calc_desc` VARCHAR(1000) NULL,
    `input_qty` DECIMAL(14, 2) NULL,
    `unit` VARCHAR(16) NULL,
    `unit_price` DECIMAL(18, 2) NULL,
    `system_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `adjust_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `final_amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `adjust_reason` VARCHAR(500) NULL,
    `adjust_by` BIGINT UNSIGNED NULL,
    `adjusted_at` DATETIME(3) NULL,
    `need_approval` TINYINT NOT NULL DEFAULT 0,
    `source_biz_type` VARCHAR(32) NULL,
    `source_biz_id` BIGINT UNSIGNED NULL,
    `seq` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_sl_oe`(`order_equipment_id`),
    INDEX `idx_sl_settlement`(`settlement_id`, `seq`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `st_writeoff` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `receivable_id` BIGINT UNSIGNED NOT NULL,
    `receipt_id` BIGINT UNSIGNED NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `writeoff_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `operator_id` BIGINT UNSIGNED NULL,
    `remark` VARCHAR(255) NULL,

    INDEX `idx_wo_rc`(`receipt_id`),
    INDEX `idx_wo_rec`(`receivable_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_audit_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `module` VARCHAR(64) NOT NULL,
    `action` VARCHAR(32) NOT NULL,
    `target_type` VARCHAR(64) NULL,
    `target_id` VARCHAR(64) NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_name` VARCHAR(64) NULL,
    `org_id` BIGINT UNSIGNED NULL,
    `before_json` JSON NULL,
    `after_json` JSON NULL,
    `ip` VARCHAR(64) NULL,
    `user_agent` VARCHAR(255) NULL,
    `trace_id` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_audit_operator`(`operator_id`),
    INDEX `idx_audit_target`(`target_type`, `target_id`),
    INDEX `idx_audit_time`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_config` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `config_key` VARCHAR(96) NOT NULL,
    `config_value` VARCHAR(2000) NULL,
    `config_type` VARCHAR(16) NOT NULL DEFAULT 'STRING',
    `remark` VARCHAR(500) NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_config_key`(`config_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_dict_item` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `dict_code` VARCHAR(64) NOT NULL,
    `value` VARCHAR(64) NOT NULL,
    `label` VARCHAR(64) NOT NULL,
    `color` VARCHAR(16) NULL,
    `sort` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `ext` JSON NULL,

    INDEX `idx_dict_item_code`(`dict_code`),
    UNIQUE INDEX `uk_dict_item`(`dict_code`, `value`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_dict_type` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `remark` VARCHAR(500) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',

    UNIQUE INDEX `uk_dict_type`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_file` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `original_name` VARCHAR(255) NOT NULL,
    `object_key` VARCHAR(500) NOT NULL,
    `bucket` VARCHAR(64) NOT NULL DEFAULT 'equiphare',
    `mime` VARCHAR(128) NULL,
    `size` BIGINT NOT NULL DEFAULT 0,
    `sha256` CHAR(64) NULL,
    `biz_type` VARCHAR(64) NULL,
    `biz_id` BIGINT UNSIGNED NULL,
    `uploader_id` BIGINT UNSIGNED NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_file_biz`(`biz_type`, `biz_id`),
    INDEX `idx_file_sha`(`sha256`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_message` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `receiver_type` VARCHAR(16) NOT NULL,
    `receiver_id` BIGINT UNSIGNED NOT NULL,
    `title` VARCHAR(128) NOT NULL,
    `content` VARCHAR(1000) NULL,
    `biz_type` VARCHAR(64) NULL,
    `biz_id` BIGINT UNSIGNED NULL,
    `channel` VARCHAR(32) NOT NULL DEFAULT 'INNER',
    `is_read` TINYINT NOT NULL DEFAULT 0,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_msg_receiver`(`receiver_type`, `receiver_id`, `is_read`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_number_rule` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `biz_type` VARCHAR(64) NOT NULL,
    `prefix` VARCHAR(16) NOT NULL DEFAULT '',
    `date_pattern` VARCHAR(16) NOT NULL DEFAULT 'yyyyMMdd',
    `seq_length` TINYINT NOT NULL DEFAULT 4,
    `reset_cycle` VARCHAR(16) NOT NULL DEFAULT 'DAY',
    `current_seq` INTEGER NOT NULL DEFAULT 0,
    `current_period` VARCHAR(16) NULL,
    `sample` VARCHAR(64) NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_number_biz`(`biz_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_org` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `parent_id` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    `path` VARCHAR(255) NOT NULL DEFAULT '/',
    `level` TINYINT NOT NULL DEFAULT 1,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `type` VARCHAR(32) NOT NULL DEFAULT 'COMPANY',
    `leader_user_id` BIGINT UNSIGNED NULL,
    `is_accounting_unit` TINYINT NOT NULL DEFAULT 0,
    `sort` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_org_code`(`code`),
    INDEX `idx_org_parent`(`parent_id`),
    INDEX `idx_org_path`(`path`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_permission` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `parent_id` BIGINT UNSIGNED NOT NULL DEFAULT 0,
    `code` VARCHAR(96) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `type` VARCHAR(16) NOT NULL DEFAULT 'ACTION',
    `route_path` VARCHAR(255) NULL,
    `component` VARCHAR(255) NULL,
    `icon` VARCHAR(64) NULL,
    `sort` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_perm_code`(`code`),
    INDEX `idx_perm_parent`(`parent_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_role` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `data_scope` VARCHAR(24) NOT NULL DEFAULT 'SELF',
    `is_system` TINYINT NOT NULL DEFAULT 0,
    `sort` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_role_code`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_role_field` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `role_id` BIGINT UNSIGNED NOT NULL,
    `resource` VARCHAR(64) NOT NULL,
    `field_code` VARCHAR(64) NOT NULL,
    `can_view` TINYINT NOT NULL DEFAULT 0,
    `can_edit` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_rf`(`role_id`, `resource`, `field_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_role_org` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `role_id` BIGINT UNSIGNED NOT NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,

    UNIQUE INDEX `uk_ro`(`role_id`, `org_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_role_permission` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `role_id` BIGINT UNSIGNED NOT NULL,
    `permission_id` BIGINT UNSIGNED NOT NULL,

    UNIQUE INDEX `uk_rp`(`role_id`, `permission_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_user` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(64) NOT NULL,
    `password_hash` VARCHAR(128) NULL,
    `name` VARCHAR(64) NOT NULL,
    `phone` VARCHAR(20) NULL,
    `email` VARCHAR(128) NULL,
    `avatar` VARCHAR(255) NULL,
    `wx_openid` VARCHAR(64) NULL,
    `user_type` VARCHAR(16) NOT NULL DEFAULT 'INTERNAL',
    `is_super` TINYINT NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `last_login_at` DATETIME(3) NULL,
    `login_fail_count` INTEGER NOT NULL DEFAULT 0,
    `locked_until` DATETIME(3) NULL,
    `remark` VARCHAR(500) NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_user_username`(`username`),
    UNIQUE INDEX `uk_user_openid`(`wx_openid`),
    INDEX `idx_user_phone`(`phone`),
    INDEX `idx_user_type`(`user_type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_user_org` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `is_primary` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_uo_org`(`org_id`),
    UNIQUE INDEX `uk_user_org`(`user_id`, `org_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sys_user_role` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `role_id` BIGINT UNSIGNED NOT NULL,
    `org_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_ur_role`(`role_id`),
    UNIQUE INDEX `uk_user_role_org`(`user_id`, `role_id`, `org_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wf_instance` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `bill_id` BIGINT UNSIGNED NOT NULL,
    `flow_schema_id` BIGINT UNSIGNED NOT NULL,
    `flow_code` VARCHAR(64) NOT NULL,
    `flow_version` INTEGER NOT NULL,
    `biz_type` VARCHAR(64) NOT NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'RUNNING',
    `current_nodes` JSON NULL,
    `start_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `end_at` DATETIME(3) NULL,
    `result` VARCHAR(16) NULL,

    UNIQUE INDEX `uk_inst_bill`(`bill_id`),
    INDEX `idx_inst_status`(`status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wf_operation_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `instance_id` BIGINT UNSIGNED NOT NULL,
    `bill_id` BIGINT UNSIGNED NOT NULL,
    `task_id` BIGINT UNSIGNED NULL,
    `node_key` VARCHAR(64) NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_name` VARCHAR(64) NULL,
    `action` VARCHAR(24) NOT NULL,
    `comment` VARCHAR(1000) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_wol_instance`(`instance_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `wf_task` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `instance_id` BIGINT UNSIGNED NOT NULL,
    `bill_id` BIGINT UNSIGNED NOT NULL,
    `node_key` VARCHAR(64) NOT NULL,
    `node_name` VARCHAR(128) NOT NULL,
    `node_type` VARCHAR(24) NOT NULL,
    `assignee_id` BIGINT UNSIGNED NOT NULL,
    `assignee_type` VARCHAR(16) NOT NULL DEFAULT 'INTERNAL',
    `assignee_name` VARCHAR(64) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    `action` VARCHAR(24) NULL,
    `comment` VARCHAR(1000) NULL,
    `due_at` DATETIME(3) NULL,
    `done_at` DATETIME(3) NULL,
    `seq` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_task_assignee`(`assignee_type`, `assignee_id`, `status`),
    INDEX `idx_task_bill`(`bill_id`),
    INDEX `idx_task_instance`(`instance_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

