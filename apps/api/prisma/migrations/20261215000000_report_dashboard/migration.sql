-- 经营报表可配置：个人/组织看板 + 自定义图表
CREATE TABLE `rpt_dashboard` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `owner_user_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NULL,
    `visibility` VARCHAR(16) NOT NULL DEFAULT 'PRIVATE',
    `is_default` TINYINT NOT NULL DEFAULT 0,
    `layout` JSON NOT NULL,
    `created_by` BIGINT UNSIGNED NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `is_deleted` TINYINT NOT NULL DEFAULT 0,

    INDEX `idx_rpt_dash_owner`(`owner_user_id`, `is_deleted`),
    INDEX `idx_rpt_dash_org`(`org_id`, `visibility`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `rpt_chart` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `name` VARCHAR(100) NOT NULL,
    `description` VARCHAR(500) NULL,
    `dataset` VARCHAR(32) NOT NULL,
    `chart_type` VARCHAR(16) NOT NULL,
    `dimension` VARCHAR(48) NOT NULL,
    `measure` VARCHAR(48) NOT NULL,
    `filters` JSON NULL,
    `top_n` INTEGER NOT NULL DEFAULT 10,
    `owner_user_id` BIGINT UNSIGNED NULL,
    `org_id` BIGINT UNSIGNED NULL,
    `visibility` VARCHAR(16) NOT NULL DEFAULT 'PRIVATE',
    `created_by` BIGINT UNSIGNED NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `is_deleted` TINYINT NOT NULL DEFAULT 0,

    INDEX `idx_rpt_chart_owner`(`owner_user_id`, `is_deleted`),
    INDEX `idx_rpt_chart_dim`(`dataset`, `dimension`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
