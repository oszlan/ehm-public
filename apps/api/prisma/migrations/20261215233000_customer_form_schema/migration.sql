-- P0：客户在移动端提交「订单提交/订单变更/维修申请」等单据时，原客户表单沿用内部表单，
-- 强制要求“订单编号、客户、合同金额、故障等级”等客户无从填写的字段，导致客户端提单必定失败。
-- 修正：为客户侧建立独立的客户表单模板，并切换各单据类型的 customer_form_schema_id。

INSERT INTO `biz_form_schema` (`code`, `name`, `version`, `schema_json`, `status`, `created_at`, `updated_at`)
VALUES
  ('FORM_CUSTOMER_ORDER_REQUEST', '客户租赁需求表单', 1,
   JSON_OBJECT(
     'code', 'FORM_CUSTOMER_ORDER_REQUEST', 'name', '客户租赁需求表单', 'version', 1, 'rules', JSON_ARRAY(),
     'fields', JSON_ARRAY(
       JSON_OBJECT('code','equipmentNeed','label','设备需求','type','INPUT','required',true),
       JSON_OBJECT('code','quantity','label','数量','type','NUMBER','required',true),
       JSON_OBJECT('code','startDate','label','期望进场日期','type','DATE','required',true),
       JSON_OBJECT('code','rentMonths','label','预计租期（月）','type','NUMBER','required',false),
       JSON_OBJECT('code','siteAddress','label','工地地址','type','INPUT','required',true),
       JSON_OBJECT('code','contactPhone','label','现场联系电话','type','PHONE','required',true),
       JSON_OBJECT('code','remark','label','需求说明','type','TEXTAREA','required',true)
     )), 'PUBLISHED', NOW(3), NOW(3)),
  ('FORM_CUSTOMER_REPAIR', '客户报修表单', 1,
   JSON_OBJECT(
     'code', 'FORM_CUSTOMER_REPAIR', 'name', '客户报修表单', 'version', 1, 'rules', JSON_ARRAY(),
     'fields', JSON_ARRAY(
       JSON_OBJECT('code','equipmentId','label','报修设备','type','SELECT','required',true),
       JSON_OBJECT('code','faultDesc','label','故障描述','type','TEXTAREA','required',true),
       JSON_OBJECT('code','faultLevel','label','故障等级','type','SELECT','required',true,
                   'options', JSON_ARRAY('一般故障','紧急故障','整机停机')),
       JSON_OBJECT('code','occurredAt','label','发生时间','type','DATETIME','required',true),
       JSON_OBJECT('code','photoIds','label','现场照片','type','UPLOAD','required',false)
     )), 'PUBLISHED', NOW(3), NOW(3)),
  ('FORM_CUSTOMER_REQUEST', '客户通用申请表单', 1,
   JSON_OBJECT(
     'code', 'FORM_CUSTOMER_REQUEST', 'name', '客户通用申请表单', 'version', 1, 'rules', JSON_ARRAY(),
     'fields', JSON_ARRAY(
       JSON_OBJECT('code','content','label','申请说明','type','TEXTAREA','required',true),
       JSON_OBJECT('code','expectAt','label','期望时间','type','DATETIME','required',false),
       JSON_OBJECT('code','remark','label','备注','type','TEXTAREA','required',false)
     )), 'PUBLISHED', NOW(3), NOW(3))
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`), `schema_json` = VALUES(`schema_json`), `status` = 'PUBLISHED';

UPDATE `biz_bill_type` t
JOIN `biz_form_schema` f ON f.`code` = 'FORM_CUSTOMER_ORDER_REQUEST'
SET t.`customer_form_schema_id` = f.`id`
WHERE t.`code` = 'ORDER_SUBMIT';

UPDATE `biz_bill_type` t
JOIN `biz_form_schema` f ON f.`code` = 'FORM_CUSTOMER_REPAIR'
SET t.`customer_form_schema_id` = f.`id`
WHERE t.`code` = 'REPAIR_REQUEST';

UPDATE `biz_bill_type` t
JOIN `biz_form_schema` f ON f.`code` = 'FORM_CUSTOMER_REQUEST'
SET t.`customer_form_schema_id` = f.`id`
WHERE t.`code` IN ('ORDER_CHANGE', 'CHECK_IN', 'CHECK_OUT', 'PARTS_APPLY', 'FUEL_APPLY', 'STAFF_APPLY', 'TRANSFER_APPLY');
