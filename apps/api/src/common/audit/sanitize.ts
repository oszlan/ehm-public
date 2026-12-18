const SECRET = /password|passwd|token|secret|captcha|authorization|jwt/i;
const PII = /phone|mobile|id_?no|id_?card|bank_?account/i;

function maskValue(value: unknown): unknown {
  if (typeof value !== 'string') return '***';
  if (/^1[3-9]\d{9}$/.test(value)) return `${value.slice(0, 3)}****${value.slice(-4)}`;
  if (value.length <= 4) return '***';
  return `${value.slice(0, 2)}***${value.slice(-2)}`;
}

/**
 * 审计脱敏：只隐藏凭据与个人敏感信息，业务编码（如订单号、客户编码）必须保留可追溯性。
 * 深度与数组长度做上限，避免超大请求体撑爆审计表。
 */
export function sanitizeAudit(value: unknown, depth = 0): unknown {
  if (depth > 4 || value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitizeAudit(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET.test(k) ? '***' : PII.test(k) ? maskValue(v) : sanitizeAudit(v, depth + 1);
    }
    return out;
  }
  return value;
}
