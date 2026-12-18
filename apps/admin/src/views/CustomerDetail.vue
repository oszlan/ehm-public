<template>
  <div class="page" v-if="c">
    <div class="page-head">
      <div>
        <div class="crumb"><span @click="$router.push('/customers')">客户管理</span><span class="sep">/</span>客户档案</div>
        <h2>{{ c.name }}</h2>
        <div class="sub">
          <span class="mono">{{ c.customer_no }}</span>
          <el-divider direction="vertical" />
          {{ typeLabel(c.customer_type) }}
          <el-divider direction="vertical" />
          {{ `信用 ${c.credit_level || 'C'} 级` }}
          <el-tag size="small" class="ml-2" :type="c.risk_level === 'HIGH' ? 'danger' : c.risk_level === 'MEDIUM' ? 'warning' : 'success'" effect="plain">{{ riskLabel(c.risk_level) }}</el-tag>
        </div>
      </div>
      <div class="head-actions">
        <el-button v-if="store.can('crm:customer:update')" type="primary" @click="openEdit">
          <el-icon><Edit /></el-icon>编辑档案
        </el-button>
        <el-button @click="$router.back()">返回</el-button>
      </div>
    </div>

    <div class="detail-layout">
      <div class="detail-main">
        <div class="card">
          <div class="section-title">基本档案</div>
          <div class="info-grid">
            <div class="k">统一社会信用代码</div><div class="v mono">{{ c.uscc || '—' }}</div>
            <div class="k">法定代表人</div><div class="v">{{ c.legal_person || '—' }}</div>
            <div class="k">客户类型</div><div class="v">{{ typeLabel(c.customer_type) }}</div>
            <div class="k">所属行业</div><div class="v">{{ c.industry || '—' }}</div>
            <div class="k">注册资本</div><div class="v">{{ c.reg_capital ? `${c.reg_capital} 万元` : '—' }}</div>
            <div class="k">人员规模</div><div class="v">{{ c.employee_count ? `${c.employee_count} 人` : '—' }}</div>
            <div class="k">信用等级</div><div class="v">{{ `${c.credit_level || 'C'} 级 · 额度 ${money(c.credit_limit)}` }}</div>
            <div class="k">结算周期</div><div class="v">{{ cycleLabel(c.settle_cycle) }}</div>
            <div class="k">归属业务员</div><div class="v">{{ c.sales_name || '公共池（待分配）' }}</div>
            <div class="k">建档时间</div><div class="v">{{ c.admitted_at || c.created_at }}</div>
            <div class="k">所在地区</div><div class="v">{{ [c.province, c.city, c.district].filter(Boolean).join(' / ') || '—' }}</div>
            <div class="k">档案状态</div><div class="v"><el-tag size="small" :type="c.status === 'DISABLED' ? 'info' : 'success'" effect="plain">{{ CUSTOMER_STATE[c.status] ?? c.status }}</el-tag></div>
            <div class="k">详细地址</div><div class="v full">{{ c.address || '—' }}</div>
            <div v-if="c.risk_note" class="k">风控备注</div><div v-if="c.risk_note" class="v full risk-note">{{ c.risk_note }}</div>
            <div class="k">开票信息</div>
            <div class="v full">
              <template v-if="c.invoice_title">{{ c.invoice_title }}<span class="muted">（{{ c.invoice_tax_no || '无税号' }}）</span></template>
              <span v-else class="muted">未维护</span>
            </div>
            <div class="k">银行账户</div><div class="v full">{{ [c.invoice_bank, c.invoice_account].filter(Boolean).join(' / ') || '—' }}</div>
            <div class="k">备注</div><div class="v full">{{ c.remark || '—' }}</div>
          </div>
        </div>

        <div class="card tabs-wrap">
          <el-tabs v-model="tab">
            <el-tab-pane name="contacts">
              <template #label>联系人 <span class="tab-count">{{ contacts.length }}</span></template>
              <el-table :data="contacts" size="small">
                <el-table-column prop="name" label="姓名" width="120" />
                <el-table-column prop="position" label="职务" width="130" />
                <el-table-column prop="phone" label="电话" width="150"><template #default="{ row }"><span class="mono">{{ row.phone || '—' }}</span></template></el-table-column>
                <el-table-column prop="email" label="邮箱" min-width="180" />
                <el-table-column label="主联系人" width="100"><template #default="{ row }"><el-tag v-if="row.is_primary" size="small" effect="plain">主</el-tag><span v-else class="muted">—</span></template></el-table-column>
              </el-table>
              <el-empty v-if="!contacts.length" description="暂无联系人" :image-size="60" />
            </el-tab-pane>

            <el-tab-pane name="orders">
              <template #label>租赁订单 <span class="tab-count">{{ orders.length }}</span></template>
              <div class="entity-list">
                <div v-for="row in orders" :key="row.id" class="entity-row" @click="$router.push(`/orders/${row.id}`)">
                  <div class="er-main">
                    <div class="er-title"><span class="mono">{{ row.order_no }}</span><el-tag size="small" :type="ORDER_STATE[row.state]?.type as any" effect="plain">{{ ORDER_STATE[row.state]?.label }}</el-tag></div>
                    <div class="er-sub">{{ row.project_name || '未关联矿区' }}</div>
                  </div>
                  <div class="er-meta"><div><span>设备</span>{{ row.equipment_count }} 台</div><div><span>起租</span>{{ row.start_date }}</div></div>
                  <div class="er-action"><el-button size="small" plain type="primary">详情</el-button></div>
                </div>
                <el-empty v-if="!orders.length" description="暂无租赁订单" :image-size="70" />
              </div>
            </el-tab-pane>

            <el-tab-pane name="contracts">
              <template #label>合同 <span class="tab-count">{{ contracts.length }}</span></template>
              <el-table :data="contracts" size="small" @row-click="(r:any) => $router.push(`/contracts/${r.id}`)">
                <el-table-column prop="contract_no" label="合同编号" width="170"><template #default="{ row }"><span class="mono">{{ row.contract_no }}</span></template></el-table-column>
                <el-table-column prop="name" label="合同名称" min-width="220" />
                <el-table-column label="金额" width="140" align="right"><template #default="{ row }">{{ money(row.amount) }}</template></el-table-column>
                <el-table-column label="状态" width="100"><template #default="{ row }"><el-tag size="small" :type="CONTRACT_STATE[row.state as string]?.type as any" effect="plain">{{ CONTRACT_STATE[row.state as string]?.label ?? row.state }}</el-tag></template></el-table-column>
                <el-table-column prop="start_date" label="起始" width="110" />
                <el-table-column prop="end_date" label="到期" width="110" />
              </el-table>
              <el-empty v-if="!contracts.length" description="暂无合同" :image-size="60" />
            </el-tab-pane>

            <el-tab-pane name="sites">
              <template #label>矿区 <span class="tab-count">{{ sites.length }}</span></template>
              <el-table :data="sites" size="small">
                <el-table-column prop="name" label="矿区名称" min-width="180" />
                <el-table-column prop="address" label="地址" min-width="240" />
                <el-table-column prop="contact" label="现场联系人" width="130" />
                <el-table-column prop="phone" label="电话" width="140" />
                <el-table-column prop="status" label="状态" width="90" />
              </el-table>
              <el-empty v-if="!sites.length" description="暂无矿区" :image-size="60" />
            </el-tab-pane>

            <el-tab-pane name="follows">
              <template #label>跟进记录 <span class="tab-count">{{ follows.length }}</span></template>
              <el-timeline v-if="follows.length" class="follows">
                <el-timeline-item v-for="f in follows" :key="f.id" :timestamp="f.created_at" placement="top">
                  <div class="follow-title">{{ f.title || f.follow_type }}</div>
                  <div class="follow-body">{{ f.content }}</div>
                  <div class="muted">{{ f.creator_name }}</div>
                </el-timeline-item>
              </el-timeline>
              <el-empty v-else description="暂无跟进记录" :image-size="60" />
            </el-tab-pane>

            <el-tab-pane name="files">
              <template #label>附件 <span class="tab-count">{{ files.length }}</span></template>
              <QualificationSlots biz-type="customer" :biz-id="String(route.params.id)" title="客户资质与证照"
                hint="一个类型对应一个附件：勾选类型后逐项上传，点击文件名可预览；支持图片、PDF、Word、Excel，单文件不超过 20MB。"
                :editable="store.can('crm:customer:update')" @change="files = $event" />
            </el-tab-pane>

            <el-tab-pane name="receivables">
              <template #label>应收与押金 <span class="tab-count">{{ receivables.length }}</span></template>
              <div class="entity-list">
                <div v-for="row in receivables" :key="row.id" class="entity-row ar-row">
                  <div class="er-main">
                    <div class="er-title"><span class="mono">{{ row.ar_no }}</span><el-tag size="small" :type="row.state === 'CLOSED' ? 'success' : row.state === 'PARTIAL' ? 'warning' : 'danger'" effect="plain">{{ { CLOSED: '已结清', PARTIAL: '部分收', OPEN: '未收' }[row.state as string] ?? row.state }}</el-tag></div>
                    <div class="er-sub">{{ { RENT: '租金', DEPOSIT: '押金', OTHER: '其他' }[row.ar_type as string] ?? row.ar_type }}</div>
                  </div>
                  <div class="er-meta"><div><span>应收</span><b class="amount">{{ money(row.amount) }}</b></div><div><span>已收</span>{{ money(row.received) }}</div></div>
                  <div class="er-meta"><div><span>到期日</span>{{ row.due_date }}</div></div>
                </div>
                <el-empty v-if="!receivables.length" description="暂无应收单据" :image-size="70" />
              </div>
            </el-tab-pane>
          </el-tabs>
        </div>
      </div>

      <aside class="detail-side">
        <div class="card">
          <div class="side-title">往来概览</div>
          <div class="stat-row"><span>关联订单</span><b>{{ c.order_count ?? orders.length }} 单</b></div>
          <div class="stat-row"><span>合同数</span><b>{{ c.contract_count ?? contracts.length }} 份</b></div>
          <div class="stat-row"><span>应收合计</span><b>{{ money(c.ar_total ?? arTotal) }} 元</b></div>
          <div class="stat-row"><span>已收</span><b class="pos">{{ money(c.ar_received ?? arReceived) }} 元</b></div>
          <div class="stat-row"><span>未收余额</span><b class="neg">{{ money(c.ar_balance ?? arOutstanding) }} 元</b></div>
          <div class="stat-row"><span>信用额度</span><b>{{ money(c.credit_limit) }} 元</b></div>
          <el-divider />
          <div class="muted side-note">押金、预付、定金随订单与合同条款执行，不写入客户档案；押金退还走专项单据与审批流。</div>
        </div>
      </aside>
    </div>

    <el-drawer v-model="editVisible" title="编辑客户档案" size="54%">
      <el-form :model="edit" label-width="var(--dimension-140)" class="form-grid">
        <el-form-item label="客户名称" required><el-input v-model="edit.name" /></el-form-item>
        <el-form-item label="客户简称"><el-input v-model="edit.shortName" /></el-form-item>
        <el-form-item label="客户类型"><el-select v-model="edit.customerType" style="width:100%"><el-option label="矿山业主" value="MINING_OWNER" /><el-option label="矿山承包方" value="MINING_CONTRACTOR" /><el-option label="其他企业" value="OTHER" /></el-select></el-form-item>
        <el-form-item label="统一社会信用代码"><el-input v-model="edit.uscc" maxlength="18" /></el-form-item>
        <el-form-item label="法定代表人"><el-input v-model="edit.legalPerson" /></el-form-item>
        <el-form-item label="注册资本(万元)"><el-input-number v-model="edit.regCapital" :min="0" :controls="false" style="width:100%" /></el-form-item>
        <el-form-item label="所属行业"><el-input v-model="edit.industry" /></el-form-item>
        <el-form-item label="人员规模"><el-input-number v-model="edit.employeeCount" :min="0" :controls="false" style="width:100%" /></el-form-item>
        <el-form-item label="信用等级"><el-select v-model="edit.creditLevel" style="width:100%"><el-option v-for="x in ['A','B','C','D']" :key="x" :label="`${x} 级`" :value="x" /></el-select></el-form-item>
        <el-form-item label="风险等级"><el-select v-model="edit.riskLevel" style="width:100%"><el-option label="低风险" value="LOW" /><el-option label="中风险" value="MEDIUM" /><el-option label="高风险" value="HIGH" /></el-select></el-form-item>
        <el-form-item label="信用额度(元)"><el-input-number v-model="edit.creditLimit" :min="0" :controls="false" style="width:100%" /></el-form-item>
        <el-form-item label="结算周期"><el-select v-model="edit.settleCycle" style="width:100%"><el-option label="月结 30 天" value="MONTH_30" /><el-option label="月结 45 天" value="MONTH_45" /><el-option label="月结 60 天" value="MONTH_60" /><el-option label="现结" value="CASH" /></el-select></el-form-item>
        <el-form-item label="省份"><el-input v-model="edit.province" /></el-form-item>
        <el-form-item label="城市"><el-input v-model="edit.city" /></el-form-item>
        <el-form-item label="详细地址" class="span-2"><el-input v-model="edit.address" /></el-form-item>
        <el-form-item label="开票名称" class="span-2"><el-input v-model="edit.invoiceTitle" /></el-form-item>
        <el-form-item label="开票税号"><el-input v-model="edit.invoiceTaxNo" /></el-form-item>
        <el-form-item label="开户银行"><el-input v-model="edit.invoiceBank" /></el-form-item>
        <el-form-item label="银行账号"><el-input v-model="edit.invoiceAccount" /></el-form-item>
        <el-form-item label="档案状态"><el-select v-model="edit.status" style="width:100%"><el-option label="已准入" value="ADMITTED" /><el-option label="正常" value="ACTIVE" /><el-option label="停用" value="DISABLED" /></el-select></el-form-item>
        <el-form-item label="风控备注" class="span-2"><el-input v-model="edit.riskNote" /></el-form-item>
        <el-form-item label="备注" class="span-2"><el-input v-model="edit.remark" type="textarea" :rows="3" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="editVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submitEdit">保存档案</el-button>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { api, CONTRACT_STATE, money, ORDER_STATE, store } from '../api';
import QualificationSlots from '../components/QualificationSlots.vue';

const route = useRoute();
const c = ref<any>(null);
const contacts = ref<any[]>([]);
const follows = ref<any[]>([]);
const contracts = ref<any[]>([]);
const sites = ref<any[]>([]);
const files = ref<any[]>([]);
const orders = ref<any[]>([]);
const receivables = ref<any[]>([]);
const tab = ref('contacts');
const editVisible = ref(false);
const saving = ref(false);
const edit = reactive<any>({});

const arTotal = computed(() => receivables.value.reduce((a, r) => a + Number(r.amount), 0));
const arReceived = computed(() => receivables.value.reduce((a, r) => a + Number(r.received), 0));
const arOutstanding = computed(() => Math.max(0, arTotal.value - arReceived.value));
const CUSTOMER_STATE: Record<string, string> = { ADMITTED: '已准入', ACTIVE: '正常', DISABLED: '停用', REJECTED: '已驳回' };
const typeLabel = (v: string) => ({ MINING_OWNER: '矿山业主', MINING_CONTRACTOR: '矿山承包方', OTHER: '其他企业' } as any)[v] ?? '矿山业主';
const riskLabel = (v: string) => ({ LOW: '低风险', MEDIUM: '中风险', HIGH: '高风险' } as any)[v ?? 'LOW'] ?? '低风险';
const cycleLabel = (v: string) => ({ MONTH_30: '月结 30 天', MONTH_45: '月结 45 天', MONTH_60: '月结 60 天', CASH: '现结' } as any)[v] ?? '月结 30 天';

async function load() {
  const d = await api.get(`/customers/${route.params.id}`);
  c.value = d.customer;
  contacts.value = d.contacts ?? [];
  follows.value = d.follows ?? [];
  contracts.value = d.contracts ?? [];
  sites.value = d.sites ?? [];
  files.value = d.files ?? [];
  orders.value = d.orders ?? [];
  receivables.value = d.receivables ?? [];
}

function openEdit() {
  Object.assign(edit, {
    name: c.value.name, shortName: c.value.short_name, customerType: c.value.customer_type,
    uscc: c.value.uscc, legalPerson: c.value.legal_person, regCapital: c.value.reg_capital,
    industry: c.value.industry, employeeCount: c.value.employee_count, creditLevel: c.value.credit_level,
    riskLevel: c.value.risk_level ?? 'LOW', riskNote: c.value.risk_note, creditLimit: c.value.credit_limit,
    settleCycle: c.value.settle_cycle, province: c.value.province, city: c.value.city,
    address: c.value.address, invoiceTitle: c.value.invoice_title, invoiceTaxNo: c.value.invoice_tax_no,
    invoiceBank: c.value.invoice_bank, invoiceAccount: c.value.invoice_account,
    status: c.value.status, remark: c.value.remark,
  });
  editVisible.value = true;
}

async function submitEdit() {
  if (!edit.name?.trim()) return ElMessage.warning('客户名称必填');
  saving.value = true;
  try {
    await api.put(`/customers/${c.value.id}`, edit);
    ElMessage.success('档案已更新');
    editVisible.value = false;
    await load();
  } catch (e: any) { ElMessage.error(e.message); } finally { saving.value = false; }
}

onMounted(load);
</script>

<style scoped>
.crumb { font-size: var(--font-size-xs); color: var(--color-text-tertiary); margin-bottom: var(--space-1); }
.crumb span:first-child { cursor: pointer; color: var(--color-primary); }
.crumb .sep { margin: 0 var(--space-2); }
.head-actions { display: flex; gap: var(--space-2); }
.detail-layout { display: flex; flex-wrap: wrap; align-items: flex-start; gap: var(--space-4); }
.detail-main { flex: 1 1 var(--dimension-540); min-width: 0; }
.detail-side { flex: 1 1 var(--dimension-230); max-width: var(--dimension-320); min-width: var(--dimension-220); }
.section-title { font-size: var(--font-size-sm); font-weight: 500; color: var(--color-text-primary); margin-bottom: var(--space-4); }
.info-grid { display: grid; grid-template-columns: var(--dimension-126) minmax(0, 1fr) var(--dimension-96) minmax(0, 1fr); column-gap: var(--space-4); row-gap: var(--space-3); font-size: var(--font-size-sm); }
.info-grid .k { color: var(--color-text-tertiary); }
.info-grid .v { color: var(--color-text-primary); min-width: 0; overflow-wrap: anywhere; }
.info-grid .v.full { grid-column: 2 / -1; }
.risk-note { color: var(--color-danger) !important; }
.tabs-wrap { margin-top: var(--space-4); }
.tabs-wrap :deep(.el-tabs__item) { padding: 0 var(--space-3); }
.tab-count { margin-left: var(--space-1); font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.follows { padding: var(--space-2) var(--space-3); }
.follow-title { font-weight: 500; }
.follow-body { color: var(--color-text-secondary); margin: var(--space-1) 0; }
.side-title { font-size: var(--font-size-sm); color: var(--color-text-secondary); margin-bottom: var(--space-3); font-weight: 500; }
.stat-row { display: flex; justify-content: space-between; padding: var(--space-2) 0; font-size: var(--font-size-sm); color: var(--color-text-secondary); border-bottom: var(--dimension-1) dashed var(--color-border); }
.stat-row b { color: var(--color-text-primary); font-variant-numeric: tabular-nums; }
.stat-row b.pos { color: var(--color-success); }
.stat-row b.neg { color: var(--color-danger); }
.side-note { line-height: var(--line-height-base); }
.ar-row { grid-template-columns: minmax(var(--dimension-180), 1.5fr) minmax(var(--dimension-150), 1fr) var(--dimension-110); }
.form-grid { column-gap: var(--space-5); }
.form-grid .span-2 { grid-column: 1 / -1; }
.ml-2 { margin-left: var(--space-2); }
</style>

