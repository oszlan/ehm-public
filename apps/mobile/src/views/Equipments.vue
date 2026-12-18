<template>
  <van-pull-refresh v-model="refreshing" @refresh="load">
    <div class="m-page">
      <section class="eq-summary">
        <div><span>在管设备</span><strong>{{ rows.length }}<small>{{ '台' }}</small></strong></div>
        <div><span>在租</span><strong class="is-success">{{ rentedCount }}</strong></div>
        <div><span>维修 / 保养</span><strong class="is-warn">{{ repairCount }}</strong></div>
      </section>

      <div class="eq-tools">
        <van-search v-model="keyword" placeholder="搜索设备编号、名称或品牌" shape="round" />
        <div class="chip-row">
          <button v-for="f in filters" :key="f.key" class="chip" :class="{ on: filter === f.key }" @click="filter = f.key">{{ f.label }}</button>
        </div>
      </div>

      <section class="m-section">
        <div class="m-list">
          <div v-for="e in filtered" :key="e.id" class="eq-card">
            <div class="eq-top">
              <span class="eq-icon"><MIcon name="truck" :size="24" /></span>
              <div class="m-grow">
                <strong>{{ e.name }}</strong>
                <span>{{ e.equip_no }}</span>
              </div>
              <StatusPill :tone="statusTone(e.status)">{{ e.status_text }}</StatusPill>
            </div>
            <div class="eq-spec">
              <span>{{ e.brand || '—' }}</span>
              <i></i>
              <span>{{ e.model || '未填型号' }}</span>
              <i></i>
              <span>{{ typeName(e.category) }}</span>
            </div>
            <div class="eq-metrics">
              <div><span>累计工时</span><strong>{{ Number(e.meter_hours || 0).toLocaleString('zh-CN') }}<small>h</small></strong></div>
              <div><span>当前客户</span><strong class="is-text">{{ e.customer_name || '待分配' }}</strong></div>
            </div>
            <div class="eq-foot">
              <span><MIcon name="pin" :size="13" />{{ e.project_name || '未进场' }}</span>
              <span class="m-link" @click="openDetail(e)">设备档案<MIcon name="arrowRight" :size="13" /></span>
            </div>
          </div>
          <div v-if="!filtered.length" class="m-empty">
            <span class="m-empty-icon"><MIcon name="truck" :size="28" /></span>
            <strong>{{ keyword ? '没有匹配的设备' : '暂无在管设备' }}</strong>
            <span>{{ keyword ? '换一个编号、名称或品牌试试。' : '设备建档并分配到项目后会显示在这里。' }}</span>
          </div>
        </div>
      </section>
    </div>
  </van-pull-refresh>

  <van-popup v-model:show="showDetail" position="bottom" round class="eq-sheet">
    <div class="eq-sheet-head">
      <span class="eq-icon"><MIcon name="truck" :size="24" /></span>
      <div class="m-grow">
        <strong>{{ detail?.name || '设备档案' }}</strong>
        <span>{{ detail?.code || detail?.equip_no }} · {{ typeName(detail?.equipment_type || detail?.category) }}</span>
      </div>
      <StatusPill v-if="detail" :tone="statusTone(detail.status)">{{ statusText(detail.status) }}</StatusPill>
    </div>
    <div v-if="detail" class="eq-sheet-body">
      <div class="eq-sheet-grid">
        <div><span>品牌</span><strong>{{ detail.brand || '—' }}</strong></div>
        <div><span>型号</span><strong>{{ detail.model || '—' }}</strong></div>
        <div><span>产权</span><strong>{{ detail.ownership_type === 'LEASE_IN' ? '转租' : '自有' }}</strong></div>
        <div><span>累计工时</span><strong>{{ Number(detail.meter_hours || detail.hour_meter_total || 0).toLocaleString('zh-CN') }} h</strong></div>
        <div><span>设备编号</span><strong>{{ detail.code || detail.sn || '—' }}</strong></div>
        <div><span>车牌</span><strong>{{ detail.plate_no || '—' }}</strong></div>
      </div>
      <div class="eq-sheet-block">
        <h4>证照与合规</h4>
        <div v-if="detail.certs?.length" class="eq-cert-list">
          <div v-for="c in detail.certs" :key="c.id" class="eq-cert">
            <span><MIcon name="shield" :size="14" />{{ certName(c.cert_type) }}</span>
            <em :class="{ 'is-warn': isCertWarning(c) }">{{ String(c.expire_date || '').slice(0, 10) || '长期有效' }}</em>
          </div>
        </div>
        <p v-else class="m-meta">暂未登记证照</p>
      </div>
      <div class="eq-sheet-block">
        <h4>维保与运行</h4>
        <p class="m-meta">保养计划 {{ detail.maintenancePlans?.length || 0 }} 项 · 最近维修 {{ detail.recentRepairs?.length || 0 }} 次 · 操作手 {{ detail.operators?.length || 0 }} 人</p>
        <p class="m-meta">{{ detail.currentRental ? '当前处于在租/预留状态，详情以订单为准。' : '当前未绑定在租订单。' }}</p>
      </div>
    </div>
    <div class="m-form-actions eq-sheet-actions">
      <van-button block plain @click="showDetail = false">关闭</van-button>
    </div>
  </van-popup>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api } from '../api';

const rows = ref<any[]>([]);
const loading = ref(true);
const refreshing = ref(false);
const keyword = ref('');
const filter = ref('all');
const showDetail = ref(false);
const detail = ref<any>(null);
const TYPE_NAME: Record<string, string> = { EXCAVATOR: '挖掘机', TRUCK: '重型卡车', CRANE: '吊车', LOADER: '装载机', BULLDOZER: '推土机', DRILL: '钻机', OTHER: '其他设备' };
function typeName(code: string) { return TYPE_NAME[code] ?? code ?? '未分类'; }
const STATUS_NAME: Record<string, string> = { RENTED: '在租', IDLE: '闲置', RESERVED: '预留', RETURNING: '退场中', IN_TRANSIT: '运输中', DISPATCHING: '运输中', MAINTENANCE: '保养', REPAIRING: '维修', TRANSPORTING: '运输中', OFFLINE: '离线', SCRAPPED: '报废', IN_USE: '在租' };
const CERT_NAME: Record<string, string> = { SPECIAL: '特种设备检验证', INSURANCE: '保险单', PLATE: '行驶证', INSPECT: '年检报告', INSPECTION: '年检记录', OPERATOR: '操作证', LICENSE: '行驶证', OPERATION: '操作证', OTHER: '其他' };
function statusText(status: string) { return STATUS_NAME[status] ?? status; }
function certName(type: string) { return CERT_NAME[type] ?? type; }
function isCertWarning(c: any) {
  if (!c.expire_date) return false;
  const days = Number(c.warn_days || 30);
  return new Date(c.expire_date).getTime() < Date.now() + days * 86400000;
}
async function openDetail(e: any) {
  try {
    detail.value = null;
    detail.value = await api.get(`/equipment/${e.id}`);
    showDetail.value = true;
  } catch (err: any) {
    showToast(err.message);
  }
}

const CUSTODY_STATUS = ['RENTED', 'RESERVED', 'RETURNING', 'IN_TRANSIT'];
const rentedCount = computed(() => rows.value.filter((e) => CUSTODY_STATUS.includes(e.status)).length);
const repairCount = computed(() => rows.value.filter((e) => ['REPAIRING', 'MAINTENANCE'].includes(e.status)).length);
const filters = computed(() => [
  { key: 'all', label: '全部' },
  { key: 'RENTED', label: '在租' },
  { key: 'IDLE', label: '闲置' },
  { key: 'REPAIRING', label: '维修' },
  { key: 'MAINTENANCE', label: '保养' },
]);
const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  return rows.value.filter((e) => {
    if (filter.value !== 'all' && e.status !== filter.value) return false;
    if (!k) return true;
    return [e.equip_no, e.name, e.brand, e.model, e.category, typeName(e.category)].some((x) => String(x || '').toLowerCase().includes(k));
  });
});

function statusTone(s: string) {
  if (s === 'RENTED') return 'success';
  if (s === 'REPAIRING') return 'warning';
  if (s === 'MAINTENANCE') return 'info';
  if (s === 'IN_TRANSIT') return 'accent';
  return 'muted';
}

async function load() {
  loading.value = true;
  try {
    const r = await api.get('/equipments?pageSize=100');
    rows.value = r.list ?? [];
  } catch (e: any) {
    showToast(e.message);
  } finally {
    loading.value = false;
    refreshing.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.eq-summary {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-3) var(--m-space-2);
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-radius: var(--m-radius-card);
  background: var(--m-card-gradient);
  border: var(--m-border-width) solid var(--m-border);
  box-shadow: var(--m-shadow-raised);
}
.eq-summary > div { text-align: center; position: relative; }
.eq-summary > div + div::before { content: ''; position: absolute; left: 0; top: 20%; bottom: 20%; width: var(--m-border-width); background: var(--m-border-subtle); }
.eq-summary span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.eq-summary strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-xl); line-height: var(--m-line-tight); font-weight: var(--m-weight-bold); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.eq-summary strong.is-success { color: var(--m-success); }
.eq-summary strong.is-warn { color: var(--m-warning); }
.eq-summary small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-0); }
.eq-tools { padding: var(--m-space-4) var(--m-page-padding) 0; }
.chip-row { display: flex; gap: var(--m-space-2); overflow-x: auto; padding: var(--m-space-3) 0 var(--m-space-1); }
.chip { flex: none; height: var(--m-space-8); padding: 0 var(--m-space-3); border-radius: var(--m-radius-pill); border: var(--m-border-width) solid var(--m-border); background: var(--m-surface-muted); color: var(--m-text-tertiary); font-size: var(--m-font-xs); font-weight: var(--m-weight-medium); }
.chip.on { background: var(--m-accent); border-color: transparent; color: var(--m-on-accent); box-shadow: var(--m-shadow-accent); }
.eq-card { padding: var(--m-space-4); border-radius: var(--m-radius-metric); border: var(--m-border-width) solid var(--m-border); background: var(--m-card-gradient); box-shadow: var(--m-shadow-card); }
.eq-top { display: flex; align-items: flex-start; gap: var(--m-space-3); }
.eq-icon { width: calc(var(--m-space-9) + var(--m-space-1)); height: calc(var(--m-space-9) + var(--m-space-1)); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-icon-tile); color: var(--m-accent-text); border: var(--m-border-width) solid var(--m-border-subtle); }
.eq-top .m-grow { display: flex; flex-direction: column; gap: var(--m-space-0); min-width: 0; }
.eq-top strong { font-size: var(--m-font-md); font-weight: var(--m-weight-semibold); color: var(--m-text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.eq-top span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); letter-spacing: var(--m-space-0); }
.eq-spec { display: flex; align-items: center; gap: var(--m-space-2); margin-top: var(--m-space-3); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); flex-wrap: wrap; }
.eq-spec i { width: var(--m-border-width); height: var(--m-space-2); background: var(--m-border-strong); }
.eq-metrics { display: grid; grid-template-columns: 0.8fr 1.2fr; gap: var(--m-space-2); margin-top: var(--m-space-3); }
.eq-metrics > div { padding: var(--m-space-2); border-radius: var(--m-radius-sm); background: var(--m-surface-inset); box-shadow: var(--m-shadow-inset); }
.eq-metrics span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.eq-metrics strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-lg); font-weight: var(--m-weight-bold); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.eq-metrics strong.is-text { font-size: var(--m-font-xs); font-weight: var(--m-weight-medium); color: var(--m-text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.eq-metrics small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-0); }
.eq-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); margin-top: var(--m-space-3); padding-top: var(--m-space-2); border-top: var(--m-border-width) solid var(--m-border-subtle); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.eq-foot span { display: inline-flex; align-items: center; gap: var(--m-space-1); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eq-sheet { background: var(--m-bg); color: var(--m-text-primary); padding-bottom: env(safe-area-inset-bottom); }
.eq-sheet-head { display: flex; align-items: center; gap: var(--m-space-3); padding: var(--m-space-4); border-bottom: var(--m-border-width) solid var(--m-border-subtle); }
.eq-sheet-head .m-grow { display: flex; flex-direction: column; gap: var(--m-space-0); min-width: 0; }
.eq-sheet-head strong { font-size: var(--m-font-lg); font-weight: var(--m-weight-bold); }
.eq-sheet-head span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.eq-sheet-body { padding: var(--m-space-4); display: flex; flex-direction: column; gap: var(--m-space-4); }
.eq-sheet-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--m-space-2); }
.eq-sheet-grid > div { padding: var(--m-space-3); border-radius: var(--m-radius-sm); background: var(--m-surface-inset); border: var(--m-border-width) solid var(--m-border-subtle); }
.eq-sheet-grid span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.eq-sheet-grid strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-sm); font-weight: var(--m-weight-semibold); color: var(--m-text-secondary); }
.eq-sheet-block h4 { margin: 0 0 var(--m-space-2); font-size: var(--m-font-sm); font-weight: var(--m-weight-semibold); }
.eq-cert-list { display: flex; flex-direction: column; gap: var(--m-space-2); }
.eq-cert { display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); padding: var(--m-space-2) var(--m-space-3); border-radius: var(--m-radius-sm); background: var(--m-surface-muted); }
.eq-cert span { display: inline-flex; align-items: center; gap: var(--m-space-1); font-size: var(--m-font-xs); color: var(--m-text-secondary); }
.eq-cert em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.eq-cert em.is-warn { color: var(--m-warning); }
.eq-sheet-block .m-meta { display: block; line-height: var(--m-line-relaxed); }
.eq-sheet-actions { padding: var(--m-space-3) var(--m-page-padding); }
</style>
