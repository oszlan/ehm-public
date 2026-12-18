-- AlterTable
ALTER TABLE `crm_customer` ADD COLUMN `customer_type` VARCHAR(32) NOT NULL DEFAULT 'MINING_OWNER',
    ADD COLUMN `employee_count` INTEGER NULL,
    ADD COLUMN `industry` VARCHAR(64) NULL,
    ADD COLUMN `legal_person` VARCHAR(64) NULL,
    ADD COLUMN `profile_json` JSON NULL,
    ADD COLUMN `reg_capital` DECIMAL(18, 2) NULL,
    ADD COLUMN `risk_level` VARCHAR(16) NOT NULL DEFAULT 'LOW',
    ADD COLUMN `risk_note` VARCHAR(500) NULL,
    ADD COLUMN `source` VARCHAR(32) NULL,
    ADD COLUMN `website` VARCHAR(128) NULL;

-- AlterTable
ALTER TABLE `ct_contract` ADD COLUMN `amendment_no` INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN `contract_type` VARCHAR(32) NOT NULL DEFAULT 'LEASE_MONTH',
    ADD COLUMN `field_values` JSON NULL,
    ADD COLUMN `locked_at` DATETIME(3) NULL,
    ADD COLUMN `parent_id` BIGINT UNSIGNED NULL,
    ADD COLUMN `version` INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE `eq_equipment` ADD COLUMN `asset_no` VARCHAR(64) NULL,
    ADD COLUMN `attributes` JSON NULL,
    ADD COLUMN `bucket_capacity` DECIMAL(12, 2) NULL,
    ADD COLUMN `color` VARCHAR(32) NULL,
    ADD COLUMN `condition_grade` VARCHAR(16) NULL,
    ADD COLUMN `dimensions` VARCHAR(64) NULL,
    ADD COLUMN `emission_standard` VARCHAR(32) NULL,
    ADD COLUMN `engine_no` VARCHAR(64) NULL,
    ADD COLUMN `equipment_type` VARCHAR(64) NULL,
    ADD COLUMN `fuel_type` VARCHAR(16) NULL,
    ADD COLUMN `insurance_company` VARCHAR(128) NULL,
    ADD COLUMN `insurance_no` VARCHAR(64) NULL,
    ADD COLUMN `load_capacity` DECIMAL(12, 2) NULL,
    ADD COLUMN `max_lift` DECIMAL(12, 2) NULL,
    ADD COLUMN `next_maintenance_hours` DECIMAL(14, 2) NULL,
    ADD COLUMN `operating_weight` DECIMAL(12, 2) NULL,
    ADD COLUMN `owner_contact` VARCHAR(64) NULL,
    ADD COLUMN `owner_name` VARCHAR(128) NULL,
    ADD COLUMN `purchase_vendor` VARCHAR(128) NULL,
    ADD COLUMN `rated_power` DECIMAL(12, 2) NULL,
    ADD COLUMN `warranty_end` DATE NULL;

-- AlterTable
ALTER TABLE `so_order_change` ADD COLUMN `amount_delta` DECIMAL(18, 2) NOT NULL DEFAULT 0.00;

-- CreateTable
CREATE TABLE `ct_contract_type` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `category` VARCHAR(24) NOT NULL DEFAULT 'LEASE',
    `description` VARCHAR(500) NULL,
    `fields_schema` JSON NULL,
    `clause_codes` JSON NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `sort` INTEGER NOT NULL DEFAULT 0,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_ct_type_code`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ct_contract_amendment` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `contract_id` BIGINT UNSIGNED NOT NULL,
    `seq` INTEGER NOT NULL DEFAULT 1,
    `title` VARCHAR(128) NOT NULL,
    `content` TEXT NULL,
    `field_values` JSON NULL,
    `amount_delta` DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    `effective_date` DATE NULL,
    `status` VARCHAR(24) NOT NULL DEFAULT 'DRAFT',
    `file_id` BIGINT UNSIGNED NULL,
    `signed_at` DATETIME(3) NULL,
    `org_id` BIGINT UNSIGNED NOT NULL,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `created_by` BIGINT UNSIGNED NULL,
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_by` BIGINT UNSIGNED NULL,

    UNIQUE INDEX `uk_ct_amend_code`(`code`),
    INDEX `idx_ct_amend_contract`(`contract_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_type` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `category` VARCHAR(32) NOT NULL,
    `icon` VARCHAR(32) NULL,
    `fields_schema` JSON NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
    `sort` INTEGER NOT NULL DEFAULT 0,
    `is_deleted` TINYINT NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_eq_type_code`(`code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `eq_status_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `equipment_id` BIGINT UNSIGNED NOT NULL,
    `from_status` VARCHAR(24) NULL,
    `to_status` VARCHAR(24) NOT NULL,
    `reason` VARCHAR(500) NULL,
    `biz_type` VARCHAR(32) NULL,
    `biz_id` BIGINT UNSIGNED NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `operator_name` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `idx_eq_status_log`(`equipment_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `crm_import_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(64) NOT NULL,
    `file_name` VARCHAR(255) NULL,
    `total_count` INTEGER NOT NULL DEFAULT 0,
    `success_count` INTEGER NOT NULL DEFAULT 0,
    `failed_count` INTEGER NOT NULL DEFAULT 0,
    `errors` JSON NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'DONE',
    `org_id` BIGINT UNSIGNED NOT NULL,
    `operator_id` BIGINT UNSIGNED NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `uk_crm_import_code`(`code`),
    INDEX `idx_crm_import_time`(`created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

