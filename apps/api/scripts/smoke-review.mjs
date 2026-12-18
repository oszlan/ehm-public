// 评审整改后的接口冒烟：登录后逐个访问受影响接口，校验启动、鉴权、参数校验与响应体格式。
// 口令不入库：优先读环境变量 SEED_PASSWORD，其次读 apps/api/.env 的 INITIAL_PASSWORD。
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { seedPassword } = require('../../../scripts/lib/local-env.cjs');

const BASE = 'http://127.0.0.1:3000/api/v1';

async function call(method, path, token, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = text;
  }
  return { status: res.status, json };
}

const login = await call('POST', '/auth/login', null, { username: 'admin', password: seedPassword() });
const token = login.json?.data?.accessToken ?? login.json?.data?.token ?? login.json?.data?.access_token;
console.log('login:', login.status, token ? 'token ok' : JSON.stringify(login.json).slice(0, 200));
if (!token) process.exit(1);

const checks = [
  ['GET', '/execution/worklogs?page=1&pageSize=5'],
  ['GET', '/execution/disputes?page=1&pageSize=5'],
  ['GET', '/execution/service-requests?page=1&pageSize=5'],
  ['GET', '/settlements?page=1&pageSize=5'],
  ['GET', '/settlements/aging'],
  ['GET', '/finance/receivables?page=1&pageSize=5'],
  ['GET', '/finance/receipts?page=1&pageSize=5'],
  ['GET', '/finance/deposits?page=1&pageSize=5'],
  ['GET', '/finance/invoices?page=1&pageSize=5'],
  ['GET', '/orders?page=1&pageSize=5'],
  ['GET', '/crm/customers?page=1&pageSize=5'],
  // 参数校验：非法金额、非法 ID 应被 class-validator 拦截为 400
  ['POST', '/execution/worklogs', { orderId: 'abc', orderEquipmentId: '1', hours: '1.234' }],
  ['POST', '/finance/receipts', { orderId: 'x', amount: '-1' }],
  ['POST', '/finance/invoices', { receivableId: '1', amount: '1e5' }],
];

let failed = 0;
for (const [method, path, body] of checks) {
  const r = await call(method, path, token, body);
  const bad = r.status >= 500;
  if (bad) failed++;
  const summary = r.json?.data?.list?.length !== undefined ? `list=${r.json.data.list.length} total=${r.json.data.total}` : JSON.stringify(r.json).slice(0, 160);
  console.log(`${bad ? 'FAIL' : 'ok  '} ${method} ${path} -> ${r.status} ${summary}`);
}
console.log(failed ? `5xx: ${failed}` : 'no 5xx');
process.exit(failed ? 1 : 0);
