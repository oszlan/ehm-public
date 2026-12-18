#!/usr/bin/env node
/**
 * 审计防篡改抽样校验（评审 P1-7 配套工具）
 *
 * 用途：按月抽查 sys_audit_log，重算 row_hash，发现被直接改库的行。
 * 用法：node apps/api/scripts/verify-audit-hash.mjs [起始日期 YYYY-MM-DD] [结束日期 YYYY-MM-DD]
 * 依赖：apps/api/.env 中的 DATABASE_URL；需先执行 prisma migrate deploy（存在 row_hash 列）。
 */
import 'dotenv/config';
import { createHash } from 'node:crypto';
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (typeof value === 'object' && value !== null && typeof value.toJSON === 'function') {
    return stableStringify(value.toJSON());
  }
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function rowHash(row) {
  const payload = [
    row.module,
    row.action,
    row.target_type ?? '',
    row.target_id ?? '',
    row.operator_id === null ? '' : String(row.operator_id),
    stableStringify(row.before_json ?? null),
    stableStringify(row.after_json ?? null),
    row.ip ?? '',
    row.user_agent ?? '',
    row.trace_id ?? '',
    row.created_at.toISOString(),
  ].join('|');
  return createHash('sha256').update(payload).digest('hex');
}

async function main() {
  const from = process.argv[2] ? new Date(`${process.argv[2]}T00:00:00+08:00`) : new Date(Date.now() - 30 * 86400000);
  const to = process.argv[3] ? new Date(`${process.argv[3]}T23:59:59+08:00`) : new Date();
  const rows = await prisma.sys_audit_log.findMany({
    where: { created_at: { gte: from, lte: to }, row_hash: { not: null } },
    orderBy: { id: 'asc' },
  });
  let bad = 0;
  for (const row of rows) {
    const expect = rowHash(row);
    if (expect !== row.row_hash) {
      bad += 1;
      console.error(`[MISMATCH] id=${row.id} module=${row.module} action=${row.action} expect=${expect} actual=${row.row_hash}`);
    }
  }
  console.log(`检查区间 ${from.toISOString()} ~ ${to.toISOString()}：共 ${rows.length} 行，异常 ${bad} 行`);
  await prisma.$disconnect();
  process.exitCode = bad > 0 ? 1 : 0;
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exitCode = 2;
});
