<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>{{ greeting }}，{{ store.user?.name }}</h2>
        <div class="sub">{{ `今天是 ${todayText}，系统里有 ${d.todoCount} 条待办等你处理` }}</div>
      </div>
      <el-button v-if="store.can('order:create')" type="primary" @click="$router.push('/orders?create=1')">
        <el-icon><Plus /></el-icon>新建租赁订单
      </el-button>
    </div>

    <div class="kpi-grid">
      <div class="kpi">
        <div class="label">{{ '在租设备（月租金规模）' }}</div>
        <div class="value"><MotionNumber :value="d.monthlyRent" :decimals="2" /><span class="unit">{{ '元/月' }}</span></div>
        <div class="delta">{{ `在执行订单 ${d.executingCount} 单 / 累计 ${d.orderCount} 单` }}</div>
      </div>
      <div class="kpi">
        <div class="label" :title="'台账口径：排除报废、停用设备后的在册设备；在租=已分配客户且未完成退场（预占/在租/在途/退场中），未建档/未入账临时设备计入台账'">{{ '设备总台账' }}</div>
        <div class="value"><MotionNumber :value="d.equipmentTotal" /><span class="unit">{{ '台' }}</span></div>
        <div class="delta">{{ `在租 ${occupiedCount} 台 · 闲置 ${d.equipmentByStatus?.IDLE ?? 0} 台 · 预留 ${d.equipmentByStatus?.RESERVED ?? 0} 台` }}</div>
      </div>
      <div class="kpi">
        <div class="label">{{ '未收应收' }}</div>
        <div class="value"><MotionNumber :value="d.receivable" :decimals="2" /><span class="unit">{{ '元' }}</span></div>
        <div class="delta">{{ '含押金与租金，按账期跟踪' }}</div>
      </div>
      <div class="kpi">
        <div class="label">{{ '证照预警' }}</div>
        <div class="value"><MotionNumber :value="d.certWarning" /><span class="unit">{{ '台' }}</span></div>
        <div class="delta">{{ '30 天内到期，需安排年检' }}</div>
      </div>
    </div>

    <el-row :gutter="18" style="margin-top: var(--card-gap)">
      <el-col :span="15">
        <div class="card">
          <div class="card-head">
            <span>月度工时 / 方量产出</span>
            <span class="muted">数据来源：工时填报（手工 + 设备接口）</span>
          </div>
          <div ref="chartRef" style="height: var(--dimension-300)"></div>
        </div>
      </el-col>
      <el-col :span="9">
        <div class="card" style="height: 100%">
          <div class="card-head"><span>设备状态分布</span></div>
          <div ref="pieRef" style="height: var(--dimension-300)"></div>
        </div>
      </el-col>
    </el-row>

    <div class="card" style="margin-top: var(--card-gap)">
      <div class="card-head">
        <span>最近订单</span>
        <el-link type="primary" @click="$router.push('/orders')">查看全部</el-link>
      </div>
      <div class="entity-list">
        <div v-for="o in d.recentOrders" :key="o.id" class="entity-row dash-order" @click="$router.push(`/orders/${o.id ?? ''}`)">
          <div class="er-main">
            <div class="er-title">
              <span class="mono">{{ o.order_no }}</span>
              <el-tag size="small" :type="ORDER_STATE[o.state]?.type as any" effect="plain">{{ ORDER_STATE[o.state]?.label ?? o.state }}</el-tag>
            </div>
            <div class="er-sub">{{ o.customer_name }}</div>
          </div>
          <div class="er-meta">
            <div><span>项目</span>{{ o.project_name || '—' }}</div>
          </div>
          <div class="er-figure">
            <span>起租日</span>
            <b class="start-date">{{ o.start_date || '待定' }}</b>
          </div>
          <div class="er-action">查看 →</div>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onBeforeUnmount, reactive, ref, nextTick, computed } from 'vue';
import * as echarts from 'echarts';
import { api, ORDER_STATE, store } from '../api';
import MotionNumber from '../components/MotionNumber.vue';
import { THEME_EVENT } from '../theme';

const d = reactive<any>({
  orderCount: 0, executingCount: 0, monthlyRent: '0', receivable: '0', todoCount: 0,
  equipmentTotal: 0, occupiedEquipment: 0, equipmentByStatus: {}, certWarning: 0, recentOrders: [], monthlyTrend: [],
});
/**
 * 在租口径：只算已进场执行（RENTED），预留单列；
 * 若用“保管权占用(含预留)”会在卡片里与“预留”重复计数，出现 在租+闲置+预留 > 台账总数。
 */
const occupiedCount = computed(() => Number(d.equipmentByStatus?.RENTED ?? 0) + Number(d.equipmentByStatus?.IN_USE ?? 0));
const chartRef = ref<HTMLElement>();
const pieRef = ref<HTMLElement>();
const chartInstances: echarts.ECharts[] = [];
const todayText = computed(() => new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }));
const greeting = (() => {
  const h = new Date().getHours();
  if (h < 6) return '夜深了';
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
})();

onMounted(async () => {
  const data = await api.get('/dashboard');
  Object.assign(d, data);
  await nextTick();
  renderCharts();
});

function renderCharts() {
  chartInstances.forEach((c) => c.dispose());
  chartInstances.length = 0;
  const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const tooltip = (trigger: 'axis' | 'item') => ({
    trigger,
    className: 'chart-tooltip',
    backgroundColor: css('--color-surface-elevated'),
    borderColor: css('--color-border'),
    borderWidth: 1,
    textStyle: { color: css('--color-text-secondary'), fontSize: 12 },
  });
  if (chartRef.value) {
    const c = echarts.init(chartRef.value);
    chartInstances.push(c);
    const months = (d.monthlyTrend ?? []).map((m: any) => m.month);
    c.setOption({
      grid: { left: 54, right: 54, top: 64, bottom: 28, containLabel: false },
      tooltip: tooltip('axis'),
      legend: {
        data: ['工时', '方量'], right: 12, top: 4, itemWidth: 10, itemHeight: 10, itemGap: 16,
        icon: 'roundRect', textStyle: { fontSize: 12, color: css('--color-text-secondary') },
      },
      xAxis: { type: 'category', data: months, axisTick: { show: false }, axisLine: { lineStyle: { color: css('--color-chart-line') } }, axisLabel: { color: css('--color-chart-axis'), margin: 12 } },
      yAxis: [
        { type: 'value', splitLine: { lineStyle: { color: css('--color-chart-grid') } }, axisLabel: { color: css('--color-chart-axis'), formatter: '{value}h' } },
        { type: 'value', splitLine: { show: false }, axisLabel: { color: css('--color-chart-axis'), formatter: '{value}m³' } },
      ],
      series: [
        { name: '工时', type: 'bar', barWidth: 22, itemStyle: { color: css('--color-chart-3'), borderRadius: [4, 4, 0, 0] }, data: (d.monthlyTrend ?? []).map((m: any) => Number(m.hours)) },
        { name: '方量', type: 'line', yAxisIndex: 1, smooth: true, showSymbol: false, symbolSize: 6, lineStyle: { color: css('--color-chart-1'), width: 2 }, itemStyle: { color: css('--color-chart-1') }, data: (d.monthlyTrend ?? []).map((m: any) => Number(m.volume)) },
      ],
    });
  }
  if (pieRef.value) {
    const c = echarts.init(pieRef.value);
    chartInstances.push(c);
    const map: Record<string, string> = { IDLE: '闲置', RENTED: '在租', IN_USE: '在租', RESERVED: '预留', MAINTENANCE: '维修', REPAIRING: '维修中', IN_TRANSIT: '运输中', DISPATCHING: '调度中', CERT_EXPIRED: '证照过期', OFFLINE: '停用', SCRAPPED: '报废' };
    const statusColor: Record<string, string> = {
      IDLE: css('--color-chart-4'),
      RENTED: css('--color-status-inuse'),
      IN_USE: css('--color-status-inuse'),
      RESERVED: css('--color-info'),
      MAINTENANCE: css('--color-warning'),
      REPAIRING: css('--color-danger'),
      IN_TRANSIT: css('--color-info'),
      DISPATCHING: css('--color-info'),
      CERT_EXPIRED: css('--color-danger'),
      OFFLINE: css('--color-text-tertiary'),
      SCRAPPED: css('--color-text-tertiary'),
    };
    const data = Object.entries(d.equipmentByStatus ?? {}).map(([k, v]) => ({
      name: map[k] ?? k,
      value: Number(v),
      itemStyle: { color: statusColor[k] ?? css('--color-chart-2') },
    })).filter((x) => x.value > 0);
    const total = Number(d.equipmentTotal ?? data.reduce((a, b) => a + b.value, 0));
    const classified = data.reduce((a, b) => a + b.value, 0);
    if (total > classified) {
      data.push({ name: '未分类', value: total - classified, itemStyle: { color: css('--color-text-tertiary') } });
    }
    c.setOption({
      tooltip: tooltip('item'),
      graphic: [{
        type: 'text', left: 'center', top: '37%', silent: true,
        style: {
          text: `${total}\n${'台设备'}`, textAlign: 'center', fill: css('--color-text-primary'),
          font: `700 22px ${css('--font-sans') || 'sans-serif'}`, lineHeight: 27,
        },
      }],
      legend: { bottom: 0, itemWidth: 9, itemHeight: 9, itemGap: 12, icon: 'circle', textStyle: { fontSize: 12, color: css('--color-text-secondary') } },
      series: [{
        type: 'pie', radius: ['46%', '68%'], center: ['50%', '46%'],
        itemStyle: { borderColor: css('--color-surface'), borderWidth: 2 },
        label: { show: false },
        labelLine: { show: false },
        data,
      }],
    });
  }
}

function onThemeChange() { renderCharts(); }
function onResize() { chartInstances.forEach((c) => c.resize()); }
onMounted(() => {
  window.addEventListener(THEME_EVENT, onThemeChange);
  window.addEventListener('resize', onResize);
});
onBeforeUnmount(() => {
  window.removeEventListener(THEME_EVENT, onThemeChange);
  window.removeEventListener('resize', onResize);
  chartInstances.forEach((c) => c.dispose());
});
</script>

<style scoped>
.card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: var(--dimension-10); font-size: var(--dimension-14); color: var(--color-text-secondary); font-weight: 500; }
.entity-row .er-sub { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.dash-order { grid-template-columns: minmax(var(--dimension-160), 1.3fr) minmax(var(--dimension-140), 1fr) var(--dimension-96) var(--dimension-52); }
.start-date { font-size: var(--font-size-xs); font-weight: 500; }
</style>



