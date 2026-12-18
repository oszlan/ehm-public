<template>
  <div class="page report-page">
    <div class="page-head">
      <div>
        <h2>经营看板</h2>
        <div class="sub">按角色与数据范围实时裁剪；只看自己关心的指标，管理员可组合经营字段生成新图表。</div>
      </div>
      <div class="head-actions">
        <el-select v-model="orgId" placeholder="全部组织" clearable style="width: 170px" @change="loadData">
          <el-option v-for="o in catalog?.orgs ?? []" :key="o.id" :label="o.name" :value="o.id" />
        </el-select>
        <el-date-picker v-model="range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始日期" end-placeholder="结束日期" style="width: 230px" @change="loadData" />
        <el-button :loading="loading" @click="loadData">刷新</el-button>
      </div>
    </div>

    <div class="board-bar">
      <div class="board-switch">
        <el-select v-model="activeDashboardId" placeholder="默认看板" clearable style="width: 190px" @change="switchDashboard">
          <el-option v-for="d in dashboards" :key="d.id" :label="d.name" :value="d.id" />
        </el-select>
        <el-tag effect="plain" type="info">{{ `${layout.length} 个组件` }}</el-tag>
        <el-tag v-if="editMode" effect="plain" type="warning">编辑中：用 ↑↓ 调整顺序</el-tag>
      </div>
      <div class="board-actions">
        <el-button v-if="catalog?.canManageCharts" text @click="openChartDialog">新建图表</el-button>
        <el-button v-if="catalog?.canManageCharts" text @click="chartLibraryVisible = true">管理自定义图表</el-button>
        <el-button type="primary" plain @click="libraryVisible = true">组件库</el-button>
        <el-button :type="editMode ? 'primary' : 'default'" @click="toggleEdit">{{ editMode ? '完成排序' : '调整布局' }}</el-button>
        <el-button :loading="saving" @click="saveDashboard">保存为我的看板</el-button>
        <el-button text @click="saveAsDashboard">另存为</el-button>
      </div>
    </div>

    <el-alert v-if="loadError" type="error" :closable="false" show-icon :title="loadError" style="margin-bottom: var(--space-3)">
      <el-button size="small" @click="loadData">重试</el-button>
    </el-alert>

    <div v-if="!loading && !layout.length" class="empty-board card">
      <el-empty description="看板还是空的，从组件库挑几个指标开始">
        <el-button type="primary" @click="libraryVisible = true">打开组件库</el-button>
      </el-empty>
    </div>

    <div v-else class="widget-grid" v-loading="loading">
      <section v-for="(w, index) in widgets" :key="w.key" class="widget-card card" :class="`span-${w.span || 1}`">
        <header class="widget-head">
          <div class="widget-title">
            <span>{{ widgetTitle(w) }}</span>
            <el-tooltip v-if="w.caliber" :content="widgetDesc(w, true)" placement="top" effect="dark">
              <el-icon class="widget-caliber"><InfoFilled /></el-icon>
            </el-tooltip>
            <span class="widget-cat">{{ catName(w.category) }}</span>
          </div>
          <div v-if="editMode" class="widget-tools">
            <el-button text size="small" :disabled="index === 0" @click="moveWidget(index, -1)">↑</el-button>
            <el-button text size="small" :disabled="index === layout.length - 1" @click="moveWidget(index, 1)">↓</el-button>
            <el-button text size="small" @click="setSpan(w.key)">{{ (w.span || 1) === 2 ? '半宽' : '通栏' }}</el-button>
            <el-button text size="small" type="danger" @click="removeWidget(w.key)">移除</el-button>
          </div>
        </header>

        <div v-if="w.render === 'kpi'" class="kpi-body">
          <div class="kpi-value" :class="w.payload?.tone">{{ kpiValue(w) }}<span class="kpi-unit">{{ kpiUnit(w) }}</span></div>
          <div class="kpi-delta">{{ w.payload?.delta }}</div>
        </div>

        <div v-else-if="w.render === 'alerts'" class="alert-body">
          <div v-for="g in w.payload?.groups ?? []" :key="g.key" class="alert-group">
            <div class="alert-group-head"><span>{{ g.label }}</span><b>{{ g.items?.length ?? 0 }}</b></div>
            <div v-for="(item, i) in (g.items ?? []).slice(0, 4)" :key="i" class="alert-item">
              <span class="alert-dot" :class="String(item.level).toLowerCase()" />
              <span class="alert-text" :title="item.title">{{ item.title }}</span>
              <span class="alert-date">{{ shortDate(item.date) }}</span>
            </div>
          </div>
          <el-empty v-if="!w.payload?.groups?.length" description="暂无预警" :image-size="54" />
        </div>

        <el-table v-else-if="w.render === 'table'" :data="w.payload?.rows ?? []" size="small" class="widget-table">
          <el-table-column v-for="c in w.payload?.columns ?? []" :key="c.key" :label="c.label" :min-width="c.key === 'name' ? (110) : 86" :align="c.key === 'name' ? 'left' : 'right'" show-overflow-tooltip>
            <template #default="{ row }">
              <span :class="{ money: c.format === 'money' }">{{ formatValue(c.format, row[c.key]) }}</span>
            </template>
          </el-table-column>
          <template #empty><el-empty description="暂无数据" :image-size="48" /></template>
        </el-table>

        <div v-else class="chart-wrap">
          <div :ref="(el) => bindChart(w.key, el)" class="widget-chart" />
          <el-empty v-if="!hasChartData(w)" description="暂无数据" :image-size="48" />
        </div>
      </section>
    </div>

    <el-drawer v-model="libraryVisible" title="组件库" size="420px">
      <div class="drawer-tip">勾选或移除组件，保存后成为你自己的看板。组件是否可见由后端权限决定。</div>
      <div v-for="(group, cat) in groupedWidgets" :key="cat" class="library-group">
        <div class="library-title">{{ catName(String(cat)) }}</div>
        <div v-for="w in group" :key="w.key" class="library-row">
          <div><div class="library-name">{{ widgetTitle(w) }}</div><div class="library-desc">{{ widgetDesc(w) }}</div></div>
          <el-button v-if="hasWidget(w.key)" text type="danger" @click="removeWidget(w.key)">移除</el-button>
          <el-button v-else text type="primary" @click="addWidget(w.key)">添加</el-button>
        </div>
      </div>
      <div v-if="catalog?.charts?.length" class="library-group">
        <div class="library-title">自定义图表</div>
        <div v-for="c in catalog.charts" :key="c.id" class="library-row">
          <div><div class="library-name">{{ c.name }}</div><div class="library-desc">{{ datasetLabel(c.dataset) }} · {{ c.chartType }}</div></div>
          <el-button v-if="hasWidget('custom:' + c.id)" text type="danger" @click="removeWidget('custom:' + c.id)">移除</el-button>
          <el-button v-else text type="primary" @click="addWidget('custom:' + c.id)">添加</el-button>
        </div>
      </div>
    </el-drawer>

    <el-drawer v-model="chartLibraryVisible" title="自定义图表" size="520px">
      <div class="drawer-tip">管理员或拥有「自定义图表」权限的用户，可按数据集 → 维度 → 度量组合图表。</div>
      <div v-if="!catalog?.charts?.length" class="muted">还没有自定义图表。</div>
      <div v-for="c in catalog?.charts ?? []" :key="c.id" class="chart-manage-row">
        <div>
          <div class="library-name">{{ c.name }}</div>
          <div class="library-desc">{{ datasetLabel(c.dataset) }} · {{ dimensionLabel(c.dataset, c.dimension) }} / {{ measureLabel(c.dataset, c.measure) }} · {{ c.chartType }}</div>
        </div>
        <el-button v-if="c.ownerUserId" text type="danger" @click="removeChart(c.id)">删除</el-button>
      </div>
      <el-button type="primary" plain style="margin-top: 16px" @click="openChartDialog">新建图表</el-button>
    </el-drawer>

    <el-dialog v-model="chartDialogVisible" title="新建自定义图表" width="620px" destroy-on-close>
      <el-form label-width="86px" label-position="left">
        <el-form-item label="图表名称"><el-input v-model="chartForm.name" maxlength="40" show-word-limit placeholder="例如：各客户订单额" /></el-form-item>
        <el-form-item label="数据集">
          <el-select v-model="chartForm.dataset" style="width: 100%" @change="onDatasetChange">
            <el-option v-for="d in catalog?.datasets ?? []" :key="d.key" :label="d.label" :value="d.key" />
          </el-select>
        </el-form-item>
        <el-form-item label="度量">
          <el-select v-model="chartForm.measure" style="width: 100%" @change="onMeasureChange">
            <el-option v-for="m in currentDataset?.measures ?? []" :key="m.key" :label="m.label" :value="m.key" />
          </el-select>
        </el-form-item>
        <el-form-item label="维度">
          <el-select v-model="chartForm.dimension" style="width: 100%">
            <el-option v-for="d in dimensionOptions" :key="d.key" :label="d.label" :value="d.key" />
          </el-select>
        </el-form-item>
        <el-form-item label="图表类型">
          <el-radio-group v-model="chartForm.chartType">
            <el-radio-button value="bar">柱状图</el-radio-button>
            <el-radio-button value="line">趋势图</el-radio-button>
            <el-radio-button value="pie">环形图</el-radio-button>
            <el-radio-button value="table">明细表</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="显示条数"><el-input-number v-model="chartForm.topN" :min="3" :max="50" /></el-form-item>
        <el-form-item v-if="catalog?.canManageDashboards" label="可见范围">
          <el-select v-model="chartForm.visibility" style="width: 100%">
            <el-option label="仅自己" value="PRIVATE" />
            <el-option label="本组织共享" value="ORG" />
          </el-select>
        </el-form-item>
      </el-form>
      <div class="preview-box">
        <div class="preview-title">预览</div>
        <div v-if="chartPreviewError" class="muted">{{ chartPreviewError }}</div>
        <div v-else-if="chartPreview" class="preview-content">
          <div v-for="(item, i) in chartPreview.items?.slice(0, 5) ?? []" :key="i" class="preview-row">
            <span>{{ item.name }}</span><b>{{ formatValue(chartPreview.format, item.value) }}</b>
          </div>
          <div v-if="!chartPreview.items?.length" class="muted">当前范围无数据</div>
        </div>
        <div v-else class="muted">选择维度与度量后点击「预览」。</div>
      </div>
      <template #footer>
        <el-button @click="previewChart" :loading="previewing">预览</el-button>
        <el-button type="primary" :loading="chartSaving" @click="saveChart">保存图表</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import * as echarts from 'echarts';
import { ElMessage, ElMessageBox } from 'element-plus';
import { InfoFilled } from '@element-plus/icons-vue';
import { api, CATEGORY, EQUIP_STATE, money, ORDER_STATE } from '../api';
import { THEME_EVENT } from '../theme';

type LayoutItem = { key: string; span: number };
type Widget = { key: string; title: string; category: string; render: string; span?: number; caliber?: string; payload?: any; customId?: string };

const catalog = ref<any>(null);
const dashboards = ref<any[]>([]);
const activeDashboardId = ref('');
const layout = ref<LayoutItem[]>([]);
const widgets = ref<Widget[]>([]);
const range = ref<[string, string] | null>(null);
const orgId = ref('');
const loading = ref(false);
const loadError = ref('');
const saving = ref(false);
const editMode = ref(false);
const libraryVisible = ref(false);
const chartLibraryVisible = ref(false);
const chartDialogVisible = ref(false);
const chartPreview = ref<any>(null);
const chartPreviewError = ref('');
const previewing = ref(false);
const chartSaving = ref(false);
const chartForm = reactive({ name: '', dataset: 'order', dimension: 'month', measure: 'order_amount', chartType: 'bar', topN: 10, visibility: 'PRIVATE' });
const chartEls = new Map<string, HTMLElement>();
const charts = new Map<string, echarts.ECharts>();

const currentDataset = computed(() => catalog.value?.datasets?.find((d: any) => d.key === chartForm.dataset));
const dimensionOptions = computed(() => {
  const m = currentDataset.value?.measures?.find((x: any) => x.key === chartForm.measure);
  return (currentDataset.value?.dimensions ?? []).filter((d: any) => m?.dimensions?.includes(d.key));
});
const groupedWidgets = computed(() => {
  const out: Record<string, any[]> = {};
  for (const w of catalog.value?.widgets ?? []) (out[w.category] ??= []).push(w);
  return out;
});

/**
 * 报表组件文案全部由后端目录下发（title / category / description），
 * 前端不再维护文案表：新增或改名组件只需改后端目录。
 */
const catName = (cat: string) => cat;
const widgetTitle = (w: any) => (w.title);
/** caliber=true 时优先用口径全文（有的组件把口径单独放在 caliber 字段） */
const widgetDesc = (w: any, caliber = false) => (caliber ? w.caliber || w.description : w.description || w.caliber);

/** KPI 数值统一千分位显示 */
function groupNum(v: any) {
  if (v === null || v === undefined || v === '') return v;
  const s = String(v);
  if (!/^-?\d+(\.\d+)?$/.test(s)) return v;
  const n = Number(s);
  if (!Number.isFinite(n)) return v;
  return n.toLocaleString('zh-CN', {
    minimumFractionDigits: s.includes('.') ? (s.split('.')[1] || '').length || 0 : 0,
    maximumFractionDigits: 2,
  });
}
const kpiValue = (w: any) => groupNum(w.payload?.value);
const kpiUnit = (w: any) => ((w.payload?.unit));

function shortDate(v: any) { return v ? String(v).slice(5, 10) : '—'; }
function formatValue(format: string | undefined, v: any) {
  if (v === null || v === undefined || v === '') return '—';
  if (format === 'money') return money(v);
  if (format === 'percent') return `${Number(v).toFixed(1)}%`;
  if (format === 'rate') return `${(Number(v) * 100).toFixed(1)}%`;
  if (format === 'int') return Number(v).toLocaleString('zh-CN');
  if (format === 'hours') return `${Number(v).toFixed(1)}h`;
  return String(v);
}
function hasWidget(key: string) { return layout.value.some((x) => x.key === key); }
function datasetLabel(key: string) { return catalog.value?.datasets?.find((d: any) => d.key === key)?.label ?? key; }
function dimensionLabel(dataset: string, key: string) { return catalog.value?.datasets?.find((d: any) => d.key === dataset)?.dimensions?.find((x: any) => x.key === key)?.label ?? key; }
function measureLabel(dataset: string, key: string) { return catalog.value?.datasets?.find((d: any) => d.key === dataset)?.measures?.find((x: any) => x.key === key)?.label ?? key; }

async function loadCatalog() {
  catalog.value = await api.get('/report/catalog');
  if (!layout.value.length && catalog.value?.defaultWidgets?.length) {
    layout.value = catalog.value.defaultWidgets.map((key: string) => ({ key, span: ['trend', 'alerts'].includes(key) ? 2 : 1 }));
  }
}

async function loadDashboards() {
  dashboards.value = (await api.get('/report/dashboards')) ?? [];
  const def = dashboards.value.find((d: any) => d.isDefault) ?? dashboards.value[0];
  if (def) {
    activeDashboardId.value = def.id;
    layout.value = (def.layout ?? []).map((x: any) => ({ key: String(x.key), span: Math.min(2, Math.max(1, Number(x.span ?? 1))) }));
  }
}

function switchDashboard(id: string) {
  const d = dashboards.value.find((x: any) => x.id === id);
  if (!d) return;
  layout.value = (d.layout ?? []).map((x: any) => ({ key: String(x.key), span: Math.min(2, Math.max(1, Number(x.span ?? 1))) }));
  loadData();
}

async function loadData() {
  loading.value = true;
  loadError.value = '';
  try {
    const params: Record<string, string> = {};
    if (range.value?.[0]) params.startDate = range.value[0];
    if (range.value?.[1]) params.endDate = range.value[1];
    if (orgId.value) params.orgId = orgId.value;
    const allowed = new Set((catalog.value?.widgets ?? []).map((w: any) => w.key));
    const chartIds = new Set((catalog.value?.charts ?? []).map((c: any) => `custom:${c.id}`));
    layout.value = layout.value.filter((x) => allowed.has(x.key) || chartIds.has(x.key));
    const presetKeys = layout.value.map((x) => x.key).filter((k) => !k.startsWith('custom:') && allowed.has(k));
    const presetMap = new Map<string, any>();
    if (presetKeys.length) {
      const data = await api.get('/report/data', { widgets: presetKeys.join(','), ...params });
      for (const w of data.widgets ?? []) presetMap.set(w.key, w);
    }
    const out: Widget[] = [];
    for (const item of layout.value) {
      if (!item.key.startsWith('custom:')) {
        const w = presetMap.get(item.key);
        if (w) out.push({ ...w, span: item.span });
        continue;
      }
      const id = item.key.slice(7);
      const meta = catalog.value?.charts?.find((c: any) => c.id === id);
      if (!meta) continue;
      try {
        const d = await api.get(`/report/chart-data/${id}`, params);
        out.push({ key: item.key, title: meta.name, category: '自定义图表', render: d.chartType === 'table' ? 'table' : d.chartType, span: item.span, customId: id, payload: customPayload(d) });
      } catch {
        out.push({ key: item.key, title: meta.name, category: '自定义图表', render: 'kpi', span: item.span, customId: id, payload: { value: '—', delta: '无权查看或查询失败' } });
      }
    }
    widgets.value = out;
    await nextTick();
    renderCharts();
  } catch (e: any) {
    loadError.value = e?.message ?? '看板数据加载失败';
  } finally { loading.value = false; }
}

function customPayload(d: any) {
  if (d.chartType === 'table') {
    return { columns: [{ key: 'name', label: d.dimensionLabel }, { key: 'value', label: d.measureLabel, format: d.format }], rows: d.items ?? [] };
  }
  if (d.chartType === 'line') return { x: d.x ?? [], series: d.series ?? [], format: d.format };
  return { items: d.items ?? [], format: d.format };
}

function bindChart(key: string, el: any) {
  if (el) chartEls.set(key, el as HTMLElement); else chartEls.delete(key);
}

function hasChartData(w: Widget) {
  if (w.payload?.items) return w.payload.items.length > 0;
  if (w.payload?.x) return w.payload.x.length > 0;
  return true;
}

function chartOption(w: Widget) {
  const css = (n: string) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  const axis = css('--color-chart-axis'), grid = css('--color-chart-grid');
  const palette = [css('--color-chart-1'), css('--color-chart-2'), css('--color-chart-3'), css('--color-warning'), css('--color-info')];
  const base = {
    color: palette,
    tooltip: { trigger: w.render === 'line' ? 'axis' : 'item', backgroundColor: css('--color-surface-elevated'), borderColor: css('--color-border'), borderWidth: 1, textStyle: { color: css('--color-text-secondary'), fontSize: 12 } },
  };
  if (w.render === 'line') {
    return {
      ...base,
      legend: { bottom: 0, itemWidth: 10, itemHeight: 10, icon: 'roundRect', textStyle: { color: axis } },
      grid: { left: 58, right: 48, top: 28, bottom: 46 },
      xAxis: { type: 'category', data: w.payload.x, axisLabel: { color: axis }, axisLine: { lineStyle: { color: grid } } },
      yAxis: [
        { type: 'value', splitLine: { lineStyle: { color: grid } }, axisLabel: { color: axis, formatter: (v: number) => (v >= 10000 ? `${(v / 10000).toFixed(0)}万` : String(v)) } },
        { type: 'value', splitLine: { show: false }, axisLabel: { color: axis, formatter: '{value}h' } },
      ],
      series: (w.payload.series ?? []).map((s: any) => ({ name: s.name, type: s.type ?? 'line', yAxisIndex: s.yAxisIndex ?? 0, smooth: true, showSymbol: false, barWidth: 12, itemStyle: s.type === 'bar' ? { borderRadius: [3, 3, 0, 0] } : undefined, data: s.data })),
    };
  }
  if (w.render === 'pie') {
    const items = w.payload.items ?? [];
    const total = items.reduce((a: number, x: any) => a + Number(x.value ?? 0), 0);
    const statusColor: Record<string, string> = {
      RENTED: css('--color-status-inuse'), IN_USE: css('--color-status-inuse'),
      IDLE: css('--color-chart-4'), MAINTENANCE: css('--color-warning'),
      REPAIRING: css('--color-danger'), IN_TRANSIT: css('--color-info'),
      DISPATCHING: css('--color-info'), RESERVED: css('--color-warning'),
      RETURNING: css('--color-warning'), OFFLINE: css('--color-text-tertiary'),
      SCRAPPED: css('--color-text-tertiary'),
    };
    const pieData = items.map((x: any) => {
      const raw = String(x.name);
      const color = w.key === 'equipment_status' ? statusColor[raw] : undefined;
      return {
        name: EQUIP_STATE[raw]?.label ?? ORDER_STATE[raw]?.label ?? CATEGORY[raw] ?? raw,
        value: x.value,
        ...(color ? { itemStyle: { color } } : {}),
      };
    });
    return {
      ...base,
      graphic: [
        { type: 'text', left: '34%', top: '41%', silent: true, style: { text: String(total), textAlign: 'center', fill: css('--color-text-primary'), fontSize: 20, fontWeight: 600 } },
        { type: 'text', left: '34%', top: '53%', silent: true, style: { text: w.payload.unit ?? '', textAlign: 'center', fill: css('--color-text-tertiary'), fontSize: 10 } },
      ],
      legend: {
        orient: 'vertical',
        right: 0,
        top: 'middle',
        itemWidth: 8,
        itemHeight: 8,
        itemGap: 8,
        textStyle: { color: axis, fontSize: 11, overflow: 'break' },
        formatter: (name: string) => (name.length > 9 ? `${name.slice(0, 8)}…` : name),
      },
      series: [{ type: 'pie', radius: ['42%', '66%'], center: ['34%', '50%'], label: { show: false }, data: pieData }],
    };
  }
  return {
    ...base,
    grid: { left: 140, right: 28, top: 18, bottom: 24 },
    xAxis: { type: 'value', splitLine: { lineStyle: { color: grid } }, axisLabel: { color: axis } },
    yAxis: {
      type: 'category',
      data: (w.payload.items ?? []).map((x: any) => {
        const limit = 12;
        return x.name.length > limit ? `${x.name.slice(0, limit - 1)}…` : x.name;
      }),
      axisLabel: { color: axis, width: 128, overflow: 'truncate' },
      axisLine: { show: false },
    },
    series: [{ type: 'bar', barWidth: 14, data: (w.payload.items ?? []).map((x: any) => x.value), itemStyle: { borderRadius: [0, 4, 4, 0] } }],
  };
}

function renderCharts() {
  charts.forEach((c) => c.dispose()); charts.clear();
  for (const w of widgets.value) {
    if (['line', 'pie', 'bar'].includes(w.render) && hasChartData(w)) {
      const el = chartEls.get(w.key);
      if (!el) continue;
      const c = echarts.init(el);
      c.setOption(chartOption(w));
      charts.set(w.key, c);
    }
  }
}

function toggleEdit() {
  editMode.value = !editMode.value;
}
function addWidget(key: string) {
  if (hasWidget(key)) return;
  const meta = catalog.value?.widgets?.find((w: any) => w.key === key);
  layout.value.push({ key, span: meta?.span === 2 || ['trend', 'alerts'].includes(key) ? 2 : 1 });
  loadData();
}
function removeWidget(key: string) {
  layout.value = layout.value.filter((x) => x.key !== key);
  loadData();
}
function moveWidget(index: number, delta: number) {
  const next = index + delta;
  if (next < 0 || next >= layout.value.length) return;
  const arr = [...layout.value];
  [arr[index], arr[next]] = [arr[next], arr[index]];
  layout.value = arr;
  loadData();
}
function setSpan(key: string) {
  const item = layout.value.find((x) => x.key === key);
  if (item) item.span = item.span === 2 ? 1 : 2;
  loadData();
}

async function saveDashboard() {
  if (!layout.value.length) return ElMessage.warning('至少添加一个组件');
  saving.value = true;
  try {
    const body = { name: dashboards.value.find((d) => d.id === activeDashboardId.value)?.name ?? '我的经营看板', layout: layout.value, visibility: 'PRIVATE', isDefault: true };
    const row = activeDashboardId.value
      ? await api.put(`/reports/dashboards/${activeDashboardId.value}`, body)
      : await api.post('/reports/dashboards', body);
    activeDashboardId.value = row.id;
    dashboards.value = (await api.get('/report/dashboards')) ?? [];
    ElMessage.success('看板已保存');
  } catch (e: any) {
    ElMessage.error(e?.message ?? '保存失败');
  } finally { saving.value = false; }
}

async function saveAsDashboard() {
  if (!layout.value.length) return ElMessage.warning('至少添加一个组件');
  try {
    const { value } = await ElMessageBox.prompt('给这个看板起个名字，之后可在看板栏切换。', '另存为我的看板', {
      inputValue: `${dashboards.value.find((d) => d.id === activeDashboardId.value)?.name ?? '我的经营看板'} - 副本`,
      inputPattern: /\S+/,
      inputErrorMessage: '名称不能为空',
      confirmButtonText: '保存',
      cancelButtonText: '取消',
    });
    saving.value = true;
    const row = await api.post('/reports/dashboards', { name: value.trim(), layout: layout.value, visibility: 'PRIVATE', isDefault: false });
    dashboards.value = (await api.get('/report/dashboards')) ?? [];
    activeDashboardId.value = row.id;
    ElMessage.success('已另存为新看板');
  } catch (e: any) {
    if (e === 'cancel' || e === 'close') return;
    ElMessage.error(e?.message ?? '另存失败');
  } finally { saving.value = false; }
}

function openChartDialog() {
  chartPreview.value = null;
  chartPreviewError.value = '';
  chartForm.name = '';
  chartForm.dataset = catalog.value?.datasets?.[0]?.key ?? 'order';
  onDatasetChange();
  chartDialogVisible.value = true;
}
function onDatasetChange() {
  const d = currentDataset.value;
  chartForm.measure = d?.measures?.[0]?.key ?? '';
  chartForm.dimension = dimensionOptions.value[0]?.key ?? '';
}
function onMeasureChange() {
  if (!dimensionOptions.value.some((d: any) => d.key === chartForm.dimension)) chartForm.dimension = dimensionOptions.value[0]?.key ?? '';
}
async function previewChart() {
  if (!chartForm.dataset || !chartForm.dimension || !chartForm.measure) return ElMessage.warning('请先选择数据集、维度和度量');
  previewing.value = true;
  chartPreviewError.value = '';
  try {
    chartPreview.value = await api.post('/reports/query', { ...chartForm, name: chartForm.name || '预览' });
  } catch (e: any) {
    chartPreview.value = null;
    chartPreviewError.value = e?.message ?? '预览失败';
  } finally { previewing.value = false; }
}
async function saveChart() {
  if (!chartForm.name.trim()) return ElMessage.warning('请填写图表名称');
  chartSaving.value = true;
  try {
    await api.post('/reports/charts', { ...chartForm });
    chartDialogVisible.value = false;
    await loadCatalog();
    await loadDashboards();
    ElMessage.success('图表已保存，可从组件库加入看板');
  } catch (e: any) {
    ElMessage.error(e?.message ?? '保存失败');
  } finally { chartSaving.value = false; }
}
async function removeChart(id: string) {
  try {
    await ElMessageBox.confirm('删除后，引用该图表的看板将不再显示它。确定删除？', '删除自定义图表', { type: 'warning' });
    await api.del(`/reports/charts/${id}`);
    layout.value = layout.value.filter((x) => x.key !== `custom:${id}`);
    await loadCatalog();
    await loadDashboards();
    await loadData();
    ElMessage.success('已删除');
  } catch { /* cancel */ }
}

function onResize() { charts.forEach((c) => c.resize()); }
function onThemeChange() { renderCharts(); }
watch(() => libraryVisible.value, (v) => { if (!v) loadData(); });

onMounted(async () => {
  await loadCatalog();
  await loadDashboards();
  await loadData();
  window.addEventListener('resize', onResize);
  window.addEventListener(THEME_EVENT, onThemeChange);
});
onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  window.removeEventListener(THEME_EVENT, onThemeChange);
  charts.forEach((c) => c.dispose());
});
</script>

<style scoped>
.report-page { --board-gap: var(--space-4); }
.head-actions { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
.head-actions :deep(.el-date-editor) { flex: 0 0 230px; width: 230px; }
.board-bar { display: flex; justify-content: space-between; align-items: center; gap: var(--space-3); margin: var(--space-3) 0 var(--space-4); flex-wrap: wrap; }
.board-switch, .board-actions { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.widget-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--board-gap); align-items: stretch; }
.widget-card { padding: var(--space-4); min-width: 0; display: flex; flex-direction: column; }
.widget-card.span-2 { grid-column: span 2; }
.widget-head { display: flex; justify-content: space-between; gap: var(--space-2); align-items: flex-start; margin-bottom: var(--space-2); min-height: 28px; }
.widget-title { display: flex; align-items: center; gap: var(--space-2); min-width: 0; flex-wrap: wrap; font-size: var(--font-size-sm); font-weight: 600; color: var(--color-text-primary); }
.widget-title > span:first-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.widget-caliber { flex: none; color: var(--color-text-tertiary); cursor: help; font-size: 13px; }
.widget-caliber:hover { color: var(--color-accent); }
.widget-cat { flex: none; font-size: 10px; font-weight: 400; color: var(--color-text-tertiary); border: 1px solid var(--color-border); border-radius: 999px; padding: 1px 7px; }
.widget-tools { display: flex; gap: 2px; flex: none; }
.kpi-body { padding: var(--space-2) 0 var(--space-1); }
.kpi-value { font-size: 30px; line-height: 1.2; font-weight: 600; letter-spacing: -0.02em; color: var(--color-text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-value.danger { color: var(--color-danger); }
.kpi-value.success { color: var(--color-success); }
.kpi-unit { font-size: 12px; font-weight: 400; color: var(--color-text-tertiary); margin-left: 4px; }
.kpi-delta { font-size: var(--font-size-xs); color: var(--color-text-tertiary); margin-top: var(--space-2); line-height: 1.6; }
.chart-wrap { position: relative; min-height: 250px; }
.widget-chart { width: 100%; height: 250px; }
.span-2 .widget-chart { height: 280px; }
.alert-body { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
.alert-group { min-width: 0; }
.alert-group-head { display: flex; justify-content: space-between; font-size: var(--font-size-xs); color: var(--color-text-secondary); margin-bottom: var(--space-1); }
.alert-item { display: flex; align-items: center; gap: 6px; font-size: var(--font-size-xs); padding: 5px 0; border-bottom: 1px dashed var(--color-border); min-width: 0; }
.alert-dot { width: 6px; height: 6px; border-radius: 50%; flex: none; background: var(--color-warning); }
.alert-dot.danger { background: var(--color-danger); }
.alert-dot.info { background: var(--color-info); }
.alert-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--color-text-secondary); }
.alert-date { margin-left: auto; flex: none; color: var(--color-text-tertiary); }
.widget-table { margin-top: var(--space-1); }
.drawer-tip { font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: 1.7; margin-bottom: var(--space-3); }
.library-group { margin-bottom: var(--space-4); }
.library-title { font-size: var(--font-size-xs); font-weight: 600; color: var(--color-text-tertiary); text-transform: uppercase; letter-spacing: .08em; margin-bottom: var(--space-2); }
.library-row, .chart-manage-row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); padding: var(--space-2) 0; border-bottom: 1px solid var(--color-border); }
.library-name { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.library-desc { font-size: 11px; color: var(--color-text-tertiary); margin-top: 2px; line-height: 1.5; }
.preview-box { border: 1px dashed var(--color-border); border-radius: var(--radius-md); padding: var(--space-3); min-height: 100px; }
.preview-title { font-size: var(--font-size-xs); color: var(--color-text-tertiary); margin-bottom: var(--space-2); }
.preview-row { display: flex; justify-content: space-between; font-size: var(--font-size-xs); padding: 4px 0; color: var(--color-text-secondary); }
.muted { color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.money { font-variant-numeric: tabular-nums; }
@media (max-width: 1360px) {
  .page-head { flex-wrap: wrap; }
  .head-actions { width: 100%; justify-content: flex-start; }
}
@media (max-width: 1280px) {
  .widget-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 760px) {
  .widget-grid { grid-template-columns: 1fr; }
  .widget-card.span-2 { grid-column: span 1; }
  .alert-body { grid-template-columns: 1fr; }
}
</style>
