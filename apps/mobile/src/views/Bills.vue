<template>
  <van-pull-refresh v-model="refreshing" @refresh="load">
    <div class="m-page">
      <section class="bills-hero">
        <div class="m-between">
          <span class="m-eyebrow on-command">财务总览</span>
          <button v-if="store.can('finance:invoice:list')" class="bills-invoice" @click="$router.push('/invoices')"><MIcon name="receipt" :size="14" />开票记录</button>
        </div>
        <div class="bills-total">
          <span>待收金额</span>
          <strong>{{ money(arTotal - receivedTotal) }}<small>{{ '元' }}</small></strong>
        </div>
        <div class="bills-progress">
          <div class="progress"><i :style="{ width: `${receivedPercent}%` }"></i></div>
          <div class="m-between">
            <span>已收 {{ compactMoney(receivedTotal) }}元</span>
            <span>应收 {{ compactMoney(arTotal) }}元</span>
          </div>
        </div>
        <div class="bills-facts">
          <div><span>应收单</span><strong>{{ ar.length }}</strong></div>
          <div><span>收款单</span><strong>{{ receipts.length }}</strong></div>
          <div><span>逾期</span><strong :class="{ warn: overdueCount }">{{ overdueCount }}</strong></div>
        </div>
      </section>

      <div v-if="denied" class="m-empty is-tall">
        <span class="m-empty-icon"><MIcon name="lock" :size="28" /></span>
        <strong>暂无财务查看权限</strong>
        <span>请联系管理员开通财务权限后再查看账单与收款。</span>
      </div>

      <template v-else>
        <div class="bill-tabs">
          <button :class="{ on: tab === 'ar' }" @click="tab = 'ar'">应收<em>{{ ar.length }}</em></button>
          <button :class="{ on: tab === 'receipt' }" @click="tab = 'receipt'">收款<em>{{ receipts.length }}</em></button>
        </div>

        <section class="m-section">
          <div class="m-list">
            <template v-if="tab === 'ar'">
              <div v-for="r in ar" :key="r.id" class="bill-card">
                <div class="m-between">
                  <span class="bill-code">{{ r.ar_no }}</span>
                  <StatusPill :tone="arTone(r)">{{ arStatus(r.status) }}</StatusPill>
                </div>
                <div class="bill-amount-row">
                  <div>
                    <span>应收金额</span>
                    <strong>{{ money(r.amount) }}<small>{{ '元' }}</small></strong>
                  </div>
                  <div class="bill-due" :class="{ overdue: isOverdue(r) }">
                    <span>{{ isOverdue(r) ? '已逾期' : '到期日' }}</span>
                    <strong>{{ r.due_date || '—' }}</strong>
                  </div>
                </div>
                <div class="bill-progress">
                  <div class="progress" :class="{ 'is-success': Number(r.received) >= Number(r.amount) }">
                    <i :style="{ width: `${Math.min(100, (Number(r.received) / Math.max(Number(r.amount), 1)) * 100)}%` }"></i>
                  </div>
                  <div class="m-between">
                    <span>已收 {{ money(r.received) }}</span>
                    <span>未收 {{ money(Number(r.amount) - Number(r.received)) }}</span>
                  </div>
                </div>
                <div class="bill-foot">
                  <span><MIcon name="orders" :size="13" />{{ r.orderCode || '未关联订单' }}</span>
                  <span class="m-meta">应收单</span>
                </div>
              </div>
              <div v-if="!ar.length" class="m-empty">
                <span class="m-empty-icon"><MIcon name="wallet" :size="28" /></span>
                <strong>暂无应收</strong>
                <span>订单结算后，财务会生成应收单并同步到这里。</span>
              </div>
            </template>

            <template v-else>
              <div v-for="r in receipts" :key="r.id" class="bill-card receipt-card">
                <div class="receipt-mark" :class="{ pending: r.status === 'PENDING', rejected: r.status === 'REJECTED' }">
                  <MIcon :name="r.status === 'CONFIRMED' ? 'check' : r.status === 'REJECTED' ? 'close' : 'clock'" :size="18" />
                </div>
                <div class="m-grow">
                  <div class="m-between">
                    <strong>{{ r.receipt_no }}</strong>
                    <span class="receipt-amount">{{ money(r.amount) }}<small>{{ '元' }}</small></span>
                  </div>
                  <p>{{ r.customerName || '客户回款' }}</p>
                  <span class="m-meta">{{ r.pay_at || '—' }} · {{ receiptStatus(r.status) }}<template v-if="r.reject_reason"> · {{ r.reject_reason }}</template></span>
                </div>
              </div>
              <div v-if="!receipts.length" class="m-empty">
                <span class="m-empty-icon"><MIcon name="receipt" :size="28" /></span>
                <strong>暂无收款</strong>
                <span>客户回款并完成核销后，收款记录会显示在这里。</span>
              </div>
            </template>
          </div>
        </section>
      </template>
    </div>
  </van-pull-refresh>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api, compactMoney, money, store } from '../api';

const tab = ref('ar');
const denied = ref(false);
const ar = ref<any[]>([]);
const receipts = ref<any[]>([]);
const refreshing = ref(false);
const AR: Record<string, string> = { UNRECEIVED: '未收', PENDING: '未收', PARTIAL: '部分收款', RECEIVED: '已收', WRITTEN_OFF: '已核销', VOID: '已作废' };
const arStatus = (s: string) => AR[s] ?? s;
const receiptStatus = (s: string) => ({ PENDING: '待财务复核', CONFIRMED: '已确认', REJECTED: '已驳回', CANCELLED: '已取消' } as Record<string, string>)[s] ?? s;

const arTotal = computed(() => ar.value.reduce((n, r) => n + Number(r.amount || 0), 0));
const receivedTotal = computed(() => ar.value.reduce((n, r) => n + Number(r.received || 0), 0));
const receivedPercent = computed(() => Math.min(100, Math.round((receivedTotal.value / Math.max(arTotal.value, 1)) * 100)));
const today = new Date().toISOString().slice(0, 10);
const overdueCount = computed(() => ar.value.filter((r) => isOverdue(r)).length);

function isOverdue(r: any) {
  return r.due_date && r.due_date < today && Number(r.received) < Number(r.amount) && !['RECEIVED', 'WRITTEN_OFF', 'VOID'].includes(r.status);
}
function arTone(r: any) {
  if (isOverdue(r)) return 'danger';
  if (r.status === 'RECEIVED' || r.status === 'WRITTEN_OFF') return 'success';
  if (r.status === 'PARTIAL') return 'warning';
  return 'accent';
}

async function load() {
  denied.value = false;
  try {
    const [a, r] = await Promise.all([
      api.get('/finance/receivables?pageSize=100'),
      api.get('/finance/receipts?pageSize=100'),
    ]);
    ar.value = (a.list ?? []).map((x: any) => ({
      ...x,
      ar_no: x.code,
      received: x.received_amount,
      orderCode: x.orderCode,
      customerName: x.customerName,
    }));
    receipts.value = (r.list ?? []).map((x: any) => ({
      ...x,
      receipt_no: x.code,
      customerName: x.customerName,
      pay_at: x.pay_at,
    }));
  } catch (e: any) {
    if (String(e.message).includes('无权限')) denied.value = true;
    else showToast(e.message);
  } finally {
    refreshing.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.bills-hero {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-4);
  border-radius: var(--m-radius-card);
  background: var(--m-command-bg);
  color: var(--m-command-text);
  border: var(--m-border-width) solid var(--m-command-border);
  box-shadow: var(--m-shadow-accent);
}
.bills-invoice { display: inline-flex; align-items: center; gap: var(--m-space-1); height: var(--m-space-6); padding: 0 var(--m-space-2); border-radius: var(--m-radius-pill); border: var(--m-border-width) solid var(--m-on-command-strong); background: var(--m-on-command-weak); color: var(--m-command-text); font-size: var(--m-font-2xs); }
.bills-total { margin-top: var(--m-space-3); }
.bills-total span { display: block; font-size: var(--m-font-2xs); color: var(--m-command-muted); }
.bills-total strong { display: block; margin-top: var(--m-space-0); font-size: calc(var(--m-font-hero) + var(--m-font-2xs)); line-height: var(--m-line-tight); font-weight: var(--m-weight-bold); font-variant-numeric: tabular-nums; }
.bills-total small { font-size: var(--m-font-sm); color: var(--m-command-muted); margin-left: var(--m-space-1); font-weight: var(--m-weight-regular); }
.bills-progress { margin-top: var(--m-space-3); }
.bills-progress .progress { background: var(--m-on-command-line); }
.bills-progress .progress i { background: linear-gradient(90deg, var(--m-on-command-bright), var(--m-on-command-pure)); }
.bills-progress .m-between { margin-top: var(--m-space-1); font-size: var(--m-font-2xs); color: var(--m-command-muted); }
.bills-facts { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--m-space-2); margin-top: var(--m-space-3); }
.bills-facts div { padding: var(--m-space-2); border-radius: var(--m-radius-sm); background: var(--m-on-command-weak); border: var(--m-border-width) solid var(--m-on-command-soft); }
.bills-facts span { display: block; font-size: var(--m-font-2xs); color: var(--m-command-muted); }
.bills-facts strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-lg); font-weight: var(--m-weight-bold); color: var(--m-command-text); font-variant-numeric: tabular-nums; }
.bills-facts strong.warn { color: var(--m-warning-bright); }
.bill-tabs { display: flex; gap: var(--m-space-2); margin: var(--m-space-4) var(--m-page-padding) 0; padding: var(--m-space-1); border-radius: var(--m-radius-pill); background: var(--m-surface-inset); border: var(--m-border-width) solid var(--m-border-subtle); }
.bill-tabs button { flex: 1; height: var(--m-space-8); border: 0; border-radius: var(--m-radius-pill); background: transparent; color: var(--m-text-tertiary); font-size: var(--m-font-sm); font-weight: var(--m-weight-medium); display: inline-flex; align-items: center; justify-content: center; gap: var(--m-space-1); }
.bill-tabs button.on { background: var(--m-surface); color: var(--m-text-primary); box-shadow: var(--m-shadow-card); }
.bill-tabs em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-weak); }
.bill-card { padding: var(--m-space-4); border-radius: var(--m-radius-metric); background: var(--m-card-gradient); border: var(--m-border-width) solid var(--m-border); box-shadow: var(--m-shadow-card); }
.bill-code { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); letter-spacing: var(--m-space-0); font-variant-numeric: tabular-nums; }
.bill-amount-row { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--m-space-3); margin-top: var(--m-space-3); }
.bill-amount-row span { display: block; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.bill-amount-row strong { display: block; margin-top: var(--m-space-0); font-size: var(--m-font-xl); font-weight: var(--m-weight-bold); color: var(--m-text-primary); font-variant-numeric: tabular-nums; }
.bill-amount-row small { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); font-weight: var(--m-weight-regular); margin-left: var(--m-space-1); }
.bill-due { text-align: right; }
.bill-due strong { font-size: var(--m-font-xs); color: var(--m-text-secondary); font-weight: var(--m-weight-medium); }
.bill-due.overdue span, .bill-due.overdue strong { color: var(--m-danger); }
.bill-progress { margin-top: var(--m-space-3); }
.bill-progress .m-between { margin-top: var(--m-space-1); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.bill-foot { margin-top: var(--m-space-3); padding-top: var(--m-space-2); border-top: var(--m-border-width) solid var(--m-border-subtle); display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.bill-foot span:first-child { display: inline-flex; align-items: center; gap: var(--m-space-1); }
.receipt-card { display: flex; align-items: flex-start; gap: var(--m-space-3); }
.receipt-mark { width: var(--m-space-8); height: var(--m-space-8); flex: none; display: grid; place-items: center; border-radius: 50%; background: var(--m-success-soft); color: var(--m-success); }
.receipt-mark.pending { background: var(--m-warning-soft, #fff7e6); color: var(--m-warning, #d48806); }
.receipt-mark.rejected { background: var(--m-danger-soft, #fff1f0); color: var(--m-danger); }
.receipt-card .m-grow { min-width: 0; }
.receipt-card strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-semibold); }
.receipt-card p { margin: var(--m-space-1) 0 0; font-size: var(--m-font-xs); color: var(--m-text-secondary); }
.receipt-amount { font-size: var(--m-font-md); font-weight: var(--m-weight-bold); color: var(--m-success); font-variant-numeric: tabular-nums; }
.receipt-amount small { font-size: var(--m-font-2xs); font-weight: var(--m-weight-regular); margin-left: var(--m-space-1); }
</style>
