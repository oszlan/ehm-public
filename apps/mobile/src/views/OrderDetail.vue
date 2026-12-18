<template>
  <div class="m-page">
    <div v-if="!order" class="m-empty is-tall">
      <span class="m-empty-icon"><MIcon name="orders" :size="28" /></span>
      <strong>{{ error || '正在加载订单…' }}</strong>
      <span v-if="error">请返回订单列表后重试，或联系业务员确认权限。</span>
      <button v-if="error" class="empty-action" @click="$router.replace('/orders')">返回订单列表</button>
    </div>

    <template v-else>
      <section class="detail-hero">
        <div class="m-between">
          <span class="m-eyebrow on-command">{{ order.order_no }}</span>
          <StatusPill :tone="ORDER_TONE[order.state] || 'muted'">{{ ORDER_STATE[order.state] || order.state }}</StatusPill>
        </div>
        <h1>{{ order.project_name || '现场租赁订单' }}</h1>
        <p>{{ order.customer_name }} · {{ order.site_address || '项目现场' }}</p>
        <div class="detail-hero-facts">
          <div><span>合同总额</span><strong>{{ compactMoney(order.total_amount || order.monthlyRent) }}<small>{{ '元' }}</small></strong></div>
          <div><span>设备</span><strong>{{ equipments.length }}<small>{{ '台' }}</small></strong></div>
          <div><span>起租</span><strong>{{ order.start_date || '待定' }}</strong></div>
        </div>
      </section>

      <section class="m-section">
        <div class="m-card stage-card">
          <div class="m-section-head is-tight">
            <h2>履约进度</h2>
            <span class="m-meta">{{ stageHint }}</span>
          </div>
          <div class="stage-rail">
            <div class="stage-line"><i :style="{ width: `${(stepIndex / (steps.length - 1)) * 100}%` }"></i></div>
            <div v-for="(s, i) in steps" :key="s" class="stage-step" :class="{ done: i <= stepIndex, current: i === stepIndex }">
              <i class="stage-dot"><MIcon v-if="i < stepIndex" name="check" :size="12" :stroke-width="2.4" /></i>
              <span>{{ s }}</span>
            </div>
          </div>
        </div>
      </section>

      <section class="m-section">
        <div class="m-section-head">
          <h2>租赁设备</h2>
          <span class="m-meta">{{ equipments.length }} 台</span>
        </div>
        <div class="m-list">
          <div v-for="e in equipments" :key="e.id" class="m-list-card eq-row">
            <div class="eq-icon"><MIcon name="truck" :size="24" /></div>
            <div class="m-grow">
              <strong>{{ e.equipment_name }}</strong>
              <span>{{ e.equip_no }} · {{ e.start_date }} 至 {{ e.end_date || '在租' }}</span>
            </div>
            <div class="eq-price">{{ money(e.unit_price) }}<small>{{ '元' }}</small></div>
          </div>
          <div v-if="!equipments.length" class="m-empty">
            <span class="m-empty-icon"><MIcon name="truck" :size="26" /></span>
            <strong>设备尚未进场</strong>
            <span>订单审批通过并完成进场后，会显示设备明细。</span>
          </div>
        </div>
      </section>

      <section class="m-section">
        <div class="m-card chart-card">
          <div class="chart-head">
            <div><h3>月度出勤</h3><p>工时与停机情况按填报月份汇总</p></div>
            <div class="chart-total"><strong>{{ totalHours }}</strong><span>累计小时</span></div>
          </div>
          <TrendBars v-if="worklogSummary.length" :data="worklogBars" unit="h" />
          <div class="worklog-facts">
            <div v-for="w in worklogSummary.slice(0, 3)" :key="w.month" class="worklog-fact">
              <span>{{ w.month }}</span>
              <strong>{{ Number(w.hours).toFixed(0) }}h</strong>
              <em>方量 {{ Number(w.volume).toFixed(0) }} · 停机 {{ Number(w.stop_hours || 0).toFixed(1) }}h</em>
            </div>
          </div>
          <div v-if="!worklogSummary.length" class="m-empty is-compact">
            <strong>暂无填报记录</strong><span>现场报工后，这里会生成月度出勤趋势。</span>
          </div>
        </div>
      </section>

      <section class="m-section">
        <div class="m-section-head">
          <h2>结算单</h2>
          <span class="m-meta">{{ settlements.length }} 张</span>
        </div>
        <div class="m-list">
          <div v-for="s in settlements" :key="s.id" class="m-list-card settle-row">
            <div class="settle-mark"><MIcon name="receipt" :size="20" /></div>
            <div class="m-grow">
              <strong>{{ s.settle_no }}</strong>
              <span>{{ s.period_start }} 至 {{ s.period_end }}</span>
            </div>
            <div class="settle-right">
              <strong>{{ money(s.total_amount) }}</strong>
              <span>{{ s.state }}</span>
            </div>
          </div>
          <div v-if="!settlements.length" class="m-empty">
            <span class="m-empty-icon"><MIcon name="receipt" :size="26" /></span>
            <strong>暂无结算单</strong>
            <span>退场验收完成后，财务会生成结算单。</span>
          </div>
        </div>
      </section>

      <section v-if="pendingLogs.length || recentLogs.length" class="m-section">
        <div class="m-section-head">
          <h2>工时确认</h2>
          <span class="m-meta">{{ pendingLogs.length }} 条待确认</span>
        </div>
        <div class="m-list">
          <div v-for="w in pendingLogs" :key="w.id" class="m-list-card settle-row">
            <div class="settle-mark"><MIcon name="clock" :size="20" /></div>
            <div class="m-grow">
              <strong>{{ w.biz_date }} · {{ w.equipment_label }}</strong>
              <span>工时 {{ Number(w.hours).toFixed(1) }}h · 方量 {{ Number(w.volume).toFixed(0) }}m³{{ Number(w.stop_hours) > 0 ? ` · 停机 ${Number(w.stop_hours).toFixed(1)}h` : '' }}</span>
              <span class="log-hint">{{ w.hint }}</span>
            </div>
            <div class="log-actions">
              <van-button size="mini" type="primary" :loading="w._saving" @click="confirmLog(w)">确认</van-button>
            </div>
          </div>
          <div v-if="!pendingLogs.length" class="m-empty is-compact">
            <strong>没有待确认工时</strong><span>公司提交的现场工时确认后才会进入结算。</span>
          </div>
          <div v-for="w in recentLogs" :key="`c${w.id}`" class="m-list-card settle-row is-muted">
            <div class="settle-mark"><MIcon name="check" :size="20" /></div>
            <div class="m-grow">
              <strong>{{ w.biz_date }} · {{ w.equipment_label }}</strong>
              <span>工时 {{ Number(w.hours).toFixed(1) }}h · 方量 {{ Number(w.volume).toFixed(0) }}m³</span>
            </div>
            <StatusPill tone="success">已确认</StatusPill>
          </div>
        </div>
      </section>

      <div class="m-action-bar">
        <van-button plain block @click="$router.back()">返回列表</van-button>
        <van-button type="primary" block @click="$router.push({ path: '/submit', query: { orderId: order.id } })">发起需求单</van-button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import TrendBars from '../components/TrendBars.vue';
import { api, compactMoney, money, ORDER_STATE, ORDER_TONE } from '../api';

const route = useRoute();
const order = ref<any>(null);
const equipments = ref<any[]>([]);
const settlements = ref<any[]>([]);
const worklogSummary = ref<any[]>([]);
const worklogs = ref<any[]>([]);
const error = ref('');

const steps = ['已签约', '已进场', '在租中', '退场结算'];
const stepIndex = computed(() => {
  const s = order.value?.state;
  if (['TO_RETURN', 'TO_SETTLE', 'SETTLED', 'ARCHIVED'].includes(s)) return 3;
  if (s === 'EXECUTING') return 2;
  if (['TO_PAY', 'TO_SIGN', 'TO_ENTER'].includes(s)) return 1;
  return 0;
});
const stageHint = computed(() => ({
  0: '等待签约与进场',
  1: '已签约，等待设备进场',
  2: '设备在租，按现场填报计量',
  3: '已进入退场与结算阶段',
} as Record<number, string>)[stepIndex.value]);

const worklogBars = computed(() => worklogSummary.value.slice().reverse().map((w) => ({
  label: `${Number(String(w.month).slice(5, 7)) || ''}月`,
  value: Number(w.hours || 0),
})));
const totalHours = computed(() => worklogSummary.value.reduce((n, w) => n + Number(w.hours || 0), 0).toFixed(0));

/** 待客户确认的工时（公司已报工/已确认，客户未确认）；确认后才进入结算取数 */
const pendingLogs = computed(() => worklogs.value.filter((w) => !w._done && !w.customer_confirmed && w.status !== 'CONFIRMED' && w.status !== 'DISPUTED'));
const recentLogs = computed(() => worklogs.value.filter((w) => w.status === 'CONFIRMED' || w.customer_confirmed).slice(0, 3));

async function confirmLog(w: any) {
  w._saving = true;
  try {
    await api.post(`/worklogs/${w.id}/confirm`);
    w.customer_confirmed = true;
    w._done = true;
    w.status = 'CONFIRMED';
  } finally {
    w._saving = false;
  }
}

onMounted(async () => {
  try {
    const d = await api.get(`/orders/${route.params.id}`);
    order.value = d.order;
    equipments.value = d.equipments ?? [];
    settlements.value = d.settlements ?? [];
    worklogSummary.value = d.worklogSummary ?? [];
    worklogs.value = d.worklogs ?? [];
  } catch (e: any) {
    error.value = String(e.message).includes('无权') ? '无权查看该订单' : e.message;
  }
});
</script>

<style scoped>
.detail-hero {
  margin: 0 0 0;
  padding: var(--m-space-4) var(--m-page-padding) var(--m-space-5);
  border-radius: 0 0 var(--m-radius-hero) var(--m-radius-hero);
  background: var(--m-command-bg);
  color: var(--m-command-text);
  border-bottom: var(--m-border-width) solid var(--m-command-border);
  box-shadow: var(--m-shadow-accent);
}
.detail-hero h1 { margin: var(--m-space-2) 0 var(--m-space-1); font-size: var(--m-font-2xl); line-height: var(--m-line-tight); font-weight: var(--m-weight-bold); color: var(--m-command-text); }
.detail-hero p { margin: 0; font-size: var(--m-font-xs); color: var(--m-command-muted); line-height: var(--m-line); }
.detail-hero-facts { display: grid; grid-template-columns: 1.25fr 0.75fr 1fr; gap: var(--m-space-2); margin-top: var(--m-space-4); }
.detail-hero-facts > div { padding: var(--m-space-2); border-radius: var(--m-radius-sm); background: var(--m-on-command-weak); border: var(--m-border-width) solid var(--m-on-command-soft); }
.detail-hero-facts span { display: block; font-size: var(--m-font-2xs); color: var(--m-command-muted); }
.detail-hero-facts strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-md); font-weight: var(--m-weight-semibold); color: var(--m-command-text); font-variant-numeric: tabular-nums; }
.detail-hero-facts small { font-size: var(--m-font-2xs); color: var(--m-command-muted); margin-left: var(--m-space-0); font-weight: var(--m-weight-regular); }
.stage-card { padding-bottom: var(--m-space-5); }
.stage-rail { position: relative; display: grid; grid-template-columns: repeat(4, 1fr); padding-top: var(--m-space-1); }
.stage-line { position: absolute; left: 12.5%; right: 12.5%; top: calc(var(--m-space-2) + 1px); height: var(--m-space-1); border-radius: var(--m-radius-pill); background: var(--m-surface-inset); overflow: hidden; }
.stage-line i { display: block; height: 100%; border-radius: var(--m-radius-pill); background: linear-gradient(90deg, var(--m-accent), var(--m-accent-strong)); transition: width 500ms ease; }
.stage-step { position: relative; display: flex; flex-direction: column; align-items: center; gap: var(--m-space-2); }
.stage-dot { width: var(--m-space-5); height: var(--m-space-5); border-radius: 50%; display: grid; place-items: center; background: var(--m-surface-inset); border: var(--m-space-1) solid var(--m-surface); color: var(--m-text-inverse); box-shadow: var(--m-shadow-inset); }
.stage-step.done .stage-dot { background: var(--m-accent); box-shadow: 0 0 0 var(--m-space-1) var(--m-accent-soft); }
.stage-step.current .stage-dot { background: var(--m-accent-strong); box-shadow: 0 0 0 var(--m-space-2) var(--m-accent-soft), var(--m-shadow-accent); }
.stage-step span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.stage-step.done span { color: var(--m-text-secondary); }
.stage-step.current span { color: var(--m-accent-text); font-weight: var(--m-weight-semibold); }
.eq-row, .settle-row { display: flex; align-items: center; gap: var(--m-space-3); padding: var(--m-space-3); }
.eq-icon, .settle-mark { width: var(--m-space-9); height: var(--m-space-9); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-icon-tile); color: var(--m-accent-text); }
.eq-row .m-grow, .settle-row .m-grow { display: flex; flex-direction: column; gap: var(--m-space-0); }
.eq-row strong, .settle-row strong { font-size: var(--m-font-sm); font-weight: var(--m-weight-semibold); color: var(--m-text-primary); }
.eq-row span, .settle-row span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.eq-price { font-size: var(--m-font-md); font-weight: var(--m-weight-semibold); color: var(--m-accent-text); font-variant-numeric: tabular-nums; }
.eq-price small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-0); }
.settle-right { text-align: right; display: flex; flex-direction: column; gap: var(--m-space-0); }
.settle-right strong { color: var(--m-text-primary); font-size: var(--m-font-sm); }
.settle-right span { font-size: var(--m-font-2xs); color: var(--m-accent-text); }
.worklog-facts { display: flex; flex-direction: column; gap: var(--m-space-2); margin-top: var(--m-space-3); }
.worklog-fact { display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: var(--m-space-1) var(--m-space-2); padding: var(--m-space-2) var(--m-space-3); border-radius: var(--m-radius-sm); background: var(--m-surface-inset); }
.worklog-fact span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.worklog-fact strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.worklog-fact em { grid-column: 1 / -1; font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-weak); }
</style>
