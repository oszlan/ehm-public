/* eslint-disable no-console */
import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { calculateSettlement } from '@equiphare/shared';
import { initialPassword } from '../src/common/auth/password';

const prisma = new PrismaClient();
const PASSWORD = initialPassword();
/** 统一按 UTC 零点构造：MySQL DATE 列不会因 +08 时区提前一天；DATETIME 列显示为当日 08:00。 */
const D = (s: string) => new Date(`${s}T00:00:00.000Z`);

async function main() {
  console.log('seed: start');
  const hash = await bcrypt.hash(PASSWORD, 10);

  // ---------- 组织（最多五层，项目部可选独立核算） ----------
  const group = await upsertOrg({ code: 'GROUP', name: '示例集团客户（演示数据）', parentId: 0n, path: '/', level: 1, type: 'GROUP', accounting: 1 });
  const yunnan = await upsertOrg({ code: 'YN', name: '示例区域公司', parentId: group.id, path: `/${group.id}/`, level: 2, type: 'COMPANY', accounting: 1 });
  const km = await upsertOrg({ code: 'KM', name: '示例项目部（一）', parentId: yunnan.id, path: `/${group.id}/${yunnan.id}/`, level: 3, type: 'PROJECT', accounting: 1 });
  const qj = await upsertOrg({ code: 'QJ', name: '示例项目部（二）', parentId: yunnan.id, path: `/${group.id}/${yunnan.id}/`, level: 3, type: 'PROJECT', accounting: 0 });
  const km1 = await upsertOrg({ code: 'KM-1', name: '示例一班', parentId: km.id, path: `/${group.id}/${yunnan.id}/${km.id}/`, level: 4, type: 'TEAM', accounting: 0 });

  // ---------- 权限点 ----------
  const perms: Array<{ code: string; name: string; parent?: string; type?: string; route?: string }> = [
    { code: 'dashboard', name: '工作台', type: 'MENU', route: '/dashboard' },
    { code: 'crm', name: '客户管理', type: 'MENU', route: '/crm' },
    { code: 'crm:lead:list', name: '线索列表', parent: 'crm' },
    { code: 'crm:lead:create', name: '客户报备', parent: 'crm' },
    { code: 'crm:lead:update', name: '修改线索', parent: 'crm' },
    { code: 'crm:customer:list', name: '客户档案查看', parent: 'crm' },
    { code: 'crm:customer:create', name: '客户直接建档', parent: 'crm' },
    { code: 'crm:customer:import', name: '客户批量导入', parent: 'crm' },
    { code: 'crm:customer:update', name: '客户档案修改', parent: 'crm' },
    { code: 'crm:customer:assign', name: '客户分配', parent: 'crm' },
    { code: 'crm:contact:manage', name: '联系人管理', parent: 'crm' },
    { code: 'crm:follow:create', name: '跟进记录', parent: 'crm' },
    { code: 'base', name: '基础资料', type: 'MENU', route: '/base' },
    { code: 'base:supplier:list', name: '供应商查看', parent: 'base' },
    { code: 'base:supplier:create', name: '供应商新增', parent: 'base' },
    { code: 'base:supplier:update', name: '供应商修改', parent: 'base' },
    { code: 'base:site:list', name: '矿区查看', parent: 'base' },
    { code: 'base:site:create', name: '矿区新增', parent: 'base' },
    { code: 'base:site:update', name: '矿区修改', parent: 'base' },
    { code: 'equipment', name: '设备管理', type: 'MENU', route: '/equipment' },
    { code: 'equipment:list', name: '设备查看', parent: 'equipment' },
    { code: 'equipment:create', name: '设备新增', parent: 'equipment' },
    { code: 'equipment:update', name: '设备修改', parent: 'equipment' },
    { code: 'equipment:status', name: '设备状态变更', parent: 'equipment' },
    { code: 'equipment:cert:list', name: '证照查看', parent: 'equipment' },
    { code: 'equipment:cert:manage', name: '证照维护', parent: 'equipment' },
    { code: 'equipment:maintenance:list', name: '保养查看', parent: 'equipment' },
    { code: 'equipment:maintenance:manage', name: '保养维护', parent: 'equipment' },
    { code: 'equipment:operator:list', name: '操作手查看', parent: 'equipment' },
    { code: 'equipment:operator:manage', name: '操作手维护', parent: 'equipment' },
    { code: 'equipment:dispatch:list', name: '运输查看', parent: 'equipment' },
    { code: 'equipment:dispatch:create', name: '运输派单', parent: 'equipment' },
    { code: 'equipment:dispatch:update', name: '运输状态', parent: 'equipment' },
    { code: 'equipment:idle:list', name: '空档查看', parent: 'equipment' },
    { code: 'equipment:idle:record', name: '空档登记', parent: 'equipment' },
    { code: 'equipment:repair:list', name: '维修查看', parent: 'equipment' },
    { code: 'equipment:reading:upload', name: '读数上报', parent: 'equipment' },
    { code: 'equipment:datasource:manage', name: '数据源配置', parent: 'equipment' },
    { code: 'equipment:type:manage', name: '设备类型字典维护', parent: 'equipment' },
    { code: 'contract', name: '合同管理', type: 'MENU', route: '/contract' },
    { code: 'contract:clause:list', name: '条款查看', parent: 'contract' },
    { code: 'contract:clause:manage', name: '条款维护', parent: 'contract' },
    { code: 'contract:template:list', name: '模板查看', parent: 'contract' },
    { code: 'contract:template:manage', name: '模板维护', parent: 'contract' },
    { code: 'contract:price:list', name: '价格政策查看', parent: 'contract' },
    { code: 'contract:price:manage', name: '价格政策维护', parent: 'contract' },
    { code: 'contract:list', name: '合同查看', parent: 'contract' },
    { code: 'contract:create', name: '合同创建', parent: 'contract' },
    { code: 'contract:update', name: '草稿合同修改', parent: 'contract' },
    { code: 'contract:sign', name: '合同签署', parent: 'contract' },
    { code: 'contract:terminate', name: '合同终止', parent: 'contract' },
    { code: 'contract:type:manage', name: '合同类型维护', parent: 'contract' },
    { code: 'contract:amend:create', name: '补充协议创建', parent: 'contract' },
    { code: 'contract:upstream:list', name: '上游合同查看', parent: 'contract' },
    { code: 'contract:upstream:manage', name: '上游合同维护', parent: 'contract' },
    { code: 'contract:payable:list', name: '应付查看', parent: 'contract' },
    { code: 'order', name: '订单管理', type: 'MENU', route: '/orders' },
    { code: 'order:list', name: '订单查看', parent: 'order' },
    { code: 'order:create', name: '订单创建', parent: 'order' },
    { code: 'order:update', name: '订单修改', parent: 'order' },
    { code: 'order:submit', name: '订单提交', parent: 'order' },
    { code: 'order:sign', name: '订单签约', parent: 'order' },
    { code: 'order:cancel', name: '订单取消', parent: 'order' },
    { code: 'order:change', name: '订单变更', parent: 'order' },
    { code: 'order:acceptance', name: '进退场验收', parent: 'order' },
    { code: 'order:export', name: '订单导出', parent: 'order' },
    { code: 'order:close', name: '订单关闭', parent: 'order' },
    { code: 'execution', name: '履约执行', type: 'MENU', route: '/execution' },
    { code: 'worklog:list', name: '工时查看', parent: 'execution' },
    { code: 'worklog:create', name: '报工', parent: 'execution' },
    { code: 'worklog:confirm', name: '工时确认', parent: 'execution' },
    { code: 'worklog:dispute', name: '工时争议', parent: 'execution' },
    { code: 'worklog:resolve', name: '争议处理', parent: 'execution' },
    { code: 'service:list', name: '服务请求查看', parent: 'execution' },
    { code: 'service:create', name: '服务请求提交', parent: 'execution' },
    { code: 'service:handle', name: '服务请求处理', parent: 'execution' },
    { code: 'settlement', name: '结算管理', type: 'MENU', route: '/settlements' },
    { code: 'settlement:list', name: '结算查看', parent: 'settlement' },
    { code: 'settlement:preview', name: '结算预演算', parent: 'settlement' },
    { code: 'settlement:create', name: '结算生成', parent: 'settlement' },
    { code: 'settlement:adjust', name: '结算调整', parent: 'settlement' },
    { code: 'settlement:confirm', name: '结算复核', parent: 'settlement' },
    { code: 'finance', name: '财务', type: 'MENU', route: '/finance' },
    { code: 'finance:receivable:list', name: '应收查看', parent: 'finance' },
    { code: 'finance:receipt:list', name: '收款查看', parent: 'finance' },
    { code: 'finance:receipt:create', name: '收款登记', parent: 'finance' },
    { code: 'finance:receipt:confirm', name: '收款复核', parent: 'finance' },
    { code: 'finance:writeoff', name: '核销', parent: 'finance' },
    { code: 'finance:deposit:list', name: '押金查看', parent: 'finance' },
    { code: 'finance:deposit:create', name: '押金登记', parent: 'finance' },
    { code: 'finance:deposit:refund', name: '押金退款', parent: 'finance' },
    { code: 'finance:deposit:offset', name: '押金抵扣', parent: 'finance' },
    { code: 'finance:invoice:list', name: '发票查看', parent: 'finance' },
    { code: 'finance:invoice:create', name: '开票申请', parent: 'finance' },
    { code: 'finance:invoice:issue', name: '发票开具回填', parent: 'finance' },
    { code: 'finance:invoice:red', name: '发票红冲', parent: 'finance' },
    { code: 'finance:mapping:list', name: '科目映射查看', parent: 'finance' },
    { code: 'finance:mapping:manage', name: '科目映射维护', parent: 'finance' },
    { code: 'finance:sync:list', name: '同步日志查看', parent: 'finance' },
    { code: 'finance:sync:manage', name: '同步管理', parent: 'finance' },
    { code: 'finance:reconcile', name: '财务对账', parent: 'finance' },
    { code: 'finance:upstream:report', name: '上游成本报表', parent: 'finance' },
    { code: 'report', name: '报表', type: 'MENU', route: '/reports' },
    { code: 'report:dashboard', name: '工作台查看', parent: 'report' },
    { code: 'report:rental', name: '出租率', parent: 'report' },
    { code: 'report:profit', name: '单机毛利', parent: 'report' },
    { code: 'report:idle', name: '空档统计', parent: 'report' },
    { code: 'report:sales', name: '业绩报表', parent: 'report' },
    { code: 'report:order', name: '订单趋势', parent: 'report' },
    { code: 'report:downtime', name: '停机统计', parent: 'report' },
    { code: 'report:customer', name: '客户经营分析', parent: 'report' },
    { code: 'report:equipment', name: '设备经营分析', parent: 'report' },
    { code: 'report:finance', name: '财务经营分析', parent: 'report' },
    { code: 'report:ops', name: '运营效率分析', parent: 'report' },
    { code: 'report:chart:manage', name: '自定义图表', parent: 'report' },
    { code: 'report:dashboard:manage', name: '看板共享管理', parent: 'report' },
    { code: 'engine', name: '流程引擎', type: 'MENU', route: '/engine' },
    { code: 'engine:type:list', name: '单据类型查看', parent: 'engine' },
    { code: 'engine:type:create', name: '单据类型新增', parent: 'engine' },
    { code: 'engine:type:update', name: '单据类型修改', parent: 'engine' },
    { code: 'engine:type:publish', name: '单据类型发布', parent: 'engine' },
    { code: 'engine:flow:list', name: '流程模板查看', parent: 'engine' },
    { code: 'engine:flow:create', name: '流程模板新增', parent: 'engine' },
    { code: 'engine:flow:update', name: '流程模板修改', parent: 'engine' },
    { code: 'engine:flow:publish', name: '流程模板发布', parent: 'engine' },
    { code: 'engine:form:list', name: '表单模板查看', parent: 'engine' },
    { code: 'engine:form:create', name: '表单模板新增', parent: 'engine' },
    { code: 'engine:form:update', name: '表单模板修改', parent: 'engine' },
    { code: 'engine:form:publish', name: '表单模板发布', parent: 'engine' },
    { code: 'bill:list', name: '单据查看', parent: 'engine' },
    { code: 'bill:create', name: '单据发起', parent: 'engine' },
    { code: 'bill:submit', name: '单据提交', parent: 'engine' },
    { code: 'bill:handle', name: '待办处理', parent: 'engine' },
    { code: 'bill:accept', name: '单据受理', parent: 'engine' },
    { code: 'bill:withdraw', name: '单据撤回', parent: 'engine' },
    { code: 'system', name: '系统管理', type: 'MENU', route: '/system' },
    { code: 'system:org:list', name: '组织查看', parent: 'system' },
    { code: 'system:org:create', name: '组织新增', parent: 'system' },
    { code: 'system:org:update', name: '组织修改', parent: 'system' },
    { code: 'system:org:delete', name: '组织删除', parent: 'system' },
    { code: 'system:user:list', name: '用户查看', parent: 'system' },
    { code: 'system:user:create', name: '用户新增', parent: 'system' },
    { code: 'system:user:update', name: '用户修改', parent: 'system' },
    { code: 'system:user:reset', name: '重置密码', parent: 'system' },
    { code: 'system:user:delete', name: '用户删除', parent: 'system' },
    { code: 'system:account:list', name: '客户账号查看', parent: 'system' },
    { code: 'system:account:create', name: '客户账号新增', parent: 'system' },
    { code: 'system:account:update', name: '客户账号修改', parent: 'system' },
    { code: 'system:account:delete', name: '客户账号删除', parent: 'system' },
    { code: 'system:role:list', name: '角色查看', parent: 'system' },
    { code: 'system:role:create', name: '角色新增', parent: 'system' },
    { code: 'system:role:update', name: '角色修改', parent: 'system' },
    { code: 'system:role:delete', name: '角色删除', parent: 'system' },
    { code: 'system:role:grant', name: '角色授权', parent: 'system' },
    { code: 'system:perm:list', name: '权限点查看', parent: 'system' },
    { code: 'system:dict:update', name: '字典维护', parent: 'system' },
    { code: 'system:config:list', name: '参数查看', parent: 'system' },
    { code: 'system:config:update', name: '参数修改', parent: 'system' },
    { code: 'system:audit:list', name: '审计日志', parent: 'system' },
    { code: 'system:number:list', name: '编号规则', parent: 'system' },
    { code: 'system:number:update', name: '编号规则维护', parent: 'system' },
    { code: 'system:role:member', name: '角色成员管理', parent: 'system' },
  ];
  const permIds = new Map<string, bigint>();
  for (const p of perms) {
    const parentId = p.parent ? permIds.get(p.parent) ?? 0n : 0n;
    const row = await prisma.sys_permission.upsert({
      where: { code: p.code },
      update: { name: p.name, parent_id: parentId, type: p.type ?? 'ACTION', route_path: p.route },
      create: { code: p.code, name: p.name, parent_id: parentId, type: p.type ?? 'ACTION', route_path: p.route, sort: permIds.size },
    });
    permIds.set(p.code, row.id);
  }
  const allPermIds = [...permIds.values()];

  // ---------- 角色 ----------
  const roleSuper = await upsertRole('SUPER_ADMIN', '超级管理员', 'ALL', 1);
  const roleAdmin = await upsertRole('ADMIN', '系统管理员', 'ALL', 1);
  const roleFinance = await upsertRole('FINANCE', '财务', 'ALL', 0);
  const roleSales = await upsertRole('SALES', '业务员', 'SELF', 0);
  const rolePm = await upsertRole('PROJECT_MANAGER', '项目经理', 'ORG_AND_CHILD', 0);
  const roleOps = await upsertRole('OPS_DIRECTOR', '运营总监', 'ORG_AND_CHILD', 0);
  const roleGm = await upsertRole('GM', '总经理', 'ALL', 0);
  const roleCustomer = await upsertRole('CUSTOMER_ADMIN', '客户管理员', 'SELF', 1, 'EXTERNAL');
  const roleContact = await upsertRole('CUSTOMER_CONTACT', '客户联系人', 'SELF', 0, 'EXTERNAL');

  const grant = async (roleId: bigint, codes: string[] | 'ALL') => {
    await prisma.sys_role_permission.deleteMany({ where: { role_id: roleId } });
    const ids = codes === 'ALL' ? allPermIds : codes.map((c) => permIds.get(c)).filter((v): v is bigint => !!v);
    await prisma.sys_role_permission.createMany({ data: ids.map((permission_id) => ({ role_id: roleId, permission_id })) });
  };
  await grant(roleSuper.id, 'ALL');
  await grant(roleAdmin.id, 'ALL');
  await grant(roleFinance.id, perms.filter((p) => p.code.startsWith('finance') || p.code.startsWith('settlement') || ['bill:list', 'bill:handle', 'order:list', 'crm:customer:list', 'report:dashboard', 'report:profit', 'report:order', 'report:finance', 'report:chart:manage', 'report:dashboard:manage', 'contract:payable:list', 'contract:upstream:list', 'dashboard'].includes(p.code)).map((p) => p.code));
  await grant(rolePm.id, perms.filter((p) => ['dashboard', 'crm', 'crm:lead:list', 'crm:customer:list', 'crm:customer:update', 'crm:follow:create', 'equipment', 'equipment:list', 'equipment:status', 'equipment:cert:list', 'equipment:maintenance:list', 'equipment:repair:list', 'equipment:dispatch:list', 'equipment:idle:list', 'order', 'order:list', 'order:create', 'order:update', 'order:submit', 'order:sign', 'order:acceptance', 'order:change', 'order:export', 'execution', 'worklog:list', 'worklog:confirm', 'worklog:resolve', 'service:list', 'service:handle', 'settlement:list', 'settlement:preview', 'bill:list', 'bill:handle', 'bill:create', 'report:dashboard', 'report:rental', 'report:downtime', 'report:idle', 'report:order', 'report:customer', 'report:equipment', 'report:ops', 'report:chart:manage', 'report:dashboard:manage'].includes(p.code)).map((p) => p.code));
  // 职责分离（评审 P1-3）：按「业务经办 / 结算编制 / 结算复核 / 资金收付 / 系统管理」分权。
  // 运营总监只保留经营与业务类权限，资金收付、核销、复核、开票红冲一律收回；
  // 总经理作为最终审批人，同样不持有任何资金经办与结算编制权限。
  const isSystemPerm = (code: string) => code === 'system' || code.startsWith('system:');
  const OPS_DENY = [
    'finance:reconcile', 'finance:writeoff', 'finance:receipt:create', 'finance:receipt:confirm',
    'finance:deposit:create', 'finance:deposit:refund', 'finance:deposit:offset',
    'finance:invoice:create', 'finance:invoice:issue', 'finance:invoice:red',
    'finance:mapping:manage', 'finance:sync:manage',
    'settlement:adjust', 'settlement:confirm',
  ];
  // 总经理是最终审批人，不承担流程/表单/单据类型的建模与发布职责，相关设计与发布权限一并收回。
  const ENGINE_DESIGN = [
    'engine:flow:create', 'engine:flow:update', 'engine:flow:publish',
    'engine:form:create', 'engine:form:update', 'engine:form:publish',
    'engine:type:create', 'engine:type:update', 'engine:type:publish',
  ];
  const GM_DENY = [...OPS_DENY, 'settlement:create', ...ENGINE_DESIGN];
  await grant(roleOps.id, perms.filter((p) => !isSystemPerm(p.code) && !OPS_DENY.includes(p.code)).map((p) => p.code));
  await grant(roleGm.id, perms.filter((p) => !isSystemPerm(p.code) && !GM_DENY.includes(p.code)).map((p) => p.code));
  await grant(roleSales.id, perms.filter((p) => ['dashboard', 'crm', 'crm:lead:list', 'crm:lead:create', 'crm:lead:update', 'crm:customer:list', 'crm:customer:update', 'crm:contact:manage', 'crm:follow:create', 'equipment:list', 'equipment:cert:list', 'equipment:operator:list', 'order', 'order:list', 'order:create', 'order:update', 'order:submit', 'order:sign', 'order:change', 'order:acceptance', 'execution', 'worklog:list', 'worklog:create', 'worklog:confirm', 'worklog:dispute', 'service:list', 'service:create', 'settlement:list', 'settlement:preview', 'bill:list', 'bill:create', 'bill:handle', 'bill:withdraw', 'report:dashboard', 'report:sales', 'engine:type:list', 'contract:list'].includes(p.code)).map((p) => p.code));
  // 外部角色权限基线（P1-6：客户能力走角色授权表，不再在代码中硬编码兜底）。
  // 客户管理员：可发起订单需求与服务申请、撤回、处理与己方相关的待办，查看订单/合同/应收/收款/结算。
  const customerAdminPerms = [
    'dashboard', 'report:dashboard', 'equipment:list', 'order:list', 'order:create', 'service:list', 'service:create',
    'worklog:list', 'worklog:confirm', 'worklog:dispute',
    'settlement:list', 'bill:list', 'bill:create', 'bill:handle', 'bill:withdraw',
    'contract:list', 'contract:sign', 'finance:receivable:list', 'finance:receipt:list', 'finance:invoice:list',
  ];
  // 客户联系人：只读己方业务单据与账务，可提交服务申请、确认工时、处理相关待办，不可发起新订单需求。
  const customerContactPerms = [
    'dashboard', 'report:dashboard', 'equipment:list', 'order:list', 'service:list', 'service:create',
    'worklog:list', 'worklog:confirm', 'worklog:dispute',
    'settlement:list', 'bill:list', 'bill:handle',
    'contract:list', 'finance:receivable:list', 'finance:receipt:list', 'finance:invoice:list',
  ];
  await grant(roleCustomer.id, customerAdminPerms);
  await grant(roleContact.id, customerContactPerms);

  // 字段级授权：成本与上游价格只给财务、管理员、总经理
  const fieldGrants: Array<[string, string, string[]]> = [
    ['equipment', 'lease_in_price', ['FINANCE', 'ADMIN', 'GM']],
    ['equipment', 'lease_in_unit', ['FINANCE', 'ADMIN', 'GM']],
    ['equipment', 'supplier_id', ['FINANCE', 'ADMIN', 'GM']],
    ['equipment', 'upstream_contract_id', ['FINANCE', 'ADMIN', 'GM']],
    ['equipment', 'purchase_price', ['FINANCE', 'ADMIN', 'GM']],
    ['payable', 'amount', ['FINANCE', 'ADMIN', 'GM']],
    ['upstream_contract', 'unit_price', ['FINANCE', 'ADMIN', 'GM']],
    ['upstream_contract', 'total_amount', ['FINANCE', 'ADMIN', 'GM']],
    ['supplier', 'contact_phone', ['FINANCE', 'ADMIN', 'GM']],
    ['order', 'cost_amount', ['FINANCE', 'ADMIN', 'GM']],
  ];
  for (const [resource, field, roles] of fieldGrants) {
    for (const code of roles) {
      const role = await prisma.sys_role.findUniqueOrThrow({ where: { code } });
      await prisma.sys_role_field.upsert({
        where: { id: (await prisma.sys_role_field.findFirst({ where: { role_id: role.id, resource, field_code: field } }))?.id ?? 0n },
        update: { can_view: 1, can_edit: 1 },
        create: { role_id: role.id, resource, field_code: field, can_view: 1, can_edit: 1 },
      }).catch(async () => {
        await prisma.sys_role_field.create({ data: { role_id: role.id, resource, field_code: field, can_view: 1, can_edit: 1 } });
      });
    }
  }

  // ---------- 用户 ----------
  const admin = await upsertUser({ username: 'admin', name: '系统管理员', orgId: group.id, roleId: roleSuper.id, isSuper: 1, hash, userType: 'INTERNAL' });
  const finance = await upsertUser({ username: 'finance01', name: '赵财务', orgId: group.id, roleId: roleFinance.id, hash });
  const sales1 = await upsertUser({ username: 'sales01', name: '王强', orgId: km.id, roleId: roleSales.id, hash, userType: 'STAFF' });
  const sales2 = await upsertUser({ username: 'sales02', name: '李梅', orgId: qj.id, roleId: roleSales.id, hash, userType: 'STAFF' });
  const pm = await upsertUser({ username: 'pm01', name: '陈项目经理', orgId: km.id, roleId: rolePm.id, hash });
  const ops = await upsertUser({ username: 'ops01', name: '刘运营', orgId: yunnan.id, roleId: roleOps.id, hash });
  const gm = await upsertUser({ username: 'gm01', name: '张总', orgId: group.id, roleId: roleGm.id, hash });
  for (const [org, uid] of [[km.id, pm.id], [yunnan.id, ops.id], [group.id, gm.id]] as Array<[bigint, bigint]>) {
    await prisma.sys_org.update({ where: { id: org }, data: { leader_user_id: uid } }).catch(() => undefined);
  }

  // ---------- 字典 ----------
  const dicts: Array<[string, string, Array<[string, string]>]> = [
    ['equipment_status', '设备状态', [['IDLE', '闲置'], ['RENTED', '在租'], ['IN_TRANSIT', '运输中'], ['REPAIRING', '维修中'], ['MAINTENANCE', '保养中'], ['OFFLINE', '离线'], ['SCRAPPED', '报废']]],
    ['order_status', '订单状态', [['DRAFT', '草稿'], ['SUBMITTED', '已提交'], ['APPROVING', '审批中'], ['APPROVED', '已批准'], ['SIGNED', '已签约'], ['RENTING', '在租'], ['RETURNING', '退场中'], ['SETTLING', '结算中'], ['CLOSED', '已关闭'], ['REJECTED', '已驳回'], ['CANCELLED', '已取消']]],
    ['bill_state', '单据状态', [['DRAFT', '草稿'], ['SUBMITTED', '已提交'], ['APPROVING', '审批中'], ['APPROVED', '已通过'], ['EXECUTING', '执行中'], ['COMPLETED', '已完成'], ['REJECTED', '已驳回'], ['WITHDRAWN', '已撤回'], ['CLOSED', '已终止']]],
    ['rent_type', '租赁类型', [['MONTH', '月租'], ['DAY', '日租'], ['HOUR', '计时'], ['SHIFT', '台班']]],
    ['service_type', '服务类型', [['REPAIR', '维修'], ['MAINTENANCE', '保养'], ['PARTS', '备品备件'], ['FUEL', '油料'], ['OPERATOR', '操作手'], ['TRANSPORT', '运输'], ['RETURN', '退租']]],
    ['cert_type', '证照类型', [['PLATE', '行驶证'], ['INSPECT', '年检'], ['INSURANCE', '保险'], ['SPECIAL', '特种设备检验'], ['OPERATOR', '操作证']]],
    ['addon_type', '附加服务', [['OPERATOR', '操作手'], ['FUEL', '油料'], ['PARTS', '备件'], ['TRANSPORT', '运输'], ['MAINTENANCE', '保养']]],
    ['cost_bearer', '费用承担', [['COMPANY', '我方承担'], ['CUSTOMER', '客户承担'], ['SUPPLIER', '上游承担'], ['SHARED', '分摊']]],
    ['deposit_status', '押金状态', [['PENDING', '待收'], ['RECEIVED', '已收'], ['REFUNDING', '退款中'], ['REFUNDED', '已退'], ['OFFSET', '已抵扣']]],
    ['settle_status', '结算状态', [['DRAFT', '草稿'], ['ADJUST_APPROVING', '调整审批中'], ['CONFIRMED', '已确认'], ['VOID', '已作废']]],
    ['worklog_status', '工时状态', [['SUBMITTED', '待确认'], ['CONFIRMED', '已确认'], ['DISPUTED', '争议中'], ['REJECTED', '已驳回']]],
    ['repair_status', '维修状态', [['REPORTED', '已报修'], ['JUDGING', '判定中'], ['REPAIRING', '维修中'], ['DONE', '已完成'], ['CLOSED', '已关闭']]],
    ['customer_type', '客户类型', [['MINING_OWNER', '矿山业主'], ['MINING_CONTRACTOR', '矿山承包方'], ['OTHER', '其他企业']]],
    ['customer_source', '客户来源', [['DIRECT', '直接建档'], ['IMPORT', '批量导入'], ['LEAD', '业务报备']]],
    ['risk_level', '风险等级', [['LOW', '低风险'], ['MEDIUM', '中风险'], ['HIGH', '高风险']]],
    ['equipment_category', '设备大类', [['EXCAVATOR', '挖掘机'], ['TRUCK', '重型卡车'], ['CRANE', '吊车'], ['LOADER', '装载机'], ['BULLDOZER', '推土机'], ['DRILL', '钻机'], ['OTHER', '其他']]],
    ['contract_type', '合同类型', [['LEASE_MONTH', '月租合同'], ['LEASE_DAY', '日租/临租合同'], ['LEASE_HOUR', '计时合同'], ['LEASE_SHIFT', '台班合同'], ['SERVICE', '服务合同'], ['TRANSPORT', '运输合同'], ['UPSTREAM', '上游转租合同']]],
    ['contract_status', '合同状态', [['DRAFT', '草稿'], ['SIGNED', '已签署'], ['PERFORMING', '履约中'], ['EXPIRED', '已到期'], ['TERMINATED', '已终止']]],
  ];
  for (const [code, name, items] of dicts) {
    await prisma.sys_dict_type.upsert({ where: { code }, update: { name }, create: { code, name } });
    for (const [value, label] of items) {
      const exists = await prisma.sys_dict_item.findFirst({ where: { dict_code: code, value } });
      if (exists) await prisma.sys_dict_item.update({ where: { id: exists.id }, data: { label } });
      else await prisma.sys_dict_item.create({ data: { dict_code: code, value, label } });
    }
  }

  // ---------- 设备类型字典（特色字段） ----------
  // 字段文案统一由后端 Schema 下发（label / unit），前端不再维护字段词表。
  // 这里只是种子默认值；运营在后台"字段结构"里可逐字段改写，改完立即生效。
  const eqTypes: Array<[string, string, string, string, Array<Record<string, unknown>>]> = [
    ['EXCAVATOR', '挖掘机', 'EXCAVATOR', 'excavator', [
      { code: 'bucketCapacity', label: '铲斗容量(m³)', type: 'number', required: true, unit: 'm³' },
      { code: 'operatingWeight', label: '整机重量(t)', type: 'number', required: true, unit: 't' },
      { code: 'ratedPower', label: '额定功率(kW)', type: 'number', required: false, unit: 'kW' },
      { code: 'trackType', label: '行走方式', type: 'select', options: ['履带', '轮式'], required: true },
      { code: 'breakerReady', label: '是否带破碎锤', type: 'boolean', required: false },
    ]],
    ['TRUCK', '重型卡车', 'TRUCK', 'truck', [
      { code: 'loadCapacity', label: '额定载重(t)', type: 'number', required: true, unit: 't' },
      { code: 'boxVolume', label: '货箱容积(m³)', type: 'number', required: true, unit: 'm³' },
      { code: 'driveForm', label: '驱动形式', type: 'select', options: ['4×2', '6×4', '8×4'], required: true },
      { code: 'emissionStandard', label: '排放标准', type: 'select', options: ['国四', '国五', '国六'], required: true },
    ]],
    ['CRANE', '吊车', 'CRANE', 'crane', [
      { code: 'maxLift', label: '最大起重量(t)', type: 'number', required: true, unit: 't' },
      { code: 'boomLength', label: '主臂长度(m)', type: 'number', required: true, unit: 'm' },
      { code: 'chassisType', label: '底盘类型', type: 'select', options: ['汽车吊', '履带吊', '全地面'], required: true },
      { code: 'jibLength', label: '副臂长度(m)', type: 'number', required: false, unit: 'm' },
    ]],
    ['LOADER', '装载机', 'LOADER', 'loader', [
      { code: 'bucketCapacity', label: '铲斗容量(m³)', type: 'number', required: true, unit: 'm³' },
      { code: 'ratedLoad', label: '额定载重(t)', type: 'number', required: true, unit: 't' },
      { code: 'ratedPower', label: '额定功率(kW)', type: 'number', required: false, unit: 'kW' },
    ]],
    ['BULLDOZER', '推土机', 'BULLDOZER', 'bulldozer', [
      { code: 'bladeCapacity', label: '铲刀容量(m³)', type: 'number', required: true, unit: 'm³' },
      { code: 'ratedPower', label: '额定功率(kW)', type: 'number', required: true, unit: 'kW' },
    ]],
    ['DRILL', '钻机', 'DRILL', 'drill', [
      { code: 'holeDiameter', label: '钻孔直径(mm)', type: 'number', required: true, unit: 'mm' },
      { code: 'holeDepth', label: '最大钻孔深度(m)', type: 'number', required: true, unit: 'm' },
      { code: 'drillType', label: '钻机类型', type: 'select', options: ['潜孔钻', '牙轮钻', '凿岩台车'], required: true },
    ]],
  ];
  for (let i = 0; i < eqTypes.length; i += 1) {
    const [code, name, category, icon, fields] = eqTypes[i];
    await prisma.eq_type.upsert({
      where: { code },
      update: { name, category, icon, fields_schema: fields as Prisma.InputJsonValue, sort: i },
      create: { code, name, category, icon, fields_schema: fields as Prisma.InputJsonValue, sort: i },
    });
  }

  // ---------- 合同类型字典（模块化字段） ----------
  const contractTypes: Array<[string, string, string, Array<Record<string, unknown>>]> = [
    ['LEASE_MONTH', '月租合同', 'LEASE', [
      { code: 'billingDay', label: '结算日', type: 'number', required: true, unit: '日' },
      { code: 'minHours', label: '保底工时(h/月)', type: 'number', required: true, unit: 'h' },
      { code: 'minVolume', label: '保底放量', type: 'number', required: false },
      { code: 'faultRule', label: '故障停机处理', type: 'textarea', required: true },
      { code: 'maintenanceBearer', label: '保养费用承担', type: 'select', options: ['我方', '客户', '按比例'], required: true },
      { code: 'earlyExitRule', label: '提前退租条款', type: 'textarea', required: false },
    ]],
    ['LEASE_DAY', '日租/临租合同', 'LEASE', [
      { code: 'dailyHours', label: '日标准工时(h)', type: 'number', required: true, unit: 'h' },
      { code: 'overtimeRate', label: '超时单价(元/h)', type: 'number', required: false },
      { code: 'transportBearer', label: '运输费承担', type: 'select', options: ['我方', '客户'], required: true },
    ]],
    ['LEASE_HOUR', '计时合同', 'LEASE', [
      { code: 'hourRate', label: '小时单价(元/h)', type: 'number', required: true },
      { code: 'minHours', label: '最低计费工时(h)', type: 'number', required: true },
      { code: 'fuelBearer', label: '油料承担', type: 'select', options: ['我方', '客户'], required: true },
    ]],
    ['LEASE_SHIFT', '台班合同', 'LEASE', [
      { code: 'shiftHours', label: '台班小时数(h)', type: 'number', required: true },
      { code: 'shiftRate', label: '台班单价(元)', type: 'number', required: true },
    ]],
    ['SERVICE', '服务合同', 'SERVICE', [
      { code: 'serviceScope', label: '服务范围', type: 'textarea', required: true },
      { code: 'sla', label: '响应时效', type: 'text', required: true },
    ]],
    ['TRANSPORT', '运输合同', 'SERVICE', [
      { code: 'route', label: '运输线路', type: 'text', required: true },
      { code: 'vehicleType', label: '车型要求', type: 'text', required: true },
    ]],
  ];
  for (let i = 0; i < contractTypes.length; i += 1) {
    const [code, name, category, fields] = contractTypes[i];
    await prisma.ct_contract_type.upsert({
      where: { code },
      update: { name, category, fields_schema: fields as Prisma.InputJsonValue, sort: i },
      create: { code, name, category, fields_schema: fields as Prisma.InputJsonValue, sort: i },
    });
  }

  // ---------- 品牌与登录个性化 ----------
  const brandConfigs: Array<[string, string, string]> = [
    ['system.name', 'EquipHire Management', '系统全称'],
    ['system.shortName', 'EHM', '系统简称'],
    ['system.logoText', 'EHM', 'Logo 文字'],
    ['system.logoUrl', '', 'Logo 图片地址'],
    ['system.copyright', '© 2026 EquipHire Management Contributors', '版权信息'],
    ['login.title', 'EquipHire Management', '登录页主标题'],
    ['login.subtitle', '工程机械租赁全流程数字化管理', '登录页副标题'],
    ['login.bgUrl', '', '登录页背景图'],
    ['login.notice', '请使用企业账号登录，客户请使用短信验证码登录', '登录页公告'],
    ['login.showDemoAccounts', 'true', '是否展示演示账号'],
    ['ui.defaultTheme', 'industrial', '默认主题 industrial/tech'],
    ['ui.defaultDensity', 'comfortable', '默认密度'],
    ['ui.label.customer', '客户管理', '菜单显示名称：客户'],
    ['ui.label.contract', '合同管理', '菜单显示名称：合同'],
    ['ui.label.order', '租赁订单', '菜单显示名称：订单'],
    ['ui.label.equipment', '设备台账', '菜单显示名称：设备'],
    ['ui.label.worklog', '工时与方量', '菜单显示名称：工时'],
    ['ui.label.settlement', '结算复核', '菜单显示名称：结算'],
    ['ui.label.finance', '应收与核销', '菜单显示名称：财务'],
    ['ui.label.report', '经营报表', '菜单显示名称：报表'],
  ];
  for (const [k, v, remark] of brandConfigs) {
    await prisma.sys_config.upsert({ where: { config_key: k }, update: { remark }, create: { config_key: k, config_value: v, remark } });
  }

  // ---------- 通知模板 ----------
  const notices: Array<[string, string, string, string, string]> = [
    ['ORDER_APPROVED', '订单审批通过', 'INBOX', '订单 {{code}} 已审批通过', '客户 {{customer}} 的订单 {{code}} 已通过审批，请及时签约。'],
    ['CONTRACT_EXPIRE', '合同到期提醒', 'INBOX', '合同 {{code}} 将于 {{date}} 到期', '合同 {{code}} 即将到期，请评估续签或退场。'],
    ['CERT_EXPIRE', '设备证照到期', 'INBOX', '设备 {{equipment}} 证照即将到期', '证照 {{certType}} 将于 {{date}} 到期，请及时办理。'],
    ['RECEIVABLE_DUE', '应收逾期提醒', 'INBOX', '客户 {{customer}} 应收逾期 {{amount}} 元', '应收单 {{code}} 已逾期 {{days}} 天，请跟进回款。'],
  ];
  for (const [code, name, channel, title, content] of notices) {
    const exists = await prisma.sys_notice_template.findFirst({ where: { code } });
    if (exists) await prisma.sys_notice_template.update({ where: { id: exists.id }, data: { name, channel, title_tpl: title, content_tpl: content } });
    else await prisma.sys_notice_template.create({ data: { code, name, channel, title_tpl: title, content_tpl: content } });
  }

  // ---------- 参数 ----------
  const configs: Array<[string, string, string]> = [
    ['settle.adjustRate', '0.05', '结算调整比例阈值'],
    ['settle.adjustAmount', '5000', '结算调整金额阈值（元）'],
    ['tax.rate', '0.09', '默认税率'],
    ['dayBase', '30', '自然月折算天数'],
    ['shift.hours', '8', '台班小时数'],
    ['deposit.months', '2', '默认押金月数'],
    ['credit.days', '30', '默认账期天数'],
    ['cert.warnDays', '30', '证照预警天数'],
  ];
  for (const [k, v, remark] of configs) {
    await prisma.sys_config.upsert({ where: { config_key: k }, update: { config_value: v, remark }, create: { config_key: k, config_value: v, remark } });
  }

  // ---------- 编号规则 ----------
  const rules: Array<[string, string, string]> = [
    ['CUSTOMER', 'KH', 'NEVER'], ['LEAD', 'LX', 'DAY'], ['ORDER', 'DD', 'DAY'], ['ORDER_CHANGE', 'BG', 'DAY'],
    ['CONTRACT', 'HT', 'DAY'], ['CONTRACT_TPL', 'MB', 'DAY'], ['CONTRACT_AMEND', 'BC', 'DAY'], ['CRM_IMPORT', 'DR', 'DAY'], ['UPSTREAM', 'SY', 'DAY'], ['SERVICE', 'FW', 'DAY'],
    ['SETTLEMENT', 'JS', 'MONTH'], ['RECEIVABLE', 'YS', 'MONTH'], ['RECEIPT', 'SK', 'DAY'], ['DEPOSIT', 'YJ', 'DAY'],
    ['INVOICE', 'FP', 'MONTH'], ['EQUIPMENT', 'SB', 'DAY'], ['SUPPLIER', 'GYS', 'DAY'], ['SITE', 'KQ', 'DAY'],
    ['DISPATCH', 'PC', 'DAY'], ['REPAIR', 'WX', 'DAY'],
    ['CUSTOMER_ADMIT', 'KHSP', 'DAY'], ['ORDER_SUBMIT', 'DDSP', 'DAY'], ['ORDER_CHANGE', 'BGSP', 'DAY'],
    ['DISCOUNT_APPLY', 'ZKSP', 'DAY'], ['CHECK_IN', 'JCSP', 'DAY'], ['CHECK_OUT', 'TCSP', 'DAY'],
    ['DEPOSIT_RECEIPT', 'YJSP', 'DAY'], ['DEPOSIT_REFUND', 'YJTS', 'DAY'], ['DEPOSIT_OFFSET', 'YJDK', 'DAY'],
    ['REPAIR_REQUEST', 'WXSQ', 'DAY'], ['REPAIR_JUDGE', 'WXPD', 'DAY'], ['PARTS_APPLY', 'BJSQ', 'DAY'],
    ['FUEL_APPLY', 'YLSQ', 'DAY'], ['STAFF_APPLY', 'CZSQ', 'DAY'], ['TRANSFER_APPLY', 'YSSQ', 'DAY'],
    ['SETTLEMENT_ADJUST', 'TJSP', 'DAY'],
  ];
  for (const [bizType, prefix, cycle] of rules) {
    await prisma.sys_number_rule.upsert({
      where: { biz_type: bizType },
      update: { prefix, reset_cycle: cycle, date_pattern: cycle === 'NEVER' ? '' : cycle === 'MONTH' ? 'yyyyMM' : 'yyyyMMdd' },
      create: { biz_type: bizType, prefix, reset_cycle: cycle, date_pattern: cycle === 'NEVER' ? '' : cycle === 'MONTH' ? 'yyyyMM' : 'yyyyMMdd', seq_length: 4 },
    });
  }

  // ---------- 条款库 ----------
  const clauses: Array<[string, string, string, string, string]> = [
    ['RENT_MONTH', '月租金', 'RENT', 'MONEY', '45000'],
    ['BOTTOM_HOUR', '保底工时', 'RENT', 'NUMBER', '200'],
    ['OVER_PRICE_HOUR', '超工时单价', 'RENT', 'MONEY', '180'],
    ['BOTTOM_VOLUME', '保底方量', 'RENT', 'NUMBER', '0'],
    ['OVER_PRICE_VOLUME', '超方量单价', 'RENT', 'MONEY', '12'],
    ['STOP_FREE_MODE', '停机免责方式', 'STOP', 'ENUM', 'PROPORTION'],
    ['FAULT_RESPONSE_HOURS', '故障响应时限(小时)', 'SERVICE', 'NUMBER', '24'],
    ['MAINTENANCE_BEARER', '保养费用承担', 'SERVICE', 'ENUM', 'COMPANY'],
    ['REPAIR_BEARER', '维修费用承担', 'SERVICE', 'ENUM', 'CONTRACT'],
    ['PARTS_BEARER', '备件费用承担', 'SERVICE', 'ENUM', 'CUSTOMER'],
    ['FUEL_BEARER', '油料承担', 'SERVICE', 'ENUM', 'CUSTOMER'],
    ['OPERATOR_BEARER', '操作手费用承担', 'SERVICE', 'ENUM', 'CUSTOMER'],
    ['TRANSPORT_BEARER', '运输费用承担', 'SERVICE', 'ENUM', 'CUSTOMER'],
    ['DEPOSIT_MONTHS', '押金月数', 'DEPOSIT', 'NUMBER', '2'],
    ['PAY_DAYS', '账期天数', 'PAYMENT', 'NUMBER', '30'],
    ['IDLE_GAP_RULE', '空档处理', 'OTHER', 'TEXT', '仅记录不计算'],
    ['SAFETY_DUTY', '安全生产管理职责', 'SAFETY', 'TEXT', '双方按安全生产法约定各自安全管理职责，作业前完成安全交底'],
  ];
  for (const [code, name, category, valueType, def] of clauses) {
    await prisma.ct_clause.upsert({
      where: { id: (await prisma.ct_clause.findFirst({ where: { code } }))?.id ?? 0n },
      update: { name, category, value_type: valueType, default_value: def },
      create: { code, name, category, value_type: valueType, default_value: def, rule_type: 'TEXT' },
    }).catch(async () => {
      await prisma.ct_clause.create({ data: { code, name, category, value_type: valueType, default_value: def, rule_type: 'TEXT' } });
    });
  }

  // ---------- 供应商 / 矿区 ----------
  const supplier1 = await upsertByCode('biz_supplier', 'GYS0001', { name: '示例重工设备租赁有限公司', type: 'PEER', contact_name: '马经理', contact_phone: '13800000001', settle_type: 'MONTH' });
  const supplier2 = await upsertByCode('biz_supplier', 'GYS0002', { name: '示例顺安吊装有限公司', type: 'PEER', contact_name: '张经理', contact_phone: '13800000002', settle_type: 'MONTH' });

  // ---------- 客户（已准入） ----------
  const cust1 = await upsertCustomer({ code: 'KH0001', name: '宏泰矿业有限公司', shortName: '宏泰矿业', creditCode: '91530100MA6K000001', level: 'A', orgId: km.id, ownerId: sales1.id, province: '西南', city: '示例市', address: '示例矿区一号路', contact: { name: '周矿长', phone: '13900000001', role: 'ADMIN' } });
  const cust2 = await upsertCustomer({ code: 'KH0002', name: '麒麟矿业工程有限公司', shortName: '麒麟矿业', creditCode: '91530300MA6K000002', level: 'B', orgId: qj.id, ownerId: sales2.id, province: '西南', city: '示例市', address: '示例矿区二号路', contact: { name: '李总', phone: '13900000002', role: 'ADMIN' } });
  const cust3 = await upsertCustomer({ code: 'KH0003', name: '金源煤业有限公司', shortName: '金源煤业', creditCode: '91530600MA6K000003', level: 'B', orgId: km.id, ownerId: sales1.id, province: '西南', city: '示例市', address: '示例矿区三号路', contact: { name: '王矿长', phone: '13900000003', role: 'ADMIN' } });

  const site1 = await upsertByCode('biz_site', 'KQ0001', { name: '宏泰铜矿采场', org_id: km.id, customer_id: cust1.id, province: '西南', city: '示例市', address: '示例矿区一号路' });
  const site2 = await upsertByCode('biz_site', 'KQ0002', { name: '麒麟石灰石矿', org_id: qj.id, customer_id: cust2.id, province: '西南', city: '示例市', address: '示例矿区二号路' });

  // ---------- 设备 ----------
  const eqSpecs = [
    { code: 'SB0001', name: '卡特320D挖掘机', category: 'EXCAVATOR', brand: 'CAT', model: '320D', tonnage: '20', power: '110', bucket: '1.0', load: null, lift: null, weight: '20.5', ownership: 'SELF', org: km.id, status: 'RENTED', site: site1.id, supplier: null, ownerName: null, leaseIn: null, purchase: '680000' },
    { code: 'SB0002', name: '小松PC200-8挖掘机', category: 'EXCAVATOR', brand: 'KOMATSU', model: 'PC200-8', tonnage: '20', power: '110', bucket: '0.9', load: null, lift: null, weight: '19.8', ownership: 'SELF', org: km.id, status: 'IDLE', site: null, supplier: null, ownerName: null, leaseIn: null, purchase: '520000' },
    { code: 'SB0003', name: '徐工QY25K5吊车', category: 'CRANE', brand: 'XCMG', model: 'QY25K5', tonnage: '25', power: '213', bucket: null, load: null, lift: '25', weight: '31.5', ownership: 'SELF', org: km.id, status: 'IDLE', site: null, supplier: null, ownerName: null, leaseIn: null, purchase: '980000' },
    { code: 'SB0004', name: '陕汽德龙X3000自卸车', category: 'TRUCK', brand: 'SHACMAN', model: 'X3000', tonnage: '40', power: '336', bucket: null, load: '40', lift: null, weight: '15.5', ownership: 'SELF', org: qj.id, status: 'RENTED', site: site2.id, supplier: null, ownerName: null, leaseIn: null, purchase: '420000' },
    { code: 'SB0005', name: '三一SY365挖掘机（转租）', category: 'EXCAVATOR', brand: 'SANY', model: 'SY365', tonnage: '36', power: '202', bucket: '1.6', load: null, lift: null, weight: '36.5', ownership: 'LEASE_IN', org: km.id, status: 'IDLE', site: null, supplier: supplier1.id, ownerName: '示例重工设备租赁有限公司', leaseIn: '32000', purchase: null },
    { code: 'SB0006', name: '柳工CLG856装载机（转租）', category: 'LOADER', brand: 'LIUGONG', model: 'CLG856', tonnage: '5', power: '162', bucket: '3.0', load: null, lift: null, weight: '16.5', ownership: 'LEASE_IN', org: km.id, status: 'IDLE', site: null, supplier: supplier1.id, ownerName: '示例重工设备租赁有限公司', leaseIn: '18000', purchase: null },
    { code: 'SB0007', name: '中联ZTC250吊车（转租）', category: 'CRANE', brand: 'ZOOMLION', model: 'ZTC250', tonnage: '25', power: '199', bucket: null, load: null, lift: '25', weight: '30.8', ownership: 'LEASE_IN', org: qj.id, status: 'REPAIRING', site: null, supplier: supplier2.id, ownerName: '示例顺安吊装有限公司', leaseIn: '26000', purchase: null },
    { code: 'SB0008', name: '临工LG956装载机', category: 'LOADER', brand: 'SDLG', model: 'LG956', tonnage: '5', power: '162', bucket: '3.0', load: null, lift: null, weight: '17.0', ownership: 'SELF', org: km1.id, status: 'MAINTENANCE', site: null, supplier: null, ownerName: null, leaseIn: null, purchase: '310000' },
  ];
  const equipments: Record<string, { id: bigint }> = {};
  for (const e of eqSpecs) {
    const row = await prisma.eq_equipment.upsert({
      where: { code: e.code },
      update: {
        status: e.status,
        current_site_id: e.site,
        equipment_type: e.category,
        owner_name: e.ownerName,
        rated_power: e.power ? new Prisma.Decimal(e.power) : null,
        bucket_capacity: e.bucket ? new Prisma.Decimal(e.bucket) : null,
        load_capacity: e.load ? new Prisma.Decimal(e.load) : null,
        max_lift: e.lift ? new Prisma.Decimal(e.lift) : null,
        operating_weight: e.weight ? new Prisma.Decimal(e.weight) : null,
      },
      create: {
        code: e.code,
        name: e.name,
        category: e.category,
        equipment_type: e.category,
        brand: e.brand,
        model: e.model,
        tonnage: new Prisma.Decimal(e.tonnage),
        rated_power: e.power ? new Prisma.Decimal(e.power) : null,
        bucket_capacity: e.bucket ? new Prisma.Decimal(e.bucket) : null,
        load_capacity: e.load ? new Prisma.Decimal(e.load) : null,
        max_lift: e.lift ? new Prisma.Decimal(e.lift) : null,
        operating_weight: e.weight ? new Prisma.Decimal(e.weight) : null,
        ownership_type: e.ownership,
        supplier_id: e.supplier,
        owner_name: e.ownerName,
        lease_in_price: e.leaseIn ? new Prisma.Decimal(e.leaseIn) : null,
        lease_in_unit: e.leaseIn ? 'MONTH' : null,
        purchase_price: e.purchase ? new Prisma.Decimal(e.purchase) : null,
        status: e.status,
        org_id: e.org,
        current_site_id: e.site,
        hour_meter_total: new Prisma.Decimal('1200'),
        created_by: admin.id,
      },
    });
    equipments[e.code] = { id: row.id };
    const certTypes: Array<[string, string, number]> = [
      ['PLATE', '云A·矿' + e.code.slice(-4), 180],
      ['INSURANCE', 'BX' + e.code, 90],
      ['SPECIAL', 'TZ' + e.code, 25],
    ];
    for (const [type, no, days] of certTypes) {
      const exists = await prisma.eq_cert.findFirst({ where: { equipment_id: row.id, cert_type: type } });
      if (!exists) {
        await prisma.eq_cert.create({
          data: {
            equipment_id: row.id,
            cert_type: type,
            cert_no: no,
            issue_org: '示例市场监督管理局',
            start_date: D('2025-01-01'),
            expire_date: new Date(Date.now() + days * 86400000),
            warn_days: 30,
            status: 'VALID',
            created_by: admin.id,
          },
        });
      }
    }
  }

  // 操作手
  const operator = await prisma.eq_operator.findFirst({ where: { phone: '13700000001' } }) ??
    (await prisma.eq_operator.create({ data: { name: '杨师傅', phone: '13700000001', id_no: '530100198501010011', cert_no: 'OP0001', cert_expire: D('2028-01-01'), belong_type: 'OWN', org_id: km.id, daily_wage: new Prisma.Decimal('380'), created_by: admin.id } }));

  // ---------- 上游合同与应付 ----------
  const upstream = await prisma.ct_upstream_contract.findFirst({ where: { code: 'SY0001' } }) ??
    (await prisma.ct_upstream_contract.create({
      data: {
        code: 'SY0001', supplier_id: supplier1.id, equipment_id: equipments.SB0005.id, rent_type: 'MONTH',
        unit_price: new Prisma.Decimal('32000'), deposit_amount: new Prisma.Decimal('64000'),
        start_date: D('2026-01-01'), end_date: D('2026-12-31'), settle_type: 'MONTH',
        payable_amount: new Prisma.Decimal('32000'), paid_amount: new Prisma.Decimal('0'), status: 'ACTIVE', org_id: km.id, created_by: admin.id,
      },
    }));

  // ---------- 表单模板 ----------
  const forms: Array<[string, string, Array<[string, string, string, boolean]>]> = [
    ['FORM_CUSTOMER_ADMIT', '客户准入表单', [['name', '客户名称', 'INPUT', true], ['creditCode', '统一社会信用代码', 'INPUT', true], ['legalPerson', '法人代表', 'INPUT', false], ['province', '省份', 'INPUT', false], ['city', '城市', 'INPUT', false], ['address', '详细地址', 'INPUT', false], ['contactName', '联系人', 'INPUT', true], ['contactPhone', '联系电话', 'PHONE', true], ['creditLimit', '信用额度', 'MONEY', false], ['settledCycle', '结算周期', 'SELECT', false], ['remark', '备注', 'TEXTAREA', false]]],
    ['FORM_ORDER_SUBMIT', '订单提交表单', [['orderCode', '订单编号', 'READONLY', true], ['customerName', '客户', 'READONLY', true], ['rentType', '租赁类型', 'SELECT', true], ['startDate', '开始日期', 'DATE', true], ['endDate', '结束日期', 'DATE', true], ['totalAmount', '合同金额', 'MONEY', true], ['remark', '备注', 'TEXTAREA', false]]],
    ['FORM_ORDER_CHANGE', '订单变更表单', [['orderCode', '订单编号', 'READONLY', true], ['changeType', '变更类型', 'SELECT', true], ['effectiveDate', '生效日期', 'DATE', true], ['reason', '变更原因', 'TEXTAREA', true]]],
    ['FORM_REPAIR', '维修申请表单', [['equipmentId', '设备', 'SELECT', true], ['faultDesc', '故障描述', 'TEXTAREA', true], ['faultLevel', '故障等级', 'SELECT', true], ['occurredAt', '发生时间', 'DATETIME', true], ['photoIds', '现场照片', 'UPLOAD', false], ['amount', '预估费用', 'MONEY', false]]],
    ['FORM_GENERIC', '通用申请表单', [['content', '申请内容', 'TEXTAREA', true], ['amount', '金额', 'MONEY', false], ['expectAt', '期望时间', 'DATETIME', false], ['remark', '备注', 'TEXTAREA', false]]],
    // 客户端（CUSTOMER）专用表单：只保留客户能填、也必须填的现场要素，不出现订单编号/合同金额等内部口径
    ['FORM_CUSTOMER_ORDER_REQUEST', '客户租赁需求表单', [['equipmentNeed', '设备需求', 'INPUT', true], ['quantity', '数量', 'NUMBER', true], ['startDate', '期望进场日期', 'DATE', true], ['rentMonths', '预计租期（月）', 'NUMBER', false], ['siteAddress', '工地地址', 'INPUT', true], ['contactPhone', '现场联系电话', 'PHONE', true], ['remark', '需求说明', 'TEXTAREA', true]]],
    ['FORM_CUSTOMER_REPAIR', '客户报修表单', [['equipmentId', '报修设备', 'SELECT', true], ['faultDesc', '故障描述', 'TEXTAREA', true], ['faultLevel', '故障等级', 'SELECT', true], ['occurredAt', '发生时间', 'DATETIME', true], ['photoIds', '现场照片', 'UPLOAD', false]]],
    ['FORM_CUSTOMER_REQUEST', '客户通用申请表单', [['content', '申请说明', 'TEXTAREA', true], ['expectAt', '期望时间', 'DATETIME', false], ['remark', '备注', 'TEXTAREA', false]]],
  ];
  const formIds = new Map<string, bigint>();
  for (const [code, name, fields] of forms) {
    const schema: Record<string, unknown> = { code, name, version: 1, fields: fields.map(([fc, label, type, required]) => ({ code: fc, label, type, required })), rules: [] };
    if (code === 'FORM_CUSTOMER_REPAIR') {
      // 故障等级为固定枚举，前端按 options 渲染选择器
      (schema.fields as Array<Record<string, unknown>>).find((f) => f.code === 'faultLevel')!.options = ['一般故障', '紧急故障', '整机停机'];
    }
    const row = await prisma.biz_form_schema.upsert({
      where: { id: (await prisma.biz_form_schema.findFirst({ where: { code } }))?.id ?? 0n },
      update: { schema_json: schema as Prisma.InputJsonValue, status: 'PUBLISHED' },
      create: { code, name, version: 1, schema_json: schema as Prisma.InputJsonValue, status: 'PUBLISHED', created_by: admin.id },
    }).catch(async () => prisma.biz_form_schema.create({ data: { code, name, version: 1, schema_json: schema as Prisma.InputJsonValue, status: 'PUBLISHED', created_by: admin.id } }));
    formIds.set(code, row.id);
  }

  // ---------- 流程模板 ----------
  const flows: Array<[string, string, unknown]> = [
    ['FLOW_CUSTOMER_ADMIT', '客户准入流程', linear('FLOW_CUSTOMER_ADMIT', '客户准入流程', [
      { key: 'pm', name: '项目经理审核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
      { key: 'ops', name: '运营总监审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'OPS_DIRECTOR' } },
    ])],
    ['FLOW_ORDER_SUBMIT', '订单提交会签流程', parallel('FLOW_ORDER_SUBMIT', '订单提交会签流程', [
      { key: 'pm', name: '项目经理审核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
    ], [
      { key: 'fin', name: '财务会签', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' }, multi: { mode: 'ALL' } },
      { key: 'ops', name: '运营会签', type: 'APPROVE', assignee: { type: 'ROLE', code: 'OPS_DIRECTOR' }, multi: { mode: 'ALL' } },
    ], [
      { key: 'gm', name: '总经理审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'GM' } },
    ])],
    ['FLOW_ORDER_CHANGE', '订单变更流程', linear('FLOW_ORDER_CHANGE', '订单变更流程', [
      { key: 'pm', name: '项目经理审核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
      { key: 'fin', name: '财务审核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
    ])],
    ['FLOW_DISCOUNT_APPLY', '折扣与调整审批', linear('FLOW_DISCOUNT_APPLY', '折扣与调整审批', [
      { key: 'fin', name: '财务经理', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
      { key: 'gm', name: '总经理', type: 'APPROVE', assignee: { type: 'ROLE', code: 'GM' } },
    ])],
    ['FLOW_CHECK_IN', '进场验收流程', linear('FLOW_CHECK_IN', '进场验收流程', [
      { key: 'pm', name: '项目部验收', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
      { key: 'cust', name: '客户确认', type: 'APPROVE', assignee: { type: 'CUSTOMER_ADMIN' } },
    ])],
    ['FLOW_CHECK_OUT', '退场验收流程', linear('FLOW_CHECK_OUT', '退场验收流程', [
      { key: 'pm', name: '项目部验收', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
      { key: 'fin', name: '财务核对扣款', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
    ])],
    ['FLOW_REPAIR_REQUEST', '维修申请流程', withSubprocess('FLOW_REPAIR_REQUEST', '维修申请流程', [
      { key: 'pm', name: '项目部判定', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
    ], 'FLOW_PARTS_APPLY')],
    ['FLOW_REPAIR_JUDGE', '维修判定流程', linear('FLOW_REPAIR_JUDGE', '维修判定流程', [
      { key: 'pm', name: '项目部判定', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
      { key: 'fin', name: '费用复核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
    ])],
    ['FLOW_PARTS_APPLY', '备件申请流程', linear('FLOW_PARTS_APPLY', '备件申请流程', [
      { key: 'pm', name: '项目部审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
    ])],
    ['FLOW_FUEL_APPLY', '油料申请流程', linear('FLOW_FUEL_APPLY', '油料申请流程', [
      { key: 'pm', name: '项目部审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
    ])],
    ['FLOW_STAFF_APPLY', '操作手申请流程', linear('FLOW_STAFF_APPLY', '操作手申请流程', [
      { key: 'pm', name: '项目部审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
    ])],
    ['FLOW_TRANSFER_APPLY', '运输申请流程', linear('FLOW_TRANSFER_APPLY', '运输申请流程', [
      { key: 'pm', name: '项目部审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
    ])],
    ['FLOW_DEPOSIT_RECEIPT', '押金收款流程', linear('FLOW_DEPOSIT_RECEIPT', '押金收款流程', [
      { key: 'fin', name: '财务确认', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
    ])],
    ['FLOW_DEPOSIT_REFUND', '押金退款流程', linear('FLOW_DEPOSIT_REFUND', '押金退款流程', [
      { key: 'pm', name: '项目部确认', type: 'APPROVE', assignee: { type: 'ROLE', code: 'PROJECT_MANAGER' } },
      { key: 'fin', name: '财务审核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
      { key: 'gm', name: '总经理审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'GM' } },
    ])],
    ['FLOW_DEPOSIT_OFFSET', '押金抵扣流程', linear('FLOW_DEPOSIT_OFFSET', '押金抵扣流程', [
      { key: 'fin', name: '财务审核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
    ])],
    ['FLOW_SETTLEMENT_ADJUST', '结算调整审批流程', linear('FLOW_SETTLEMENT_ADJUST', '结算调整审批流程', [
      { key: 'fin', name: '财务复核', type: 'APPROVE', assignee: { type: 'ROLE', code: 'FINANCE' } },
      { key: 'gm', name: '总经理审批', type: 'APPROVE', assignee: { type: 'ROLE', code: 'GM' } },
    ])],
  ];
  const flowIds = new Map<string, bigint>();
  for (const [code, name, schema] of flows) {
    const existing = await prisma.biz_flow_schema.findFirst({ where: { code } });
    if (existing) {
      await prisma.biz_flow_schema.update({ where: { id: existing.id }, data: { schema_json: schema as Prisma.InputJsonValue, status: 'PUBLISHED', name } });
      flowIds.set(code, existing.id);
    } else {
      const row = await prisma.biz_flow_schema.create({ data: { code, name, version: 1, schema_json: schema as Prisma.InputJsonValue, status: 'PUBLISHED', created_by: admin.id } });
      flowIds.set(code, row.id);
    }
  }

  // ---------- 单据类型（预置 15 类 + 结算调整审批） ----------
  const types: Array<{ code: string; name: string; domain: string; flow: string; form: string; customerForm?: string; refType: string; money?: boolean; hooks?: string[]; initiators: string[] }> = [
    { code: 'CUSTOMER_ADMIT', name: '客户准入', domain: '客户', flow: 'FLOW_CUSTOMER_ADMIT', form: 'FORM_CUSTOMER_ADMIT', refType: 'LEAD', hooks: ['CUSTOMER_ADMIT', 'SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'ORDER_SUBMIT', name: '订单提交', domain: '订单', flow: 'FLOW_ORDER_SUBMIT', form: 'FORM_ORDER_SUBMIT', customerForm: 'FORM_CUSTOMER_ORDER_REQUEST', refType: 'ORDER', money: true, hooks: ['ORDER_STATE_CHANGE', 'SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL', 'CUSTOMER'] },
    { code: 'ORDER_CHANGE', name: '订单变更', domain: '订单', flow: 'FLOW_ORDER_CHANGE', form: 'FORM_ORDER_CHANGE', refType: 'ORDER_CHANGE', hooks: ['ORDER_STATE_CHANGE', 'SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'DISCOUNT_APPLY', name: '折扣/减免申请', domain: '结算', flow: 'FLOW_DISCOUNT_APPLY', form: 'FORM_GENERIC', refType: 'NONE', money: true, hooks: ['SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'CHECK_IN', name: '进场验收', domain: '订单', flow: 'FLOW_CHECK_IN', form: 'FORM_GENERIC', refType: 'ACCEPTANCE', hooks: ['ORDER_STATE_CHANGE', 'SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'CHECK_OUT', name: '退场验收', domain: '订单', flow: 'FLOW_CHECK_OUT', form: 'FORM_GENERIC', refType: 'ACCEPTANCE', hooks: ['ORDER_STATE_CHANGE', 'SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'DEPOSIT_RECEIPT', name: '押金收款', domain: '财务', flow: 'FLOW_DEPOSIT_RECEIPT', form: 'FORM_GENERIC', refType: 'DEPOSIT', money: true, hooks: ['ORDER_STATE_CHANGE', 'SEND_MESSAGE'], initiators: ['INTERNAL'] },
    { code: 'DEPOSIT_REFUND', name: '押金退款', domain: '财务', flow: 'FLOW_DEPOSIT_REFUND', form: 'FORM_GENERIC', refType: 'DEPOSIT', money: true, hooks: ['ORDER_STATE_CHANGE', 'SEND_MESSAGE'], initiators: ['INTERNAL'] },
    { code: 'DEPOSIT_OFFSET', name: '押金抵扣', domain: '财务', flow: 'FLOW_DEPOSIT_OFFSET', form: 'FORM_GENERIC', refType: 'DEPOSIT', money: true, hooks: ['SEND_MESSAGE'], initiators: ['INTERNAL'] },
    { code: 'REPAIR_REQUEST', name: '维修申请', domain: '服务', flow: 'FLOW_REPAIR_REQUEST', form: 'FORM_REPAIR', customerForm: 'FORM_CUSTOMER_REPAIR', refType: 'SERVICE_REQUEST', hooks: ['SEND_MESSAGE'], initiators: ['CUSTOMER', 'STAFF', 'INTERNAL'] },
    { code: 'REPAIR_JUDGE', name: '维修判定', domain: '服务', flow: 'FLOW_REPAIR_JUDGE', form: 'FORM_REPAIR', refType: 'REPAIR_ORDER', money: true, hooks: ['SEND_MESSAGE'], initiators: ['INTERNAL'] },
    { code: 'PARTS_APPLY', name: '备件申请', domain: '服务', flow: 'FLOW_PARTS_APPLY', form: 'FORM_GENERIC', refType: 'SERVICE_REQUEST', money: true, hooks: ['SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'FUEL_APPLY', name: '油料申请', domain: '服务', flow: 'FLOW_FUEL_APPLY', form: 'FORM_GENERIC', refType: 'SERVICE_REQUEST', money: true, hooks: ['SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'STAFF_APPLY', name: '操作手申请', domain: '服务', flow: 'FLOW_STAFF_APPLY', form: 'FORM_GENERIC', refType: 'SERVICE_REQUEST', hooks: ['SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'TRANSFER_APPLY', name: '运输申请', domain: '服务', flow: 'FLOW_TRANSFER_APPLY', form: 'FORM_GENERIC', refType: 'SERVICE_REQUEST', money: true, hooks: ['SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
    { code: 'SETTLEMENT_ADJUST', name: '结算调整审批', domain: '结算', flow: 'FLOW_SETTLEMENT_ADJUST', form: 'FORM_GENERIC', refType: 'SETTLEMENT', money: true, hooks: ['SETTLEMENT_ADJUST_APPROVE', 'SEND_MESSAGE'], initiators: ['STAFF', 'INTERNAL'] },
  ];
  for (const t of types) {
    await prisma.biz_bill_type.upsert({
      where: { code: t.code },
      update: {
        name: t.name, domain: t.domain, ref_type: t.refType,
        form_schema_id: formIds.get(t.form) ?? null, customer_form_schema_id: formIds.get(t.customerForm ?? t.form) ?? null,
        flow_schema_id: flowIds.get(t.flow) ?? null, number_rule_code: t.code, is_money: t.money ? 1 : 0,
        hooks: (t.hooks ?? []) as Prisma.InputJsonValue, initiators: t.initiators.map((x) => ({ type: x })) as Prisma.InputJsonValue,
        acceptor_rule: { mode: 'ORG_POOL' } as Prisma.InputJsonValue, status: 'ENABLED',
      },
      create: {
        code: t.code, name: t.name, domain: t.domain, ref_type: t.refType,
        form_schema_id: formIds.get(t.form) ?? null, customer_form_schema_id: formIds.get(t.customerForm ?? t.form) ?? null,
        flow_schema_id: flowIds.get(t.flow) ?? null, number_rule_code: t.code, is_money: t.money ? 1 : 0,
        hooks: (t.hooks ?? []) as Prisma.InputJsonValue, initiators: t.initiators.map((x) => ({ type: x })) as Prisma.InputJsonValue,
        acceptor_rule: { mode: 'ORG_POOL' } as Prisma.InputJsonValue, status: 'ENABLED', created_by: admin.id,
      },
    });
  }

  // ---------- 价格政策（客户自提单只允许引用政策价，不能自行传价） ----------
  const defaultPolicies = [
    { name: '挖掘机月租基准价', category: 'EXCAVATOR', model: null, rentType: 'MONTH', unitPrice: '45000', unit: '元/台/月' },
    { name: '重型卡车月租基准价', category: 'TRUCK', model: null, rentType: 'MONTH', unitPrice: '28000', unit: '元/台/月' },
    { name: '吊车月租基准价', category: 'CRANE', model: null, rentType: 'MONTH', unitPrice: '38000', unit: '元/台/月' },
    { name: '装载机月租基准价', category: 'LOADER', model: null, rentType: 'MONTH', unitPrice: '36000', unit: '元/台/月' },
    { name: '挖掘机日租基准价', category: 'EXCAVATOR', model: null, rentType: 'DAY', unitPrice: '1800', unit: '元/台/日' },
    { name: '附加服务-操作手', category: 'ADDON', model: 'OPERATOR', rentType: 'FIXED', unitPrice: '12000', unit: '元/月' },
    { name: '附加服务-备件', category: 'ADDON', model: 'SPARE', rentType: 'FIXED', unitPrice: '0', unit: '元/单' },
    { name: '附加服务-代加油', category: 'ADDON', model: 'FUEL', rentType: 'FIXED', unitPrice: '7.2', unit: '元/升' },
    { name: '附加服务-运输', category: 'ADDON', model: 'TRANSPORT', rentType: 'FIXED', unitPrice: '8000', unit: '元/次' },
    { name: '附加服务-维保', category: 'ADDON', model: 'MAINT', rentType: 'FIXED', unitPrice: '5000', unit: '元/月' },
  ];
  for (const p of defaultPolicies) {
    const exists = await prisma.ct_price_policy.findFirst({ where: { name: p.name, customer_id: null, is_deleted: 0 } });
    if (!exists) {
      await prisma.ct_price_policy.create({
        data: {
          name: p.name, customer_id: null, category: p.category, model: p.model,
          rent_type: p.rentType, unit_price: new Prisma.Decimal(p.unitPrice), unit: p.unit,
          effective_from: D('2026-01-01'), status: 'ENABLED', created_by: admin.id,
        },
      });
    }
  }

  // ---------- 订单 ----------
  const order1 = await ensureOrder({
    code: 'DD0001', customer: cust1.id, site: site1.id, org: km.id, owner: sales1.id,
    status: 'RENTING', start: D('2026-10-01'), end: D('2026-12-31'),
    items: [
      { eq: equipments.SB0001.id, price: '45000', status: 'RENTING', inAt: D('2026-10-01'), operatorId: operator.id },
      { eq: equipments.SB0004.id, price: '28000', status: 'RENTING', inAt: D('2026-10-01') },
    ],
    addons: [
      { type: 'OPERATOR', name: '操作手服务', priceType: 'PER_MONTH', price: '12000', qty: '1', cost: '9000' },
      { type: 'FUEL', name: '柴油代供', priceType: 'PER_LITER', price: '7.2', qty: '1500', cost: '6.5' },
    ],
    clauses: [
      ['RENT_MONTH', '45000'], ['BOTTOM_HOUR', '200'], ['OVER_PRICE_HOUR', '180'], ['STOP_FREE_MODE', 'PROPORTION'], ['REPAIR_BEARER', 'CONTRACT'], ['FUEL_BEARER', 'CUSTOMER'],
    ],
    deposit: '90000',
  });
  const order2 = await ensureOrder({
    code: 'DD0002', customer: cust2.id, site: site2.id, org: qj.id, owner: sales2.id,
    status: 'APPROVED', start: D('2027-01-01'), end: D('2027-06-30'),
    items: [{ eq: equipments.SB0007.id, price: '38000', status: 'RESERVED' }],
    addons: [{ type: 'TRANSPORT', name: '进场运输', priceType: 'FIXED', price: '8000', qty: '1', cost: '6000' }],
    clauses: [['RENT_MONTH', '38000'], ['TRANSPORT_BEARER', 'CUSTOMER']],
    deposit: '76000',
  });
  const order3 = await ensureOrder({
    code: 'DD0003', customer: cust3.id, site: site1.id, org: km.id, owner: sales1.id,
    status: 'DRAFT', start: D('2027-01-01'), end: D('2027-03-31'),
    items: [{ eq: equipments.SB0005.id, price: '36000', status: 'DRAFT' }],
    addons: [],
    clauses: [['RENT_MONTH', '36000'], ['BOTTOM_HOUR', '220'], ['OVER_PRICE_HOUR', '190']],
    deposit: '72000',
  });

  // 工时（2026-10 已确认）
  const order1Items = await prisma.so_order_equipment.findMany({ where: { order_id: order1.id } });
  const item1 = order1Items.find((i) => i.equipment_id === equipments.SB0001.id)!;
  const item2 = order1Items.find((i) => i.equipment_id === equipments.SB0004.id)!;
  for (const [item, hours] of [[item1, '220'], [item2, '160']] as Array<[typeof item1, string]>) {
    const exists = await prisma.ex_worklog.findFirst({ where: { order_equipment_id: item.id, biz_date: D('2026-10-15') } });
    if (!exists) {
      await prisma.ex_worklog.create({
        data: {
          order_id: order1.id, order_equipment_id: item.id, biz_date: D('2026-10-15'),
          source: 'MANUAL', hours: new Prisma.Decimal(hours), status: 'CONFIRMED',
          confirm_customer_at: D('2026-11-01'), confirm_customer_by: cust1.id.toString(),
          confirm_company_at: D('2026-11-01'), confirm_company_by: sales1.id,
          org_id: km.id, created_by: sales1.id,
        },
      });
    }
  }

  // ---------- 结算（按 docs/03 算法） ----------
  const settlementExists = await prisma.st_settlement.findFirst({
    where: { order_id: order1.id, period_start: { gte: D('2026-09-01'), lt: D('2026-11-01') } },
  });
  if (!settlementExists) {
    const result = calculateSettlement({
      orderId: order1.id.toString(),
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
      equipments: [
        {
          orderEquipmentId: item1.id.toString(), equipmentId: equipments.SB0001.id.toString(),
          startDate: '2026-10-01', endDate: '2026-10-31', rentType: 'MONTH', unitPrice: '45000', dayBase: 30, hoursPerShift: 8,
          bottom: { basis: 'HOUR', qty: '200', overPrice: '180' }, stopFree: { mode: 'PROPORTION' },
          facts: [{ month: '2026-10', hours: '220', freeDays: 0 }],
        },
        {
          orderEquipmentId: item2.id.toString(), equipmentId: equipments.SB0004.id.toString(),
          startDate: '2026-10-01', endDate: '2026-10-31', rentType: 'MONTH', unitPrice: '28000', dayBase: 30,
          facts: [{ month: '2026-10', hours: '160', freeDays: 0 }],
        },
      ],
      addons: [
        { code: 'OPERATOR', name: '操作手服务', priceType: 'PER_MONTH', unitPrice: '12000', quantity: '1' },
        { code: 'FUEL', name: '柴油代供', priceType: 'PER_LITER', unitPrice: '7.2', quantity: '1500' },
      ],
      deductions: [],
      tax: { rate: '0.09', inclusive: true },
    });
    const settlement = await prisma.st_settlement.create({
      data: {
        code: 'JS2026100001', order_id: order1.id, period_start: D('2026-10-01'), period_end: D('2026-10-31'),
        calc_version: 1, status: 'CONFIRMED', system_amount: new Prisma.Decimal(result.subtotal),
        adjust_amount: new Prisma.Decimal(0), final_amount: new Prisma.Decimal(result.subtotal),
        tax_rate: new Prisma.Decimal('0.09'), tax_amount: new Prisma.Decimal(result.taxAmount),
        total_amount: new Prisma.Decimal(result.totalAmount), confirmed_by: finance.id, confirmed_at: D('2026-11-05'),
        org_id: km.id, created_by: finance.id,
      },
    });
    for (const line of result.lines) {
      await prisma.st_settlement_line.create({
        data: {
          settlement_id: settlement.id,
          order_equipment_id: line.orderEquipmentId ? BigInt(line.orderEquipmentId) : null,
          equipment_id: line.equipmentId ? BigInt(line.equipmentId) : null,
          clause_code: line.clauseCode, item_type: line.itemType, item_name: line.itemName, calc_desc: line.calcDesc,
          input_qty: line.inputQty ? new Prisma.Decimal(line.inputQty) : null,
          unit: line.unit, unit_price: line.unitPrice ? new Prisma.Decimal(line.unitPrice) : null,
          system_amount: new Prisma.Decimal(line.systemAmount), adjust_amount: new Prisma.Decimal(line.adjustAmount),
          final_amount: new Prisma.Decimal(line.finalAmount), seq: line.seq,
        },
      });
    }
    const receivable = await prisma.st_receivable.create({
      data: {
        code: 'YS2026100001', customer_id: cust1.id, order_id: order1.id, settlement_id: settlement.id,
        receivable_type: 'RENT', amount: new Prisma.Decimal(result.totalAmount), received_amount: new Prisma.Decimal('60000'),
        status: 'PARTIAL', due_date: D('2026-11-30'), invoice_status: 'PARTIAL', org_id: km.id, owner_user_id: sales1.id, created_by: finance.id,
      },
    });
    const receipt = await prisma.st_receipt.create({
      data: {
        code: 'SK2026110001', customer_id: cust1.id, order_id: order1.id, amount: new Prisma.Decimal('60000'),
        pay_method: 'TRANSFER', pay_at: D('2026-11-10'), status: 'CONFIRMED', org_id: km.id, remark: '首期租金', created_by: finance.id,
      },
    });
    await prisma.st_writeoff.create({ data: { receivable_id: receivable.id, receipt_id: receipt.id, amount: new Prisma.Decimal('60000'), writeoff_at: D('2026-11-10'), operator_id: finance.id } });
    await prisma.so_order.update({ where: { id: order1.id }, data: { settled_amount: new Prisma.Decimal(result.totalAmount), received_amount: new Prisma.Decimal('60000') } });
  }

  // 押金
  if (!(await prisma.st_deposit.findFirst({ where: { order_id: order1.id, direction: 'IN' } }))) {
    await prisma.st_deposit.create({
      data: {
        code: 'YJ2026100001', order_id: order1.id, customer_id: cust1.id, direction: 'IN',
        amount: new Prisma.Decimal('90000'), pay_method: 'TRANSFER', pay_at: D('2026-10-01'), status: 'RECEIVED',
        org_id: km.id, remark: '两个月租金押金', created_by: finance.id,
      },
    });
  }

  // 应付（上游）
  if (!(await prisma.st_payable.findFirst({ where: { upstream_contract_id: upstream.id } }))) {
    await prisma.st_payable.create({
      data: {
        code: 'YF2026100001', supplier_id: supplier1.id, upstream_contract_id: upstream.id, equipment_id: equipments.SB0005.id,
        period_start: D('2026-10-01'), period_end: D('2026-10-31'), amount: new Prisma.Decimal('32000'),
        paid_amount: new Prisma.Decimal('0'), status: 'UNPAID', due_date: D('2026-11-15'), org_id: km.id, created_by: finance.id,
      },
    });
  }

  // 租赁合同（订单签约依据，合同页可见）
  const contractRows = [
    {
      code: 'HT2026090001', customer_id: cust1.id, order_id: order1.id, org_id: km.id,
      sign_date: D('2026-09-24'), start_date: D('2026-09-30'), end_date: D('2026-12-30'),
      amount: '265800.00', deposit_amount: '90000.00', status: 'PERFORMING', created_by: sales1.id,
      remark: '宏泰铜矿采场设备租赁合同',
      pay_terms: JSON.stringify({ rentType: 'MONTH', guaranteeHours: 220, guaranteeVolume: 8000, maintenanceBorne: 'LESSOR', spareBorne: 'CUSTOMER', faultRule: 'PROPORTION', taxRate: 0.09, depositMonths: 2 }),
    },
    {
      code: 'HT2026120002', customer_id: cust2.id, order_id: order2.id, org_id: qj.id,
      sign_date: D('2026-09-25'), start_date: D('2026-12-31'), end_date: D('2027-03-30'),
      amount: '114000.00', deposit_amount: '76000.00', status: 'SIGNED', created_by: sales2.id,
      remark: '麒麟石灰石矿设备租赁合同',
      pay_terms: JSON.stringify({ rentType: 'MONTH', guaranteeHours: 200, guaranteeVolume: 6000, maintenanceBorne: 'CUSTOMER', spareBorne: 'CUSTOMER', faultRule: 'NO_RENT', taxRate: 0.09, depositMonths: 2 }),
    },
  ];
  for (const c of contractRows) {
    const exists = await prisma.ct_contract.findUnique({ where: { code: c.code } });
    if (!exists) await prisma.ct_contract.create({ data: c as never });
  }

  // 一条待审批单据 + 待办（演示流程引擎）
  const pendingBill = await prisma.biz_bill.findFirst({ where: { type_code: 'ORDER_SUBMIT', ref_type: 'ORDER', ref_id: order2.id } });
  if (!pendingBill) {
    const bill = await prisma.biz_bill.create({
      data: {
        code: 'DDSP2026120001', type_code: 'ORDER_SUBMIT', title: '租赁订单：麒麟矿业 DD0002',
        ref_type: 'ORDER', ref_id: order2.id, customer_id: cust2.id, amount: new Prisma.Decimal('38000'),
        state: 'APPROVING', initiator_type: 'STAFF', initiator_id: sales2.id, org_id: qj.id, owner_user_id: sales2.id,
        form_data: { orderCode: 'DD0002', customerName: '麒麟矿业工程有限公司', rentType: 'MONTH', totalAmount: '38000' } as Prisma.InputJsonValue,
        created_by: sales2.id,
      },
    });
    const flow = await prisma.biz_flow_schema.findUniqueOrThrow({ where: { id: flowIds.get('FLOW_ORDER_SUBMIT')! } });
    const instance = await prisma.wf_instance.create({
      data: { bill_id: bill.id, flow_schema_id: flow.id, flow_code: flow.code, flow_version: flow.version, biz_type: 'ORDER_SUBMIT', status: 'RUNNING', current_nodes: ['pm'] as Prisma.InputJsonValue },
    });
    await prisma.wf_task.create({
      data: {
        instance_id: instance.id, bill_id: bill.id, node_key: 'pm', node_name: '项目经理审核', node_type: 'APPROVE',
        assignee_id: pm.id, assignee_type: 'INTERNAL', assignee_name: pm.name, status: 'PENDING',
        due_at: new Date(Date.now() + 24 * 3600 * 1000),
      },
    });
    await prisma.so_order.update({ where: { id: order2.id }, data: { bill_id: bill.id, status: 'APPROVING' } });
  }

  console.log('seed: done');
  console.log(`admin: admin / ${PASSWORD}`);
  console.log(`sales: sales01 / ${PASSWORD}`);
  console.log(`finance: finance01 / ${PASSWORD}`);
}

function linear(code: string, name: string, steps: Array<Record<string, unknown>>) {
  const nodes: any[] = [{ key: 'start', type: 'START', name: '开始', x: 80, y: 200 }];
  const edges: any[] = [];
  let prev = 'start';
  let x = 240;
  for (const s of steps) {
    nodes.push({ ...s, x, y: 200 });
    edges.push({ from: prev, to: s.key, priority: 1 });
    prev = s.key as string;
    x += 180;
  }
  nodes.push({ key: 'end', type: 'END', name: '结束', x, y: 200 });
  edges.push({ from: prev, to: 'end', priority: 1 });
  return { code, name, version: 1, nodes, edges, settings: { rejectTo: 'START', allowWithdraw: true, allowTransfer: true, allowAddSign: true } };
}

function parallel(code: string, name: string, pre: Array<Record<string, unknown>>, branches: Array<Record<string, unknown>>, post: Array<Record<string, unknown>>) {
  const nodes: any[] = [{ key: 'start', type: 'START', name: '开始', x: 80, y: 240 }];
  const edges: any[] = [];
  let prev = 'start';
  let x = 240;
  for (const s of pre) {
    nodes.push({ ...s, x, y: 240 });
    edges.push({ from: prev, to: s.key, priority: 1 });
    prev = s.key as string;
    x += 180;
  }
  nodes.push({ key: 'split', type: 'PARALLEL_SPLIT', name: '并行会签', joinKey: 'order-join', x, y: 240 });
  edges.push({ from: prev, to: 'split', priority: 1 });
  x += 160;
  let y = 80;
  const joinTargets: string[] = [];
  for (const b of branches) {
    nodes.push({ ...b, x, y });
    edges.push({ from: 'split', to: b.key, priority: 1 });
    joinTargets.push(b.key as string);
    y += 160;
  }
  x += 180;
  nodes.push({ key: 'join', type: 'PARALLEL_JOIN', name: '汇聚', joinKey: 'order-join', x, y: 240 });
  for (const t of joinTargets) edges.push({ from: t, to: 'join', priority: 1 });
  prev = 'join';
  x += 160;
  for (const s of post) {
    nodes.push({ ...s, x, y: 240 });
    edges.push({ from: prev, to: s.key, priority: 1 });
    prev = s.key as string;
    x += 180;
  }
  nodes.push({ key: 'end', type: 'END', name: '结束', x, y: 240 });
  edges.push({ from: prev, to: 'end', priority: 1 });
  return { code, name, version: 1, nodes, edges, settings: { rejectTo: 'START', allowWithdraw: true, allowTransfer: true, allowAddSign: true } };
}

function withSubprocess(code: string, name: string, pre: Array<Record<string, unknown>>, subCode: string) {
  return linear(code, name, [
    ...pre,
    { key: 'sub', type: 'SUBPROCESS', name: '备件子流程', flowCode: subCode },
  ]);
}

async function upsertOrg(o: { code: string; name: string; parentId: bigint; path: string; level: number; type: string; accounting: number }) {
  return prisma.sys_org.upsert({
    where: { code: o.code },
    update: { name: o.name, parent_id: o.parentId, path: o.path, level: o.level, type: o.type, is_accounting_unit: o.accounting },
    create: { code: o.code, name: o.name, parent_id: o.parentId, path: o.path, level: o.level, type: o.type, is_accounting_unit: o.accounting },
  });
}

async function upsertRole(code: string, name: string, scope: string, system: number, category: 'INTERNAL' | 'EXTERNAL' = 'INTERNAL') {
  return prisma.sys_role.upsert({
    where: { code },
    update: { name, data_scope: scope, is_system: system, category },
    create: { code, name, data_scope: scope, is_system: system, category },
  });
}

async function upsertUser(u: { username: string; name: string; orgId: bigint; roleId: bigint; hash: string; isSuper?: number; userType?: string }) {
  // 安全默认：种子账号首次登录必须改密；仅联调/演示环境可用 SEED_ALLOW_DEFAULT_PASSWORD=true 显式豁免
  const mustChangePwd = process.env.SEED_ALLOW_DEFAULT_PASSWORD === 'true' ? 0 : 1;
  const user = await prisma.sys_user.upsert({
    where: { username: u.username },
    update: {
      name: u.name,
      password_hash: u.hash,
      status: 'ENABLED',
      is_super: u.isSuper ?? 0,
      user_type: u.userType ?? 'INTERNAL',
      must_change_pwd: mustChangePwd,
      token_version: { increment: 1 },
      is_deleted: 0,
    },
    create: {
      username: u.username,
      name: u.name,
      password_hash: u.hash,
      phone: null,
      user_type: u.userType ?? 'INTERNAL',
      is_super: u.isSuper ?? 0,
      status: 'ENABLED',
      must_change_pwd: mustChangePwd,
    },
  });
  const orgLink = await prisma.sys_user_org.findFirst({ where: { user_id: user.id, org_id: u.orgId } });
  if (!orgLink) await prisma.sys_user_org.create({ data: { user_id: user.id, org_id: u.orgId, is_primary: 1 } });
  const roleLink = await prisma.sys_user_role.findFirst({ where: { user_id: user.id, role_id: u.roleId } });
  if (!roleLink) await prisma.sys_user_role.create({ data: { user_id: user.id, role_id: u.roleId, org_id: u.orgId } });
  return user;
}

async function upsertByCode(model: 'biz_supplier' | 'biz_site', code: string, data: Record<string, unknown>) {
  if (model === 'biz_supplier') {
    const exists = await prisma.biz_supplier.findFirst({ where: { code } });
    if (exists) return exists;
    return prisma.biz_supplier.create({ data: { code, ...(data as any) } });
  }
  const exists = await prisma.biz_site.findFirst({ where: { code } });
  if (exists) return exists;
  return prisma.biz_site.create({ data: { code, ...(data as any) } });
}

async function upsertCustomer(c: {
  code: string; name: string; shortName: string; creditCode: string; level: string; orgId: bigint; ownerId: bigint;
  province: string; city: string; address: string; contact: { name: string; phone: string; role: string };
}) {
  let customer = await prisma.crm_customer.findFirst({ where: { code: c.code } });
  if (!customer) {
    customer = await prisma.crm_customer.create({
      data: {
        code: c.code, name: c.name, short_name: c.shortName, credit_code: c.creditCode, level: c.level, status: 'ADMITTED',
        owner_user_id: c.ownerId, org_id: c.orgId, province: c.province, city: c.city, address: c.address,
        invoice_title: c.name, invoice_tax_no: c.creditCode, credit_limit: new Prisma.Decimal('200000'), settled_cycle: 'MONTH',
        admitted_at: D('2026-01-05'),
      },
    });
  }
  const contact = await prisma.crm_contact.findFirst({ where: { phone: c.contact.phone } });
  if (!contact) {
    await prisma.crm_contact.create({ data: { customer_id: customer.id, name: c.contact.name, phone: c.contact.phone, role: c.contact.role, position: '负责人' } });
  }
  return customer;
}

async function ensureOrder(o: {
  code: string; customer: bigint; site: bigint; org: bigint; owner: bigint; status: string; start: Date; end: Date;
  items: Array<{ eq: bigint; price: string; status: string; inAt?: Date; operatorId?: bigint }>;
  addons: Array<{ type: string; name: string; priceType: string; price: string; qty: string; cost: string }>;
  clauses: Array<[string, string]>; deposit: string;
}) {
  const exists = await prisma.so_order.findFirst({ where: { code: o.code } });
  if (exists) return exists;
  const months = 3;
  let total = 0;
  for (const i of o.items) total += Number(i.price) * months;
  for (const a of o.addons) total += Number(a.price) * Number(a.qty) * (a.priceType === 'PER_MONTH' ? months : 1);
  const snapshot = { clauses: o.clauses.map(([code, value]) => ({ code, value })), items: o.items.map((i) => ({ equipmentId: i.eq.toString(), unitPrice: i.price })), addons: o.addons };
  return prisma.$transaction(async (tx) => {
    const order = await tx.so_order.create({
      data: {
        code: o.code, customer_id: o.customer, site_id: o.site, org_id: o.org, owner_user_id: o.owner,
        rent_type: 'MONTH', start_date: o.start, end_date: o.end, status: o.status,
        total_amount: new Prisma.Decimal(total.toFixed(2)), deposit_amount: new Prisma.Decimal(o.deposit),
        sign_date: o.status === 'DRAFT' ? null : D('2026-09-25'), signed_at: o.status === 'DRAFT' ? null : D('2026-09-25'),
        created_by: o.owner,
      },
    });
    const snap = await tx.so_order_clause_snapshot.create({
      data: { order_id: order.id, version: 1, snapshot: snapshot as Prisma.InputJsonValue, hash: 'seed-' + o.code, created_by: o.owner },
    });
    await tx.so_order.update({ where: { id: order.id }, data: { clause_snapshot_id: snap.id } });
    for (const i of o.items) {
      const terminalItem = ['CANCELLED', 'RETURNED'].includes(i.status);
      const inactiveOrder = ['DRAFT', 'REJECTED', 'CANCELLED'].includes(o.status);
      await tx.so_order_equipment.create({
        data: {
          order_id: order.id, equipment_id: i.eq, operator_id: i.operatorId ?? null, operator_provided: i.operatorId ? 1 : 0,
          start_date: o.start, end_date: o.end, rent_type: 'MONTH', unit_price: new Prisma.Decimal(i.price),
          deposit_amount: new Prisma.Decimal('0'), status: i.status, in_at: i.inAt ?? null, created_by: o.owner,
          active_flag: terminalItem || inactiveOrder ? null : 1,
        },
      });
    }
    for (const a of o.addons) {
      const qty = new Prisma.Decimal(a.qty);
      const factor = a.priceType === 'PER_MONTH' ? months : 1;
      const amount = new Prisma.Decimal(a.price).mul(qty).mul(factor);
      await tx.so_order_addon.create({
        data: {
          order_id: order.id, addon_type: a.type, name: a.name, price_type: a.priceType,
          unit_price: new Prisma.Decimal(a.price), quantity: qty, amount,
          settle_mode: 'IN_SETTLEMENT', cost_amount: new Prisma.Decimal(a.cost), created_by: o.owner,
        },
      });
    }
    return order;
  });
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

