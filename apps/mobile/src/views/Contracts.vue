<template>
  <van-pull-refresh v-model="refreshing" @refresh="load">
    <div class="m-page">
      <section class="contract-summary">
        <div>
          <span>合同总额</span>
          <strong>{{ compactMoney(totalAmount) }}<small>{{ '元' }}</small></strong>
        </div>
        <div class="contract-counts">
          <div><span>全部</span><strong>{{ rows.length }}</strong></div>
          <div><span>履约中</span><strong>{{ performingCount }}</strong></div>
        </div>
      </section>

      <div class="contract-tools">
        <div class="chip-row">
          <button v-for="f in filters" :key="f.key" class="chip" :class="{ on: filter === f.key }" @click="filter = f.key">{{ f.label }}</button>
        </div>
      </div>

      <section class="m-section">
        <div class="m-list">
          <button v-for="c in filtered" :key="c.id" class="contract-card" @click="open(c)">
            <div class="contract-stripe" :class="c.status"></div>
            <div class="contract-body">
              <div class="m-between">
                <span class="contract-type">{{ c.type_name || c.contract_type }}</span>
                <StatusPill :tone="statusTone(c.status)">{{ statusText(c.status) }}</StatusPill>
              </div>
              <h3>{{ c.contract_no }}</h3>
              <p>{{ c.customerName || '客户合同' }}</p>
              <div class="contract-facts">
                <div><span>合同金额</span><strong>{{ compactMoney(c.amount) }}<small>{{ '元' }}</small></strong></div>
                <div><span>履约期</span><strong>{{ c.start_date || '—' }} 至 {{ c.end_date || '—' }}</strong></div>
              </div>
              <div class="contract-foot">
                <span><MIcon name="orders" :size="13" />{{ c.orderCode || '未关联订单' }}</span>
                <span class="m-link">查看<MIcon name="arrowRight" :size="13" /></span>
              </div>
            </div>
          </button>
          <div v-if="!filtered.length" class="m-empty">
            <span class="m-empty-icon"><MIcon name="file" :size="28" /></span>
            <strong>暂无合同</strong>
            <span>合同签署后会自动归档到这里，已签合同不可直接编辑。</span>
          </div>
        </div>
      </section>

      <van-popup v-model:show="showDetail" position="bottom" round>
        <div v-if="current" class="contract-sheet">
          <div class="m-between">
            <div>
              <p class="m-eyebrow">合同</p>
              <h2>{{ current.contract_no }}</h2>
            </div>
            <button class="sheet-close" @click="showDetail = false"><MIcon name="close" :size="18" /></button>
          </div>
          <div class="sheet-status">
            <StatusPill :tone="statusTone(current.status)">{{ statusText(current.status) }}</StatusPill>
            <span>{{ current.type_name || current.contract_type }}</span>
          </div>
          <div class="sheet-kv">
            <div><span>客户</span><strong>{{ current.customerName || '—' }}</strong></div>
            <div><span>关联订单</span><strong>{{ current.orderCode || '—' }}</strong></div>
            <div><span>签约日期</span><strong>{{ current.sign_date || '—' }}</strong></div>
            <div><span>履约期</span><strong>{{ current.start_date }} 至 {{ current.end_date }}</strong></div>
            <div><span>合同金额</span><strong class="m-accent">{{ money(current.amount) }} 元</strong></div>
            <div><span>押金</span><strong>{{ money(current.deposit_amount) }} 元</strong></div>
            <div v-if="current.remark" class="is-wide"><span>备注</span><strong>{{ current.remark }}</strong></div>
          </div>
          <div class="sheet-tip"><MIcon name="lock" :size="14" />已生效合同为归档凭证，如需变更请发起合同变更流程。</div>
        </div>
      </van-popup>
    </div>
  </van-pull-refresh>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api, compactMoney, money } from '../api';

const rows = ref<any[]>([]);
const loading = ref(true);
const refreshing = ref(false);
const filter = ref('all');
const showDetail = ref(false);
const current = ref<any>(null);

const STATUS: Record<string, string> = { DRAFT: '草稿', SIGNED: '已签署', PERFORMING: '履约中', ACTIVE: '履约中', EXPIRED: '已到期', TERMINATED: '已终止', VOID: '已作废' };
const statusText = (s: string) => STATUS[s] ?? s;
const statusTone = (s: string) => (['PERFORMING', 'ACTIVE', 'SIGNED'].includes(s) ? 'success' : ['TERMINATED', 'VOID'].includes(s) ? 'danger' : ['EXPIRED'].includes(s) ? 'warning' : 'muted');

const totalAmount = computed(() => rows.value.reduce((n, c) => n + Number(c.amount || 0), 0));
const performingCount = computed(() => rows.value.filter((c) => ['PERFORMING', 'ACTIVE', 'SIGNED'].includes(c.status)).length);
const filters = computed(() => [
  { key: 'all', label: '全部' },
  { key: 'active', label: '履约中' },
  { key: 'ended', label: '已结束' },
]);
const filtered = computed(() => rows.value.filter((c) => {
  if (filter.value === 'active') return ['PERFORMING', 'ACTIVE', 'SIGNED'].includes(c.status);
  if (filter.value === 'ended') return ['EXPIRED', 'TERMINATED', 'VOID'].includes(c.status);
  return true;
}));

function open(c: any) { current.value = c; showDetail.value = true; }

async function load() {
  loading.value = true;
  try {
    const r = await api.get('/contracts?pageSize=100');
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
.contract-summary {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-4);
  border-radius: var(--m-radius-card);
  background: var(--m-card-gradient);
  border: var(--m-border-width) solid var(--m-border);
  box-shadow: var(--m-shadow-raised);
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: var(--m-space-3);
}
.contract-summary > div:first-child span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.contract-summary > div:first-child strong { display: block; margin-top: var(--m-space-0); font-size: calc(var(--m-font-2xl) + var(--m-font-2xs)); line-height: var(--m-line-tight); font-weight: var(--m-weight-bold); color: var(--m-accent-text); font-variant-numeric: tabular-nums; }
.contract-summary small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-1); }
.contract-counts { display: flex; gap: var(--m-space-3); }
.contract-counts div { text-align: right; }
.contract-counts span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.contract-counts strong { display: block; font-size: var(--m-font-lg); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.contract-tools { padding: var(--m-space-3) var(--m-page-padding) 0; }
.chip-row { display: flex; gap: var(--m-space-2); overflow-x: auto; padding-bottom: var(--m-space-1); }
.chip { flex: none; height: var(--m-space-8); padding: 0 var(--m-space-3); border-radius: var(--m-radius-pill); border: var(--m-border-width) solid var(--m-border); background: var(--m-surface-muted); color: var(--m-text-tertiary); font-size: var(--m-font-xs); font-weight: var(--m-weight-medium); }
.chip.on { background: var(--m-accent); border-color: transparent; color: var(--m-on-accent); box-shadow: var(--m-shadow-accent); }
.contract-card { width: 100%; display: flex; text-align: left; border-radius: var(--m-radius-metric); border: var(--m-border-width) solid var(--m-border); background: var(--m-card-gradient); box-shadow: var(--m-shadow-card); overflow: hidden; }
.contract-stripe { width: var(--m-space-1); flex: none; background: var(--m-text-weak); }
.contract-stripe.PERFORMING, .contract-stripe.ACTIVE, .contract-stripe.SIGNED { background: var(--m-success); }
.contract-stripe.EXPIRED { background: var(--m-warning); }
.contract-stripe.TERMINATED, .contract-stripe.VOID { background: var(--m-danger); }
.contract-body { flex: 1; min-width: 0; padding: var(--m-space-3) var(--m-space-4); }
.contract-type { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.contract-body h3 { margin: var(--m-space-2) 0 var(--m-space-0); font-size: var(--m-font-md); font-weight: var(--m-weight-semibold); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.contract-body p { margin: 0; font-size: var(--m-font-xs); color: var(--m-text-tertiary); }
.contract-facts { display: grid; grid-template-columns: 0.9fr 1.1fr; gap: var(--m-space-2); margin-top: var(--m-space-3); }
.contract-facts div { padding: var(--m-space-2); border-radius: var(--m-radius-sm); background: var(--m-surface-inset); box-shadow: var(--m-shadow-inset); }
.contract-facts span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.contract-facts strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-xs); color: var(--m-text-secondary); font-weight: var(--m-weight-semibold); font-variant-numeric: tabular-nums; }
.contract-facts small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); }
.contract-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); margin-top: var(--m-space-3); padding-top: var(--m-space-2); border-top: var(--m-border-width) solid var(--m-border-subtle); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.contract-foot span { display: inline-flex; align-items: center; gap: var(--m-space-1); }
.contract-sheet { padding: var(--m-space-5) var(--m-space-4) calc(var(--m-space-5) + var(--m-safe-bottom)); }
.contract-sheet h2 { margin: var(--m-space-1) 0 0; font-size: var(--m-font-xl); color: var(--m-text-primary); }
.sheet-close { width: var(--m-space-8); height: var(--m-space-8); border: var(--m-border-width) solid var(--m-border); background: var(--m-surface-muted); border-radius: var(--m-radius-sm); display: grid; place-items: center; color: var(--m-text-tertiary); }
.sheet-status { display: flex; align-items: center; gap: var(--m-space-2); margin-top: var(--m-space-3); font-size: var(--m-font-xs); color: var(--m-text-tertiary); }
.sheet-kv { display: grid; grid-template-columns: 1fr 1fr; gap: var(--m-space-2); margin-top: var(--m-space-4); }
.sheet-kv > div { padding: var(--m-space-3); border-radius: var(--m-radius-sm); background: var(--m-surface-inset); }
.sheet-kv > div.is-wide { grid-column: 1 / -1; }
.sheet-kv span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.sheet-kv strong { display: block; margin-top: var(--m-space-1); font-size: var(--m-font-xs); color: var(--m-text-secondary); font-weight: var(--m-weight-medium); line-height: var(--m-line); }
.sheet-tip { display: flex; align-items: flex-start; gap: var(--m-space-2); margin-top: var(--m-space-4); padding: var(--m-space-3); border-radius: var(--m-radius-sm); background: var(--m-info-soft); color: var(--m-info); font-size: var(--m-font-2xs); line-height: var(--m-line); }
</style>
