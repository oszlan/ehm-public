-- 财务登记收款/核销时必须能选择付款客户，补 crm:customer:list 只读权限
INSERT INTO sys_role_permission (role_id, permission_id)
SELECT r.id, p.id
FROM sys_role r
JOIN sys_permission p ON p.code = 'crm:customer:list'
WHERE r.code = 'FINANCE'
  AND NOT EXISTS (
    SELECT 1 FROM sys_role_permission rp WHERE rp.role_id = r.id AND rp.permission_id = p.id
  );
