-- 流程引擎补充结构（D-018 / D-019）
-- 1) 子流程：实例记录父实例与父待办，子流程结束后据此唤醒父流程
ALTER TABLE wf_instance
  ADD COLUMN parent_instance_id BIGINT UNSIGNED DEFAULT NULL COMMENT '父流程实例（子流程场景）',
  ADD COLUMN parent_task_id BIGINT UNSIGNED DEFAULT NULL COMMENT '父流程等待中的子流程任务',
  ADD INDEX idx_inst_parent (parent_instance_id);

-- 2) 并行汇聚计数：显式落表，避免依赖 JSON 字段导致的并发丢失
CREATE TABLE wf_join_counter (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  instance_id BIGINT UNSIGNED NOT NULL,
  join_key VARCHAR(64) NOT NULL,
  expected INT NOT NULL DEFAULT 0,
  arrived INT NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uk_join (instance_id, join_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='并行汇聚计数';
