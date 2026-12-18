/**
 * 移动端生产接口适配层（微信小程序 / H5 备份端共用）
 * 后端：NestJS /api/v1，统一响应 { code, message, data, traceId }
 */

import { reactive } from 'vue';

const TOKEN_KEY = 'equiphare_m_token';
const USER_KEY = 'equiphare_m_user';

const readUser = () => {
  const raw = localStorage.getItem(USER_KEY);
  if (!raw || raw === 'undefined' || raw === 'null') return null;
  try { return JSON.parse(raw); } catch { localStorage.removeItem(USER_KEY); return null; }
};

/**
 * 全局登录态。
 *
 * 必须是响应式对象：App.vue 的 `showTab` / BottomNav 的 `isStaff`、`can()` 都依赖
 * `store.token` 与 `store.user`。若用普通对象，computed 首次求值后不会失效，
 * 站内登录（不刷新页面）后底部导航栏就永远不出现——这是「移动端底部菜单时有时无」的根因。
 */
export const store = reactive({
  token: localStorage.getItem(TOKEN_KEY) ?? '',
  user: readUser() as any,
  todoCount: 0,
  setLogin(token: string, user: any) {
    this.token = token;
    this.user = user;
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  logout() {
    this.token = '';
    this.user = null;
    this.todoCount = 0;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  },
  can(code: string) {
    return !!this.user && (this.user.perms.includes(code) || this.user.perms.includes('*'));
  },
});

const BASE = '/api/v1';
const d10 = (v: any) => (v ? String(v).slice(0, 10) : v ?? null);
const num = (v: any) => (v === null || v === undefined ? '0' : String(v));

export async function request<T = any>(method: string, url: string, body?: any): Promise<T> {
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
    throw new Error('登录已过期');
  }
  if (res.status === 403) throw new Error('暂无该操作权限，请联系管理员');
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!json) return text as unknown as T;
  if (json.code !== 0) {
    const msg = json.code === 403 || /^无权限[:：]/.test(json.message ?? '') ? '暂无该操作权限，请联系管理员' : (json.message ?? '请求失败');
    throw new Error(msg);
  }
  return json.data as T;
}

export const ORDER_STATE_IN: Record<string, string> = {
  DRAFT: 'DRAFT', SUBMITTED: 'SUBMITTED', APPROVING: 'APPROVING', APPROVED: 'TO_SIGN', SIGNED: 'TO_PAY',
  RENTING: 'EXECUTING', RETURNING: 'TO_RETURN', SETTLING: 'TO_SETTLE', CLOSED: 'SETTLED',
  REJECTED: 'REJECTED', CANCELLED: 'CANCELLED',
};

function mapOrder(o: any) {
  // 签约后若无押金（或押金已收妥），"待付款"无待办事项，应显示"待进场"
  const depositRequired = num(o.deposit_amount);
  const depositReceived = num(o.deposit_received ?? o.depositReceived);
  let state = ORDER_STATE_IN[o.status] ?? o.status;
  if (state === 'TO_PAY' && depositRequired <= depositReceived) state = 'TO_ENTER';
  return {
    ...o,
    order_no: o.code,
    state,
    customer_name: o.customerName ?? null,
    project_name: o.siteName ?? null,
    site_address: o.siteAddress ?? null,
    equipment_count: o.equipmentCount ?? 0,
    monthly_rent: o.monthlyRent ? num(o.monthlyRent) : null,
    start_date: d10(o.start_date),
    end_date: d10(o.end_date),
    deposit_amount: num(o.deposit_amount),
    total_amount: num(o.total_amount),
  };
}

async function get(url: string): Promise<any> {
  const [path, query = ''] = url.split('?');
  const q: Record<string, string> = Object.fromEntries(new URLSearchParams(query) as any);

  if (path === '/dashboard') {
    const [d, todo] = await Promise.all([
      request<any>('GET', '/reports/dashboard'),
      request<any>('GET', '/engine/tasks/todo').catch(() => ({ total: 0, list: [] })),
    ]);
    const todoTotal = todo.total ?? 0;
    store.todoCount = todoTotal;
    return {
      executingCount: d.rentingOrderCount ?? d.ordersByStatus?.RENTING ?? 0,
      equipmentTotal: d.equipmentTotal ?? 0,
      occupiedEquipment: d.occupiedEquipment ?? 0,
      todoCount: todoTotal,
      receivable: d.openReceivableAmount ?? d.openReceivable ?? '0',
      receivableCount: d.openReceivableCount ?? 0,
      overdueCount: d.overdueReceivableCount ?? 0,
      monthlyRent: d.monthlyRent ?? '0',
      settlementAmount: d.monthSettlementAmount ?? '0',
      certWarnings: d.certWarnings ?? 0,
      customerCount: d.customerCount ?? 0,
      monthNewLeads: d.monthNewLeads ?? 0,
      ordersByStatus: d.ordersByStatus ?? {},
      equipmentByStatus: d.equipmentByStatus ?? {},
      monthlyTrend: (d.monthlyTrend ?? []).map((x: any) => ({
        month: d10(x.month) ?? x.month,
        hours: Number(x.hours ?? 0),
        volume: Number(x.volume ?? 0),
      })),
      recentOrders: (d.recentOrders ?? []).map(mapOrder),
    };
  }

  if (path === '/orders') {
    const r = await request<any>('GET', `/orders?page=1&pageSize=${q.pageSize ?? 50}`);
    return { ...r, list: (r.list ?? []).map(mapOrder) };
  }
  if (/^\/orders\/[^/]+$/.test(path)) {
    const id = path.split('/').pop();
    const [o, st, wl] = await Promise.all([
      request<any>('GET', `/orders/${id}`),
      request<any>('GET', '/settlements?pageSize=100').catch(() => ({ list: [] })),
      request<any>('GET', `/execution/worklogs?orderId=${id}&pageSize=200`).catch(() => ({ list: [] })),
    ]);
    const items = (o.items ?? []).map((i: any) => ({
      ...i,
      equipment_id: i.id,
      equip_no: i.equipmentCode,
      equipment_name: i.equipmentName,
      state: i.status,
    }));
    const settlements = (st.list ?? [])
      .filter((s: any) => String(s.order_id) === String(id))
      .map((s: any) => ({
        ...s,
        settle_no: s.code,
        period_start: d10(s.period_start),
        period_end: d10(s.period_end),
        state: s.status === 'CONFIRMED' ? '已确认' : s.status === 'DRAFT' ? '待复核' : s.status,
      }));
    const buckets: Record<string, { month: string; hours: number; volume: number; stop_hours: number }> = {};
    (wl.list ?? []).forEach((w: any) => {
      const month = d10(w.biz_date)?.slice(0, 7);
      if (!month) return;
      const b = (buckets[month] ??= { month, hours: 0, volume: 0, stop_hours: 0 });
      b.hours += Number(w.hours ?? 0);
      b.volume += Number(w.volume ?? 0);
      b.stop_hours += Number(w.stop_hours ?? 0);
    });
    return {
      order: { ...mapOrder(o), site_address: o.siteAddress },
      equipments: items,
      settlements,
      worklogSummary: Object.values(buckets).sort((a, b) => (a.month < b.month ? 1 : -1)),
      worklogs: (wl.list ?? []).map((w: any) => ({
        id: String(w.id),
        biz_date: d10(w.biz_date),
        hours: Number(w.hours ?? 0),
        volume: Number(w.volume ?? 0),
        stop_hours: Number(w.stop_hours ?? 0),
        status: w.status,
        customer_confirmed: !!w.confirm_customer_at,
        company_confirmed: !!w.confirm_company_at,
        equipment_label: w.equipmentCode ? `${w.equipmentCode} ${w.equipmentName ?? ''}`.trim() : '现场设备',
        hint: w.confirm_company_at ? '公司已确认，等待你确认' : '公司待复核，确认后按双方一致口径结算',
      })),
    };
  }

  if (path === '/bill-types') {
    const r = await request<any>('GET', '/engine/bill-types');
    return (r.list ?? r ?? []).map((t: any) => ({
      ...t,
      initiators: (t.initiators ?? []).map((x: any) => (typeof x === 'string' ? x : x.type)).join(','),
    }));
  }

  if (path === '/tasks/mine') {
    const r = await request<any>('GET', '/engine/tasks/todo');
    return (r.list ?? []).map((t: any) => ({
      ...t,
      title: t.billTitle,
      bill_type: t.typeCode,
      type_name: t.typeName ?? t.type_name,
      node_name: t.nodeName,
      initiator_name: t.initiatorName || (t.initiatorType === 'CUSTOMER' ? '客户' : ''),
    }));
  }

  if (path === '/contracts') {
    const r = await request<any>('GET', `/contract/contracts?pageSize=${q.pageSize ?? 50}`);
    return {
      ...r,
      list: (r.list ?? []).map((c: any) => ({
        ...c,
        contract_no: c.code,
        type_name: c.typeName ?? c.contract_type,
        start_date: d10(c.start_date),
        end_date: d10(c.end_date),
        amount: num(c.amount),
      })),
    };
  }
  if (/^\/bill-types\/[^/]+\/form$/.test(path)) {
    const code = path.split('/')[2];
    return request<any>('GET', `/engine/bill-types/${code}/form`);
  }
  if (path === '/equipments') {
    const r = await request<any>('GET', `/equipment?pageSize=${q.pageSize ?? 100}`);
    return {
      ...r,
      list: (r.list ?? []).map((e: any) => ({
        ...e,
        equip_no: e.code,
        meter_hours: num(e.hour_meter_total),
        status_text: ({ RENTED: '在租', IDLE: '闲置', REPAIRING: '维修中', MAINTENANCE: '保养中', IN_TRANSIT: '运输中' } as Record<string, string>)[e.status] ?? e.status,
      })),
    };
  }
  if (path === '/bills') {
    const [ar, receipts] = await Promise.all([
      request<any>('GET', `/finance/receivables?pageSize=${q.pageSize ?? 50}`),
      request<any>('GET', '/finance/receipts?pageSize=50').catch(() => ({ list: [] })),
    ]);
    return {
      receivables: (ar.list ?? []).map((r: any) => ({ ...r, ar_no: r.code, received: num(r.received_amount), due_date: d10(r.due_date) })),
      receipts: (receipts.list ?? []).map((r: any) => ({ ...r, receipt_no: r.code, pay_at: d10(r.pay_at), amount: num(r.amount) })),
    };
  }
  if (path === '/invoices') {
    const r = await request<any>('GET', `/finance/invoices?pageSize=${q.pageSize ?? 50}`);
    return {
      ...r,
      list: (r.list ?? []).map((x: any) => ({ ...x, invoice_no: x.invoice_no ?? x.code, amount: num(x.amount), invoice_date: d10(x.invoice_date) })),
    };
  }
  if (path === '/messages') {
    const [msgs, todo, alerts] = await Promise.all([
      request<any>('GET', '/system/messages?pageSize=50').catch(() => ({ list: [] })),
      request<any>('GET', '/engine/tasks/todo').catch(() => ({ list: [] })),
      request<any>('GET', '/reports/alerts').catch(() => []),
    ]);
    const taskRows = (todo.list ?? []).map((t: any) => ({ type: 'TODO', title: t.billTitle, desc: t.nodeName, at: t.createdAt, route: '/todo' }));
    const groups = Array.isArray(alerts) ? alerts : Object.values(alerts ?? {}).flat();
    const routeOf = (type: string) => (type === 'RECEIVABLE' ? '/bills' : type === 'CONTRACT' ? '/contracts' : '/equipments');
    const certs = (groups as any[]).filter((a: any) => a.type === 'CERT');
    const certRows = certs.length
      ? [{
          type: 'ALERT',
          level: 'WARNING',
          title: `${certs.length} 台设备证照即将到期`,
          desc: `最近到期日 ${certs.map((x: any) => x.date).sort()[0] || '—'}，请安排续期`,
          at: certs.map((x: any) => x.date).sort()[0] || '',
          route: '/equipments',
        }]
      : [];
    const alertRows = [...certRows, ...(groups as any[]).filter((a: any) => a.type !== 'CERT').map((a: any) => ({
      type: 'ALERT',
      level: a.level ?? (a.type === 'RECEIVABLE' ? 'DANGER' : 'WARNING'),
      title: a.title ?? a.message ?? '业务提醒',
      desc: a.amount ? `金额 ${Number(a.amount).toLocaleString('zh-CN')} 元` : a.level === 'DANGER' ? '高风险，请优先处理' : '请关注到期时间',
      at: a.date ?? a.createdAt ?? '',
      route: routeOf(a.type),
    }))];
    const msgRows = (msgs.list ?? []).map((m: any) => ({ type: 'ALERT', title: m.title, desc: m.content, at: m.createdAt, route: m.bizType === 'ORDER' ? '/orders' : '/profile' }));
    return [...msgRows, ...taskRows, ...alertRows];
  }
  if (path === '/profile') {
    const p = await request<any>('GET', '/auth/profile');
    return p;
  }

  return request<any>('GET', url);
}

const toMobileUser = (p: any) => ({
  id: p.userId,
  username: p.username,
  name: p.name,
  type: p.type,
  customerId: p.customerId,
  perms: p.perms ?? [],
  roles: p.roleCodes ?? p.roles ?? [],
  dataScopes: p.dataScopes ?? [],
  orgIds: p.orgIds ?? [],
  primaryOrgId: p.primaryOrgId,
});

async function post(url: string, body?: any): Promise<any> {
  const [path] = url.split('?');

  if (path === '/auth/login') {
    const r = await request<any>('POST', '/auth/login', body);
    return {
      token: r.accessToken,
      mustChangePassword: r.mustChangePassword === true,
      user: toMobileUser(r.profile),
    };
  }
  if (path === '/auth/sms-send') return request<any>('POST', '/auth/sms-send', body);
  if (path === '/auth/change-password') {
    const r = await request<any>('POST', '/auth/change-password', body);
    return { token: r.accessToken, mustChangePassword: false, user: toMobileUser(r.profile) };
  }
  if (path === '/auth/sms-login') {
    const r = await request<any>('POST', '/auth/sms-login', body);
    return { token: r.accessToken, user: toMobileUser(r.profile) };
  }

  if (path === '/instances') {
    return request<any>('POST', '/engine/bills', {
      typeCode: body.billType,
      title: body.title,
      formData: body.variables ?? {},
    });
  }

  if (path === '/worklogs') {
    return request<any>('POST', '/execution/worklogs', {
      orderId: body.orderId,
      orderEquipmentId: body.equipmentId,
      bizDate: body.logDate,
      hours: Number(body.workHours || 0),
      volume: Number(body.volume || 0),
      stopHours: Number(body.stopHours ?? body.stopDays ?? 0),
      stopReason: body.stopReason || undefined,
      source: 'MANUAL',
      clientRequestId: body.clientRequestId,
    });
  }

  if (/^\/worklogs\/[^/]+\/confirm$/.test(path)) {
    const id = path.split('/')[2];
    return request<any>('POST', `/execution/worklogs/${id}/confirm`);
  }
  if (/^\/worklogs\/[^/]+\/dispute$/.test(path)) {
    const id = path.split('/')[2];
    return request<any>('POST', `/execution/worklogs/${id}/dispute`, { reason: body.reason });
  }

  if (/^\/tasks\/[^/]+\/handle$/.test(path)) {
    const id = path.split('/')[2];
    return request<any>('POST', `/engine/tasks/${id}/complete`, { action: body.action, comment: body.opinion ?? '' });
  }

  return request<any>('POST', url, body);
}

export const api = { get, post };

export function money(v: any) {
  return Number(v ?? 0).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function compactMoney(v: any) {
  const n = Number(v ?? 0);
  if (Math.abs(n) >= 100000000) return `${(n / 100000000).toFixed(2).replace(/\.?0+$/, '')}亿`;
  if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(n >= 100000 ? 1 : 2).replace(/\.?0+$/, '')}万`;
  return n.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
}

export const ORDER_TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'muted'> = {
  DRAFT: 'muted',
  SUBMITTED: 'info',
  APPROVING: 'warning',
  TO_SIGN: 'warning',
  TO_PAY: 'warning',
  TO_ENTER: 'info',
  EXECUTING: 'success',
  TO_RETURN: 'info',
  TO_SETTLE: 'accent',
  SETTLED: 'success',
  ARCHIVED: 'muted',
  TERMINATED: 'danger',
};

export const ORDER_STATE: Record<string, string> = {
  DRAFT: '草稿', SUBMITTED: '已提交', APPROVING: '审批中', TO_SIGN: '待签约', TO_PAY: '待付款', TO_ENTER: '待进场',
  EXECUTING: '执行中', TO_RETURN: '待退场', TO_SETTLE: '待结算', SETTLED: '已结算',
  ARCHIVED: '已归档', TERMINATED: '已终止',
};

/** 离线队列：矿山无网/弱网时先落本地，回到有网点一键补报 */
export const offline = {
  key: 'equiphare_offline_queue',
  list(): any[] {
    try { return JSON.parse(localStorage.getItem(this.key) ?? '[]'); } catch { return []; }
  },
  push(item: any) {
    const q = this.list();
    q.push({ ...item, clientRequestId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}` });
    localStorage.setItem(this.key, JSON.stringify(q));
  },
  clear() {
    localStorage.removeItem(this.key);
  },
  count() {
    return this.list().length;
  },
  async sync() {
    const items = this.list();
    if (!items.length) return { accepted: 0, duplicated: 0, failed: [] as any[] };
    // 网络错误或整批请求失败时直接抛出，队列一条都不能清。
    const r = await request<any>('POST', '/execution/worklogs/batch', {
      items: items.map((x) => ({
        orderId: x.orderId,
        orderEquipmentId: x.equipmentId,
        bizDate: x.logDate,
        hours: Number(x.workHours || 0),
        volume: Number(x.volume || 0),
        stopHours: Number(x.stopHours ?? x.stopDays ?? 0),
        stopReason: x.stopReason || undefined,
        source: 'MANUAL',
        clientRequestId: x.clientRequestId,
      })),
    });
    const resultByClientId = new Map<string, any>((r.results ?? []).map((x: any) => [x.clientRequestId, x]));
    const failed: any[] = [];
    const retained: any[] = [];
    let accepted = 0;
    let duplicated = 0;
    for (const item of items) {
      const result = resultByClientId.get(item.clientRequestId);
      // 未收到明确结果（如网关超时）时保留原条目，依靠 clientRequestId 幂等避免重复入账。
      if (!result || !result.ok) {
        const lastError = result?.error ?? '未收到服务端确认，将保留待重试';
        retained.push({ ...item, lastError });
        failed.push({ clientRequestId: item.clientRequestId, error: lastError });
      } else if (result.duplicate) {
        duplicated += 1;
      } else {
        accepted += 1;
      }
    }
    localStorage.setItem(this.key, JSON.stringify(retained));
    return { accepted, duplicated, failed };
  },
};
