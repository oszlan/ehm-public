<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>租赁订单</h2>
        <div class="sub">一单多设备按设备分行结算；运输、操作手、备件、油料作为订单可选附加服务</div>
      </div>
      <el-button v-if="store.can('order:create') || store.can('portal:order')" type="primary" @click="openCreate">
        <el-icon><Plus /></el-icon>新建订单
      </el-button>
    </div>

    <div class="card">
      <div class="toolbar">
        <el-input v-model="keyword" placeholder="订单号 / 项目 / 客户" clearable style="width: var(--dimension-260)" @keyup.enter="load">
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="state" placeholder="订单状态" clearable style="width: var(--dimension-140)" @change="load">
          <el-option v-for="(v, k) in ORDER_STATE" :key="k" :label="v.label" :value="k" />
        </el-select>
        <el-button @click="load">查询</el-button>
        <div class="right muted">{{ `共 ${total} 张订单` }}</div>
      </div>

      <div v-loading="loading" class="entity-list">
        <div v-for="row in rows" :key="row.id" class="entity-row order-row" @click="$router.push(`/orders/${row.id}`)">
          <div class="er-main">
            <div class="er-title">
              <span class="mono">{{ row.order_no }}</span>
              <el-tag size="small" :type="ORDER_STATE[row.state]?.type as any" effect="plain">
                {{ ORDER_STATE[row.state]?.label }}
              </el-tag>
              <el-tag size="small" :type="row.settle_mode === 'CREDIT' ? 'warning' : 'info'" effect="plain">
                {{ SETTLE_LABEL[row.settle_mode] ?? row.settle_mode ?? '—' }}
              </el-tag>
            </div>
            <div class="er-sub">{{ row.customer_name }}</div>
          </div>
          <div class="er-meta">
            <div><span>项目</span>{{ row.project_name || '—' }}</div>
            <div><span>业务员</span>{{ row.sales_name || '—' }}</div>
          </div>
          <div class="er-meta">
            <div><span>租期</span>{{ RENT_TYPE[row.rent_type] ?? row.rent_type }}</div>
            <div><span>设备</span>{{ row.equipment_count }} 台</div>
          </div>
          <div class="er-figure">
            <span>押金</span>
            <b class="amount">{{ money(row.deposit_amount) }}</b>
            <small class="date">起租 {{ row.start_date || '待定' }}</small>
          </div>
          <div class="er-action"><el-button size="small" plain type="primary">{{ '详情' }}</el-button></div>
        </div>
        <el-empty v-if="!loading && !rows.length" description="暂无租赁订单" :image-size="80" />
      </div>
      <el-pagination style="margin-top: var(--dimension-12); justify-content: flex-end" layout="total, prev, pager, next"
        :total="total" :page-size="pageSize" :current-page="page" @current-change="(p:number) => { page = p; load() }" />
    </div>

    <el-drawer v-model="createVisible" title="新建租赁订单" size="72%">
      <el-form :label-width="'var(--dimension-96)'">
        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="客户" required>
              <el-select v-model="form.customerId" filterable placeholder="选择客户" style="width: 100%" @change="onCustomer">
                <el-option v-for="c in customers" :key="c.id" :label="c.name" :value="c.id" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="关联合同">
              <el-select v-model="form.contractId" placeholder="选择合同（条款将快照）" style="width: 100%" clearable @change="onContract">
                <el-option v-for="c in contracts" :key="c.id" :label="`${c.contract_no} ${c.title}`" :value="c.id" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="12"><el-form-item label="项目名称"><el-input v-model="form.projectName" placeholder="如：安宁草铺铁矿采剥工程" /></el-form-item></el-col>
          <el-col :span="12"><el-form-item label="矿区地址"><el-input v-model="form.siteAddress" /></el-form-item></el-col>
          <el-col :span="8">
            <el-form-item label="计租方式" required>
              <el-select v-model="form.rentType">
                <el-option v-for="(v, k) in RENT_TYPE" :key="k" :label="v" :value="k" />
              </el-select>
            </el-form-item>
          </el-col>
          <el-col :span="8"><el-form-item label="起租日" required><el-date-picker v-model="form.startDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" /></el-form-item></el-col>
          <el-col :span="8"><el-form-item label="预计退场" required><el-date-picker v-model="form.endDate" type="date" value-format="YYYY-MM-DD" style="width: 100%" /></el-form-item></el-col>
          <el-col v-if="['HOUR', 'SHIFT', 'VOLUME', 'TON_KM'].includes(form.rentType)" :span="12">
            <el-form-item label="暂定合同额">
              <el-input v-model="form.estimatedAmount" placeholder="按实际工时/方量/吨公里结算，此处仅录暂定金额" />
            </el-form-item>
          </el-col>
        </el-row>

        <el-row :gutter="12">
          <el-col :span="12">
            <el-form-item label="押金">
              <div class="field-block">
                <el-input v-model="form.depositAmount" placeholder="元" @input="onDepositInput" />
                <div class="field-hint">
                  <span>{{ depositFormula }}</span>
                  <el-link v-if="depositManual" type="primary" :underline="false" @click="resetDepositAuto">{{ '恢复自动计算' }}</el-link>
                </div>
              </div>
            </el-form-item>
          </el-col>
          <el-col :span="12">
            <el-form-item label="结算方式" required>
              <div class="field-block">
                <el-radio-group v-model="form.settleMode">
                  <el-radio-button label="PREPAY">预付</el-radio-button>
                  <el-radio-button label="CASH">现结</el-radio-button>
                  <el-radio-button label="CREDIT">赊销</el-radio-button>
                </el-radio-group>
                <div class="field-hint">{{ settleHint }}</div>
              </div>
            </el-form-item>
          </el-col>
        </el-row>

        <el-divider content-position="left">设备明细（一单多设备，按行计价）</el-divider>
        <el-table :data="form.equipments" size="small" border>
          <el-table-column label="设备" min-width="260">
            <template #default="{ row }">
              <el-select v-model="row.equipmentId" filterable placeholder="选择设备" style="width: 100%" @change="onEquipmentSelect(row)">
                <el-option v-for="e in availableEquipments.filter((x: any) => !form.equipments.some((r: any) => r !== row && String(r.equipmentId) === String(x.id)))" :key="e.id" :label="`${e.equip_no} ${e.name}`" :value="e.id">
                  <span>{{ e.equip_no }} {{ e.name }}</span>
                  <span style="float: right; color: var(--color-text-tertiary)">{{ CATEGORY[e.category] }}</span>
                </el-option>
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="单价" width="150">
            <template #default="{ row }"><el-input v-model="row.unitPrice" placeholder="元" @input="recalcDeposit()" /></template>
          </el-table-column>
          <el-table-column label="计价单位" width="130">
            <template #default="{ row }">
              <el-select v-model="row.priceUnit" @change="recalcDeposit()">
                <el-option v-for="(v, k) in RENT_TYPE" :key="k" :label="v" :value="k" />
              </el-select>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="92">
            <template #default="{ $index }"><el-link type="danger" @click="form.equipments.splice($index, 1)">删除</el-link></template>
          </el-table-column>
        </el-table>
        <el-button size="small" style="margin-top: var(--dimension-8)" @click="addEquipment">+ 增加一台设备</el-button>

        <el-divider content-position="left">附加服务（可选，勾选后进入结算明细）</el-divider>
        <el-table :data="form.services" size="small" border>
          <el-table-column width="60">
            <template #default="{ row }"><el-checkbox v-model="row.checked" /></template>
          </el-table-column>
          <el-table-column prop="label" label="服务项" min-width="160" />
          <el-table-column label="单价" width="150">
            <template #default="{ row }"><el-input v-model="row.price" :disabled="!row.checked" /></template>
          </el-table-column>
          <el-table-column label="数量" width="150">
            <template #default="{ row }"><el-input v-model="row.qty" :disabled="!row.checked" /></template>
          </el-table-column>
          <el-table-column label="单位" width="100" prop="unit" />
        </el-table>

        <div class="total-bar">
          <span>设备 {{ form.equipments.filter((e:any) => e.equipmentId).length }} 台</span>
          <span>押金 <b>{{ money(form.depositAmount) }}</b> 元</span>
          <span class="muted">提交后进入审批流，审批通过转「待签约」，签署后转「执行中」</span>
        </div>
      </el-form>
      <template #footer>
        <el-button :disabled="saving" @click="createVisible = false">取消</el-button>
        <el-button :loading="saving" @click="save(false)">保存草稿</el-button>
        <el-button type="primary" :loading="saving" @click="save(true)">保存并提交审批</el-button>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, CATEGORY, money, ORDER_STATE, store, todayLocal } from '../api';
import { computeDeposit, monthlyEquivalent, resolveDepositMonths, suggestSettleMode } from '@shared';

const route = useRoute();
const router = useRouter();
const rows = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const loading = ref(false);
const keyword = ref('');
const state = ref('');
const createVisible = ref(false);
const saving = ref(false);
const customers = ref<any[]>([]);
const contracts = ref<any[]>([]);
const availableEquipments = ref<any[]>([]);
const basePolicies = ref<any[]>([]);
/** 押金月数：合同类型 deposit_months 优先，缺省 2（与系统参数 deposit.months 默认值一致） */
const depositMonths = ref(2);
const depositMonthsFromContract = ref(false);
/** 用户手工改过押金后不再被单价联动覆盖，避免“刚填好的金额被悄悄冲掉” */
const depositManual = ref(false);

const RENT_TYPE: Record<string, string> = {
  YEAR: '按年', MONTH: '按月（自然月）', DAY: '按天', SHIFT: '按台班', HOUR: '按工时', VOLUME: '按方量', TON_KM: '按吨公里',
};

const SETTLE_LABEL: Record<string, string> = { CREDIT: '赊销', PREPAY: '预付', CASH: '现结' };

const form = reactive<any>({
  customerId: '', contractId: '', projectName: '', siteAddress: '', rentType: 'MONTH', estimatedAmount: '',
  settleMode: 'PREPAY', startDate: todayLocal(), endDate: '', depositAmount: '0',
  equipments: [{ equipmentId: '', unitPrice: '', priceUnit: 'MONTH' }],
  services: [
    { serviceType: 'OPERATOR', label: '操作手服务（元/月/人）', price: '12000', qty: '1', unit: '月', checked: false },
    { serviceType: 'SPARE', label: '备品备件包干', price: '8000', qty: '1', unit: '批', checked: false },
    { serviceType: 'FUEL', label: '代加油（元/升）', price: '7.2', qty: '0', unit: '升', checked: false },
    { serviceType: 'TRANSPORT', label: '进退场运输', price: '6000', qty: '1', unit: '次', checked: false },
    { serviceType: 'MAINT', label: '包干维保（元/月）', price: '3000', qty: '1', unit: '月', checked: false },
  ],
});

/** 当前选中客户（授信三态与额度用于结算方式建议与提示） */
const selectedCustomer = computed(() => customers.value.find((c: any) => String(c.id) === String(form.customerId)) ?? null);

/** 月租金合计：仅按月/按年计价折算，台班、工时、方量、吨公里不进入押金基数 */
const monthlyRentTotal = computed(() =>
  form.equipments.reduce((s: number, e: any) => s + Number(monthlyEquivalent(e.unitPrice || 0, e.priceUnit)), 0),
);

const depositFormula = computed(() => {
  const monthsText = depositMonthsFromContract.value
    ? `${depositMonths.value} 个月（合同约定）`
    : `${depositMonths.value} 个月（系统默认）`;
  if (depositManual.value) return `已手工指定，不再自动联动；月租金合计 ${money(monthlyRentTotal.value)} 元`;
  return `月租金合计 ${money(monthlyRentTotal.value)} 元 × ${monthsText} = ${money(form.depositAmount || 0)} 元（可手工修改）`;
});

const settleHint = computed(() => {
  const c = selectedCustomer.value;
  const status = String(c?.credit_status ?? 'NONE').toUpperCase();
  const limit = Number(c?.credit_limit ?? 0);
  if (form.settleMode === 'CREDIT') {
    if (status === 'UNLIMITED') return '该客户为无限额客户，赊销按敞口预警但不占用固定额度';
    if (status === 'LIMITED' && limit > 0) return `该客户已授信 ${money(limit)} 元，赊销将占用额度并做敞口校验`;
    return '该客户尚未授信（额度为 0），赊销会被拦截；请改选预付或现结，或先在客户档案申请授信';
  }
  if (form.settleMode === 'PREPAY') return '先款后租：签约后须先收押金与预付款再进场，不占用授信额度';
  return '现结：按结算单当期结清，不占用授信额度；已冻结客户仍不能下单';
});

async function load() {
  loading.value = true;
  try {
    const r = await api.get(`/orders?keyword=${encodeURIComponent(keyword.value)}&state=${state.value}&page=${page.value}&pageSize=${pageSize}`);
    rows.value = r.list;
    total.value = r.total;
  } finally {
    loading.value = false;
  }
}

async function openCreate() {
  const [c, ct, eq, policies] = await Promise.all([
    api.get('/customers?pageSize=200'),
    api.get('/contracts?pageSize=100'),
    api.get('/equipments?status=IDLE&pageSize=100'),
    api.get('/contracts/price-policies?pageSize=200').catch(() => ({ list: [] })),
  ]);
  customers.value = c.list;
  contracts.value = ct.list;
  basePolicies.value = policies.list ?? [];
  // 已被其他有效订单预占/在租的设备不再进入可选范围，避免重复派单
  availableEquipments.value = (eq.list ?? []).filter((e: any) => !e.rent_status);
  Object.assign(form, {
    customerId: '', contractId: '', projectName: '', siteAddress: '',
    rentType: 'MONTH', estimatedAmount: '', settleMode: 'PREPAY', startDate: todayLocal(), endDate: '', depositAmount: '0',
    equipments: [{ equipmentId: '', unitPrice: '', priceUnit: 'MONTH' }],
  });
  depositMonths.value = 2;
  depositMonthsFromContract.value = false;
  depositManual.value = false;
  createVisible.value = true;
}

/** 从通用基准价格政策（客户未专属配置时）按设备类别 + 计租方式取参考单价 */
function policyPrice(eq: any, rentType: string): string {
  const hit = basePolicies.value
    .filter((p: any) => !p.customer_id && p.rent_type === rentType && (!p.category || p.category === eq.category) && (!p.model || p.model === eq.model))
    .sort((a: any, b: any) => Number(!!b.model) - Number(!!a.model))[0];
  return hit ? Number(hit.unit_price).toFixed(2) : '';
}

function onEquipmentSelect(row: any) {
  const eq = availableEquipments.value.find((e: any) => String(e.id) === String(row.equipmentId));
  if (!eq) return;
  if (!row.unitPrice) row.unitPrice = policyPrice(eq, row.priceUnit) || '';
  recalcDeposit();
}

/** 押金自动联动：月租金合计（YEAR 折 12）× 押金月数；用户手工改过后不再覆盖（D-370） */
function recalcDeposit(force = false) {
  if (depositManual.value && !force) return;
  const monthly = form.equipments.reduce((s: number, e: any) => s + Number(monthlyEquivalent(e.unitPrice || 0, e.priceUnit)), 0);
  form.depositAmount = computeDeposit(monthly, depositMonths.value);
}

function onDepositInput() {
  depositManual.value = true;
}

function resetDepositAuto() {
  depositManual.value = false;
  recalcDeposit(true);
}

function onCustomer(id: string) {
  const cs = contracts.value.filter((c: any) => c.customer_id === id);
  form.contractId = cs[0]?.id ?? '';
  if (cs[0]) onContract(cs[0].id);
  // 结算方式按客户授信现状给出建议：已授信→赊销，未授信→预付，避免默认赊销一保存就被拦
  const c = customers.value.find((x: any) => String(x.id) === String(id));
  form.settleMode = suggestSettleMode(c?.credit_status, c?.credit_limit);
}

function onContract(id: string) {
  const c = contracts.value.find((x) => x.id === id);
  if (!c) return;
  form.rentType = c.rent_type;
  depositMonths.value = resolveDepositMonths(c.deposit_months, null, 2);
  depositMonthsFromContract.value = Number(c.deposit_months) > 0;
  form.equipments.forEach((e: any) => { e.priceUnit = c.rent_type; });
  recalcDeposit(true);
}

function addEquipment() {
  form.equipments.push({ equipmentId: '', unitPrice: '', priceUnit: form.rentType });
}

async function save(submit: boolean) {
  if (saving.value) return;
  if (!form.customerId) return ElMessage.warning('请选择客户');
  if (!form.startDate) return ElMessage.warning('请选择起租日');
  if (!form.endDate) return ElMessage.warning('请选择预计退场日期；未定租期订单需先补录预计退场日用于计价');
  const eqs = form.equipments.filter((e: any) => e.equipmentId);
  if (!eqs.length) return ElMessage.warning('至少选择一台设备');
  if (eqs.some((e: any) => !e.unitPrice)) return ElMessage.warning('请填写设备单价');

  saving.value = true;
  try {
    const payload = {
      ...form,
      equipments: eqs,
      services: form.services.filter((s: any) => s.checked).map((s: any) => ({ serviceType: s.serviceType, price: s.price, qty: s.qty })),
    };
    const r = await api.post('/orders', { ...payload, submit: submit === true });
    if (!r?.id) throw new Error('订单创建成功但未返回订单 ID，请刷新列表核对，勿重复提交');
    ElMessage.success(submit ? '订单已提交审批' : '草稿已保存');
    createVisible.value = false;
    await load();
    router.push(`/orders/${r.id}`);
  } catch (e: any) {
    // 请求层已有统一错误提示；保留弹窗和用户已填内容，避免失败后重复建档。
    if (e?.message && !e?.response) ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

onMounted(() => {
  load();
  if (route.query.create) openCreate();
});
</script>

<style scoped>
.total-bar { display: flex; gap: var(--dimension-24); align-items: center; margin-top: var(--dimension-16); padding: var(--dimension-12) var(--dimension-14); background: var(--color-surface-muted); border-radius: var(--dimension-8); font-size: var(--dimension-13); color: var(--color-text-secondary); }
.total-bar b { color: var(--color-brand-800); font-size: var(--dimension-15); }
.entity-row .er-sub { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.order-row { grid-template-columns: minmax(var(--dimension-160), 1.4fr) minmax(var(--dimension-110), 1fr) var(--dimension-168) var(--dimension-132) var(--dimension-76); }
/* 英文标签更长：日期与金额保持单行，避免在窄列里折成两行 */
.order-row .er-figure span, .order-row .er-figure .date { white-space: nowrap; }
.date { font-size: var(--dimension-10); color: var(--color-text-tertiary); font-weight: 400; white-space: nowrap; }
.field-block { width: 100%; }
/* 押金/结算方式说明：与输入框同宽、跟在下方，英文长句自动换行，避免撑破表单栅格 */
.field-hint { display: flex; flex-wrap: wrap; gap: var(--dimension-6); align-items: baseline; width: 100%; margin-top: var(--dimension-4); font-size: var(--font-size-xs); line-height: 1.5; color: var(--color-text-tertiary); }
</style>



