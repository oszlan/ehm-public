<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>应收与核销</h2>
        <div class="sub">平台只做应收、收款与核销，凭证与总账对接外部财务系统；钱的问题不留手工口子</div>
      </div>
      <div style="display: flex; gap: var(--dimension-8)">
        <el-button v-if="store.can('finance:receipt')" type="primary" @click="receiptVisible = true">登记收款</el-button>
        <el-button v-if="store.can('finance:writeoff')" @click="writeoffVisible = true">核销</el-button>
      </div>
    </div>

    <div class="kpi-grid" style="margin-bottom: var(--dimension-14)">
      <div class="kpi"><div class="label">应收总额</div><div class="value">{{ money(sum.receivable) }}</div><div class="delta">含押金与租金</div></div>
      <div class="kpi"><div class="label">已收</div><div class="value">{{ money(sum.received) }}</div><div class="delta">{{ `本月回款 ${money(sum.cashThisMonth)}` }}</div></div>
      <div class="kpi">
        <div class="label">{{ prepaid > 0 ? '预收 / 溢缴' : '未收余额' }}</div>
        <div class="value">{{ money(prepaid > 0 ? prepaid : Math.max(0, Number(sum.outstanding) || 0)) }}</div>
        <div class="delta">{{ prepaid > 0 ? '客户多付，待结转或退还' : `押金余额 ${money(sum.depositBalance)}` }}</div>
      </div>
      <div class="kpi"><div class="label">逾期金额</div><div class="value" style="color: var(--color-danger)">{{ money(Math.max(0, Number(sum.overdue) || 0)) }}</div><div class="delta">按合同账期自动判定</div></div>
    </div>

    <div class="card">
      <el-tabs v-model="tab">
        <el-tab-pane label="应收台账" name="ar">
          <div class="toolbar">
            <el-radio-group v-model="state" @change="load">
              <el-radio-button label="">全部</el-radio-button>
              <el-radio-button label="OPEN">未收</el-radio-button>
              <el-radio-button label="PARTIAL">部分收</el-radio-button>
              <el-radio-button label="CLOSED">已结清</el-radio-button>
            </el-radio-group>
          </div>
          <div v-loading="loading" class="entity-list">
            <div v-for="row in rows" :key="row.id" class="entity-row ar-row">
              <div class="er-main">
                <div class="er-title">
                  <span class="mono">{{ row.ar_no }}</span>
                  <el-tag size="small" :type="row.state === 'CLOSED' ? 'success' : row.state === 'PARTIAL' ? 'warning' : 'danger'" effect="plain">
                    {{ { CLOSED: '已结清', PARTIAL: '部分收', OPEN: '未收' }[row.state as string] }}
                  </el-tag>
                </div>
                <div class="er-sub">{{ row.customer_name }}</div>
              </div>
              <div class="er-meta">
                <div><span>类型</span>{{ { RENT: '租金', DEPOSIT: '押金', OTHER: '其他' }[row.ar_type as string] }}</div>
                <div><span>订单</span>{{ row.order_no || '—' }}</div>
              </div>
              <div class="er-meta">
                <div><span>应收</span>{{ money(row.amount) }}</div>
                <div><span>已收</span>{{ money(row.received) }}</div>
              </div>
              <div class="er-figure">
                <span>{{ row.due_date ? `到期 ${row.due_date}` : '未设到期' }}</span>
                <b :class="Number(row.amount) - Number(row.received) < 0 ? 'amount pos' : 'amount danger'">
                  {{ money(Math.abs(Number(row.amount) - Number(row.received))) }}
                </b>
              </div>
              <div class="er-action">
                <el-button v-if="row.state !== 'CLOSED' && store.can('finance:writeoff')" size="small" type="primary" @click="openWriteoff(row)">核销</el-button>
                <span v-else class="muted">—</span>
              </div>
            </div>
            <el-empty v-if="!loading && !rows.length" description="暂无应收单" :image-size="80" />
          </div>
          <el-pagination style="margin-top: var(--dimension-12); justify-content: flex-end" layout="total, prev, pager, next"
            :total="total" :page-size="pageSize" :current-page="page" @current-change="(p:number) => { page = p; load() }" />
        </el-tab-pane>

        <el-tab-pane label="收款流水" name="receipts">
          <div class="entity-list receipt-list">
            <div v-for="row in receipts" :key="row.id" class="entity-row receipt-row">
              <div class="er-main">
                <div class="er-title">
                  <span class="mono">{{ row.receipt_no }}</span>
                  <el-tag size="small" :type="receiptTagType(row.status)" effect="plain">{{ receiptStatusText(row.status) }}</el-tag>
                </div>
                <div class="er-sub">{{ row.customer_name }}<span v-if="row.reject_reason"> · 驳回原因：{{ row.reject_reason }}</span></div>
              </div>
              <div class="er-meta">
                <div><span>收款日期</span>{{ row.receipt_date || '—' }}</div>
                <div><span>方式</span>{{ { TRANSFER: '银行转账', BANK: '银行转账', CASH: '现金', ACCEPTANCE: '银行承兑', ALIPAY: '支付宝', WECHAT: '微信' }[row.pay_method as string] ?? row.pay_method }}</div>
              </div>
              <div class="er-meta">
                <div><span>备注</span>{{ row.remark || '—' }}</div>
              </div>
              <div class="er-figure">
                <span>收款金额</span>
                <b class="amount">{{ money(row.amount) }}</b>
              </div>
              <div class="er-action receipt-actions">
                <template v-if="row.status === 'PENDING' && store.can('finance:receipt:confirm')">
                  <el-button size="small" type="success" :loading="actingId === row.id" @click="confirmReceipt(row)">通过</el-button>
                  <el-button size="small" type="danger" plain :loading="actingId === row.id" @click="rejectReceipt(row)">驳回</el-button>
                </template>
                <el-button
                  v-else-if="row.status === 'CONFIRMED' && store.can('finance:writeoff')"
                  size="small"
                  type="primary"
                  @click="openReceiptWriteoff(row)"
                >核销</el-button>
                <span v-else class="muted">—</span>
              </div>
            </div>
            <el-empty v-if="!receipts.length" description="暂无收款流水" :image-size="80" />
          </div>
        </el-tab-pane>

        <el-tab-pane label="发票" name="invoices">
          <div class="toolbar" style="margin-bottom: var(--dimension-10)">
            <el-button v-if="store.can('finance:invoice:create')" type="primary" @click="openInvoice">申请开票</el-button>
            <div class="right muted">开票金额不得超过客户已核销应收的可开票余额</div>
          </div>
          <div v-loading="invoiceLoading" class="entity-list">
            <div v-for="row in invoices" :key="row.id" class="entity-row invoice-row">
              <div class="er-main">
                <div class="er-title">
                  <span class="mono">{{ row.invoice_no || row.code }}</span>
                  <el-tag size="small" :type="invoiceTagType(row.status)" effect="plain">{{ invoiceStatusText(row.status) }}</el-tag>
                  <el-tag v-if="row.invoice_type === 'RED'" size="small" type="danger" effect="plain">红票</el-tag>
                </div>
                <div class="er-sub">{{ row.customer_name || '—' }}</div>
              </div>
              <div class="er-meta">
                <div><span>开票日期</span>{{ row.invoice_date || '待开具' }}</div>
                <div><span>税率</span>{{ row.tax_rate ? `${Number(row.tax_rate) * 100}%` : '—' }}</div>
              </div>
              <div class="er-figure">
                <span>发票金额</span>
                <b class="amount" :class="{ danger: Number(row.amount) < 0 }">{{ money(row.amount) }}</b>
              </div>
              <div class="er-action">
                <el-button
                  v-if="row.invoice_type === 'BLUE' && ['APPLIED', 'FAILED'].includes(row.status) && store.can('finance:invoice:issue')"
                  size="small"
                  type="primary"
                  @click="issueInvoice(row)"
                >开具回填</el-button>
                <el-button
                  v-if="row.invoice_type === 'BLUE' && row.status === 'ISSUED' && store.can('finance:invoice:red')"
                  size="small"
                  type="danger"
                  plain
                  @click="redInvoice(row)"
                >红冲</el-button>
                <span v-else-if="!['APPLIED', 'FAILED', 'ISSUED'].includes(row.status)" class="muted">—</span>
              </div>
            </div>
            <el-empty v-if="!invoiceLoading && !invoices.length" description="暂无发票记录" :image-size="80" />
          </div>
        </el-tab-pane>

        <el-tab-pane label="押金台账" name="deposits">
          <div v-loading="depositLoading" class="entity-list">
            <div v-for="row in depositRows" :key="row.id" class="entity-row deposit-row">
              <div class="er-main">
                <div class="er-title">
                  <span class="mono">{{ row.code }}</span>
                  <el-tag size="small" :type="depositTagType(row.status)" effect="plain">{{ depositStatusText(row.status) }}</el-tag>
                  <el-tag v-if="row.direction === 'OUT'" size="small" type="warning" effect="plain">退还</el-tag>
                </div>
                <div class="er-sub">{{ row.customer_name || '—' }}<template v-if="row.order_code"> · 订单 {{ row.order_code }}</template><template v-if="row.direction === 'OUT' && row.source_code"> · 来源押金单 {{ row.source_code }}</template></div>
              </div>
              <div class="er-meta">
                <div><span>收款方式</span>{{ payMethodText(row.pay_method) }}</div>
                <div><span>{{ row.direction === 'OUT' ? '退款日期' : '收款日期' }}</span>{{ row.direction === 'OUT' ? (row.refund_at || '待确认') : (row.pay_at || '待确认') }}</div>
              </div>
              <div class="er-meta">
                <template v-if="row.direction === 'OUT'">
                  <div><span>退款金额</span>{{ money(row.amount) }}</div>
                  <div><span>原押金单</span>{{ row.source_code || '—' }}</div>
                </template>
                <template v-else>
                  <div><span>可用余额</span>{{ money(row.available) }}</div>
                  <div><span>已用</span>{{ money(row.used_amount) }}</div>
                </template>
              </div>
              <div class="er-figure">
                <span>{{ row.direction === 'OUT' ? '退款金额' : '押金金额' }}</span>
                <b class="amount">{{ money(row.amount) }}</b>
              </div>
              <div class="er-action">
                <el-button
                  v-if="row.direction === 'IN' && ['PENDING', 'APPROVING'].includes(row.status) && !row.bill_id && store.can('finance:deposit:create')"
                  size="small" type="primary" plain @click="submitDepositReceipt(row)"
                >提交收款审批</el-button>
                <el-button
                  v-if="row.direction === 'IN' && row.status === 'RECEIVED' && Number(row.available) > 0 && store.can('finance:deposit:refund')"
                  size="small" type="danger" plain @click="refundDeposit(row)"
                >退款</el-button>
                <span v-if="['PENDING', 'APPROVING'].includes(row.status) && row.bill_id" class="muted">审批中</span>
              </div>
            </div>
            <el-empty v-if="!depositLoading && !depositRows.length" description="暂无押金记录" :image-size="80" />
          </div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <el-dialog v-model="receiptVisible" title="登记收款" :width="'var(--dimension-480)'" append-to-body destroy-on-close>
      <el-form :label-width="'var(--dimension-90)'">
        <el-form-item label="客户" required>
          <el-select v-model="receiptForm.customerId" filterable style="width: 100%">
            <el-option v-for="c in customers" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="金额" required>
          <el-input v-model="receiptForm.amount" :placeholder="'关联订单时不得超过未收金额；不关联订单可登记预收/溢缴款'" />
        </el-form-item>
        <el-form-item label="收款日期" required><el-date-picker v-model="receiptForm.receiptDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" /></el-form-item>
        <el-form-item label="收款方式">
          <el-select v-model="receiptForm.payMethod">
            <el-option label="银行转账" value="TRANSFER" />
            <el-option label="现金" value="CASH" />
            <el-option label="银行承兑" value="ACCEPTANCE" />
            <el-option label="支付宝" value="ALIPAY" />
            <el-option label="微信" value="WECHAT" />
          </el-select>
        </el-form-item>
        <el-form-item label="备注"><el-input v-model="receiptForm.remark" placeholder="付款户名、流水号或预收说明" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="receiptVisible = false">取消</el-button>
        <el-button type="primary" @click="submitReceipt">保存</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="invoiceVisible" title="申请开票" width="var(--dimension-480)" append-to-body destroy-on-close>
      <el-form label-width="var(--dimension-90)">
        <el-form-item label="应收单">
          <el-select v-model="invoiceForm.receivableId" clearable filterable style="width: 100%" placeholder="选择应收单可自动带出客户与金额" @change="onInvoiceReceivable">
            <el-option v-for="r in rows" :key="r.id" :label="`${r.ar_no} ${r.customer_name} ${money(r.amount)}`" :value="r.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="客户" required>
          <el-select v-model="invoiceForm.customerId" filterable style="width: 100%">
            <el-option v-for="c in customers" :key="c.id" :label="c.name" :value="c.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="开票金额" required><el-input v-model="invoiceForm.amount" placeholder="不得超过可开票余额" /></el-form-item>
        <el-form-item label="税率"><el-input v-model="invoiceForm.taxRate" placeholder="如 0.13，留空按合同税率" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="invoiceForm.remark" placeholder="开票说明、专票/普票要求" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="invoiceVisible = false">取消</el-button>
        <el-button type="primary" :loading="invoiceSaving" @click="submitInvoice">提交申请</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="writeoffVisible" title="收款核销" width="var(--dimension-480)" append-to-body destroy-on-close>
      <el-form label-width="var(--dimension-90)">
        <el-form-item label="收款单" required>
          <el-select v-model="woForm.receiptId" filterable style="width: 100%" @change="onWriteoffReceipt">
            <el-option v-for="r in writableReceipts" :key="r.id" :label="`${r.receipt_no} ${r.customer_name} ${money(r.amount)}`" :value="r.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="应收单" required>
          <el-select v-model="woForm.receivableId" filterable style="width: 100%">
            <el-option v-for="r in woReceivables" :key="r.id" :label="`${r.ar_no} ${r.customer_name} 余额 ${money(Number(r.amount) - Number(r.received))}`" :value="r.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="核销金额" required><el-input v-model="woForm.amount" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="writeoffVisible = false">取消</el-button>
        <el-button type="primary" @click="submitWriteoff">确认核销</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, money, store } from '../api';

const tab = ref('ar');
const rows = ref<any[]>([]);
const receipts = ref<any[]>([]);
const invoices = ref<any[]>([]);
const invoiceLoading = ref(false);
const depositRows = ref<any[]>([]);
const depositLoading = ref(false);
const customers = ref<any[]>([]);
const invoiceVisible = ref(false);
const invoiceSaving = ref(false);
const invoiceForm = reactive<any>({ receivableId: '', customerId: '', amount: '', taxRate: '', remark: '' });

function openInvoice() {
  Object.assign(invoiceForm, { receivableId: '', customerId: '', amount: '', taxRate: '', remark: '' });
  invoiceVisible.value = true;
}

function onInvoiceReceivable(id: string) {
  const r = rows.value.find((x: any) => String(x.id) === String(id));
  if (!r) return;
  invoiceForm.customerId = r.customer_id ?? r.customerId ?? invoiceForm.customerId;
  invoiceForm.amount = Number(r.amount).toFixed(2);
}

async function submitInvoice() {
  if (!invoiceForm.customerId) return ElMessage.warning('请选择开票客户');
  if (!invoiceForm.amount || Number(invoiceForm.amount) <= 0) return ElMessage.warning('请填写开票金额');
  const ar = rows.value.find((x: any) => String(x.id) === String(invoiceForm.receivableId));
  invoiceSaving.value = true;
  try {
    await api.post('/invoices', {
      customerId: invoiceForm.customerId,
      amount: invoiceForm.amount,
      orderId: ar?.order_id ?? undefined,
      settlementId: ar?.settlement_id ?? undefined,
      taxRate: invoiceForm.taxRate || undefined,
      remark: invoiceForm.remark || undefined,
    });
    ElMessage.success('开票申请已提交，税务开具后回填发票号');
    invoiceVisible.value = false;
    await load();
  } catch (e: any) {
    ElMessage.error(e?.message || '开票申请失败');
  } finally {
    invoiceSaving.value = false;
  }
}
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const state = ref('');
const loading = ref(false);
const sum = reactive<any>({});
const prepaid = computed(() => Math.max(0, -(Number(sum.outstanding) || 0)));
const writableReceipts = computed(() => receipts.value.filter((r) => r.status === 'CONFIRMED'));
/** 可核销应收：仅未结清（未收/部分收）；选定收款单后限定同一客户，避免跨客户核销 */
const woReceivables = computed(() => {
  const rcpt = writableReceipts.value.find((r) => String(r.id) === String(woForm.receiptId));
  const rcptCustomer = rcpt ? String(rcpt.customer_id ?? rcpt.customerId ?? rcpt.customer_name) : '';
  return rows.value.filter((r) => {
    if (!['OPEN', 'PARTIAL'].includes(r.state)) return false;
    if (!rcpt) return true;
    return String(r.customer_id ?? r.customerId ?? r.customer_name) === rcptCustomer;
  });
});

function onWriteoffReceipt() {
  woForm.receivableId = '';
}
const actingId = ref<string | number>('');
const receiptVisible = ref(false);
const writeoffVisible = ref(false);
const receiptForm = reactive<any>({ receiptDate: new Date().toISOString().slice(0, 10), payMethod: 'TRANSFER' });
const woForm = reactive<any>({});

async function load() {
  loading.value = true;
  invoiceLoading.value = true;
  depositLoading.value = true;
  try {
    const r = await api.get(`/receivables?state=${state.value}&page=${page.value}&pageSize=${pageSize}`);
    rows.value = r.list;
    total.value = r.total;
    Object.assign(sum, await api.get('/finance/summary'));
    const [receiptPage, invoicePage, depositPage] = await Promise.all([
      api.get('/receipts'),
      api.get('/invoices').catch(() => ({ list: [] })),
      api.get('/deposits').catch(() => ({ list: [] })),
    ]);
    receipts.value = Array.isArray(receiptPage) ? receiptPage : (receiptPage.list ?? []);
    invoices.value = invoicePage.list ?? [];
    depositRows.value = depositPage.list ?? [];
  } finally {
    loading.value = false;
    invoiceLoading.value = false;
    depositLoading.value = false;
  }
}

function depositStatusText(status: string) {
  return ({ PENDING: '待审批', APPROVING: '审批中', RECEIVED: '已收妥', REFUNDING: '退款中', REFUNDED: '已退清', OFFSET: '已抵扣', REJECTED: '已驳回' } as Record<string, string>)[status] ?? status;
}
function depositTagType(status: string) {
  return ({ PENDING: 'warning', APPROVING: 'warning', RECEIVED: 'success', REFUNDING: 'warning', REFUNDED: 'info', OFFSET: 'info', REJECTED: 'danger' } as Record<string, string>)[status] ?? 'info';
}
function payMethodText(method: string) {
  return ({ TRANSFER: '银行转账', CASH: '现金', CHECK: '支票', ACCEPTANCE: '承兑', DEPOSIT_OFFSET: '押金抵扣' } as Record<string, string>)[method] ?? method ?? '—';
}

async function submitDepositReceipt(row: any) {
  try {
    await ElMessageBox.confirm(`押金单 ${row.code} 金额 ${money(row.amount)} 元，确认发起收款审批？审批通过后计入已收押金。`, '提交押金收款审批', { type: 'warning' });
  } catch {
    return;
  }
  try {
    await api.post(`/deposits/${row.id}/submit`);
    ElMessage.success('押金收款审批已发起，请在「单据与待办」完成审批');
    await load();
  } catch (e: any) {
    ElMessage.error(e?.message || '发起押金收款审批失败');
  }
}

async function refundDeposit(row: any) {
  try {
    const { value } = await ElMessageBox.prompt(`押金单 ${row.code} 可退余额 ${money(row.available)} 元`, '押金退款', {
      inputValue: String(Number(row.available).toFixed(2)),
      inputValidator: (v) => Number(v) > 0 && Number(v) <= Number(row.available) || '退款金额需大于 0 且不超过可退余额',
    });
    await api.post(`/deposits/${row.id}/refund`, { amount: Number(value), reason: '退场结算后押金退还' });
    ElMessage.success('退款单已提交审批，审批通过后押金状态更新');
    await load();
  } catch (e: any) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function submitReceipt() {
  if (!receiptForm.customerId || !receiptForm.amount) return ElMessage.warning('客户与金额必填');
  try {
    await api.post('/receipts', receiptForm);
    ElMessage.success('收款已登记，待财务复核确认后核销');
    receiptVisible.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '收款登记失败');
  }
}

function invoiceStatusText(status: string) {
  return ({ APPLIED: '待开具', ISSUED: '已开具', FAILED: '开具失败', REVERSED: '已红冲', RED: '红票', VOID: '已作废' } as Record<string, string>)[status] ?? status;
}

function invoiceTagType(status: string) {
  return ({ APPLIED: 'warning', ISSUED: 'success', FAILED: 'danger', REVERSED: 'info', RED: 'danger', VOID: 'info' } as Record<string, string>)[status] ?? 'info';
}

async function issueInvoice(row: any) {
  try {
    const { value } = await ElMessageBox.prompt('请输入发票号码，开票日期默认今天', '发票开具回填', {
      confirmButtonText: '确认开具',
      cancelButtonText: '取消',
      inputValidator: (v) => !!String(v ?? '').trim() || '发票号码必填',
    });
    await api.post(`/invoices/${row.id}/issue`, { invoiceNo: value.trim() });
    ElMessage.success('发票已开具');
    await load();
  } catch (e: any) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

async function redInvoice(row: any) {
  try {
    const { value } = await ElMessageBox.prompt('请输入红冲原因', '发票红冲', {
      confirmButtonText: '确认红冲',
      cancelButtonText: '取消',
      inputType: 'textarea',
      inputValidator: (v) => !!String(v ?? '').trim() || '红冲原因必填',
    });
    await api.post(`/invoices/${row.id}/red`, { reason: value.trim() });
    ElMessage.success('已生成红冲发票');
    await load();
  } catch (e: any) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  }
}

function receiptStatusText(status: string) {
  return ({ PENDING: '待复核', CONFIRMED: '已确认', REJECTED: '已驳回', CANCELLED: '已取消' } as Record<string, string>)[status] ?? status;
}

function receiptTagType(status: string) {
  return ({ PENDING: 'warning', CONFIRMED: 'success', REJECTED: 'danger', CANCELLED: 'info' } as Record<string, string>)[status] ?? 'info';
}

async function confirmReceipt(row: any) {
  actingId.value = row.id;
  try {
    await api.post(`/receipts/${row.id}/confirm`, {});
    ElMessage.success('收款已复核通过');
    await load();
  } finally {
    actingId.value = '';
  }
}

async function rejectReceipt(row: any) {
  try {
    const { value } = await ElMessageBox.prompt('请输入驳回原因', '驳回收款', {
      confirmButtonText: '确认驳回',
      cancelButtonText: '取消',
      inputType: 'textarea',
      inputValidator: (v) => !!String(v ?? '').trim() || '驳回原因必填',
    });
    actingId.value = row.id;
    await api.post(`/receipts/${row.id}/reject`, { reason: value.trim() });
    ElMessage.success('收款已驳回');
    await load();
  } catch (e: any) {
    if (e !== 'cancel' && e?.message) ElMessage.error(e.message);
  } finally {
    actingId.value = '';
  }
}

function openReceiptWriteoff(row: any) {
  Object.assign(woForm, { receiptId: row.id, receivableId: '', amount: '' });
  writeoffVisible.value = true;
}

async function submitWriteoff() {
  if (!woForm.receiptId || !woForm.receivableId || !woForm.amount) return ElMessage.warning('请完整填写收款单、应收单与核销金额');
  try {
    await api.post(`/receipts/${woForm.receiptId}/writeoff`, { receivableId: woForm.receivableId, amount: woForm.amount });
    ElMessage.success('核销完成');
    writeoffVisible.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e?.message || '核销失败，请核对同客户与可核销余额');
  }
}

function openWriteoff(row: any) {
  Object.assign(woForm, {
    receivableId: row.id,
    amount: Number(row.amount) - Number(row.received),
    receiptId: writableReceipts.value[0]?.id ?? '',
  });
  writeoffVisible.value = true;
}

onMounted(async () => {
  load();
  // 登记收款必须能选到付款客户：优先用客户档案（crm:customer:list）；
  // 无档案权限时退化为应收台账里出现过的客户，避免下拉为空导致收款登记不可用。
  if (store.can('crm:customer:list') || store.can('customer:read')) {
    const c = await api.get('/customers?pageSize=200').catch(() => ({ list: [] }));
    customers.value = c.list ?? [];
  }
  if (!customers.value.length) {
    const ar = await api.get('/finance/receivables?pageSize=200').catch(() => ({ list: [] }));
    const seen = new Map<string, any>();
    for (const r of ar.list ?? []) {
      if (r.customer_id && !seen.has(String(r.customer_id))) seen.set(String(r.customer_id), { id: r.customer_id, name: r.customer_name ?? r.customerName ?? `客户 ${r.customer_id}` });
    }
    customers.value = [...seen.values()];
  }
});
</script>

<style scoped>
.entity-row .er-sub { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.ar-row { grid-template-columns: minmax(var(--dimension-160), 1.4fr) minmax(var(--dimension-130), 1fr) minmax(var(--dimension-110), 0.9fr) minmax(var(--dimension-140), auto) var(--dimension-64); }
.ar-row .er-figure span { white-space: nowrap; }
.receipt-row, .invoice-row, .deposit-row { grid-template-columns: minmax(var(--dimension-180), 1.4fr) minmax(var(--dimension-160), 1fr) minmax(var(--dimension-140), 1fr) var(--dimension-120) auto; cursor: default; }
.receipt-actions { white-space: nowrap; }
.danger { color: var(--color-danger); }
.pos { color: var(--color-success); }
</style>



