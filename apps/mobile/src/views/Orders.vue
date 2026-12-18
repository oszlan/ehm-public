<template>
  <van-pull-refresh v-model="refreshing" @refresh="load">
    <div class="m-page">
      <section class="order-overview">
        <div><span>全部订单</span><strong>{{ rows.length }}</strong></div>
        <div><span>执行中</span><strong>{{ activeCount }}</strong></div>
        <div><span>待处理</span><strong class="is-warn">{{ attentionCount }}</strong></div>
      </section>

      <div class="order-tools">
        <van-search v-model="keyword" placeholder="搜索订单号、项目或客户" shape="round" />
        <div class="chip-row">
          <button v-for="f in filters" :key="f.key" class="chip" :class="{ on: filter === f.key }" @click="filter = f.key">
            {{ f.label }}<em v-if="f.count">{{ f.count }}</em>
          </button>
        </div>
      </div>

      <section class="m-section">
        <div class="m-list">
          <button v-for="o in filtered" :key="o.id" class="order-card" @click="$router.push(`/orders/${o.id}`)">
            <div class="order-top">
              <div class="order-code">
                <span>{{ o.order_no }}</span>
                <StatusPill :tone="ORDER_TONE[o.state] || 'muted'">{{ ORDER_STATE[o.state] || o.state }}</StatusPill>
              </div>
              <MIcon name="arrowRight" :size="17" />
            </div>
            <h3>{{ o.project_name || '现场租赁订单' }}</h3>
            <p>{{ o.customer_name || '—' }}</p>
            <div class="order-facts">
              <div><span>设备</span><strong>{{ o.equipment_count }}<small>{{ '台' }}</small></strong></div>
              <div><span>月租金</span><strong>{{ compactMoney(o.monthly_rent || o.total_amount) }}<small>{{ '元' }}</small></strong></div>
              <div><span>起租</span><strong>{{ o.start_date || '待定' }}</strong></div>
            </div>
            <div class="order-foot">
              <span><MIcon name="pin" :size="13" />{{ o.site_address || '项目现场' }}</span>
              <span class="m-link">详情</span>
            </div>
          </button>
          <div v-if="!filtered.length" class="m-empty">
            <span class="m-empty-icon"><MIcon name="orders" :size="26" /></span>
            <strong>{{ keyword ? '没有匹配的订单' : '暂无订单' }}</strong>
            <span>{{ keyword ? '换一个订单号、项目或客户名称试试。' : '新的订单会按签约进度自动进入这里。' }}</span>
          </div>
        </div>
      </section>
    </div>
  </van-pull-refresh>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api, compactMoney, ORDER_STATE, ORDER_TONE } from '../api';

const rows = ref<any[]>([]);
const loading = ref(false);
const refreshing = ref(false);
const keyword = ref('');
const filter = ref('all');

const ACTIVE = ['SUBMITTED', 'APPROVING', 'TO_SIGN', 'TO_PAY', 'TO_ENTER', 'EXECUTING', 'TO_RETURN', 'TO_SETTLE'];
const DONE = ['SETTLED', 'ARCHIVED', 'TERMINATED'];
const ATTENTION = ['APPROVING', 'TO_SIGN', 'TO_PAY', 'TO_ENTER', 'TO_RETURN', 'TO_SETTLE'];

const activeCount = computed(() => rows.value.filter((o) => ACTIVE.includes(o.state)).length);
const attentionCount = computed(() => rows.value.filter((o) => ATTENTION.includes(o.state)).length);

const filters = computed(() => [
  { key: 'all', label: '全部', count: rows.value.length },
  { key: 'active', label: '执行中', count: activeCount.value },
  { key: 'done', label: '已结束', count: rows.value.filter((o) => DONE.includes(o.state)).length },
]);

const filtered = computed(() => {
  const k = keyword.value.trim().toLowerCase();
  return rows.value.filter((o) => {
    if (filter.value === 'active' && !ACTIVE.includes(o.state)) return false;
    if (filter.value === 'done' && !DONE.includes(o.state)) return false;
    if (!k) return true;
    return [o.order_no, o.project_name, o.customer_name].some((x) => String(x || '').toLowerCase().includes(k));
  });
});

async function load() {
  loading.value = true;
  try {
    const r = await api.get('/orders?pageSize=50');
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
.order-overview {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-3) var(--m-space-2);
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  border-radius: var(--m-radius-card);
  background: var(--m-card-gradient);
  border: var(--m-border-width) solid var(--m-border);
  box-shadow: var(--m-shadow-raised);
}
.order-overview > div { text-align: center; position: relative; }
.order-overview > div + div::before {
  content: '';
  position: absolute;
  left: 0;
  top: 15%;
  bottom: 15%;
  width: var(--m-border-width);
  background: var(--m-border-subtle);
}
.order-overview span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.order-overview strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-2xl); line-height: var(--m-line-tight); font-weight: var(--m-weight-bold); font-variant-numeric: tabular-nums; }
.order-overview strong.is-warn { color: var(--m-warning); }
.order-tools { padding: var(--m-space-4) var(--m-page-padding) 0; }
.chip-row { display: flex; gap: var(--m-space-2); overflow-x: auto; padding: var(--m-space-3) 0 var(--m-space-1); }
.chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--m-space-1);
  height: var(--m-space-8);
  padding: 0 var(--m-space-3);
  border-radius: var(--m-radius-pill);
  border: var(--m-border-width) solid var(--m-border);
  background: var(--m-surface-muted);
  color: var(--m-text-tertiary);
  font-size: var(--m-font-xs);
  font-weight: var(--m-weight-medium);
}
.chip.on { background: var(--m-accent); border-color: transparent; color: var(--m-on-accent); box-shadow: var(--m-shadow-accent); }
.chip em { font-style: normal; font-size: var(--m-font-2xs); opacity: 0.72; }
.order-card {
  width: 100%;
  text-align: left;
  display: block;
  padding: var(--m-space-4);
  border-radius: var(--m-radius-metric);
  border: var(--m-border-width) solid var(--m-border);
  background: var(--m-card-gradient);
  box-shadow: var(--m-shadow-card);
}
.order-top { display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); }
.order-code { display: flex; align-items: center; gap: var(--m-space-2); }
.order-code > span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); letter-spacing: var(--m-space-0); font-variant-numeric: tabular-nums; }
.order-top > .m-icon { color: var(--m-text-weak); }
.order-card h3 { margin: var(--m-space-2) 0 var(--m-space-1); font-size: var(--m-font-lg); line-height: var(--m-line); font-weight: var(--m-weight-semibold); color: var(--m-text-primary); }
.order-card p { margin: 0; font-size: var(--m-font-xs); color: var(--m-text-tertiary); }
.order-facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--m-space-2); margin-top: var(--m-space-3); }
.order-facts > div { padding: var(--m-space-2); border-radius: var(--m-radius-sm); background: var(--m-surface-inset); box-shadow: var(--m-shadow-inset); }
.order-facts span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.order-facts strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-semibold); font-variant-numeric: tabular-nums; }
.order-facts small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-0); }
.order-foot { margin-top: var(--m-space-3); padding-top: var(--m-space-2); border-top: var(--m-border-width) solid var(--m-border-subtle); display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.order-foot span:first-child { display: flex; align-items: center; gap: var(--m-space-1); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
