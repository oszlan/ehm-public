<template>
  <van-pull-refresh v-model="refreshing" @refresh="load">
    <div class="m-page">
      <section class="home-hero">
        <div class="hero-top">
          <div class="hero-greet">
            <p class="m-eyebrow">{{ todayLabel }} · {{ roleLabel }}</p>
            <h1>{{ greeting }}，{{ store.user?.name || '伙伴' }}</h1>
            <p>{{ roleMeta }}</p>
          </div>
          <div class="hero-avatar">{{ avatarText }}</div>
        </div>

        <div class="hero-command">
          <div class="command-main">
            <div class="command-label">{{ primaryLabel }}</div>
            <div class="command-value"><MotionNumber :value="primaryValue" /><small>{{ primaryUnit }}</small></div>
            <div class="command-foot"><i></i>{{ primaryFoot }}</div>
          </div>
          <div class="command-side">
            <div class="command-side-item" @click="$router.push('/todo')">
              <span>待办</span>
              <strong>{{ d.todoCount }}</strong>
            </div>
            <div class="command-side-item">
              <span>风险提醒</span>
              <strong>{{ riskCount }}</strong>
            </div>
          </div>
        </div>

        <div class="hero-foot">
          <span>数据更新于 {{ updatedAt }}</span>
          <button v-if="queueCount" class="hero-sync" @click="sync">
            <MIcon name="refresh" :size="13" />离线 {{ queueCount }} 条
          </button>
          <span v-else class="hero-sync"><MIcon name="check" :size="13" />数据已同步</span>
        </div>
      </section>

      <div class="metric-grid">
        <div v-for="m in metrics" :key="m.label" class="m-card metric-card">
          <div class="metric-top">
            <div class="metric-icon"><MIcon :name="m.icon" :size="18" /></div>
            <StatusPill v-if="m.tag" :tone="m.tone || 'muted'" :dot="false">{{ m.tag }}</StatusPill>
          </div>
          <div class="metric-label">{{ m.label }}</div>
          <div class="metric-value" :class="{ 'is-money': m.money }">
            <strong>{{ m.value }}</strong><small>{{ m.unit }}</small>
          </div>
          <div class="metric-hint" :class="{ warn: m.warn }">{{ m.hint }}</div>
        </div>
      </div>

      <section class="m-section">
        <div class="m-section-head">
          <h2>快捷操作</h2>
          <span class="m-meta">按角色常用排序</span>
        </div>
        <div class="quick-grid">
          <button v-for="a in quickActions" :key="a.label" class="quick-item" :class="a.tone" @click="go(a.path)">
            <span class="quick-icon"><MIcon :name="a.icon" :size="20" /></span>
            <span>{{ a.label }}</span>
          </button>
        </div>
      </section>

      <section v-if="queueCount" class="m-section">
        <button class="m-card m-offline-card" @click="sync">
          <span class="metric-icon"><MIcon name="refresh" :size="18" /></span>
          <span class="m-grow">
            <strong>有 {{ queueCount }} 条报工待补传</strong>
            <small>矿山弱网环境已自动保存在本机，回到有信号处点击同步。</small>
          </span>
          <MIcon name="arrowRight" :size="18" />
        </button>
      </section>

      <section class="m-section">
        <div class="m-card chart-card">
          <div class="chart-head">
            <div>
              <h3>近六月出勤趋势</h3>
              <p>按自然月汇总，现场填报实时归集</p>
            </div>
            <div class="chart-total">
              <strong>{{ chartTotalText }}</strong>
              <span>{{ chartMode === 'hours' ? '累计工时' : '累计方量' }}</span>
            </div>
          </div>
          <div class="m-between is-tight">
            <span class="m-meta">单位：{{ chartMode === 'hours' ? '小时' : '方' }}</span>
            <div class="seg">
              <button :class="{ on: chartMode === 'hours' }" @click="chartMode = 'hours'">工时</button>
              <button :class="{ on: chartMode === 'volume' }" @click="chartMode = 'volume'">方量</button>
            </div>
          </div>
          <TrendBars :data="chartData" :unit="chartMode === 'hours' ? 'h' : '方'" />
        </div>
      </section>

      <section class="m-section">
        <div class="m-card">
          <div class="m-section-head is-tight">
            <h2>设备状态</h2>
            <button class="m-link" @click="$router.push('/equipments')">台账<MIcon name="arrowRight" :size="14" /></button>
          </div>
          <div class="ring-layout">
            <RingChart :segments="ringSegments" :total="d.equipmentTotal" center-label="在管设备" />
            <div class="ring-legend">
              <div v-for="x in ringRows" :key="x.key" class="legend-row">
                <i class="legend-dot" :style="{ background: x.color }"></i>
                <span class="legend-label">{{ x.label }}</span>
                <span class="legend-value">{{ x.value }}</span>
              </div>
            </div>
          </div>
          <div v-if="riskCount" class="m-risk-strip">
            <MIcon name="alert" :size="16" />
            <span class="m-grow">存在 {{ riskCount }} 项需要关注的到期或逾期事项</span>
            <button @click="$router.push(isStaff ? '/todo' : '/bills')">去处理</button>
          </div>
        </div>
      </section>

      <section class="m-section">
        <div class="m-section-head">
          <h2>近期订单</h2>
          <button class="m-link" @click="$router.push('/orders')">全部<MIcon name="arrowRight" :size="14" /></button>
        </div>
        <div class="m-list">
          <button v-for="o in recentOrders" :key="o.id" class="m-list-card" @click="$router.push(`/orders/${o.id}`)">
            <div class="m-list-head">
              <div class="m-list-title">
                <strong>{{ o.project_name || '现场租赁订单' }}</strong>
                <span>{{ o.customer_name || '—' }} · {{ o.order_no }}</span>
              </div>
              <StatusPill :tone="ORDER_TONE[o.state] || 'muted'">{{ ORDER_STATE[o.state] || o.state }}</StatusPill>
            </div>
            <div class="order-figures">
              <div><span>在租设备</span><strong>{{ o.equipment_count }}<small>{{ '台' }}</small></strong></div>
              <div><span>月租金</span><strong>{{ compactMoney(o.monthlyRent ?? o.monthly_rent) }}<small>{{ '元' }}</small></strong></div>
            </div>
            <div class="m-list-foot">
              <span class="m-meta">{{ o.start_date || '待定' }} 起租</span>
              <span class="m-link">查看详情<MIcon name="arrowRight" :size="14" /></span>
            </div>
          </button>
          <div v-if="!recentOrders.length" class="m-empty">
            <span class="m-empty-icon"><MIcon name="orders" :size="26" /></span>
            <strong>还没有订单</strong>
            <span>{{ isStaff ? '客户签约后，订单会出现在这里。' : '提交需求后，业务员会跟进并生成订单。' }}</span>
          </div>
        </div>
      </section>

      <div class="home-foot">
        <span>EquipHire Management · 随身工作台</span>
        <span>{{ isStaff ? '现场作业 · 移动审批 · 离线补报' : '设备在手 · 账单清晰 · 一键提单' }}</span>
      </div>
    </div>
  </van-pull-refresh>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import MotionNumber from '../components/MotionNumber.vue';
import RingChart from '../components/RingChart.vue';
import StatusPill from '../components/StatusPill.vue';
import TrendBars from '../components/TrendBars.vue';
import { enterCards } from '../motion';
import { api, compactMoney, offline, ORDER_STATE, ORDER_STATE_IN, ORDER_TONE, store } from '../api';

const router = useRouter();
const isStaff = store.user?.type !== 'CUSTOMER';
const loading = ref(false);
const refreshing = ref(false);
const chartMode = ref<'hours' | 'volume'>('hours');
const queueCount = ref(offline.count());
const updatedAt = ref('刚刚');
const d = reactive<any>({
  executingCount: 0, equipmentTotal: 0, todoCount: 0, receivable: '0', receivableCount: 0,
  overdueCount: 0, monthlyRent: '0', settlementAmount: '0', certWarnings: 0, customerCount: 0,
  ordersByStatus: {}, equipmentByStatus: {}, monthlyTrend: [], recentOrders: [],
});
const recentOrders = computed(() => {
  const rank = (o: any) => {
    const s = o.state ?? o.status;
    if (s === 'EXECUTING' || s === 'RENTING') return 4;
    if (s === 'TO_RETURN' || s === 'TO_SETTLE' || s === 'RETURNING' || s === 'SETTLING') return 3;
    if (s === 'TO_SIGN' || s === 'TO_PAY' || s === 'SIGNED' || s === 'APPROVED') return 2;
    if (s === 'TERMINATED' || s === 'CANCELLED' || s === 'SETTLED' || s === 'CLOSED' || s === 'ARCHIVED') return 0;
    return 1;
  };
  return [...(d.recentOrders || [])].map((o: any) => ({
    ...o,
    order_no: o.order_no ?? o.code,
    customer_name: o.customer_name ?? o.customerName,
    project_name: o.project_name ?? o.siteName,
    equipment_count: o.equipment_count ?? o.equipmentCount ?? 0,
    monthly_rent: o.monthly_rent ?? o.monthlyRent ?? null,
    start_date: o.start_date ?? o.startDate ?? null,
    state: o.state ?? ORDER_STATE_IN[o.status] ?? o.status,
  })).sort((a: any, b: any) => rank(b) - rank(a)).slice(0, 4);
});

const todayLabel = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());
const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 6) return '凌晨好';
  if (h < 11) return '早上好';
  if (h < 13) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
});
const avatarText = computed(() => (store.user?.name || 'E').slice(0, 1));
const roleLabel = computed(() => {
  if (!isStaff) return '客户工作台';
  const code = (store.user?.roles || [])[0] ?? '';
  const map: Record<string, string> = { SUPER_ADMIN: '管理工作台', ADMIN: '管理工作台', FINANCE: '财务工作台', SALES: '业务员工作台', PM: '项目工作台', PROJECT_MANAGER: '项目工作台', OPS_DIRECTOR: '运营工作台', GM: '经营工作台' };
  return map[code] ?? '员工工作台';
});
const roleMeta = computed(() => {
  if (!isStaff) return '设备、订单、结算与开票，随时可查';
  const code = (store.user?.roles || [])[0] ?? '';
  if (['SUPER_ADMIN', 'ADMIN'].includes(code)) return '组织、权限、经营与风险，一屏掌握';
  if (code === 'FINANCE') return '应收、回款、开票与核销，移动处理';
  if (['PM', 'PROJECT_MANAGER'].includes(code)) return '项目履约、设备调度与现场异常，及时响应';
  if (code === 'GM') return '经营指标、回款风险与组织效率，随时掌握';
  return '现场作业、客户需求与回款进度，一屏掌握';
});

const rented = computed(() => Number(d.occupiedEquipment ?? [
  d.equipmentByStatus?.RENTED ?? 0,
  d.equipmentByStatus?.RESERVED ?? 0,
  d.equipmentByStatus?.RETURNING ?? 0,
  d.equipmentByStatus?.IN_TRANSIT ?? 0,
].reduce((a, b) => a + Number(b ?? 0), 0)));
const rentedStatus = computed(() => Number(d.equipmentByStatus?.RENTED ?? 0));
const returning = computed(() => Number(d.equipmentByStatus?.RETURNING ?? 0));
const repairing = computed(() => Number(d.equipmentByStatus?.REPAIRING ?? 0));
const idle = computed(() => Number(d.equipmentByStatus?.IDLE ?? 0));
const maintenance = computed(() => Number(d.equipmentByStatus?.MAINTENANCE ?? 0));
const inTransit = computed(() => Number(d.equipmentByStatus?.IN_TRANSIT ?? 0));
const riskCount = computed(() => Number(d.overdueCount || 0) + Number(d.certWarnings || 0));

const primaryLabel = computed(() => (isStaff ? '在执行订单' : '在租设备'));
const primaryValue = computed(() => (isStaff ? d.executingCount : rented.value));
const primaryUnit = computed(() => (isStaff ? '单' : '台'));
const primaryFoot = computed(() => (isStaff
  ? (`在管 ${d.equipmentTotal} 台设备 · ${d.customerCount} 家客户`)
  : (`未收 ${d.receivableCount} 笔 · 风险 ${riskCount.value} 项`)));

const metrics = computed(() => {
  if (isStaff) {
    return [
      { label: '在租设备', value: rented.value, unit: '台', icon: 'truck',
        hint: `在管 ${d.equipmentTotal} 台 · 闲置 ${idle.value}`},
      { label: '我的待办', value: d.todoCount, unit: '条', icon: 'check',
        hint: d.todoCount ? '有单据等待审批' : '暂无待处理事项', warn: !!d.todoCount },
      { label: '本月租金规模', value: compactMoney(d.monthlyRent), unit: '元', icon: 'chart', money: true,
        hint: `应收 ${compactMoney(d.receivable)} 元`},
      { label: '风险提醒', value: riskCount.value, unit: '项', icon: 'alert',
        hint: `逾期 ${d.overdueCount} · 证照 ${d.certWarnings}`, warn: riskCount.value > 0 },
    ];
  }
  return [
    { label: '在执行订单', value: d.executingCount, unit: '单', icon: 'orders',
      hint: '现场履约中的订单' },
    { label: '未收金额', value: compactMoney(d.receivable), unit: '元', icon: 'wallet', money: true,
      hint: `${d.receivableCount} 笔待收`, warn: !!d.overdueCount },
    { label: '本月租金', value: compactMoney(d.monthlyRent), unit: '元', icon: 'chart', money: true,
      hint: `结算 ${compactMoney(d.settlementAmount)} 元`},
    { label: '风险提醒', value: riskCount.value, unit: '项', icon: 'alert',
      hint: `逾期 ${d.overdueCount} · 证照 ${d.certWarnings}`, warn: riskCount.value > 0 },
  ];
});

const chartData = computed(() => (d.monthlyTrend || []).map((x: any) => ({
  label: `${Number(String(x.month).slice(5, 7)) || ''}月`,
  value: Number(chartMode.value === 'hours' ? x.hours : x.volume) || 0,
})));
const chartTotal = computed(() => chartData.value.reduce((n: number, x: any) => n + x.value, 0));
const chartTotalText = computed(() => (chartTotal.value >= 10000
  ? `${(chartTotal.value / 10000).toFixed(1)}万`
  : chartTotal.value.toLocaleString('zh-CN', { maximumFractionDigits: 0 })));

const reserved = computed(() => Number(d.equipmentByStatus?.RESERVED ?? 0));
const ringRows = computed(() => [
  { key: 'RENTED', label: '在租', value: rentedStatus.value, color: 'var(--m-success)' },
  { key: 'RESERVED', label: '已预定', value: reserved.value, color: 'var(--m-text-weak)' },
  { key: 'RETURNING', label: '退场中', value: returning.value, color: 'var(--m-text-weak)' },
  { key: 'IN_TRANSIT', label: '运输中', value: inTransit.value, color: 'var(--m-text-weak)' },
  { key: 'IDLE', label: '闲置', value: idle.value, color: 'var(--m-accent)' },
  { key: 'REPAIRING', label: '维修中', value: repairing.value, color: 'var(--m-warning)' },
  { key: 'MAINTENANCE', label: '保养中', value: maintenance.value, color: 'var(--m-info)' },
]);
const ringSegments = computed(() => ringRows.value.map((x) => ({ value: x.value, color: x.color })).filter((x) => x.value > 0));

const quickActions = computed(() => {
  const rows = isStaff
    ? [
        { label: '工时填报', icon: 'clock', path: '/worklog', perm: 'worklog:create' },
        { label: '审批待办', icon: 'check', path: '/todo', perm: 'bill:handle', tone: d.todoCount ? 'is-warn' : '' },
        { label: '我的订单', icon: 'orders', path: '/orders', perm: 'order:list' },
        { label: '设备台账', icon: 'truck', path: '/equipments', perm: 'equipment:list' },
        { label: '我的合同', icon: 'file', path: '/contracts', perm: 'contract:list' },
        { label: '账单收款', icon: 'wallet', path: '/bills', perm: 'finance:receivable:list', tone: d.overdueCount ? 'is-danger' : '' },
        { label: '消息中心', icon: 'chat', path: '/messages' },
        { label: '我的账户', icon: 'user', path: '/profile' },
      ]
    : [
        { label: '需求提单', icon: 'plus', path: '/submit', perm: 'order:create' },
        { label: '我的订单', icon: 'orders', path: '/orders', perm: 'order:list' },
        { label: '我的设备', icon: 'truck', path: '/equipments', perm: 'equipment:list' },
        { label: '账单收款', icon: 'wallet', path: '/bills', perm: 'finance:receivable:list', tone: d.overdueCount ? 'is-danger' : '' },
        { label: '我的合同', icon: 'file', path: '/contracts', perm: 'contract:list' },
        { label: '发票', icon: 'receipt', path: '/invoices', perm: 'finance:invoice:list' },
        { label: '消息中心', icon: 'chat', path: '/messages' },
        { label: '我的账户', icon: 'user', path: '/profile' },
      ];
  return rows.filter((x) => !x.perm || store.can(x.perm));
});

function go(path: string) { router.push(path); }

async function sync() {
  try {
    const r = await offline.sync();
    queueCount.value = offline.count();
    showToast(`补报成功 ${r.accepted} 条`);
  } catch (e: any) {
    showToast(e.message);
  }
}

async function load() {
  loading.value = true;
  try {
    Object.assign(d, await api.get('/dashboard'));
    queueCount.value = offline.count();
    updatedAt.value = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  } catch (e: any) {
    showToast(e.message);
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

onMounted(async () => {
  await load();
  // 数据到位后再做错峰入场，避免骨架态先闪一次
  nextTick(() => {
    const root = document.querySelector('.m-page');
    enterCards(root, '.metric-card, .quick-item, .m-section, .m-list-card', { step: 36 });
  });
});
</script>

<style scoped>
.m-offline-card {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--m-space-3);
  text-align: left;
  border-color: var(--m-warning-soft);
  background: linear-gradient(150deg, var(--m-warning-soft), var(--m-surface));
}
.m-offline-card .m-grow { display: flex; flex-direction: column; gap: var(--m-space-1); }
.m-offline-card strong { font-size: var(--m-font-sm); color: var(--m-text-primary); }
.m-offline-card small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); line-height: var(--m-line); }
.m-offline-card > .m-icon { color: var(--m-text-weak); }
.m-risk-strip {
  margin-top: var(--m-space-3);
  padding: var(--m-space-2) var(--m-space-3);
  display: flex;
  align-items: center;
  gap: var(--m-space-2);
  border-radius: var(--m-radius-sm);
  background: var(--m-warning-soft);
  color: var(--m-warning);
  font-size: var(--m-font-2xs);
}
.m-risk-strip button {
  border: 0;
  background: transparent;
  color: var(--m-warning);
  font-weight: var(--m-weight-semibold);
  padding: var(--m-space-1);
}
.order-figures { display: grid; grid-template-columns: 1fr 1fr; gap: var(--m-space-2); margin-top: var(--m-space-3); }
.order-figures > div { padding: var(--m-space-2); border-radius: var(--m-radius-sm); background: var(--m-surface-inset); box-shadow: var(--m-shadow-inset); }
.order-figures span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.order-figures strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-lg); font-weight: var(--m-weight-bold); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.order-figures small { margin-left: var(--m-space-0); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); }
.order-figures .m-link { font-size: var(--m-font-2xs); }
.home-foot { padding: var(--m-space-6) var(--m-page-padding) var(--m-space-3); display: flex; flex-direction: column; gap: var(--m-space-1); align-items: center; text-align: center; font-size: var(--m-font-2xs); color: var(--m-text-weak); }
.m-list-card { width: 100%; text-align: left; }
</style>
