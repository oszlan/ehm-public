<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>结算复核</h2>
        <div class="sub">系统预演算 → 财务复核调整 → 生成应收；调整超 5% 且超 5000 元触发二次审批</div>
      </div>
      <el-button v-if="store.can('settlement:calc')" type="primary" @click="calcVisible = true">
        <el-icon><Plus /></el-icon>发起结算
      </el-button>
    </div>

    <div class="card">
      <div class="toolbar">
        <el-radio-group v-model="state" @change="load">
          <el-radio-button label="">全部</el-radio-button>
          <el-radio-button label="DRAFT">草稿</el-radio-button>
          <el-radio-button label="REVIEWING">复核中</el-radio-button>
          <el-radio-button label="APPROVED">已通过</el-radio-button>
          <el-radio-button label="REJECTED">已驳回</el-radio-button>
        </el-radio-group>
        <div class="right muted">{{ `共 ${total} 张结算单` }}</div>
      </div>

      <div v-loading="loading" class="entity-list">
        <div v-for="row in rows" :key="row.id" class="entity-row settle-row" @click="openDetail(row)">
          <div class="er-main">
            <div class="er-title">
              <span class="mono">{{ row.settle_no }}</span>
              <el-tag size="small" :type="(SETTLE_STATE[row.state]?.type ?? 'info') as any" effect="plain">
                {{ SETTLE_STATE[row.state]?.label ?? row.state }}
              </el-tag>
            </div>
            <div class="er-sub">{{ row.customer_name }} · {{ row.order_no }}</div>
          </div>
          <div class="er-meta">
            <div><span>结算期间</span>{{ row.period_start }} ~ {{ row.period_end }}</div>
            <div><span>复核人</span>{{ row.reviewer_name || '待分配' }}</div>
          </div>
          <div class="er-meta">
            <div><span>含税</span>{{ money(row.total_amount) }}</div>
            <div><span>税额</span>{{ money(row.tax_amount) }}</div>
          </div>
          <div class="er-figure">
            <span>调整金额</span>
            <b :class="{ neg: Number(row.adjust_amount) !== 0 }">{{ money(row.adjust_amount) }}</b>
          </div>
          <div class="er-action">复核 →</div>
        </div>
        <el-empty v-if="!loading && !rows.length" description="暂无结算单" :image-size="80" />
      </div>
      <el-pagination style="margin-top: var(--dimension-12); justify-content: flex-end" layout="total, prev, pager, next"
        :total="total" :page-size="pageSize" :current-page="page" @current-change="(p:number) => { page = p; load() }" />
    </div>

    <el-drawer v-model="drawer" :title="`结算复核 · ${detail?.settlement?.settle_no ?? ''}`" size="var(--dimension-1000)">
      <div v-if="detail">
        <div class="review-head">
          <div class="rh-item"><span class="muted">客户</span><b>{{ detail.settlement.customer_name }}</b></div>
          <div class="rh-item"><span class="muted">订单</span><b>{{ detail.settlement.order_no }}</b></div>
          <div class="rh-item"><span class="muted">期间</span><b>{{ detail.settlement.period_start }} ~ {{ detail.settlement.period_end }}</b></div>
          <div class="rh-item"><span class="muted">状态</span>
            <el-tag :type="(SETTLE_STATE[detail.settlement.state]?.type ?? 'info') as any">{{ SETTLE_STATE[detail.settlement.state]?.label ?? detail.settlement.state }}</el-tag>
          </div>
        </div>

        <el-row :gutter="14">
          <el-col :span="16">
            <div style="font-size: var(--dimension-13); color: var(--color-text-secondary); margin: var(--dimension-4) 0 var(--dimension-8)">逐行明细（系统预演算结果）</div>
            <el-table :data="detail.calc?.lines ?? []" size="small" border max-height="480">
              <el-table-column type="index" width="46" />
              <el-table-column prop="itemName" label="项目" width="140" />
              <el-table-column prop="calcDesc" label="计算过程" min-width="260" show-overflow-tooltip />
              <el-table-column label="数量" width="80" align="right"><template #default="{ row }">{{ row.inputQty ?? '-' }}</template></el-table-column>
              <el-table-column label="系统金额" width="120" align="right">
                <template #default="{ row }"><span :class="{ neg: Number(row.systemAmount) < 0 }">{{ money(row.systemAmount) }}</span></template>
              </el-table-column>
            </el-table>
          </el-col>

          <el-col :span="8">
            <div class="side-box">
              <div class="side-title">金额汇总</div>
              <div class="row"><span>小计</span><b>{{ money(detail.calc?.subtotal) }}</b></div>
              <div class="row"><span>税额</span><b>{{ money(detail.calc?.taxAmount) }}</b></div>
              <div class="row"><span>不含税</span><b>{{ money(detail.calc?.netAmount) }}</b></div>
              <div class="row"><span>已调整</span><b>{{ money(detail.settlement.adjust_amount) }}</b></div>
              <div class="row total"><span>价税合计</span><b>{{ money(detail.settlement.total_amount) }}</b></div>
            </div>

            <div class="side-box" v-if="store.can('settlement:review') && ['DRAFT', 'REVIEWING'].includes(detail.settlement.state)">
              <div class="side-title">财务调整</div>
              <el-input v-model="adjust.amount" placeholder="调整金额（负数表示扣减）" style="margin-bottom: var(--dimension-8)" />
              <el-input v-model="adjust.reason" type="textarea" :rows="2" placeholder="调整原因（必填，写入审计日志）" />
              <el-button type="primary" plain style="width: 100%; margin-top: var(--dimension-8)" @click="submitAdjust">提交调整</el-button>
              <div class="muted" style="margin-top: var(--dimension-8); line-height: 1.7">
                超 5% 且超 5000 元的调整会被标记为需二次审批，避免大额人工干预无痕迹。
              </div>
            </div>

            <div class="side-box" v-if="store.can('settlement:review') && ['DRAFT', 'REVIEWING'].includes(detail.settlement.state)">
              <div class="side-title">复核结论</div>
              <el-input v-model="remark" type="textarea" :rows="2" placeholder="复核意见" />
              <div style="display: flex; gap: var(--dimension-8); margin-top: var(--dimension-8)">
                <el-button type="success" style="flex: 1" @click="review(true)">通过并生成应收</el-button>
                <el-button type="danger" plain style="flex: 1" @click="review(false)">驳回</el-button>
              </div>
            </div>
          </el-col>
        </el-row>
      </div>
    </el-drawer>

    <el-dialog v-model="calcVisible" title="发起结算（选择订单与期间）" width="var(--dimension-520)" append-to-body destroy-on-close>
      <el-form label-width="var(--dimension-90)">
        <el-form-item label="订单" required>
          <el-select v-model="calcForm.orderId" filterable style="width: 100%" @change="onCalcOrder">
            <el-option v-for="o in orders" :key="o.id" :label="`${o.order_no} ${o.project_name}`" :value="o.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="结算期间" required>
          <el-date-picker v-model="calcForm.range" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始日期" end-placeholder="结束日期" style="width: 100%" />
          <div v-if="calcPeriodHint" class="muted" style="font-size: var(--dimension-12); line-height: 1.6; margin-top: var(--dimension-4)">{{ calcPeriodHint }}</div>
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="calcVisible = false">取消</el-button>
        <el-button type="primary" @click="createSettlement">生成结算单</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, money, store, todayLocal } from '../api';

/** 结算单状态统一字典：列表与详情共用，避免同一状态两种文案 */
const SETTLE_STATE: Record<string, { label: string; type: string }> = {
  DRAFT: { label: '草稿', type: 'warning' },
  CALCULATED: { label: '已演算', type: 'warning' },
  REVIEWING: { label: '复核中', type: 'warning' },
  PENDING_CONFIRM: { label: '待确认', type: 'warning' },
  CONFIRMED: { label: '已通过', type: 'success' },
  VOID: { label: '已作废', type: 'info' },
  APPROVED: { label: '已通过', type: 'success' },
  REJECTED: { label: '已驳回', type: 'danger' },
};

const rows = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const state = ref('');
const loading = ref(false);
const drawer = ref(false);
const detail = ref<any>(null);
const adjust = reactive({ amount: '', reason: '' });
const remark = ref('');
const calcVisible = ref(false);
const calcForm = reactive<any>({ orderId: '', range: [] });
const calcPeriodHint = ref('');
const orders = ref<any[]>([]);

/**
 * 选择订单后按合同/实际进退场日给出建议区间；结算区间属于合同规则，可由财务手工调整为任意基准日
 * （不必与计划进退场日一致）。计费一律按已进场设备行的进退场日期与已确认工时归集，未发生台班不计入。
 */
async function onCalcOrder(id: string) {
  calcPeriodHint.value = '';
  if (!id) { calcForm.range = []; return; }
  try {
    const d = await api.get(`/orders/${id}`);
    const order = d.order ?? d;
    const todayStr = todayLocal();
    // 建议区间优先取订单设备行的最早起租 / 最晚退租日，回退到订单头租期；不从“昨天”起算，避免未进场订单被提前计费
    const items: any[] = d.equipments ?? d.items ?? [];
    const starts = [order.start_date, ...items.map((i) => i.start_date || i.startDate)].filter(Boolean).map((s: any) => String(s).slice(0, 10));
    const ends = [order.end_date, ...items.map((i) => i.end_date || i.endDate)].filter(Boolean).map((s: any) => String(s).slice(0, 10));
    let start = starts.length ? starts.sort()[0] : '';
    let end = ends.length ? ends.sort().reverse()[0] : todayStr;
    if (start && end && start > end) [start, end] = [end, start];
    calcForm.range = start ? [start, end] : [];
    calcPeriodHint.value = `建议区间：${start || '—'} 至 ${end}。区间基准以合同约定与财务对账口径为准，可手工改为任意日期；仅按已进场设备行计费，未进场设备与未确认工时不计入。`;
  } catch (e: any) {
    ElMessage.error(e?.message || '订单区间加载失败');
  }
}

async function load() {
  loading.value = true;
  try {
    const r = await api.get(`/settlements?state=${state.value}&page=${page.value}&pageSize=${pageSize}`);
    rows.value = r.list;
    total.value = r.total;
  } finally {
    loading.value = false;
  }
}

async function openDetail(row: any) {
  detail.value = await api.get(`/settlements/${row.id}`);
  adjust.amount = '';
  adjust.reason = '';
  remark.value = '';
  drawer.value = true;
}

async function submitAdjust() {
  if (!adjust.amount || !adjust.reason) return ElMessage.warning('调整金额与原因必填');
  try {
    const r = await api.post(`/settlements/${detail.value.settlement.id}/adjust`, { amount: adjust.amount, reason: adjust.reason });
    ElMessage.success(r.needSecondApprove ? '已调整，因幅度超限需二次审批' : '调整已生效');
    await openDetail({ id: detail.value.settlement.id });
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '调整失败');
  }
}

async function review(approve: boolean) {
  const id = detail.value.settlement.id;
  try {
    const r = await api.post(`/settlements/${id}/review`, { approve, remark: remark.value });
    ElMessage.success(approve ? `复核通过，已生成应收 ${r.arNo}` : '已驳回');
    drawer.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '复核操作失败');
  }
}

async function createSettlement() {
  if (!calcForm.orderId || !calcForm.range?.length) return ElMessage.warning('请选择订单与期间');
  const [pStart, pEnd] = calcForm.range;
  if (!pStart || !pEnd) return ElMessage.warning('请选择完整结算期间');
  if (pStart > pEnd) return ElMessage.warning('结算起始日期不能晚于结束日期');
  try {
    const r = await api.post('/settlements', { orderId: calcForm.orderId, periodStart: calcForm.range[0], periodEnd: calcForm.range[1] });
    ElMessage.success(`结算单 ${r.settleNo} 已生成`);
    calcVisible.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '生成结算单失败，请检查结算期间与订单状态');
  }
}

onMounted(async () => {
  load();
  const r = await api.get('/orders?pageSize=100');
  // 仅在租 / 退场中 / 结算中订单可发起结算；草稿、审批中、已结清、已取消不进入下拉
  orders.value = r.list.filter((o: any) => ['RENTING', 'RETURNING', 'SETTLING'].includes(o.status));
});
</script>

<style scoped>
.settle-row { grid-template-columns: minmax(var(--dimension-150), 0.9fr) minmax(var(--dimension-210), 1.3fr) var(--dimension-160) var(--dimension-120) var(--dimension-78); }
.review-head { display: flex; gap: var(--dimension-32); padding: var(--dimension-12) var(--dimension-14); background: var(--color-surface-muted); border-radius: var(--dimension-8); margin-bottom: var(--dimension-14); }
.rh-item { display: flex; flex-direction: column; gap: var(--dimension-4); font-size: var(--dimension-13); }
.rh-item b { color: var(--color-text-primary); }
.side-box { background: var(--color-surface-muted); border-radius: var(--dimension-8); padding: var(--dimension-12) var(--dimension-14); margin-bottom: var(--dimension-12); }
.side-title { font-size: var(--dimension-13); color: var(--color-text-secondary); margin-bottom: var(--dimension-8); font-weight: 500; }
.side-box .row { display: flex; justify-content: space-between; font-size: var(--dimension-12-5); color: var(--color-text-secondary); padding: var(--dimension-5) 0; }
.side-box .row b { color: var(--color-text-primary); font-variant-numeric: tabular-nums; }
.side-box .row.total { border-top: var(--dimension-1) dashed var(--color-border); margin-top: var(--dimension-6); padding-top: var(--dimension-8); }
.side-box .row.total b { font-size: var(--dimension-18); color: var(--color-brand-800); }
</style>



