/**
 * 一次性数据治理脚本：清理历史测试探针脏数据与审计重复行。
 *
 * 范围（仅清理以下探针/历史脏数据，健康业务数据不触碰）：
 *  1. 探针订单：DD-PROBE-*、DD202612130002/3/4、DD202612150002/3/4、FP-TEST-20261215-001；
 *  2. 探针收款：SK2026121500xx 中 1.00 元、PENDING、未关联订单的收款单；
 *  3. 探针押金：YJ-PROBE-* 收入单及其关联退款单；
 *  4. 探针工单/流程实例/任务/表单扩展/变更单/验收/快照/附加项/工时/设备行/核销；
 *  5. 审计重复行：同一 trace_id 同时存在 http 接口留痕与业务行时，删除 http 重复留痕；
 *  6. 探针实体对应的审计业务行与其同 trace 的 http 留痕。
 *
 * 用法：pnpm --filter api exec tsx prisma/cleanup-probe-data.ts [--dry]
 * 脚本幂等：重复执行不会误删健康数据。
 */
import { PrismaClient } from '@prisma/client';

const p = new PrismaClient();
const dryRun = process.argv.includes('--dry');

const PROBE_ORDER_CODES = [
  'DD202612130002', 'DD202612130003', 'DD202612130004',
  'DD202612150002', 'DD202612150003', 'DD202612150004',
  'FP-TEST-20261215-001',
];
const PROBE_DEPOSIT_REFUND_CODES = [
  'YJ202612150007', 'YJ202612150008', 'YJ202612150009', 'YJ202612150010',
  'YJ202612150011', 'YJ202612150012',
];

async function main() {
  const report: Record<string, number> = {};
  const count = (name: string, n: number) => { report[name] = n; };

  // —— 1. 探针订单 ——
  const probeOrders = await p.so_order.findMany({
    where: { OR: [{ code: { startsWith: 'DD-PROBE-' } }, { code: { in: PROBE_ORDER_CODES } }] },
    select: { id: true, code: true },
  });
  const orderIds = probeOrders.map((o) => o.id);
  count('probe_orders', orderIds.length);

  // —— 2. 探针收款：1.00 元、待确认、未关联订单 ——
  const probeReceipts = await p.st_receipt.findMany({
    where: { code: { startsWith: 'SK20261215' }, order_id: null, status: 'PENDING', amount: 1 },
    select: { id: true, code: true },
  });
  const receiptIds = probeReceipts.map((r) => r.id);
  count('probe_receipts', receiptIds.length);

  // —— 3. 探针押金：PROBE 收入单 + 指定退款单 ——
  const probeDeposits = await p.st_deposit.findMany({
    where: { OR: [{ code: { startsWith: 'YJ-PROBE-' } }, { code: { in: PROBE_DEPOSIT_REFUND_CODES } }] },
    select: { id: true, code: true, source_id: true, direction: true },
  });
  const depositIds = probeDeposits.map((d) => d.id);
  count('probe_deposits', depositIds.length);

  // —— 4. 探针工单：关联探针押金/探针订单的工单（健康退款单 YJTS202612150007 保留）——
  const probeBills = await p.biz_bill.findMany({
    where: {
      OR: [
        { type_code: 'DEPOSIT_REFUND', ref_id: { in: depositIds } },
        { type_code: 'ORDER_CHANGE', ref_id: { in: orderIds } },
      ],
    },
    select: { id: true, code: true },
  });
  const billIds = probeBills.map((b) => b.id);
  count('probe_bills', billIds.length);

  const probeInstances = billIds.length
    ? await p.wf_instance.findMany({ where: { bill_id: { in: billIds } }, select: { id: true, bill_id: true } })
    : [];
  const instanceIds = probeInstances.map((i) => i.id);
  count('probe_wf_instances', instanceIds.length);

  // —— 5. 子表归集 ——
  const probeTasks = (instanceIds.length || billIds.length)
    ? await p.wf_task.findMany({ where: { OR: [{ instance_id: { in: instanceIds } }, { bill_id: { in: billIds } }] }, select: { id: true } })
    : [];
  count('probe_wf_tasks', probeTasks.length);

  const billExts = billIds.length
    ? await p.biz_bill_ext.findMany({ where: { bill_id: { in: billIds } }, select: { id: true } })
    : [];
  count('probe_bill_ext', billExts.length);

  const joinCounters = instanceIds.length
    ? await p.wf_join_counter.findMany({ where: { instance_id: { in: instanceIds } }, select: { id: true } })
    : [];
  count('probe_join_counter', joinCounters.length);

  const opLogs = [...new Set([...instanceIds, ...billIds, ...probeTasks.map((t) => t.id)])].length
    ? await p.wf_operation_log.findMany({
        where: { OR: [{ instance_id: { in: instanceIds } }, { bill_id: { in: billIds } }, { task_id: { in: probeTasks.map((t) => t.id) } }] },
        select: { id: true },
      })
    : [];
  count('probe_operation_log', opLogs.length);

  const changes = await p.so_order_change.findMany({
    where: { OR: [{ order_id: { in: orderIds } }, { bill_id: { in: billIds } }] },
    select: { id: true },
  });
  count('probe_order_changes', changes.length);

  const acceptances = orderIds.length ? await p.so_acceptance.findMany({ where: { order_id: { in: orderIds } }, select: { id: true } }) : [];
  count('probe_acceptances', acceptances.length);

  const snapshots = orderIds.length ? await p.so_order_clause_snapshot.findMany({ where: { order_id: { in: orderIds } }, select: { id: true } }) : [];
  count('probe_snapshots', snapshots.length);

  const addons = orderIds.length ? await p.so_order_addon.findMany({ where: { order_id: { in: orderIds } }, select: { id: true } }) : [];
  count('probe_addons', addons.length);

  const worklogs = orderIds.length ? await p.ex_worklog.findMany({ where: { order_id: { in: orderIds } }, select: { id: true } }) : [];
  count('probe_worklogs', worklogs.length);

  const oeRows = orderIds.length ? await p.so_order_equipment.findMany({ where: { order_id: { in: orderIds } }, select: { id: true } }) : [];
  count('probe_order_equipment', oeRows.length);

  const writeoffs = receiptIds.length ? await p.st_writeoff.findMany({ where: { receipt_id: { in: receiptIds } }, select: { id: true } }) : [];
  count('probe_writeoffs', writeoffs.length);

  // —— 6. 审计：探针实体留痕 + 同 trace 的 http 留痕；成对重复 http 行 ——
  // 注意：不同实体表的自增 ID 会互相碰撞，必须按 (target_type, target_id) 分类型匹配，禁止合并 ID 列表。
  const auditTypeSets: Array<{ type: string; ids: bigint[] }> = [
    { type: 'so_order', ids: orderIds },
    { type: 'st_receipt', ids: receiptIds },
    { type: 'st_deposit', ids: depositIds },
    { type: 'biz_bill', ids: billIds },
    { type: 'wf_instance', ids: instanceIds },
    { type: 'wf_task', ids: probeTasks.map((t) => t.id) },
  { type: 'so_order_change', ids: changes.map((x) => x.id) },
  ].filter((x) => x.ids.length > 0);
  const probeAuditRows = await p.sys_audit_log.findMany({
    where: { OR: auditTypeSets.map((x) => ({ target_type: x.type, target_id: { in: x.ids.map((y) => y.toString()) } })) },
    select: { id: true, trace_id: true },
  });
  const probeTraceIds = [...new Set(probeAuditRows.map((r) => r.trace_id).filter((x): x is string => !!x))];
  const probeAuditIds = probeAuditRows.map((r) => r.id);
  if (probeTraceIds.length) {
    const probeTraceHttp = await p.sys_audit_log.findMany({
      where: { module: 'http', trace_id: { in: probeTraceIds } },
      select: { id: true },
    });
    probeAuditIds.push(...probeTraceHttp.map((r) => r.id));
  }
  count('probe_audit_rows', probeAuditIds.length);

  // 成对重复：同 trace 存在业务行时，删除 http 兜底留痕
  const dupHttpRows = await p.$queryRawUnsafe<{ id: number }[]>(`
    SELECT a.id FROM sys_audit_log a
    WHERE a.module = 'http' AND a.trace_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM sys_audit_log b WHERE b.trace_id = a.trace_id AND b.module <> 'http')
  `);
  const dupHttpIds = dupHttpRows.map((r) => r.id);
  count('duplicate_http_audit', dupHttpIds.length);

  if (dryRun) {
    console.log('[DRY] 清理台账：', JSON.stringify(report, null, 2));
    return;
  }

  // —— 按依赖顺序删除（子表 → 押金/收款 → 订单 → 工单/流程 → 审计） ——
  await p.$transaction(async (tx) => {
    if (probeTasks.length) await tx.wf_task.deleteMany({ where: { id: { in: probeTasks.map((t) => t.id) } } });
    if (billExts.length) await tx.biz_bill_ext.deleteMany({ where: { id: { in: billExts.map((x) => x.id) } } });
    if (opLogs.length) await tx.wf_operation_log.deleteMany({ where: { id: { in: opLogs.map((x) => x.id) } } });
    if (joinCounters.length) await tx.wf_join_counter.deleteMany({ where: { id: { in: joinCounters.map((x) => x.id) } } });
    if (writeoffs.length) await tx.st_writeoff.deleteMany({ where: { id: { in: writeoffs.map((x) => x.id) } } });
    if (receiptIds.length) await tx.st_receipt.deleteMany({ where: { id: { in: receiptIds } } });
    // 押金先删退款（OUT），再删收入（IN），解除 source_id 自引用；押金 bill_id 引用工单，须先于工单删除
    const refundIds = probeDeposits.filter((d) => d.direction === 'OUT').map((d) => d.id);
    const inIds = probeDeposits.filter((d) => d.direction !== 'OUT').map((d) => d.id);
    if (refundIds.length) await tx.st_deposit.deleteMany({ where: { id: { in: refundIds } } });
    if (inIds.length) await tx.st_deposit.deleteMany({ where: { id: { in: inIds } } });
    if (changes.length) await tx.so_order_change.deleteMany({ where: { id: { in: changes.map((x) => x.id) } } });
    if (acceptances.length) await tx.so_acceptance.deleteMany({ where: { id: { in: acceptances.map((x) => x.id) } } });
    if (snapshots.length) await tx.so_order_clause_snapshot.deleteMany({ where: { id: { in: snapshots.map((x) => x.id) } } });
    if (addons.length) await tx.so_order_addon.deleteMany({ where: { id: { in: addons.map((x) => x.id) } } });
    if (worklogs.length) await tx.ex_worklog.deleteMany({ where: { id: { in: worklogs.map((x) => x.id) } } });
    if (oeRows.length) await tx.so_order_equipment.deleteMany({ where: { id: { in: oeRows.map((x) => x.id) } } });
    if (orderIds.length) await tx.so_order.deleteMany({ where: { id: { in: orderIds } } });
    // 工单 current_instance_id 引用流程实例，先解除引用再删实例、删工单
    if (billIds.length) await tx.biz_bill.updateMany({ where: { id: { in: billIds } }, data: { current_instance_id: null } });
    if (instanceIds.length) await tx.wf_instance.deleteMany({ where: { id: { in: instanceIds } } });
    if (billIds.length) await tx.biz_bill.deleteMany({ where: { id: { in: billIds } } });
    const auditIds = [...new Set([...probeAuditIds, ...dupHttpIds])];
    if (auditIds.length) await tx.sys_audit_log.deleteMany({ where: { id: { in: auditIds } } });
  });

  console.log('清理台账：', JSON.stringify(report, null, 2));
}

main()
  .catch((e) => { console.error(e); process.exit(1); })
  .finally(() => p.$disconnect());
