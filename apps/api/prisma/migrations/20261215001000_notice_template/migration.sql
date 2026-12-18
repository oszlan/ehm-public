-- 通知模板：补齐历史库已存在但 schema 遗漏的模型，保证全新环境可部署
CREATE TABLE IF NOT EXISTS `sys_notice_template` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `code` VARCHAR(64) NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `channel` VARCHAR(24) NOT NULL DEFAULT 'INBOX',
  `title_tpl` VARCHAR(255) NULL,
  `content_tpl` TEXT NULL,
  `biz_type` VARCHAR(64) NULL,
  `status` VARCHAR(16) NOT NULL DEFAULT 'ENABLED',
  `remark` VARCHAR(500) NULL,
  `is_deleted` TINYINT NOT NULL DEFAULT 0,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_by` BIGINT UNSIGNED NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_notice_code` (`code`),
  KEY `idx_notice_biz` (`biz_type`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
