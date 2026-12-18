/**
 * 列表/详情里的时间展示统一口径：后端下发 ISO 字符串，界面只显示到分钟（必要时到秒）。
 * 空值统一显示「—」，避免各页面各自写 `String(v).slice(...)` 出现 'undefined'。
 */
export function formatDateTime(v: unknown, opts: { seconds?: boolean; empty?: string } = {}): string {
  const { seconds = false, empty = '—' } = opts;
  if (v === null || v === undefined || v === '') return empty;
  const text = String(v).replace('T', ' ');
  return text.slice(0, seconds ? 19 : 16);
}
