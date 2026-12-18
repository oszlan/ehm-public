import { PrismaClient } from '@prisma/client';

/** 一次性校验脚本：确认 seed 的整改项已落库（权限点、单据类型、编号规则、职责分离） */
const prisma = new PrismaClient();

async function main() {
  const perms = await prisma.sys_permission.findMany({ where: { code: { in: ['order:close', 'finance:invoice:red'] } }, select: { code: true } });
  const type = await prisma.biz_bill_type.findUnique({ where: { code: 'SETTLEMENT_ADJUST' }, select: { name: true, hooks: true, flow_schema_id: true, ref_type: true, status: true } });
  const flow = await prisma.biz_flow_schema.findFirst({ where: { code: 'FLOW_SETTLEMENT_ADJUST' }, select: { name: true, status: true } });
  const rule = await prisma.sys_number_rule.findFirst({ where: { biz_type: 'SETTLEMENT_ADJUST' }, select: { prefix: true } });
  const duty = await prisma.$queryRaw<Array<{ role: string; adjust: bigint; writeoff: bigint; confirm: bigint }>>`
    SELECT r.code AS role,
      SUM(p.code = 'settlement:adjust') AS adjust,
      SUM(p.code = 'finance:writeoff') AS writeoff,
      SUM(p.code = 'settlement:confirm') AS confirm
    FROM sys_role r
    JOIN sys_role_permission rp ON rp.role_id = r.id
    JOIN sys_permission p ON p.id = rp.permission_id
    WHERE r.code IN ('GM', 'OPS_DIRECTOR', 'FINANCE')
    GROUP BY r.code`;
  console.log(JSON.stringify({ perms: perms.map((p) => p.code), type: type && { ...type, flow_schema_id: String(type.flow_schema_id) }, flow, rule, duty: duty.map((d) => ({ ...d, adjust: String(d.adjust), writeoff: String(d.writeoff), confirm: String(d.confirm) })) }, null, 2));
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
