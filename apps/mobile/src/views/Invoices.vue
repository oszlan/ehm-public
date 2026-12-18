<template>
  <div class="m-page">
    <section class="inv-summary">
      <span>开票金额</span>
      <strong>{{ compactMoney(total) }}<small>{{ '元' }}</small></strong>
      <p>共 {{ rows.length }} 张发票 · 仅展示已归档票据</p>
    </section>
    <section class="m-section">
      <div class="m-list">
        <div v-for="x in rows" :key="x.id" class="inv-card">
          <span class="inv-mark"><MIcon name="receipt" :size="20" /></span>
          <div class="m-grow">
            <div class="m-between">
              <strong>{{ x.invoice_no || x.code }}</strong>
              <StatusPill :tone="pillTone(x.status)">{{ statusText(x.status) }}</StatusPill>
            </div>
            <p>{{ typeText(x) }}</p>
            <div class="inv-foot">
              <span>{{ x.invoice_date || '—' }}</span>
              <strong>{{ money(x.amount) }}<small>{{ '元' }}</small></strong>
            </div>
          </div>
        </div>
        <div v-if="!rows.length" class="m-empty">
          <span class="m-empty-icon"><MIcon name="receipt" :size="28" /></span>
          <strong>暂无发票</strong>
          <span>财务开票并归档后，发票记录会显示在这里。</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api, compactMoney, money } from '../api';

const rows = ref<any[]>([]);
const total = computed(() => rows.value.reduce((n, x) => n + Number(x.amount || 0), 0));

const STATUS_TEXT: Record<string, string> = { APPLIED: '待开具', ISSUED: '已开具', FAILED: '开具失败', REVERSED: '已红冲', VOID: '已作废' };
const STATUS_TONE: Record<string, string> = { APPLIED: 'warning', ISSUED: 'success', FAILED: 'danger', REVERSED: 'info', VOID: 'info' };
function statusText(s: string) { return STATUS_TEXT[s] ?? s; }
function pillTone(s: string) { return STATUS_TONE[s] ?? 'info'; }
function typeText(x: any) {
  if (x.invoice_type === 'RED') return '红冲发票（负数冲抵）';
  return x.invoice_type === 'SPECIAL' ? '增值税专用发票' : '增值税普通发票';
}

onMounted(async () => {
  try { rows.value = (await api.get('/finance/invoices?pageSize=100')).list ?? []; } catch (e: any) { showToast(e.message); }
});
</script>

<style scoped>
.inv-summary { margin: var(--m-space-4) var(--m-page-padding) 0; padding: var(--m-space-4); border-radius: var(--m-radius-card); background: var(--m-card-gradient); border: var(--m-border-width) solid var(--m-border); box-shadow: var(--m-shadow-raised); }
.inv-summary > span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.inv-summary > strong { display: block; margin-top: var(--m-space-0); font-size: calc(var(--m-font-2xl) + var(--m-font-2xs)); line-height: var(--m-line-tight); font-weight: var(--m-weight-bold); color: var(--m-accent-text); font-variant-numeric: tabular-nums; }
.inv-summary small { font-size: var(--m-font-sm); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-1); }
.inv-summary p { margin: var(--m-space-2) 0 0; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.inv-card { display: flex; gap: var(--m-space-3); padding: var(--m-space-4); border-radius: var(--m-radius-metric); background: var(--m-card-gradient); border: var(--m-border-width) solid var(--m-border); box-shadow: var(--m-shadow-card); }
.inv-mark { width: var(--m-space-9); height: var(--m-space-9); flex: none; display: grid; place-items: center; border-radius: var(--m-radius-sm); background: var(--m-icon-tile); color: var(--m-accent-text); }
.inv-card .m-grow { min-width: 0; }
.inv-card strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-semibold); }
.inv-card p { margin: var(--m-space-1) 0 0; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.inv-foot { display: flex; align-items: baseline; justify-content: space-between; gap: var(--m-space-2); margin-top: var(--m-space-3); padding-top: var(--m-space-2); border-top: var(--m-border-width) solid var(--m-border-subtle); }
.inv-foot span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.inv-foot strong { font-size: var(--m-font-md); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.inv-foot small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-1); }
</style>
