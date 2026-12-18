-- AlterTable
ALTER TABLE `ct_clause` ADD COLUMN `version` INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE `ct_price_policy` ADD COLUMN `revision_no` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `revision_of` BIGINT UNSIGNED NULL;

-- AlterTable
ALTER TABLE `eq_equipment` ADD COLUMN `main_photo_file_id` BIGINT UNSIGNED NULL;

-- AlterTable
ALTER TABLE `ex_service_request` MODIFY `customer_id` BIGINT UNSIGNED NULL;

-- AlterTable
ALTER TABLE `st_writeoff` MODIFY `reversed_at` DATETIME(3) NULL;

-- AlterTable
ALTER TABLE `sys_file` MODIFY `valid_from` DATETIME(3) NULL,
    MODIFY `valid_until` DATETIME(3) NULL;
