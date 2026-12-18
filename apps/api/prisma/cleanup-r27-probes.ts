/**
 * R27 探针数据清理：客户准入报备回归过程中产生的测试报备/测试客户/流程单据。
 *
 * 识别规则（只认名字前缀，健康数据不触碰）：
 *  - crm_lead.name / crm_customer.name 以「R27」开头；
 *  - 由这些报备生成的工单、流程实例、任务、操作日志、审计留痕；
 *  - 由准入钩子生成的客户门户账号（crm_contact.user_id → sys_user）与联系人、分配日志、跟进记录。
 *
 * 用法：pnpm --filter api exec tsx prisma/cleanup-r27-probes.ts [--apply]
 *        默认 dry-run 只打印台账；带 --apply 才真正删除。
 * 幂等：重复执行不会误删健康数据。
 */
import { PrismaClient } from '@prisma/client';

const p = new PrismaClient();
const apply = process.argv.includes('--apply');
const PREFIX = 'R27';

async function main() {
  const leads = await p.crm_lead.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true, code: true, name: true, status: true, bill_id: true, customer_id: true, contact_phone: true } });
  const customers = await p.crm_customer.findMany({ where: { name: { startsWith: PREFIX } }, select: { id: true, code: true, name: true, status: true } });

  const leadIds = leads.map((x) => x.id);
  const customerIds = customers.map((x) => x.id);
  const billIds = [...new Set(leads.map((x) => x.bill_id).filter((x): x is bigint => x != null))];

  const instances = billIds.length ? await p.wf_instance.findMany({ where: { bill_id: { in: billIds } }, select: { id: true } }) : [];
  const instanceIds = instances.map((x) => x.id);
  const tasks = billIds.length ? await p.wf_task.findMany({ where: { OR: [{ bill_id: { in: billIds } }, { instance_id: { in: instanceIds } }] }, select: { id: true } }) : [];
  const taskIds = tasks.map((x) => x.id);
  const billExts = billIds.length ? await p.biz_bill_ext.findMany({ where: { bill_id: { in: billIds } }, select: { id: true } }) : [];
  const joins = instanceIds.length ? await p.wf_join_counter.findMany({ where: { instance_id: { in: instanceIds } }, select: { id: true } }) : [];
  const opLogs = (billIds.length || instanceIds.length || taskIds.length)
    ? await p.wf_operation_log.findMany({ where: { OR: [{ bill_id: { in: billIds } }, { instance_id: { in: instanceIds } }, { task_id: { in: taskIds } }] }, select: { id: true } })
    : [];

  const contacts = customerIds.length ? await p.crm_contact.findMany({ where: { customer_id: { in: customerIds } }, select: { id: true, user_id: true, phone: true } }) : [];
  const userIds = contacts.map((x) => x.user_id).filter((x): x is bigint => x != null);
  const phones = [...new Set([...leads.map((x) => x.contact_phone).filter((x): x is string => !!x), ...contacts.map((x) => x.phone)])];
  const portalUsers = phones.length
    ? await p.sys_user.findMany({ where: { OR: [{ username: { in: phones } }, { phone: { in: phones } }], user_type: 'CUSTOMER' }, select: { id: true, username: true, name: true } })
    : [];
  const allUserIds = [...new Set([...userIds, ...portalUsers.map((u) => u.id)])];

  const userOrgs = allUserIds.length ? await p.sys_user_org.findMany({ where: { user_id: { in: allUserIds } }, select: { id: true } }) : [];
  const userRoles = allUserIds.length ? await p.sys_user_role.findMany({ where: { user_id: { in: allUserIds } }, select: { id: true } }) : [];
  const assigns = customerIds.length ? await p.crm_assign_log.findMany({ where: { customer_id: { in: customerIds } }, select: { id: true } }) : [];
  const follows = (customerIds.length || leadIds.length)
    ? await p.crm_follow.findMany({ where: { OR: [{ customer_id: { in: customerIds } }, { lead_id: { in: leadIds } }] }, select: { id: true } })
    : [];
  const messages = allUserIds.length ? await p.sys_message.findMany({ where: { user_id: { in: allUserIds } }, select: { id: true } }) : [];

  const auditRows = await p.sys_audit_log.findMany({
    where: {
      OR: [
        { target_type: 'crm_lead', target_id: { in: leadIds.map(String) } },
        { target_type: 'crm_customer', target_id: { in: customerIds.map(String) } },
        { target_type: 'biz_bill', target_id: { in: billIds.map(String) } },
        { target_type: 'wf_instance', target_id: { in: instanceIds.map(String) } },
        { target_type: 'wf_task', target_id: { in: taskIds.map(String) } },
      ],
    },
    select: { id: true },
  });

  const report = {
    leads: leads.map((l) => `${l.code} ${l.name} ${l.status}`),
    customers: customers.map((c) => `${c.code} ${c.name} ${c.status}`),
    bills: billIds.length, instances: instanceIds.length, tasks: taskIds.length,
    op_logs: opLogs.length, bill_ext: billExts.length, join_counters: joins.length,
    contacts: contacts.length, portal_users: portalUsers.map((u) => u.username), user_orgs: userOrgs.length, user_roles: userRoles.length,
    assign_logs: assigns.length, follows: follows.length, messages: messages.length, audit_rows: auditRows.length,
  };
  console.log(JSON.stringify(report, null, 2));

  if (!apply) {
    console.log('\n[DRY] 未删除任何数据；加 --apply 执行。');
    return;
  }

  await p.$transaction(async (tx) => {
    if (taskIds.length) await tx.wf_task.deleteMany({ where: { id: { in: taskIds } } });
    if (opLogs.length) await tx.wf_operation_log.deleteMany({ where: { id: { in: opLogs.map((x) => x.id) } } });
    if (joins.length) await tx.wf_join_counter.deleteMany({ where: { id: { in: joins.map((x) => x.id) } } });
    if (billExts.length) await tx.biz_bill_ext.deleteMany({ where: { id: { in: billExts.map((x) => x.id) } } });
    if (billIds.length) await tx.biz_bill.updateMany({ where: { id: { in: billIds } }, data: { current_instance_id: null } });
    if (instanceIds.length) await tx.wf_instance.deleteMany({ where: { id: { in: instanceIds } } });
    if (billIds.length) await tx.biz_bill.deleteMany({ where: { id: { in: billIds } } });
    if (follows.length) await tx.crm_follow.deleteMany({ where: { id: { in: follows.map((x) => x.id) } } });
    if (assigns.length) await tx.crm_assign_log.deleteMany({ where: { id: { in: assigns.map((x) => x.id) } } });
    if (leadIds.length) await tx.crm_lead.deleteMany({ where: { id: { in: leadIds } } });
    if (messages.length) await tx.sys_message.deleteMany({ where: { id: { in: messages.map((x) => x.id) } } });
    if (userOrgs.length) await tx.sys_user_org.deleteMany({ where: { id: { in: userOrgs.map((x) => x.id) } } });
    if (userRoles.length) await tx.sys_user_role.deleteMany({ where: { id: { in: userRoles.map((x) => x.id) } } });
    if (contacts.length) await tx.crm_contact.deleteMany({ where: { id: { in: contacts.map((x) => x.id) } } });
    if (allUserIds.length) await tx.sys_user.deleteMany({ where: { id: { in: allUserIds } } });
    if (customerIds.length) await tx.crm_customer.deleteMany({ where: { id: { in: customerIds } } });
    if (auditRows.length) await tx.sys_audit_log.deleteMany({ where: { id: { in: auditRows.map((x) => x.id) } } });
  });
  console.log('\n[APPLIED] 探针数据已清理。');
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => p.$disconnect());
