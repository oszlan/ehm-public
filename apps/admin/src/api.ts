/**
 * 生产接口适配层
 * ------------------------------------------------------------------
 * 后端为 NestJS `/api/v1`，统一响应 { code, message, data, traceId }；
 * 数据库字段为 snake_case。本文件把生产接口转换为页面使用的视图模型，
 * 页面不直接拼接 URL，也不直接依赖后端字段命名。
 */
const TOKEN_KEY = 'equiphare_token';
const USER_KEY = 'equiphare_user';

export interface CurrentUser {
  id: string;
  name: string;
  type: 'STAFF' | 'CUSTOMER' | 'INTERNAL';
  orgId?: string;
  customerId?: string;
  roles: string[];
  perms: string[];
  dataScope: string;
}

const readUser = () => {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw || raw === 'undefined' || raw === 'null') return null;
  try { return JSON.parse(raw); } catch { localStorage.removeItem(USER_KEY); return null; }
};

export const store = {
  token: localStorage.getItem(TOKEN_KEY) ?? '',
  user: readUser() as CurrentUser | null,
  setLogin(token: string, user: CurrentUser) {
    this.token = token;
    this.user = user;
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  logout() {
    this.token = '';
    this.user = null;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
  can(legacy: string) {
    if (!this.user) return false;
    if (this.user.perms.includes('*')) return true;
    const code = PERM_ALIAS[legacy] ?? legacy;
    return this.user.perms.includes(code) || this.user.perms.includes(legacy);
  },
};

/** 演示期权限码 → 生产权限点 */
export const PERM_ALIAS: Record<string, string> = {
  'dashboard:view': 'report:dashboard',
  'customer:read': 'crm:customer:list',
  'customer:apply': 'crm:lead:create',
  'customer:approve': 'bill:handle',
  'customer:allocate': 'crm:customer:assign',
  'equipment:read': 'equipment:list',
  'contract:read': 'contract:list',
  'contract:create': 'contract:create',
  'order:read': 'order:list',
  'order:approve': 'order:sign',
  'portal:order': 'order:create',
  'worklog:read': 'worklog:list',
  'settlement:read': 'settlement:list',
  'settlement:calc': 'settlement:create',
  'settlement:review': 'settlement:confirm',
  'finance:read': 'finance:receivable:list',
  'finance:receipt': 'finance:receipt:create',
  'finance:writeoff': 'finance:writeoff',
  'flow:read': 'bill:list',
  'flow:audit': 'bill:handle',
  'flow:design': 'engine:flow:update',
  'billtype:manage': 'engine:type:create',
  'report:sales': 'report:sales',
  'report:ar': 'finance:receivable:list',
  'cost:upstream': 'finance:upstream:report',
  'system:user': 'system:user:list',
};

export class ApiError extends Error {
  constructor(public code: number, message: string) {
    super(message);
  }
}

/** 按本地时区取今天（YYYY-MM-DD），避免 UTC 偏移导致起租/补录日默认成昨天 */
export function todayLocal(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

const BASE = '/api/v1';
const d10 = (v: any) => (v ? String(v).slice(0, 10) : v ?? null);
const num = (v: any) => (v === null || v === undefined ? '0' : String(v));
const sum = (arr: any[], f: (x: any) => number) => arr.reduce((a, x) => a + f(x), 0);

/** 403 时不把内部权限码抛给终端用户，统一收敛为友好提示 */
function friendlyError(code: number, message: string): ApiError {
  if (code === 403 || /^无权限[:：]/.test(message ?? '')) {
    return new ApiError(403, '暂无该操作权限，请联系管理员分配');
  }
  return new ApiError(code, message ?? '请求失败');
}

async function raw<T = any>(method: string, url: string, body?: any): Promise<T> {
  const res = await fetch(`${BASE}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(store.token ? { Authorization: `Bearer ${store.token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    store.logout();
    location.hash = '#/login';
    throw new ApiError(401, '登录已过期');
  }
  if (res.status === 403) throw new ApiError(403, '暂无该操作权限，请联系管理员分配');
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!json) return text as unknown as T;
  if (json.code !== 0) throw friendlyError(json.code, json.message ?? '请求失败');
  return json.data as T;
}

function qs(params: Record<string, any>) {
  const p = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  });
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** 按后端 pageSize 上限 200 拉全量，避免前端传 500/1000 触发 400。 */
async function fetchAll<T = any>(url: string, pageSize = 200): Promise<{ list: T[]; total: number }> {
  const path = url.split('?')[0];
  const first = await raw<any>('GET', `${path}${qs({ page: 1, pageSize })}`);
  const total = Number(first.total ?? (first.list ?? []).length);
  const list: T[] = [...(first.list ?? [])];
  while (list.length < total) {
    const next = await raw<any>('GET', `${path}${qs({ page: Math.floor(list.length / pageSize) + 1, pageSize })}`);
    const rows = next.list ?? [];
    if (!rows.length) break;
    list.push(...rows);
  }
  return { list, total };
}

/* ------------------------------ 映射 ------------------------------ */
const ORDER_STATE_IN: Record<string, string> = {
  DRAFT: 'DRAFT', SUBMITTED: 'SUBMITTED', APPROVING: 'APPROVING', APPROVED: 'TO_SIGN', SIGNED: 'TO_PAY',
  RENTING: 'EXECUTING', RETURNING: 'TO_RETURN', SETTLING: 'TO_SETTLE', CLOSED: 'SETTLED',
  REJECTED: 'TERMINATED', CANCELLED: 'TERMINATED',
  // 历史/导入数据可能直接是执行态别名，避免列表出现英文原始码
  RENTED: 'EXECUTING', IN_USE: 'EXECUTING', EXECUTING: 'EXECUTING', TO_SIGN: 'TO_SIGN', TO_PAY: 'TO_PAY',
  TO_RETURN: 'TO_RETURN', TO_SETTLE: 'TO_SETTLE', SETTLED: 'SETTLED', TERMINATED: 'TERMINATED',
};
const ORDER_STATE_OUT: Record<string, string> = {
  APPROVING: 'APPROVING', TO_SIGN: 'APPROVED', TO_PAY: 'SIGNED', EXECUTING: 'RENTING', TO_RETURN: 'RETURNING',
  TO_SETTLE: 'SETTLING', SETTLED: 'CLOSED', TERMINATED: 'CANCELLED', ARCHIVED: 'CLOSED',
};

function mapOrder(o: any) {
  // 签约后押金已满足（含免押）时，“待付款”无实际待办，统一显示“待进场”
  let state = ORDER_STATE_IN[o.status] ?? o.status;
  const depReq = Number(o.deposit_amount ?? 0);
  const depRec = Number(o.deposit_received ?? 0);
  if (state === 'TO_PAY' && depReq <= depRec) state = 'TO_ENTER';
  return {
    ...o,
    order_no: o.code,
    state,
    status: o.status,
    customer_name: o.customerName ?? o.customer_name ?? null,
    project_name: o.siteName ?? o.project_name ?? null,
    sales_name: o.ownerName ?? o.sales_name ?? null,
    equipment_count: o.equipmentCount ?? o.equipment_count ?? 0,
    start_date: d10(o.start_date),
    end_date: d10(o.end_date),
    deposit_amount: num(o.deposit_amount),
    deposit_received: num(o.deposit_received),
    prepay_amount: num(o.prepay_amount ?? 0),
    site_address: o.siteAddress ?? o.site_address ?? '',
    total_amount: num(o.total_amount),
  };
}

function mapDeposit(d: any) {
  const amount = num(d.amount);
  const used = num(d.used_amount ?? 0);
  return {
    ...d,
    amount,
    used_amount: used,
    available: d.available !== undefined ? num(d.available) : Math.max(amount - used, 0),
    pay_at: d10(d.pay_at),
    created_at: d10(d.created_at),
    direction: d.direction ?? 'IN',
    status: d.status,
  };
}

/** 后端规范状态码：IDLE / RESERVED / RENTED / RETURNING / IN_TRANSIT / REPAIRING / MAINTENANCE / OFFLINE / SCRAPPED；IN_USE、DISPATCHING 为历史别名，入库归一为规范码 */
const EQ_STATE_IN: Record<string, string> = {
  IN_USE: 'RENTED', DISPATCHING: 'IN_TRANSIT',
};
const EQ_STATE_OUT: Record<string, string> = {
  IDLE: 'IDLE', IN_USE: 'RENTED', RENTED: 'RENTED', DISPATCHING: 'IN_TRANSIT', IN_TRANSIT: 'IN_TRANSIT',
  RETURNING: 'RETURNING', REPAIRING: 'REPAIRING', MAINTENANCE: 'MAINTENANCE', RESERVED: 'RESERVED',
  OFFLINE: 'OFFLINE', SCRAPPED: 'SCRAPPED',
};
/** 权属来源：SELF/OWN 均为自有，LEASE_IN 为上游租入（OWN 为历史/外部导入别名） */
const EQ_OWNER: Record<string, string> = { SELF: 'SELF', OWN: 'SELF', LEASE_IN: 'LEASE_IN' };
function mapEquipment(e: any) {
  return {
    ...e,
    equip_no: e.code,
    equipment_name: e.name ?? e.equipment_name ?? null,
    owner_type: EQ_OWNER[e.ownership_type] ?? e.ownership_type,
    status: EQ_STATE_IN[e.status] ?? e.status,
    meter_hours: num(e.hour_meter_total),
    customer_name: e.customer_name ?? e.customerName ?? null,
    project_name: e.project_name ?? e.siteName ?? null,
    rent_status: e.rent_status ?? null,
    insurance_due: e.insuranceDue ?? null,
    inspect_due: e.inspectDue ?? null,
  };
}

const AR_STATE: Record<string, string> = { UNRECEIVED: 'OPEN', PENDING: 'OPEN', PARTIAL: 'PARTIAL', RECEIVED: 'CLOSED', WRITTEN_OFF: 'CLOSED', VOID: 'CLOSED' };
function mapReceivable(r: any) {
  return {
    ...r,
    ar_no: r.code,
    ar_type: r.receivable_type,
    received: num(r.received_amount),
    state: AR_STATE[r.status] ?? r.status,
    customer_name: r.customerName ?? null,
    order_no: r.orderCode ?? null,
    due_date: d10(r.due_date),
  };
}

function mapBill(b: any) {
  return {
    ...b,
    biz_no: b.code,
    bill_type: b.typeName ?? b.typeCode,
    initiator_name: b.initiatorName ?? (b.initiatorType === 'CUSTOMER' ? '客户' : '内部'),
    pending_tasks: b.pendingTasks ?? 0,
    created_at: b.createdAt ?? b.created_at,
  };
}

/* --------------------------- 报表/工作台 --------------------------- */
async function dashboard() {
  const d = await raw<any>('GET', '/reports/dashboard');
  const ordersByStatus = d.ordersByStatus ?? {};
  const equipByStatus: Record<string, number> = {};
  Object.entries(d.equipmentByStatus ?? {}).forEach(([k, v]) => {
    const key = EQ_STATE_IN[k] ?? k;
    equipByStatus[key] = (equipByStatus[key] ?? 0) + Number(v);
  });
  const totalAr = Number(d.openReceivableAmount ?? 0);
  return {
    orderCount: Object.values(ordersByStatus).reduce((a: number, v: any) => a + Number(v), 0),
    executingCount: d.rentingOrderCount ?? ordersByStatus.RENTING ?? 0,
    monthlyRent: d.monthlyRent ?? '0',
    receivable: String(Math.max(0, totalAr)),
    todoCount: d.myTodo ?? 0,
    equipmentTotal: d.equipmentTotal ?? 0,
    occupiedEquipment: Number(d.occupiedEquipment ?? 0),
    equipmentByStatus: equipByStatus,
    certWarning: d.certWarnings ?? 0,
    recentOrders: (d.recentOrders ?? []).map((o: any) => ({
      id: o.id,
      order_no: o.code,
      customer_name: o.customerName,
      project_name: o.siteName,
      state: ORDER_STATE_IN[o.status] ?? o.status,
      start_date: d10(o.startDate),
    })),
    monthlyTrend: (d.monthlyTrend ?? []).map((m: any) => ({ month: m.month, hours: m.hours, volume: m.volume })),
    customerCount: d.customerCount ?? 0,
    monthSettlementAmount: d.monthSettlementAmount ?? '0',
  };
}

/* ------------------------------ GET ------------------------------ */
async function get(url: string, params?: Record<string, unknown>): Promise<any> {
  const [path, query = ''] = url.split('?');
  const merged: Record<string, unknown> = { ...Object.fromEntries(new URLSearchParams(query) as any), ...(params ?? {}) };
  const q: Record<string, string> = Object.fromEntries(
    Object.entries(merged)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => [k, String(v)]),
  );

  if (path === '/dashboard') return dashboard();

  if (path === '/customers') {
    const r = await raw<any>('GET', `/crm/customers${qs({ keyword: q.keyword, page: q.page ?? 1, pageSize: q.pageSize ?? 20 })}`);
    return {
      ...r,
      list: (r.list ?? []).map((c: any) => ({
        ...c,
        customer_no: c.code,
        customer_type: c.customerType ?? 'MINING_OWNER',
        credit_level: c.level,
        contact_name: c.contactName,
        contact_phone: c.contactPhone,
        sales_name: c.ownerName,
        order_count: c.orderCount ?? 0,
        ar_balance: c.arBalance ?? '0',
        uscc: c.credit_code,
      })),
    };
  }
  if (path === '/customers/pool') {
    const r = await raw<any>('GET', '/crm/pool?pageSize=200');
    return (r.list ?? []).map((c: any) => ({ ...c, customer_no: c.code, contact_name: null, contact_phone: null }));
  }
  if (/^\/customers\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    const [c, orders, ars] = await Promise.all([
      raw<any>('GET', `/crm/customers/${id}`),
      raw<any>('GET', `/orders?pageSize=200&customerId=${id}`).catch(() => ({ list: [] })),
      raw<any>('GET', '/finance/receivables?pageSize=200').catch(() => ({ list: [] })),
    ]);
    return {
      customer: {
        ...c,
        customer_no: c.code,
        customer_type: c.customerType ?? c.customer_type ?? 'MINING_OWNER',
        credit_level: c.level,
        uscc: c.credit_code,
        legal_person: c.legal_person,
        contact_name: c.contacts?.find((x: any) => x.role === 'ADMIN')?.name ?? c.contacts?.[0]?.name ?? null,
        contact_phone: c.contacts?.find((x: any) => x.role === 'ADMIN')?.phone ?? c.contacts?.[0]?.phone ?? null,
        sales_name: c.ownerName ?? null,
        created_at: d10(c.created_at),
      },
      contacts: c.contacts ?? [],
      follows: c.follows ?? [],
      contracts: c.contracts ?? [],
      sites: c.sites ?? [],
      files: c.files ?? [],
      orders: (orders.list ?? []).filter((o: any) => String(o.customer_id) === String(id)).map(mapOrder),
      receivables: (ars.list ?? []).filter((r: any) => String(r.customer_id) === String(id)).map(mapReceivable),
    };
  }

  if (path === '/applies') {
    const stateToStatus: Record<string, string> = { APPROVING: 'SUBMITTED,APPROVING', APPROVED: 'ADMITTED', REJECTED: 'REJECTED' };
    const r = await raw<any>('GET', `/crm/leads${qs({ pageSize: q.pageSize ?? 50, keyword: q.keyword, status: stateToStatus[q.state ?? ''] })}`);
    return {
      ...r,
      list: (r.list ?? []).map((l: any) => ({
        ...l,
        apply_no: l.code,
        customer_name: l.name,
        customer_type: l.customerType ?? 'MINING_OWNER',
        uscc: l.credit_code,
        sales_name: l.submitterName ?? null,
        qual_files: typeof l.qual_files === 'string' ? l.qual_files : JSON.stringify(l.qual_files ?? []),
        state: l.status === 'ADMITTED' ? 'APPROVED'
          : l.status === 'REJECTED' ? 'REJECTED'
            : l.status === 'CANCELLED' ? 'CANCELLED' : 'APPROVING',
        reject_reason: l.reject_reason ?? null,
      })),
    };
  }

  if (path === '/equipments/cert-warnings') {
    const list = await raw<any[]>('GET', '/equipment/cert-warnings');
    const certLabel: Record<string, string> = { PLATE: '行驶证', INSPECT: '年检报告', INSURANCE: '保险单', SPECIAL: '特种设备检验证', OPERATOR: '操作证', LICENSE: '行驶证', OPERATION: '操作证' };
    return (list ?? []).map((c: any) => ({
      ...c,
      equip_no: c.equipmentCode ?? c.equip_no,
      cert_name: certLabel[c.certType] ?? c.certType,
      expire_date: d10(c.expireDate ?? c.expire_date),
      days_left: c.remainingDays ?? c.days_left,
    }));
  }
  if (path === '/equipments/stats') {
    const r = await raw<any>('GET', '/equipment?page=1&pageSize=200');
    const rows: any[] = r.list ?? [];
    return {
      total: r.total ?? rows.length,
      byStatus: rows.reduce((a: any, x: any) => { const s = EQ_STATE_IN[x.status] ?? x.status; a[s] = (a[s] ?? 0) + 1; return a; }, {}),
      byOwner: rows.reduce((a: any, x: any) => { const o = EQ_OWNER[x.ownership_type] ?? x.ownership_type ?? 'UNKNOWN'; a[o] = (a[o] ?? 0) + 1; return a; }, {}),
    };
  }
  if (path === '/equipments/types') {
    const r = await raw<any>('GET', '/equipment/types');
    return r.list ?? r ?? [];
  }
  if (path === '/equipments') {
    const r = await raw<any>('GET', `/equipment${qs({ keyword: q.keyword, status: q.status ? EQ_STATE_OUT[q.status] : undefined, equipmentType: q.equipmentType, ownershipType: q.ownerType, page: q.page ?? 1, pageSize: q.pageSize ?? 20 })}`);
    return { ...r, list: (r.list ?? []).map(mapEquipment) };
  }
  if (/^\/equipments\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    const e = await raw<any>('GET', `/equipment/${id}`);
    const certs: any[] = e.certs ?? [];
    return {
      equipment: {
        ...mapEquipment(e),
        insurance_due: d10(certs.find((c) => c.cert_type === 'INSURANCE')?.expire_date),
        inspect_due: d10(certs.find((c) => c.cert_type === 'INSPECT')?.expire_date),
        owner_name: e.owner_name ?? null,
        org_name: e.orgName ?? e.org_name ?? null,
      },
      history: [],
      certs,
      typeDef: e.typeDef ?? null,
      files: e.files ?? [],
      statusLogs: e.statusLogs ?? [],
      readings: e.readings ?? [],
      maintenancePlans: e.maintenancePlans ?? [],
      recentRepairs: e.recentRepairs ?? [],
      currentRental: e.currentRental ?? null,
    };
  }

  if (path === '/orders') {
    const page = Number(q.page ?? 1);
    const pageSize = Number(q.pageSize ?? 10);
    const r = await raw<any>('GET', `/orders${qs({ keyword: q.keyword, status: q.state ? ORDER_STATE_OUT[q.state] : undefined, page: q.customerId ? 1 : page, pageSize: q.customerId ? 200 : pageSize })}`);
    let list = (r.list ?? []).map(mapOrder);
    if (q.customerId) {
      list = list.filter((o: any) => String(o.customer_id ?? o.customerId) === String(q.customerId));
      return { list: list.slice((page - 1) * pageSize, page * pageSize), total: list.length, page, pageSize };
    }
    return { ...r, list };
  }
  if (/^\/orders\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    const [o, st, wl] = await Promise.all([
      raw<any>('GET', `/orders/${id}`),
      raw<any>('GET', '/settlements?pageSize=100').catch(() => ({ list: [] })),
      raw<any>('GET', `/execution/worklogs?orderId=${id}&pageSize=200`).catch(() => ({ list: [] })),
    ]);
    const items = (o.items ?? []).map((i: any) => ({
      ...i,
      equipment_id: i.equipment_id,
      equip_no: i.equipmentCode,
      equipment_name: i.equipmentName,
      price_unit: i.rent_type,
      state: i.status === 'RENTING' ? 'IN_USE' : i.status === 'RETURNED' ? 'RETURNED' : 'RESERVED',
    }));
    const addons = (o.addons ?? []).map((a: any) => ({
      ...a,
      service_type: a.addon_type,
      serviceType: a.addon_type,
      price: num(a.unit_price),
      qty: num(a.quantity),
      amount: num(a.amount),
    }));
    const snapshot = o.clauseSnapshot?.snapshot ?? {};
    const clauses = (snapshot.clauses ?? []) as Array<{ code: string; value: string }>;
    const settlements = (st.list ?? [])
      .filter((s: any) => String(s.order_id) === String(id))
      .map((s: any) => ({ ...s, settle_no: s.code, period_start: d10(s.period_start), period_end: d10(s.period_end), state: s.status === 'CONFIRMED' ? '已确认' : s.status === 'VOID' ? '已作废' : '待复核' }));
    const buckets: Record<string, { month: string; hours: number; volume: number; stop_days: number }> = {};
    (wl.list ?? []).forEach((w: any) => {
      const month = d10(w.biz_date)?.slice(0, 7);
      if (!month) return;
      const b = (buckets[month] ??= { month, hours: 0, volume: 0, stop_days: 0 });
      b.hours += Number(w.hours ?? 0);
      b.volume += Number(w.volume ?? 0);
      b.stop_days += Number(w.stop_days ?? 0);
    });
    const contract = {
      contract_no: o.contract_code ?? o.contractCode ?? o.contract?.contract_no ?? '条款快照',
      start_date: d10(o.start_date),
      end_date: d10(o.end_date),
      guarantee_hours: snapshot.guaranteeHours ?? '-',
      guarantee_volume: snapshot.guaranteeVolume ?? '-',
      maintenance_borne: snapshot.maintenanceBorne ?? 'LESSOR',
      spare_borne: snapshot.spareBorne ?? 'LESSOR',
      fault_rule: snapshot.faultRule ?? 'PROPORTION',
      tax_rate: snapshot.taxRate ?? 0.09,
    };
    return {
      order: mapOrder(o),
      equipments: items,
      services: addons,
      addons,
      contract,
      clauses,
      clause_snapshot: snapshot,
      settlements,
      worklogSummary: Object.values(buckets).sort((a, b) => (a.month < b.month ? 1 : -1)),
      tasks: (o.bills ?? []).map((b: any) => ({ id: b.id, bill_no: b.code, bill_type: b.typeCode, state: b.state })),
      bills: o.bills ?? [],
      changes: (o.changes ?? []).map((c: any) => ({ ...c, change_no: c.code, before: c.before_json, after: c.after_json })),
      acceptances: (o.acceptances ?? []).map((a: any) => ({
        ...a,
        accept_type: a.accept_type,
        accept_at: d10(a.accept_at),
        checker_name: a.checker_name,
        hour_meter: a.hour_meter === null || a.hour_meter === undefined ? null : num(a.hour_meter),
        fuel_level: a.fuel_level === null || a.fuel_level === undefined ? null : num(a.fuel_level),
        bill_no: a.billCode ?? null,
        bill_state: a.billState ?? null,
        result: a.result ?? 'PASS',
      })),
      currentRental: o.currentRental ?? null,
    };
  }

  if (/^\/orders\/[^/]+\/deposits$/.test(path)) {
    const id = path.split('/')[2];
    const r = await raw<any>('GET', `/orders/${id}/deposits`);
    const list = Array.isArray(r) ? r : (r.list ?? []);
    return { list: list.map(mapDeposit) };
  }

  if (path === '/contracts/clauses') {
    const r = await raw<any>('GET', `/contract/clauses${qs({ keyword: q.keyword, status: q.status, page: q.page ?? 1, pageSize: q.pageSize ?? 100 })}`);
    return { ...r, list: (r.list ?? []).map((x: any) => ({ ...x, rule_type: x.rule_type, value_type: x.value_type, default_value: x.default_value })) };
  }
  if (path === '/contracts/templates') {
    const r = await raw<any>('GET', `/contract/templates${qs({ keyword: q.keyword, page: q.page ?? 1, pageSize: q.pageSize ?? 100 })}`);
    return { ...r, list: r.list ?? [] };
  }
  if (path === '/contracts/price-policies') {
    const r = await raw<any>('GET', `/contract/price-policies${qs({ status: q.status, page: q.page ?? 1, pageSize: q.pageSize ?? 100 })}`);
    return { ...r, list: r.list ?? [] };
  }
  if (path === '/contracts/types') {
    const r = await raw<any>('GET', '/contract/types');
    return r.list ?? r ?? [];
  }
  if (path === '/contracts') {
    const r = await raw<any>('GET', `/contract/contracts${qs({ pageSize: q.pageSize ?? 50, keyword: q.keyword, status: q.status })}`);
    return {
      ...r,
      list: (r.list ?? []).map((c: any) => {
        let t: any = {};
        try { t = JSON.parse(c.pay_terms ?? '{}'); } catch { t = {}; }
        const fv = c.field_values ?? {};
        return {
          ...c,
          contract_no: c.code,
          contract_type: c.contract_type ?? 'LEASE_MONTH',
          type_name: c.typeName ?? c.contract_type,
          title: [c.customerName, c.siteName, c.typeName ?? '租赁合同'].filter(Boolean).join(' '),
          customer_name: c.customerName ?? '',
          site_name: c.siteName ?? '',
          order_count: c.orderCount ?? 0,
          order_code: c.orderCode ?? null,
          amendment_count: c.amendmentCount ?? 0,
          editable: c.editable === true,
          rent_type: t.rentType ?? 'MONTH',
          guarantee_hours: fv.minHours ?? t.guaranteeHours ?? '-',
          guarantee_volume: fv.minVolume ?? t.guaranteeVolume ?? '-',
          deposit_months: t.depositMonths ?? 2,
          maintenance_borne: fv.maintenanceBearer ?? t.maintenanceBorne ?? 'LESSOR',
          spare_borne: t.spareBorne ?? 'LESSOR',
          fault_rule: fv.faultRule ?? t.faultRule ?? 'PROPORTION',
          tax_rate: t.taxRate ?? 0.09,
          settle_day: fv.billingDay ?? t.settleDay ?? 30,
          start_date: d10(c.start_date),
          end_date: d10(c.end_date),
          clause_json: c.pay_terms,
          field_values: fv,
        };
      }),
    };
  }
  if (/^\/contracts\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    const c = await raw<any>('GET', `/contract/contracts/${id}`);
    return {
      contract: {
        ...c,
        contract_no: c.code,
        type_name: c.type?.name ?? c.contract_type,
        customer_name: c.customer?.name ?? null,
        site_name: c.siteName ?? null,
        start_date: d10(c.start_date),
        end_date: d10(c.end_date),
        sign_date: d10(c.sign_date),
        editable: c.editable === true,
      },
      amendments: c.amendments ?? [],
      files: c.files ?? [],
      customerOrders: c.customerOrders ?? [],
      typeDef: c.type ?? null,
    };
  }

  if (path === '/worklogs') {
    const month = q.month ?? new Date().toISOString().slice(0, 7);
    const r = await raw<any>('GET', `/execution/worklogs${qs({ orderId: q.orderId, page: q.page ?? 1, pageSize: q.pageSize ?? 20, startDate: `${month}-01`, endDate: `${month}-31` })}`);
    return {
      ...r,
      list: (r.list ?? []).map((w: any) => ({
        ...w,
        log_date: d10(w.biz_date),
        work_hours: num(w.hours),
        volume: num(w.volume),
        stop_hours: num(w.stop_hours),
        order_no: w.orderCode ?? w.order_no,
        equip_no: w.equipmentCode ?? w.equip_no,
        equipment_name: w.equipmentName ?? w.equipment_name,
        submitter_name: w.submitterName ?? w.submitter_name,
        stop_reason: w.stop_reason,
        company_confirmed: !!w.confirm_company_at,
        customer_confirmed: !!w.confirm_customer_at,
      })),
    };
  }

  if (path === '/settlements') {
    const r = await raw<any>('GET', `/settlements${qs({ status: q.state, page: q.page ?? 1, pageSize: q.pageSize ?? 10 })}`);
    return {
      ...r,
      list: (r.list ?? []).map((s: any) => ({
        ...s,
        settle_no: s.code,
        state: s.status === 'CONFIRMED' ? 'APPROVED' : s.status === 'VOID' ? 'REJECTED' : s.status,
        customer_name: s.customerName,
        order_no: s.orderCode,
        period_start: d10(s.period_start),
        period_end: d10(s.period_end),
      })),
    };
  }
  if (/^\/settlements\/[^/]+$/.test(path) && path !== '/settlements/aging') {
    const id = path.split('/').pop();
    const s = await raw<any>('GET', `/settlements/${id}`);
    const lines = (s.lines ?? []).map((l: any) => ({
      ...l,
      itemName: l.item_name,
      calcDesc: l.calc_desc,
      inputQty: l.input_qty,
      systemAmount: num(l.system_amount),
      adjustAmount: num(l.adjust_amount),
      finalAmount: num(l.final_amount),
    }));
    return {
      settlement: {
        ...s,
        settle_no: s.code,
        state: s.status === 'CONFIRMED' ? 'APPROVED' : s.status === 'VOID' ? 'REJECTED' : s.status,
        customer_name: s.customerName ?? null,
        order_no: s.orderCode ?? null,
        period_start: d10(s.period_start),
        period_end: d10(s.period_end),
        adjust_amount: num(s.adjust_amount),
        total_amount: num(s.total_amount),
        tax_amount: num(s.tax_amount),
      },
      calc: {
        lines,
        subtotal: num(s.system_amount),
        taxAmount: num(s.tax_amount),
        netAmount: (Number(s.total_amount ?? 0) - Number(s.tax_amount ?? 0)).toFixed(2),
      },
      receivables: s.receivables ?? [],
    };
  }

  if (path === '/receivables') {
    const r = await raw<any>('GET', `/finance/receivables${qs({ status: q.state, page: q.page ?? 1, pageSize: q.pageSize ?? 10 })}`);
    return { ...r, list: (r.list ?? []).map(mapReceivable) };
  }
  if (path === '/deposits') {
    const r = await raw<any>('GET', `/finance/deposits${qs({ page: q.page ?? 1, pageSize: q.pageSize ?? 50 })}`);
    return { ...r, list: (r.list ?? []).map(mapDeposit) };
  }
  if (path === '/finance/summary') {
    const [ars, receipts, deposits] = await Promise.all([
      fetchAll('/finance/receivables'),
      fetchAll('/finance/receipts'),
      fetchAll('/finance/deposits').catch(() => ({ list: [] as any[], total: 0 })),
    ]);
    const arList: any[] = ars.list ?? [];
    const total = sum(arList, (r) => Number(r.amount));
    const received = sum(arList, (r) => Number(r.received_amount));
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const overdue = sum(
      arList.filter((r) => d10(r.due_date) < today && Number(r.amount) - Number(r.received_amount) > 0),
      (r) => Number(r.amount) - Number(r.received_amount),
    );
    const cashThisMonth = sum(
      (receipts.list ?? []).filter((r: any) => r.status === 'CONFIRMED' && d10(r.pay_at) >= monthStart),
      (r: any) => Number(r.amount),
    );
    const depositBalance = sum((deposits.list ?? []).filter((r: any) => r.status === 'RECEIVED'), (r: any) => Number(r.amount));
    return {
      receivable: total.toFixed(2), received: received.toFixed(2), outstanding: (total - received).toFixed(2),
      overdue: overdue.toFixed(2), cashThisMonth: cashThisMonth.toFixed(2), depositBalance: depositBalance.toFixed(2),
    };
  }
  if (path === '/receipts') {
    const r = await raw<any>('GET', '/finance/receipts?pageSize=200');
    return (r.list ?? []).map((x: any) => ({
      ...x,
      receipt_no: x.code,
      receipt_date: d10(x.pay_at),
      customer_name: x.customerName ?? null,
      status: x.status,
      reject_reason: x.reject_reason ?? null,
      amount: num(x.amount),
    }));
  }

  if (path === '/invoices') {
    const r = await raw<any>('GET', `/finance/invoices?pageSize=${q.pageSize ?? 200}`);
    return {
      ...r,
      list: (r.list ?? []).map((x: any) => ({
        ...x,
        invoice_no: x.invoice_no ?? x.code,
        invoice_date: d10(x.invoice_date),
        customer_name: x.customerName ?? null,
        amount: num(x.amount),
      })),
    };
  }

  if (path === '/tasks/mine') {
    const r = await raw<any>('GET', '/engine/tasks/todo');
    return (r.list ?? []).map((t: any) => ({
      ...t,
      title: t.billTitle,
      bill_type: t.typeCode,
      node_name: t.nodeName,
      instance_id: t.billId,
      instance_created: t.createdAt,
      initiator_name: t.initiatorName ?? t.initiator_name ?? (t.initiatorType === 'CUSTOMER' ? '客户' : ''),
      form_fields: t.formFields ?? [],
      form_data: t.formData ?? null,
    }));
  }
  if (path === '/instances') {
    const r = await raw<any>('GET', `/engine/bills${qs({ pageSize: q.pageSize ?? 50 })}`);
    return { ...r, list: (r.list ?? []).map(mapBill) };
  }
  if (/^\/instances\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    const b = await raw<any>('GET', `/engine/bills/${id}`);
    const tasks = (b.tasks ?? []).map((t: any) => ({
      ...t,
      opinion: t.comment,
      action: t.status === 'APPROVED' ? 'APPROVE' : t.status === 'REJECTED' ? 'REJECT' : t.action,
      finished_at: t.completedAt,
    }));
    return {
      ...b,
      instance: {
        ...(b.instance ?? {}),
        state: b.instance?.status === 'FINISHED' ? 'COMPLETED' : b.state,
        current_node: (b.instance?.current_nodes ?? [])[0],
        graph: { nodes: tasks.map((t: any) => ({ id: t.node_key, name: t.node_name, type: 'approve' })) },
      },
      tasks,
    };
  }
  if (path === '/bill-types') {
    try {
      const r = await raw<any>('GET', '/engine/bill-types');
      return (r.list ?? r ?? []).map((t: any) => ({
        ...t,
        module: t.domain,
        need_flow: 1,
        initiators: (t.initiators ?? []).map((x: any) => (typeof x === 'string' ? x : x.type)).join(','),
      }));
    } catch { return []; }
  }
  if (path === '/templates') {
    try {
      const r = await raw<any>('GET', '/engine/flow-schemas?pageSize=200');
      return (r.list ?? r ?? []).map((t: any) => {
        const s = (t.schema_json ?? t.schemaJson ?? {}) as any;
        return {
          ...t,
          bill_type: t.code.replace(/^FLOW_/, ''),
          graph: {
            nodes: (s.nodes ?? []).map((n: any) => {
              const type = String(n.type ?? '').toLowerCase();
              let assigneeType = n.assignee?.type;
              let assigneeValue = n.assignee?.code ?? n.assignee?.userId ?? '';
              if (assigneeType === 'ROLE') assigneeType = 'ROLE';
              if (assigneeType === 'USER') assigneeType = 'SPECIFIC_USER';
              if (assigneeType === 'INITIATOR_LEADER') assigneeType = 'INITIATOR_MANAGER';
              if (assigneeType === 'CUSTOMER_ADMIN') assigneeValue = 'CUSTOMER_ADMIN';
              return {
                id: n.key,
                type,
                name: n.name,
                x: n.x ?? 60,
                y: n.y ?? 160,
                assigneeType,
                assigneeValue,
                multiMode: n.multi?.mode === 'ALL' ? 'AND' : n.multi?.mode === 'SEQUENTIAL' ? 'SEQ' : 'OR',
                joinKey: n.joinKey,
                settings: n.settings,
                timeoutHours: n.timeout?.hours,
                timeoutAction: n.timeout?.action,
              };
            }),
            edges: (s.edges ?? []).map((e: any, i: number) => ({ id: `e${i + 1}`, from: e.from, to: e.to, condition: e.condition, priority: e.priority, isDefault: e.isDefault })),
          },
          state: t.status,
        };
      });
    } catch { return []; }
  }

  if (path === '/report/catalog') return raw<any>('GET', '/reports/catalog');
  if (path === '/report/data') return raw<any>('GET', `/reports/data${qs(q)}`);
  if (path === '/report/dashboards') return raw<any>('GET', '/reports/dashboards');
  if (path === '/report/charts') return raw<any>('GET', '/reports/charts');
  if (path.startsWith('/report/chart-data/')) return raw<any>('GET', `/reports/charts/${path.slice('/report/chart-data/'.length)}/data${qs(q)}`);
  if (path === '/report/overview') {
    return raw<any>('GET', `/reports/overview${qs({ startDate: q.startDate, endDate: q.endDate })}`);
  }
  if (path === '/report/alerts') return raw<any>('GET', '/reports/alerts');
  if (path === '/report/sales') {
    const rows = await raw<any[]>('GET', '/reports/sales-performance');
    return (rows ?? []).map((r: any) => ({
      ...r,
      sales_name: r.name ?? r.salesName,
      org_name: r.orgName ?? '—',
      customer_count: r.customerCount ?? 0,
      order_count: r.orderCount ?? 0,
      executing_count: r.executingCount ?? 0,
      monthly_rent: r.monthlyRent ?? r.orderAmount ?? '0',
      ar_balance: String(Math.max(0, Number(r.openReceivable ?? 0))),
    }));
  }
  if (path === '/report/utilization') {
    const rows = await raw<any[]>('GET', '/reports/rental-rate');
    return (rows ?? []).map((r: any) => ({
      ...r,
      equip_no: r.code,
      owner_type: r.ownershipType ?? 'SELF',
      order_times: r.orderTimes ?? 0,
      rent_days: r.rentedDays,
      total_hours: r.totalHours ?? '0',
      avgHoursPerDay: r.avgHoursPerDay ?? '0',
      utilization: Math.round(Number(r.rate ?? 0) * 100),
    }));
  }
  if (path === '/report/upstream') {
    const rows = await raw<any[]>('GET', '/reports/equipment-profit');
    return (rows ?? []).map((r: any) => ({
      ...r,
      equip_no: r.code,
      owner_type: r.ownershipType,
      lessor_name: r.supplierName ?? '—',
      monthly_cost: r.upstreamCost,
      monthly_income: r.revenue,
      gross_margin: r.grossProfit,
      margin_rate: `${(Number(r.grossMargin ?? 0) * 100).toFixed(1)}%`,
    }));
  }
  if (path === '/ar/aging') {
    const r = await raw<any>('GET', '/settlements/aging');
    const rows = Array.isArray(r) ? r : r.list ?? [];
    return rows.map((x: any) => ({ ...x, ar_no: x.code, customer_name: x.customerName, received: x.received_amount ?? '0' }));
  }

  if (path === '/system/branding') return raw<any>('GET', '/system/branding');
  if (path === '/file-categories') return raw<any[]>('GET', `/system/files/categories${qs({ bizType: q.bizType })}`) ?? [];
  if (path === '/files') return raw<any[]>('GET', `/system/files${qs({ bizType: q.bizType, bizId: q.bizId })}`) ?? [];
  if (path === '/system/configs') return raw<any[]>('GET', `/system/configs${qs({ keyword: q.keyword })}`) ?? [];
  if (path === '/system/dict-types') return raw<any>('GET', `/system/dict-types${qs({ keyword: q.keyword, page: q.page ?? 1, pageSize: q.pageSize ?? 100 })}`);
  if (path === '/system/dict-items') return raw<any>('GET', `/system/dict-items${qs({ dictCode: q.dictCode, keyword: q.keyword, page: q.page ?? 1, pageSize: q.pageSize ?? 200 })}`);
  if (path === '/system/number-rules') return raw<any[]>('GET', '/system/number-rules') ?? [];
  if (path === '/system/notice-templates') return raw<any>('GET', `/system/notice-templates${qs({ keyword: q.keyword, page: q.page ?? 1, pageSize: q.pageSize ?? 50 })}`);

  if (path === '/system/users') {
    const r = await raw<any>(
      'GET',
      `/system/users${qs({
        keyword: q.keyword,
        status: q.status,
        userType: q.userType,
        orgId: q.orgId,
        roleId: q.roleId,
        page: q.page ?? 1,
        pageSize: q.pageSize ?? 20,
      })}`,
    );
    return {
      ...r,
      list: (r.list ?? []).map((u: any) => ({
        ...u,
        real_name: u.name,
        user_type: u.userType === 'INTERNAL' ? 'STAFF' : u.userType,
        role_names: (u.roles ?? []).map((x: any) => x.name ?? x).join('、'),
        org_name: (u.orgs ?? []).map((x: any) => x.name).join(' / '),
        phone: u.phone,
        last_login: u.lastLoginAt,
      })),
    };
  }
  if (/^\/system\/users\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    return raw<any>('GET', `/system/users/${id}`);
  }
  if (path === '/system/customer-accounts') {
    const r = await raw<any>(
      'GET',
      `/system/customer-accounts${qs({
        keyword: q.keyword,
        customerId: q.customerId,
        status: q.status,
        page: q.page ?? 1,
        pageSize: q.pageSize ?? 20,
      })}`,
    );
    return {
      ...r,
      list: (r.list ?? []).map((a: any) => ({
        ...a,
        real_name: a.name,
        customer_name: a.customerName,
        role_label: a.role === 'ADMIN' ? '客户管理员' : '客户经办人',
      })),
    };
  }
  if (path === '/system/roles') {
    const [r, p] = await Promise.all([
      raw<any>('GET', '/system/roles'),
      raw<any>('GET', '/system/permissions/tree').catch(() => []),
    ]);
    const flat: any[] = [];
    const walk = (nodes: any[]) => nodes.forEach((n) => { flat.push({ id: n.id, code: n.code, name: n.name, module: n.code?.split(':')[0], type: n.type, routePath: n.routePath }); if (n.children?.length) walk(n.children); });
    walk(Array.isArray(p) ? p : p.tree ?? p.list ?? []);
    const roles = await Promise.all((r.list ?? r ?? []).map(async (x: any) => ({
      ...x,
      role_name: x.name,
      perms: await raw<any>('GET', `/system/roles/${x.id}/permissions`).catch(() => []),
    })));
    return { roles, perms: flat };
  }
  if (/^\/system\/roles\/[^/]+\/fields$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('GET', `/system/roles/${id}/fields`);
  }
  if (/^\/system\/roles\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    return raw<any>('GET', `/system/roles/${id}`);
  }
  if (path === '/system/orgs') return raw<any>('GET', '/system/orgs/tree');
  if (/^\/system\/orgs\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    return raw<any>('GET', `/system/orgs/${id}`);
  }
  if (path === '/system/audit-logs')
    return raw<any>(
      'GET',
      `/system/audit-logs${qs({
        page: q.page ?? 1,
        pageSize: q.pageSize ?? 50,
        keyword: q.keyword,
        module: q.module,
        startDate: q.startDate,
        endDate: q.endDate,
      })}`,
    );

  return raw<any>('GET', url);
}

/* ------------------------------ POST ------------------------------ */
async function post(url: string, body?: any): Promise<any> {
  const [path] = url.split('?');

  if (path === '/auth/login') {
    const r = await raw<any>('POST', '/auth/login', body);
    const p = r.profile;
    const user: CurrentUser = {
      id: p.userId,
      name: p.name,
      type: p.type,
      orgId: p.primaryOrgId,
      customerId: p.customerId,
      roles: p.roles ?? [],
      perms: p.perms ?? [],
      dataScope: (p.dataScopes ?? ['SELF'])[0],
    };
    store.setLogin(r.accessToken, user);
    return { token: r.accessToken, user, mustChangePassword: r.mustChangePassword === true };
  }

  if (path === '/auth/change-password') {
    const r = await raw<any>('POST', '/auth/change-password', body);
    const p = r.profile;
    const user: CurrentUser = {
      id: p.userId,
      name: p.name,
      type: p.type,
      orgId: p.primaryOrgId,
      customerId: p.customerId,
      roles: p.roles ?? [],
      perms: p.perms ?? [],
      dataScope: (p.dataScopes ?? ['SELF'])[0],
    };
    store.setLogin(r.accessToken, user);
    return { token: r.accessToken, user, mustChangePassword: false };
  }

  if (path === '/customers/import') return raw<any>('POST', '/crm/customers/import', body);
  if (path === '/customers') {
    return raw<any>('POST', '/crm/customers', {
      name: body.name,
      shortName: body.shortName,
      creditCode: body.creditCode,
      customerType: body.customerType,
      legalPerson: body.legalPerson,
      regCapital: body.regCapital || undefined,
      industry: body.industry,
      source: 'DIRECT',
      website: body.website,
      employeeCount: body.employeeCount || undefined,
      riskLevel: body.riskLevel,
      riskNote: body.riskNote,
      level: body.level,
      ownerUserId: body.ownerUserId || undefined,
      orgId: body.orgId || undefined,
      province: body.province,
      city: body.city,
      address: body.address,
      invoiceTitle: body.invoiceTitle,
      invoiceTaxNo: body.invoiceTaxNo,
      invoiceBank: body.invoiceBank,
      invoiceAccount: body.invoiceAccount,
      creditLimit: body.creditLimit || 0,
      settledCycle: body.settledCycle,
      contactName: body.contactName,
      contactPhone: body.contactPhone,
      contactPosition: body.contactPosition,
      remark: body.remark,
      profileJson: body.profileJson,
    });
  }
  if (/^\/customers\/[^/]+\/contacts$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/crm/customers/${id}/contacts`, {
      name: body.name, phone: body.phone, position: body.position, role: body.role ?? 'STAFF',
    });
  }
  if (path === '/equipments/types') return raw<any>('POST', '/equipment/types', body);
  if (path === '/contracts/clauses') return raw<any>('POST', '/contract/clauses', body);
  if (path === '/contracts/templates') return raw<any>('POST', '/contract/templates', body);
  if (/^\/contracts\/templates\/[^/]+\/publish$/.test(path)) return raw<any>('POST', `/contract/templates/${path.split('/')[3]}/publish`);
  if (/^\/contracts\/templates\/[^/]+\/revision$/.test(path)) return raw<any>('POST', `/contract/templates/${path.split('/')[3]}/revision`, body);
  if (path === '/contracts/price-policies') return raw<any>('POST', '/contract/price-policies', body);
  if (path === '/contracts/types') return raw<any>('POST', '/contract/types', body);
  if (/^\/contracts\/[^/]+\/amendments$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/contract/contracts/${id}/amendments`, body);
  }
  if (/^\/contracts\/[^/]+\/sign$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/contract/contracts/${id}/sign`, body);
  }
  if (/^\/contracts\/[^/]+\/terminate$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/contract/contracts/${id}/terminate`, body);
  }
  if (/^\/contracts\/amendments\/[^/]+\/sign$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('POST', `/contract/amendments/${id}/sign`);
  }
  if (/^\/orders\/[^/]+\/change$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/orders/${id}/change`, body);
  }
  if (/^\/orders\/changes\/[^/]+\/cancel$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('POST', `/orders/changes/${id}/cancel`, body);
  }
  if (path === '/upload') {
    const form = new FormData();
    form.append('file', body.file);
    const res = await fetch(`${BASE}/system/files${qs({
      bizType: body.bizType,
      bizId: body.bizId,
      category: body.category,
      certNo: body.certNo,
      certIssuer: body.certIssuer,
      validFrom: body.validFrom,
      validUntil: body.validUntil,
      sourceNote: body.sourceNote,
    })}`, {
      method: 'POST',
      headers: store.token ? { Authorization: `Bearer ${store.token}` } : {},
      body: form,
    });
    const json = await res.json();
    if (json.code !== 0) throw new ApiError(json.code, json.message ?? '上传失败');
    return json.data;
  }

  if (path === '/applies') {
    return raw<any>('POST', '/crm/leads', {
      name: body.customerName,
      customerType: body.customerType,
      creditCode: body.uscc,
      legalPerson: body.legalPerson,
      contactName: body.contactName,
      contactPhone: body.contactPhone,
      address: body.address,
      qualFiles: body.qualFiles,
    });
  }
  if (/^\/applies\/[^/]+\/approve$/.test(path)) {
    const id = path.split('/')[2];
    const r = await raw<any>('POST', `/crm/leads/${id}/decide`, { approve: body.approve !== false, reason: body.reason ?? '' });
    return r;
  }
  if (/^\/customers\/[^/]+\/allocate$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/crm/customers/${id}/assign`, { toUserId: body.salesUserId });
  }

  if (/^\/equipments\/[^/]+\/certs$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/equipment/${id}/certs`, body);
  }
  // 证照编辑走 put()；此处保留 POST 新增证照
  if (path === '/equipments') {
    const payload: any = {
      name: body.name, category: body.category, equipmentType: body.equipmentType,
      brand: body.brand, model: body.model, tonnage: body.tonnage || undefined,
      plateNo: body.plateNo, ownershipType: body.ownerType ?? 'SELF',
      sn: body.sn, engineNo: body.engineNo, assetNo: body.assetNo, color: body.color,
      conditionGrade: body.conditionGrade, emissionStandard: body.emissionStandard, fuelType: body.fuelType,
      operatingWeight: body.operatingWeight || undefined, ratedPower: body.ratedPower || undefined,
      bucketCapacity: body.bucketCapacity || undefined, loadCapacity: body.loadCapacity || undefined,
      maxLift: body.maxLift || undefined, dimensions: body.dimensions,
      attributes: body.attributes ?? {},
      ownerName: body.ownerName, ownerContact: body.ownerContact,
      purchaseDate: body.purchaseDate || undefined, purchasePrice: body.purchasePrice || undefined,
      purchaseVendor: body.purchaseVendor, warrantyEnd: body.warrantyEnd || undefined,
      insuranceCompany: body.insuranceCompany, insuranceNo: body.insuranceNo,
      factoryYear: body.factoryYear || undefined, hourMeterTotal: body.hourMeterTotal || undefined,
      nextMaintenanceHours: body.nextMaintenanceHours || undefined,
      gpsNo: body.gpsNo, orgId: body.orgId || undefined, remark: body.remark,
    };
    if (body.ownerType === 'LEASE_IN') {
      payload.leaseInPrice = body.leaseInPrice ?? body.monthlyCost ?? undefined;
      payload.leaseInUnit = body.leaseInUnit ?? 'MONTH';
      payload.ownerName = body.ownerName;
      payload.ownerContact = body.ownerContact;
    }
    const eq = await raw<any>('POST', '/equipment', payload);
    const certs = [
      body.insuranceDue ? { certType: 'INSURANCE', certNo: `BX-${eq.code}`, expireDate: body.insuranceDue, startDate: new Date().toISOString().slice(0, 10) } : null,
      body.inspectDue ? { certType: 'INSPECT', certNo: `JC-${eq.code}`, expireDate: body.inspectDue, startDate: new Date().toISOString().slice(0, 10) } : null,
    ].filter(Boolean);
    for (const c of certs) await raw<any>('POST', `/equipment/${eq.id}/certs`, c);
    return eq;
  }

  if (path === '/orders') {
    const items = (body.equipments ?? []).map((e: any) => ({ equipmentId: e.equipmentId, unitPrice: e.unitPrice, rentType: e.priceUnit ?? body.rentType }));
    const addons = (body.services ?? []).map((s: any) => ({
      addonType: s.serviceType,
      name: ADDON_NAME[s.serviceType] ?? s.serviceType,
      priceType: s.serviceType === 'FUEL' ? 'PER_LITER' : s.serviceType === 'TRANSPORT' || s.serviceType === 'SPARE' ? 'FIXED' : 'PER_MONTH',
      unitPrice: s.price,
      quantity: s.qty,
    }));
    const created = await raw<any>('POST', '/orders', {
      customerId: body.customerId, contractId: body.contractId || undefined, rentType: body.rentType,
      settleMode: body.settleMode || undefined,
      startDate: body.startDate, endDate: body.endDate, depositAmount: body.depositAmount,
      estimatedAmount: body.estimatedAmount || undefined,
      siteName: body.projectName, siteAddress: body.siteAddress, items, addons, clauses: body.clauses ?? [],
      // 前端按“先建草稿、再按用户动作提交”两步编排；禁止后端按默认值自动提交，避免重复提交与响应 ID 口径不一致。
      submit: false,
    });
    return { ...created, id: created.id ?? created.orderId };
  }
  if (/^\/orders\/[^/]+\/submit$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/orders/${id}/submit`);
  }
  if (/^\/orders\/[^/]+\/items\/[^/]+$/.test(path)) {
    const [, , id, , itemId] = path.split('/');
    return raw<any>('DELETE', `/orders/${id}/items/${itemId}`);
  }
  if (/^\/orders\/[^/]+\/items$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/orders/${id}/items`, body);
  }
  if (/^\/orders\/[^/]+\/transition$/.test(path)) {
    const id = path.split('/')[2];
    // TO_PAY 是前端展示态，对应后端“合同签署完成、等待押金/预付款核销”的 SIGNED 状态。
    if (body.to === 'TO_PAY' || body.to === 'SIGNED') {
      return raw<any>('POST', `/orders/${id}/sign`, { signDate: body.signDate ?? new Date().toISOString().slice(0, 10) });
    }
    if (body.to === 'CANCELLED' || body.to === 'TERMINATED') {
      return raw<any>('POST', `/orders/${id}/cancel`, { reason: body.reason || '后台取消' });
    }
    if (body.to === 'EXECUTING' || body.to === 'TO_RETURN' || body.to === 'TO_SETTLE') {
      throw new Error('设备进退场必须通过进退场验收及对应审批流程，不能直接修改订单状态');
    }
    throw new Error('该状态流转需通过单据流程处理');
  }

  // 进退场验收：前端按设备行发起，后端建 so_acceptance 并发起 CHECK_IN / CHECK_OUT 流程
  if (/^\/orders\/[^/]+\/acceptances$/.test(path)) {
    const id = path.split('/')[2];
    const r = await raw<any>('POST', `/orders/${id}/acceptances`, {
      acceptType: body.acceptType,
      orderEquipmentId: body.orderEquipmentId,
      acceptAt: body.acceptAt || undefined,
      checkItems: body.checkItems ?? {},
      hourMeter: body.hourMeter === '' || body.hourMeter === undefined ? undefined : String(body.hourMeter),
      fuelLevel: body.fuelLevel === '' || body.fuelLevel === undefined ? undefined : String(body.fuelLevel),
      result: body.result ?? 'PASS',
      issueDesc: body.issueDesc || undefined,
      remark: body.remark || undefined,
      photoIds: Array.isArray(body.photoIds) && body.photoIds.length ? body.photoIds.map((x: any) => String(x)) : undefined,
      signatureFileId: body.signatureFileId ? String(body.signatureFileId) : undefined,
    });
    return { acceptanceId: r.acceptanceId, billNo: r.bill?.code, billId: r.bill?.billId };
  }

  // 押金收款登记（财务），登记后走 DEPOSIT_RECEIPT 审批，通过后回写订单已收押金
  if (path === '/deposits') {
    const r = await raw<any>('POST', '/finance/deposits', {
      orderId: body.orderId, amount: body.amount, payMethod: body.payMethod ?? 'TRANSFER',
      payAt: body.payAt || undefined, remark: body.remark || undefined,
    });
    return { depositId: r.depositId, code: r.code, billNo: r.bill?.code };
  }
  if (/^\/deposits\/[^/]+\/submit$/.test(path)) {
    const id = path.split('/')[2];
    const r = await raw<any>('POST', `/finance/deposits/${id}/submit`);
    return { depositId: r.depositId, billNo: r.bill?.code ?? r.billId };
  }
  if (/^\/deposits\/[^/]+\/refund$/.test(path)) {
    const id = path.split('/')[2];
    const r = await raw<any>('POST', `/finance/deposits/${id}/refund`, { amount: body.amount || undefined, reason: body.reason });
    return { depositId: r.depositId ?? r.id, code: r.code, billNo: r.bill?.code };
  }

  if (path === '/worklogs') {
    const order = await raw<any>('GET', `/orders/${body.orderId}`);
    const items = order.items ?? [];
    const item = items.find((i: any) => String(i.equipment_id) === String(body.equipmentId))
      ?? items.find((i: any) => String(i.equipmentCode) === String(body.equipmentId));
    if (!item) throw new Error('订单中不存在该设备');
    return raw<any>('POST', '/execution/worklogs', {
      orderId: body.orderId, orderEquipmentId: item.id, bizDate: body.logDate,
      hours: body.workHours || 0, volume: body.volume || 0,
      stopHours: body.stopHours ?? body.stopDays ?? 0, stopReason: body.stopReason || undefined, source: 'MANUAL',
    });
  }

  if (/^\/worklogs\/[^/]+\/confirm$/.test(path)) {
    const id = path.split('/')[2];
    const r = await raw<any>('POST', `/execution/worklogs/${id}/confirm`);
    return { id: String(r.id ?? id), status: r.status };
  }

  if (path === '/settlements/preview') {
    return raw<any>('POST', '/settlements/preview', { orderId: body.orderId, periodStart: body.periodStart, periodEnd: body.periodEnd });
  }
  if (path === '/settlements') {
    const r = await raw<any>('POST', '/settlements', { orderId: body.orderId, periodStart: body.periodStart, periodEnd: body.periodEnd });
    return { ...r, settleNo: r.code, id: r.settlementId };
  }
  if (/^\/settlements\/[^/]+\/adjust$/.test(path)) {
    const id = path.split('/')[2];
    const detail = await raw<any>('GET', `/settlements/${id}`);
    const line = (detail.lines ?? [])[0];
    if (!line) throw new Error('结算单没有可调整明细');
    const r = await raw<any>('POST', `/settlements/${id}/lines/${line.id}/adjust`, { adjustAmount: body.amount, reason: body.reason });
    return { ...r, needSecondApprove: !!r.needApproval };
  }
  if (/^\/settlements\/[^/]+\/review$/.test(path)) {
    const id = path.split('/')[2];
    if (!body.approve) return raw<any>('POST', `/settlements/${id}/reject`, { reason: body.remark ?? '' });
    const r = await raw<any>('POST', `/settlements/${id}/confirm`);
    return { ...r, arNo: r.code ?? r.receivableCode };
  }

  if (path === '/receipts') {
    return raw<any>('POST', '/finance/receipts', {
      customerId: body.customerId, amount: body.amount, payMethod: body.payMethod, payAt: body.receiptDate, remark: body.remark,
    });
  }
  if (/^\/receipts\/[^/]+\/confirm$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/finance/receipts/${id}/confirm`, {});
  }
  if (/^\/receipts\/[^/]+\/reject$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/finance/receipts/${id}/reject`, { reason: body.reason });
  }
  if (path === '/invoices') {
    // 开票申请：金额不得超过该客户可开票余额，后端校验并做价税分离
    return raw<any>('POST', '/finance/invoices', {
      customerId: body.customerId,
      amount: String(body.amount),
      orderId: body.orderId || undefined,
      settlementId: body.settlementId || undefined,
      taxRate: body.taxRate || undefined,
      remark: body.remark || undefined,
    });
  }
  if (/^\/invoices\/[^/]+\/issue$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/finance/invoices/${id}/issue`, { invoiceNo: body.invoiceNo, invoiceDate: body.invoiceDate });
  }
  if (/^\/invoices\/[^/]+\/red$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/finance/invoices/${id}/red`, { reason: body.reason });
  }
  if (/^\/receipts\/[^/]+\/writeoff$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('POST', `/finance/receipts/${id}/writeoff`, { receivableId: body.receivableId, amount: body.amount });
  }

  if (/^\/tasks\/[^/]+\/handle$/.test(path)) {
    const id = path.split('/')[2];
    const r = await raw<any>('POST', `/engine/tasks/${id}/complete`, { action: body.action, comment: body.opinion ?? '' });
    const finishedStates = new Set(['COMPLETED', 'APPROVED', 'FINISHED', 'PASS']);
    return {
      ...r,
      instanceState: finishedStates.has(r.billState) || finishedStates.has(r.instanceStatus) ? 'COMPLETED' : undefined,
      nextNode: (r.nextNodeNames ?? []).join('、') || undefined,
      waiting: Array.isArray(r.waitingNodeNames) && r.waitingNodeNames.length ? r.waitingNodeNames : undefined,
    };
  }

  if (path === '/templates') {
    const code = `FLOW_${body.billType}`;
    const schema = {
      code,
      name: body.name ?? `FLOW_${body.billType}`,
      version: 1,
      nodes: (body.graph?.nodes ?? []).map((n: any) => {
        const type = String(n.type ?? '').toUpperCase();
        const node: any = { key: n.id, name: n.name, type, x: n.x ?? 60, y: n.y ?? 160 };
        if (type === 'APPROVE') {
          const at = n.assigneeType;
          if (at === 'SPECIFIC_USER') node.assignee = { type: 'USER', userId: String(n.assigneeValue ?? '') };
          else if (at === 'INITIATOR_MANAGER') node.assignee = { type: 'INITIATOR_LEADER' };
          else if (at === 'CUSTOMER_ADMIN') node.assignee = { type: 'CUSTOMER_ADMIN' };
          else node.assignee = { type: 'ROLE', code: String(n.assigneeValue ?? '') };
          node.multi = { mode: n.multiMode === 'AND' ? 'ALL' : n.multiMode === 'SEQ' ? 'SEQUENTIAL' : 'SINGLE' };
          if (n.timeoutHours) node.timeout = { hours: Number(n.timeoutHours), action: n.timeoutAction ?? 'REMIND' };
        }
        if (type === 'PARALLEL_SPLIT' || type === 'PARALLEL_JOIN') node.joinKey = n.joinKey || n.id;
        return node;
      }),
      edges: (body.graph?.edges ?? []).map((e: any, i: number) => ({
        from: e.from, to: e.to, priority: e.priority ?? i + 1,
        ...(e.condition ? { condition: e.condition } : {}),
        ...(e.isDefault ? { isDefault: true } : {}),
      })),
      settings: { rejectTo: 'START', allowAddSign: true, allowTransfer: true, allowWithdraw: true },
    };
    const list = await raw<any>('GET', `/engine/flow-schemas?keyword=${encodeURIComponent(code)}&pageSize=50`).catch(() => ({ list: [] }));
    const existing = (list.list ?? []).find((x: any) => x.code === code);
    let id = existing?.id;
    if (!existing) {
      const created = await raw<any>('POST', '/engine/flow-schemas', { code, name: schema.name, schema, remark: '拖拽设计器发布' });
      id = created.id;
    } else {
      if (existing.status === 'PUBLISHED') {
        const draft = await raw<any>('POST', `/engine/flow-schemas/${id}/rollback`);
        id = draft.id;
      }
      await raw<any>('PUT', `/engine/flow-schemas/${id}`, { schema });
    }
    return raw<any>('POST', `/engine/flow-schemas/${id}/publish`);
  }

  if (path === '/contracts') {
    return raw<any>('POST', '/contract/contracts', {
      customerId: body.customerId,
      contractType: body.contractType ?? 'LEASE_MONTH',
      fieldValues: body.fieldValues ?? {},
      orderId: body.orderId || undefined,
      startDate: body.startDate,
      endDate: body.endDate,
      signDate: body.signDate || undefined,
      depositAmount: body.depositAmount ?? 0,
      amount: body.amount ?? 0,
      payTerms: JSON.stringify({
        title: body.title,
        rentType: body.rentType,
        depositMonths: body.depositMonths,
        guaranteeHours: body.guaranteeHours,
        guaranteeVolume: body.guaranteeVolume,
        maintenanceBorne: body.maintenanceBorne,
        faultRule: body.faultRule,
      }),
      remark: body.title || body.remark,
    });
  }

  if (path === '/system/users') {
    return raw<any>('POST', '/system/users', {
      username: body.username,
      name: body.realName ?? body.name,
      phone: body.phone || undefined,
      email: body.email || undefined,
      password: body.password || undefined,
      userType: body.userType ?? 'INTERNAL',
      isSuper: body.isSuper ? 1 : 0,
      orgIds: body.orgIds ?? [body.orgId],
      primaryOrgId: body.primaryOrgId ?? body.orgId,
      roleIds: body.roleIds ?? [body.roleId],
      remark: body.remark || undefined,
    });
  }
  if (path === '/system/orgs') {
    return raw<any>('POST', '/system/orgs', {
      code: body.code,
      name: body.name,
      parentId: body.parentId || undefined,
      type: body.type ?? 'COMPANY',
      leaderUserId: body.leaderUserId || undefined,
      isAccountingUnit: body.isAccountingUnit ? 1 : 0,
      sort: body.sort ?? 0,
      remark: body.remark || undefined,
    });
  }
  if (path === '/system/roles') {
    return raw<any>('POST', '/system/roles', {
      code: body.code,
      name: body.name,
      dataScope: body.dataScope,
      sort: body.sort ?? 0,
      remark: body.remark || undefined,
    });
  }
  if (path === '/system/customer-accounts') {
    return raw<any>('POST', '/system/customer-accounts', {
      customerId: body.customerId,
      name: body.name,
      phone: body.phone,
      position: body.position || undefined,
      role: body.role ?? 'STAFF',
    });
  }
  if (/^\/system\/customer-accounts\/[^/]+\/status$/.test(path)) {
    return raw<any>('POST', path, { status: body.status });
  }

  if (path === '/bill-types') {
    return raw<any>('POST', '/engine/bill-types', {
      code: body.code, name: body.name, domain: body.module,
      initiators: String(body.initiators).split(',').map((t) => ({ type: t })),
    });
  }

  return raw<any>('POST', url, body);
}

const ADDON_NAME: Record<string, string> = {
  OPERATOR: '操作手服务', SPARE: '备品备件', FUEL: '代加油', TRANSPORT: '进退场运输', MAINT: '包干维保',
};

async function put(url: string, body?: any): Promise<any> {
  const [path] = url.split('?');
  // 证照编辑：/equipments/certs/:id → PUT /equipment/certs/:id（证照以自身主键定位）
  if (/^\/equipments\/certs\/[^/]+$/.test(path)) {
    const certId = path.split('/')[3];
    return raw<any>('PUT', `/equipment/certs/${certId}`, body);
  }
  if (/^\/customers\/[^/]+$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('PUT', `/crm/customers/${id}`, {
      name: body.name, shortName: body.shortName, creditCode: body.creditCode,
      customerType: body.customerType, legalPerson: body.legalPerson, regCapital: body.regCapital,
      industry: body.industry, website: body.website, employeeCount: body.employeeCount,
      riskLevel: body.riskLevel, riskNote: body.riskNote, level: body.level, status: body.status,
      ownerUserId: body.ownerUserId, province: body.province, city: body.city, address: body.address,
      invoiceTitle: body.invoiceTitle, invoiceTaxNo: body.invoiceTaxNo, invoiceBank: body.invoiceBank,
      invoiceAccount: body.invoiceAccount, creditLimit: body.creditLimit, settledCycle: body.settledCycle,
      remark: body.remark, profileJson: body.profileJson,
    });
  }
  if (/^\/equipments\/[^/]+$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('PUT', `/equipment/${id}`, body);
  }
  if (path === '/contracts/types') return raw<any>('POST', '/contract/types', body);
  if (/^\/contracts\/types\/[^/]+$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('PUT', `/contract/types/${id}`, body);
  }
  if (path === '/equipments/types') return raw<any>('POST', '/equipment/types', body);
  if (/^\/equipments\/types\/[^/]+$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('PUT', `/equipment/types/${id}`, body);
  }
  if (/^\/contracts\/clauses\/[^/]+$/.test(path)) {
    return raw<any>('PUT', `/contract/clauses/${path.split('/')[3]}`, body);
  }
  if (/^\/contracts\/templates\/[^/]+$/.test(path)) {
    return raw<any>('PUT', `/contract/templates/${path.split('/')[3]}`, body);
  }
  if (/^\/contracts\/price-policies\/[^/]+$/.test(path)) {
    return raw<any>('PUT', `/contract/price-policies/${path.split('/')[3]}`, body);
  }
  if (/^\/equipments\/[^/]+\/main-photo$/.test(path)) {
    return raw<any>('PUT', `/equipment/${path.split('/')[2]}/main-photo`, body);
  }
  if (/^\/contracts\/[^/]+$/.test(path)) {
    const id = path.split('/')[2];
    return raw<any>('PUT', `/contract/contracts/${id}`, body);
  }
  if (/^\/system\/roles\/[^/]+\/perms$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('POST', `/system/roles/${id}/permissions`, { ids: body?.perms ?? body?.ids ?? [] });
  }
  if (/^\/system\/roles\/[^/]+\/fields$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('POST', `/system/roles/${id}/fields`, body);
  }
  if (/^\/system\/users\/[^/]+\/status$/.test(path)) {
    const id = path.split('/')[3];
    return raw<any>('POST', `/system/users/${id}/status`, body);
  }
  if (/^\/system\/orgs\/[^/]+$/.test(path)) {
    return raw<any>('PUT', path, {
      code: body.code,
      name: body.name,
      parentId: body.parentId || undefined,
      type: body.type,
      leaderUserId: body.leaderUserId || undefined,
      isAccountingUnit: body.isAccountingUnit ? 1 : 0,
      sort: body.sort ?? 0,
      remark: body.remark || undefined,
      status: body.status,
    });
  }
  return raw<any>('PUT', path, body);
}

async function del(url: string): Promise<any> {
  const [path] = url.split('?');
  if (/^\/files\/[^/]+$/.test(path)) return raw<any>('DELETE', `/system${path}`);
  return raw<any>('DELETE', path);
}

async function downloadFile(id: string, filename?: string) {
  const res = await fetch(`${BASE}/system/files/${id}/download`, {
    headers: store.token ? { Authorization: `Bearer ${store.token}` } : {},
  });
  if (!res.ok) throw new Error('附件下载失败');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'attachment';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

async function fileObjectUrl(id: string) {
  const res = await fetch(`${BASE}/system/files/${id}/download`, {
    headers: store.token ? { Authorization: `Bearer ${store.token}` } : {},
  });
  if (!res.ok) return '';
  return URL.createObjectURL(await res.blob());
}

export const api = {
  get,
  post,
  put,
  del,
  downloadFile,
  fileObjectUrl,
  getRaw: <T = any>(url: string) => raw<T>('GET', url),
  postRaw: <T = any>(url: string, body?: any) => raw<T>('POST', url, body),
};

export function money(v: any) {
  const n = Number(v ?? 0);
  return n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const ORDER_STATE: Record<string, { label: string; type: string }> = {
  DRAFT: { label: '草稿', type: 'info' },
  SUBMITTED: { label: '已提交', type: 'warning' },
  APPROVING: { label: '审批中', type: 'warning' },
  APPROVED: { label: '已批准', type: 'warning' },
  SIGNED: { label: '已签约', type: 'warning' },
  TO_SIGN: { label: '待签约', type: 'warning' },
  TO_PAY: { label: '待付款', type: 'warning' },
  TO_ENTER: { label: '待进场', type: 'info' },
  RENTING: { label: '执行中', type: 'success' },
  EXECUTING: { label: '执行中', type: 'success' },
  RETURNING: { label: '退场中', type: 'warning' },
  TO_RETURN: { label: '待退场', type: 'warning' },
  SETTLING: { label: '结算中', type: 'warning' },
  TO_SETTLE: { label: '待结算', type: 'warning' },
  CLOSED: { label: '已关闭', type: 'info' },
  SETTLED: { label: '已结算', type: 'success' },
  ARCHIVED: { label: '已归档', type: 'info' },
  REJECTED: { label: '已驳回', type: 'danger' },
  CANCELLED: { label: '已取消', type: 'info' },
  TERMINATED: { label: '已终止', type: 'danger' },
};

export const CONTRACT_STATE: Record<string, { label: string; type: string }> = {
  DRAFT: { label: '草稿', type: 'info' },
  SIGNED: { label: '已签署', type: 'success' },
  EXECUTING: { label: '执行中', type: 'success' },
  PERFORMING: { label: '履约中', type: 'success' },
  ACTIVE: { label: '履约中', type: 'success' },
  EXPIRED: { label: '已到期', type: 'warning' },
  TERMINATED: { label: '已终止', type: 'danger' },
  VOID: { label: '已作废', type: 'info' },
};

export const BILL_STATE: Record<string, { label: string; type: string }> = {
  DRAFT: { label: '草稿', type: 'info' },
  SUBMITTED: { label: '已提交', type: 'warning' },
  APPROVING: { label: '审批中', type: 'warning' },
  APPROVED: { label: '已通过', type: 'success' },
  EXECUTING: { label: '执行中', type: 'success' },
  COMPLETED: { label: '已完成', type: 'success' },
  REJECTED: { label: '已驳回', type: 'danger' },
  WITHDRAWN: { label: '已撤回', type: 'info' },
  CLOSED: { label: '已关闭', type: 'info' },
};

export const EQUIP_STATE: Record<string, { label: string; type: string }> = {
  IDLE: { label: '闲置', type: 'info' },
  RESERVED: { label: '已预留', type: 'warning' },
  RENTED: { label: '在租', type: 'success' },
  RETURNING: { label: '退场中', type: 'warning' },
  IN_TRANSIT: { label: '运输中', type: 'warning' },
  REPAIRING: { label: '维修中', type: 'warning' },
  MAINTENANCE: { label: '保养中', type: 'warning' },
  OFFLINE: { label: '离线', type: 'info' },
  SCRAPPED: { label: '报废', type: 'info' },
  // 历史别名兜底，避免旧数据状态无法翻译
  IN_USE: { label: '在租', type: 'success' },
  DISPATCHING: { label: '运输中', type: 'warning' },
};

export const CATEGORY: Record<string, string> = {
  EXCAVATOR: '挖掘机', TRUCK: '重型卡车', CRANE: '吊车', LOADER: '装载机',
  BULLDOZER: '推土机', ROLLER: '压路机', DRILL: '钻机', OTHER: '其他',
};

/** 报修 / 服务请求状态（设备详情、报修记录展示用，避免英文枚举外泄） */
export const SERVICE_STATE: Record<string, { label: string; type: string }> = {
  SUBMITTED: { label: '待受理', type: 'warning' },
  ACCEPTED: { label: '已受理', type: 'warning' },
  PROCESSING: { label: '处理中', type: 'warning' },
  DONE: { label: '已完成', type: 'success' },
  REJECTED: { label: '已驳回', type: 'danger' },
  CANCELLED: { label: '已取消', type: 'info' },
  CLOSED: { label: '已关闭', type: 'info' },
};

/** 保养计划状态 */
export const MAINT_PLAN_STATE: Record<string, string> = {
  ENABLED: '启用', DISABLED: '停用', DONE: '已完成', EXPIRED: '已到期',
};

/** 维修 / 保养记录类型 */
export const MAINT_RECORD_TYPE: Record<string, string> = {
  MAINTAIN: '保养', REPAIR: '维修', INSPECT: '巡检',
};

