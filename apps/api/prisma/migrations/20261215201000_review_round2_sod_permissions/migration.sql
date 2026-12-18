-- 生产评审 P1-3：财务职责分离（SoD）权限回收
-- 适用对象：OPS_DIRECTOR（运营总监）、GM（总经理）
-- 说明：种子脚本已同步收紧授权；本迁移用于修正已上线/已初始化环境的存量授权。
-- 如需「一人多岗」例外，必须由客户书面确认后在后台单独授予并纳入权限审阅记录。

-- 运营总监：收回资金收付、核销、复核、开票红冲与系统级权限
DELETE rp
FROM `sys_role_permission` rp
JOIN `sys_role` r ON r.`id` = rp.`role_id`
JOIN `sys_permission` p ON p.`id` = rp.`permission_id`
WHERE r.`code` = 'OPS_DIRECTOR'
  AND p.`code` IN (
    'finance:reconcile', 'finance:writeoff',
    'finance:receipt:create', 'finance:receipt:confirm',
    'finance:deposit:create', 'finance:deposit:refund', 'finance:deposit:offset',
    'finance:invoice:create', 'finance:invoice:issue', 'finance:invoice:red',
    'finance:mapping:manage', 'finance:sync:manage',
    'settlement:adjust', 'settlement:confirm'
  );

-- 总经理：在运营总监基础上再收回结算编制权限（只审批，不制单）
DELETE rp
FROM `sys_role_permission` rp
JOIN `sys_role` r ON r.`id` = rp.`role_id`
JOIN `sys_permission` p ON p.`id` = rp.`permission_id`
WHERE r.`code` = 'GM'
  AND p.`code` IN (
    'finance:reconcile', 'finance:writeoff',
    'finance:receipt:create', 'finance:receipt:confirm',
    'finance:deposit:create', 'finance:deposit:refund', 'finance:deposit:offset',
    'finance:invoice:create', 'finance:invoice:issue', 'finance:invoice:red',
    'finance:mapping:manage', 'finance:sync:manage',
    'settlement:adjust', 'settlement:confirm', 'settlement:create'
  );
