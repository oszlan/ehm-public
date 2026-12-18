import { BizException } from '../../common/errors/biz.exception';

type Tx = { $queryRawUnsafe: <T>(q: string, ...a: unknown[]) => Promise<T[]> };

/** 财务单据行锁：核销、抵扣、退款均在事务内先锁行再算余额，防止并发重复核销/退款 */
export async function lockRow(tx: Tx, table: 'st_receipt' | 'st_receivable' | 'st_deposit', id: bigint): Promise<any> {
  const rows = await tx.$queryRawUnsafe<any[]>(`SELECT * FROM ${table} WHERE id = ? FOR UPDATE`, id);
  if (!rows.length) throw BizException.notFound('单据不存在');
  return rows[0];
}
