<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>客户管理</h2>
        <div class="sub">客户准入走审批；持权人员可直接建档或批量导入。客户归属业务员，离职调岗自动回公共池。</div>
      </div>
      <div class="head-actions">
        <el-button v-if="store.can('crm:customer:import')" @click="openImport">
          <el-icon><Upload /></el-icon>批量导入
        </el-button>
        <el-button v-if="store.can('crm:customer:create')" type="primary" @click="openCreate">
          <el-icon><Plus /></el-icon>直接建档
        </el-button>
        <el-button v-if="store.can('customer:apply')" @click="openApply">客户报备</el-button>
      </div>
    </div>

    <el-tabs v-model="tab" class="tabs-card" @tab-change="load">
      <el-tab-pane label="客户档案" name="list">
        <div class="card">
          <div class="toolbar">
            <el-input v-model="keyword" placeholder="客户名称 / 编号 / 联系电话" clearable style="width: var(--dimension-280)" @keyup.enter="load">
              <template #prefix><el-icon><Search /></el-icon></template>
            </el-input>
            <el-select v-model="typeFilter" clearable placeholder="客户类型" style="width: var(--dimension-150)" @change="load">
              <el-option label="矿山业主" value="MINING_OWNER" />
              <el-option label="矿山承包方" value="MINING_CONTRACTOR" />
              <el-option label="其他企业" value="OTHER" />
            </el-select>
            <el-button @click="load">查询</el-button>
            <div class="right muted">{{ `共 ${total} 家客户` }}</div>
          </div>

          <el-table v-loading="loading" :data="rows" stripe @row-click="(r:any) => $router.push(`/customers/${r.id}`)">
            <el-table-column label="客户" min-width="200">
              <template #default="{ row }">
                <div class="cell-title">{{ row.name }}</div>
                <div class="cell-sub mono">{{ row.customer_no }} · {{ typeLabel(row.customer_type) }}</div>
              </template>
            </el-table-column>
            <el-table-column label="信用 / 风险" width="112">
              <template #default="{ row }">
                <el-tag size="small" effect="plain">{{ `${row.credit_level || 'C'} 级` }}</el-tag>
                <el-tag size="small" class="ml-2" :type="row.risk_level === 'HIGH' ? 'danger' : row.risk_level === 'MEDIUM' ? 'warning' : 'success'" effect="plain">
                  {{ riskLabel(row.risk_level) }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="联系人" min-width="150">
              <template #default="{ row }">
                <div>{{ row.contact_name || '—' }}</div>
                <div class="cell-sub mono">{{ row.contact_phone || '—' }}</div>
              </template>
            </el-table-column>
            <el-table-column label="归属业务员" width="112" prop="sales_name">
              <template #default="{ row }">{{ row.sales_name || '公共池' }}</template>
            </el-table-column>
            <el-table-column label="订单" :width="60" align="right">
              <template #default="{ row }">{{ row.order_count ?? 0 }}</template>
            </el-table-column>
            <el-table-column label="未收应收" width="124" align="right">
              <template #default="{ row }"><b class="amount">{{ money(row.ar_balance) }}</b></template>
            </el-table-column>
            <el-table-column label="状态" width="104">
              <template #default="{ row }">
                <el-tag size="small" :type="row.status === 'DISABLED' ? 'info' : 'success'" effect="plain">{{ statusLabel(row.status) }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="" width="104" align="right">
              <template #default="{ row }">
                <el-button size="small" plain type="primary" @click.stop="$router.push(`/customers/${row.id}`)">
                  {{ '详情' }}
                </el-button>
              </template>
            </el-table-column>
          </el-table>

          <el-pagination
            style="margin-top: var(--space-4); justify-content: flex-end"
            layout="total, prev, pager, next"
            :total="total" :page-size="pageSize" :current-page="page" @current-change="(p:number) => { page = p; load() }"
          />
        </div>
      </el-tab-pane>

      <el-tab-pane label="准入报备" name="applies">
        <div class="card">
          <div class="toolbar">
            <el-radio-group v-model="applyState" @change="load">
              <el-radio-button label="">全部</el-radio-button>
              <el-radio-button label="APPROVING">审批中</el-radio-button>
              <el-radio-button label="APPROVED">已通过</el-radio-button>
              <el-radio-button label="REJECTED">已驳回</el-radio-button>
            </el-radio-group>
            <div class="right muted">{{ '准入通过后自动生成客户档案' }}</div>
          </div>
          <el-table v-loading="loading" :data="applies" stripe>
            <el-table-column label="客户" :min-width="'190'">
              <template #default="{ row }"><div class="cell-title">{{ row.customer_name }}</div><div class="cell-sub mono">{{ row.apply_no }}</div></template>
            </el-table-column>
            <el-table-column label="类型" :width="'96'"><template #default="{ row }">{{ typeLabel(row.customer_type) }}</template></el-table-column>
            <el-table-column label="报备人" :width="'96'" prop="sales_name" />
            <el-table-column label="统一社会信用代码" min-width="160"><template #default="{ row }"><span class="mono">{{ row.uscc || '未填' }}</span></template></el-table-column>
            <el-table-column label="状态" :width="'118'">
              <template #default="{ row }"><el-tag size="small" :type="BILL_STATE[row.state]?.type as any" effect="plain">{{ BILL_STATE[row.state]?.label ?? row.state }}</el-tag></template>
            </el-table-column>
            <el-table-column label="资质" :width="'68'"><template #default="{ row }">{{ parseFiles(row.qual_files).length }}{{ ' 份' }}</template></el-table-column>
            <el-table-column label="操作" :width="'92'" fixed="right">
              <template #default="{ row }">
                <el-button v-if="row.state === 'APPROVING' && store.can('customer:approve')" size="small" type="primary" :loading="decidingId === row.id" @click="approve(row)">审批</el-button>
                <span v-else class="muted">—</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>

      <el-tab-pane label="公共池" name="pool">
        <div class="card">
          <el-alert type="warning" :closable="false" show-icon style="margin-bottom: var(--space-4)"
            title="业务员不能自行领取公共池客户，仅持有「客户分配」权限的人员可以指派。" />
          <el-table v-loading="loading" :data="pool" stripe>
            <el-table-column label="客户" min-width="190"><template #default="{ row }"><div class="cell-title">{{ row.name }}</div><div class="cell-sub mono">{{ row.customer_no }}</div></template></el-table-column>
            <el-table-column label="地区" min-width="130"><template #default="{ row }">{{ [row.province, row.city].filter(Boolean).join(' / ') || '—' }}</template></el-table-column>
            <el-table-column label="地址" min-width="200" prop="address" />
            <el-table-column label="操作" width="100" fixed="right">
              <template #default="{ row }">
                <el-button v-if="store.can('customer:allocate')" size="small" type="primary" @click="openAllocate(row)">分配</el-button>
                <span v-else class="muted">无权限</span>
              </template>
            </el-table-column>
          </el-table>
        </div>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="applyVisible" title="新增客户报备" width="var(--dimension-620)">
      <el-form :model="applyForm" label-width="var(--dimension-140)">
        <el-form-item label="客户名称" required><el-input v-model="applyForm.customerName" /></el-form-item>
        <el-form-item label="客户类型" required>
          <el-radio-group v-model="applyForm.customerType">
            <el-radio label="MINING_OWNER">矿山业主</el-radio>
            <el-radio label="MINING_CONTRACTOR">矿山承包方</el-radio>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="统一社会信用代码" required>
          <el-input v-model="applyForm.uscc" maxlength="18" show-word-limit placeholder="18 位统一社会信用代码，准入审批必填" />
        </el-form-item>
        <el-form-item label="法定代表人"><el-input v-model="applyForm.legalPerson" /></el-form-item>
        <el-form-item label="联系人" required><el-input v-model="applyForm.contactName" /></el-form-item>
        <el-form-item label="联系电话" required><el-input v-model="applyForm.contactPhone" maxlength="11" /></el-form-item>
        <el-form-item label="矿区地址"><el-input v-model="applyForm.address" /></el-form-item>
        <el-form-item label="资质附件" class="span-2">
          <QualificationSlots
            biz-type="lead"
            title="客户资质（报备）"
            hint="先勾选本单位能提供的资料类型，再逐类型上传；报备通过准入后附件自动转入客户档案。"
            :pending="applyPending"
            @update:pending="applyPending = $event"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="applyVisible = false">取消</el-button>
        <el-button type="primary" :loading="applying" @click="submitApply">提交审批</el-button>
      </template>
    </el-dialog>

    <el-drawer v-model="createVisible" title="直接创建客户档案" size="72%">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        title="直接建档跳过准入审批，需持有「客户直接建档」权限；创建后档案可编辑，但客户编号与准入时间不可改。" />
      <el-form :model="form" label-width="var(--dimension-140)" class="form-grid">
        <el-form-item label="客户名称" required><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="客户简称"><el-input v-model="form.shortName" /></el-form-item>
        <el-form-item label="客户类型" required>
          <el-select v-model="form.customerType" style="width:100%"><el-option label="矿山业主" value="MINING_OWNER" /><el-option label="矿山承包方" value="MINING_CONTRACTOR" /><el-option label="其他企业" value="OTHER" /></el-select>
        </el-form-item>
        <el-form-item label="信用等级"><el-select v-model="form.level" style="width:100%"><el-option v-for="x in ['A','B','C','D']" :key="x" :label="`${x} 级`" :value="x" /></el-select></el-form-item>
        <el-form-item label="统一社会信用代码"><el-input v-model="form.creditCode" maxlength="18" /></el-form-item>
        <el-form-item label="法定代表人"><el-input v-model="form.legalPerson" /></el-form-item>
        <el-form-item label="注册资本(万元)"><el-input-number v-model="form.regCapital" :min="0" :controls="false" style="width:100%" /></el-form-item>
        <el-form-item label="所属行业"><el-input v-model="form.industry" placeholder="煤炭 / 金属矿 / 砂石骨料" /></el-form-item>
        <el-form-item label="人员规模"><el-input-number v-model="form.employeeCount" :min="0" :controls="false" style="width:100%" /></el-form-item>
        <el-form-item label="风险等级"><el-select v-model="form.riskLevel" style="width:100%"><el-option label="低风险" value="LOW" /><el-option label="中风险" value="MEDIUM" /><el-option label="高风险" value="HIGH" /></el-select></el-form-item>
        <el-form-item label="省份"><el-input v-model="form.province" /></el-form-item>
        <el-form-item label="城市"><el-input v-model="form.city" /></el-form-item>
        <el-form-item label="详细地址" class="span-2"><el-input v-model="form.address" /></el-form-item>
        <el-form-item label="联系人" required><el-input v-model="form.contactName" /></el-form-item>
        <el-form-item label="联系电话" required><el-input v-model="form.contactPhone" maxlength="11" /></el-form-item>
        <el-form-item label="联系人职务"><el-input v-model="form.contactPosition" /></el-form-item>
        <el-form-item label="结算周期">
          <el-select v-model="form.settledCycle" style="width:100%"><el-option label="月结 30 天" value="MONTH_30" /><el-option label="月结 45 天" value="MONTH_45" /><el-option label="月结 60 天" value="MONTH_60" /><el-option label="现结" value="CASH" /></el-select>
        </el-form-item>
        <el-form-item label="信用额度(元)"><el-input-number v-model="form.creditLimit" :min="0" :controls="false" style="width:100%" /></el-form-item>
        <el-form-item label="归属业务员">
          <el-select v-model="form.ownerUserId" clearable filterable style="width:100%" placeholder="默认当前用户">
            <el-option v-for="u in salesUsers" :key="u.id" :label="`${u.name}（${u.org_name || '—'}）`" :value="String(u.id)" />
          </el-select>
        </el-form-item>
        <el-form-item label="开票名称" class="span-2"><el-input v-model="form.invoiceTitle" /></el-form-item>
        <el-form-item label="开票税号"><el-input v-model="form.invoiceTaxNo" /></el-form-item>
        <el-form-item label="开户银行"><el-input v-model="form.invoiceBank" /></el-form-item>
        <el-form-item label="银行账号"><el-input v-model="form.invoiceAccount" /></el-form-item>
        <el-form-item label="风控备注"><el-input v-model="form.riskNote" /></el-form-item>
        <el-form-item label="备注" class="span-2"><el-input v-model="form.remark" type="textarea" :rows="2" /></el-form-item>
        <el-form-item label="资质附件" class="span-2">
          <QualificationSlots
            biz-type="customer"
            title="客户资质"
            hint="先勾选本单位能提供的资料类型，再逐类型上传；创建档案后自动上传，也可在客户详情继续补充。"
            :pending="pendingQualFiles"
            @update:pending="pendingQualFiles = $event"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submitCreate">创建档案</el-button>
      </template>
    </el-drawer>

    <el-dialog v-model="importVisible" title="批量导入客户" width="var(--dimension-720)">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        title="支持 CSV（UTF-8）。首行表头可用中文或英文字段；单次最多 500 行，逐行校验、失败行不影响成功行。" />
      <div class="import-bar">
        <el-button @click="downloadTemplate">下载导入模板</el-button>
        <input ref="fileInput" type="file" accept=".csv,text/csv" hidden @change="onFile" />
        <el-button type="primary" plain @click="fileInput?.click()">选择 CSV 文件</el-button>
        <span class="muted">{{ importFile || '未选择文件' }}</span>
      </div>
      <el-table v-if="importRows.length" :data="importRows.slice(0, 8)" size="small" max-height="var(--dimension-250)" border>
        <el-table-column type="index" width="50" />
        <el-table-column prop="name" label="客户名称" min-width="180" />
        <el-table-column prop="creditCode" label="统一社会信用代码" min-width="180" />
        <el-table-column prop="contactName" label="联系人" width="100" />
        <el-table-column prop="contactPhone" label="联系电话" width="130" />
        <el-table-column prop="city" label="城市" width="100" />
      </el-table>
      <div v-if="importRows.length" class="muted" style="margin-top: var(--space-2)">已解析 {{ importRows.length }} 行，仅预览前 8 行。</div>
      <el-alert v-if="importResult" :type="importResult.failed ? 'warning' : 'success'" :closable="false" show-icon style="margin-top: var(--space-4)"
        :title="`导入完成：成功 ${importResult.success} 行，失败 ${importResult.failed} 行`" />
      <el-table v-if="importResult?.errors?.length" :data="importResult.errors" size="small" max-height="var(--dimension-210)" style="margin-top: var(--space-3)">
        <el-table-column prop="row" label="行号" width="70" /><el-table-column prop="name" label="客户" width="180" /><el-table-column prop="message" label="失败原因" />
      </el-table>
      <template #footer>
        <el-button @click="importVisible = false">关闭</el-button>
        <el-button type="primary" :disabled="!importRows.length" :loading="saving" @click="submitImport">开始导入</el-button>
      </template>
    </el-dialog>

    <el-dialog v-model="allocVisible" title="分配客户" width="var(--dimension-480)">
      <div style="margin-bottom: var(--space-3); color: var(--color-text-secondary)">客户：{{ allocRow?.name }}</div>
      <el-select v-model="allocSales" filterable placeholder="选择业务员" style="width: 100%">
        <el-option v-for="s in salesUsers" :key="s.id" :label="`${s.name}（${s.org_name || '-'}）`" :value="String(s.id)" />
      </el-select>
      <template #footer>
        <el-button @click="allocVisible = false">取消</el-button>
        <el-button type="primary" @click="submitAllocate">确认分配</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, BILL_STATE, money, store } from '../api';
import QualificationSlots from '../components/QualificationSlots.vue';

const tab = ref('list');
const keyword = ref('');
const typeFilter = ref('');
const rows = ref<any[]>([]);
const applies = ref<any[]>([]);
const pool = ref<any[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const loading = ref(false);
const saving = ref(false);
const applyState = ref('');
const decidingId = ref<string | null>(null);
const salesUsers = ref<any[]>([]);

const applyVisible = ref(false);
const applying = ref(false);
const applyForm = reactive<any>({ customerType: 'MINING_OWNER' });
const applyPending = ref<Record<string, File>>({});
const createVisible = ref(false);
const form = reactive<any>({
  customerType: 'MINING_OWNER', level: 'C', riskLevel: 'LOW', settledCycle: 'MONTH_30', creditLimit: 0, regCapital: 0,
});
const importVisible = ref(false);
const importRows = ref<any[]>([]);
const importFile = ref('');
const importResult = ref<any>(null);
const fileInput = ref<HTMLInputElement>();
const pendingQualFiles = ref<Record<string, File>>({});
const allocVisible = ref(false);
const allocRow = ref<any>(null);
const allocSales = ref('');

const typeLabel = (v: string) => ({ MINING_OWNER: '矿山业主', MINING_CONTRACTOR: '矿山承包方', OTHER: '其他企业' } as any)[v] ?? '矿山业主';
const riskLabel = (v: string) => ({ LOW: '低风险', MEDIUM: '中风险', HIGH: '高风险' } as any)[v ?? 'LOW'] ?? '低风险';
const statusLabel = (v: string) => ({ ADMITTED: '已准入', ACTIVE: '正常', DISABLED: '停用' } as any)[v] ?? v;

function parseFiles(v: string) { try { return JSON.parse(v ?? '[]'); } catch { return []; } }

async function load() {
  loading.value = true;
  try {
    if (tab.value === 'list') {
      const r = await api.get(`/customers?keyword=${encodeURIComponent(keyword.value)}&page=${page.value}&pageSize=${pageSize}`);
      rows.value = (r.list ?? []).filter((x: any) => !typeFilter.value || x.customer_type === typeFilter.value);
      total.value = r.total ?? rows.value.length;
    } else if (tab.value === 'applies') {
      const r = await api.get(`/applies?state=${applyState.value}&pageSize=50`);
      applies.value = r.list ?? [];
    } else {
      pool.value = await api.get('/customers/pool');
    }
  } finally { loading.value = false; }
}

async function loadSales() {
  if (salesUsers.value.length) return;
  const r = await api.get('/system/users?pageSize=200');
  salesUsers.value = (r.list ?? []).filter((u: any) => String(u.status) === 'ENABLED');
}

function openCreate() {
  pendingQualFiles.value = {};
  Object.assign(form, {
    name: '', shortName: '', creditCode: '', customerType: 'MINING_OWNER', legalPerson: '', regCapital: 0,
    industry: '', employeeCount: null, riskLevel: 'LOW', riskNote: '', level: 'C', ownerUserId: '',
    province: '', city: '', address: '', contactName: '', contactPhone: '', contactPosition: '',
    settledCycle: 'MONTH_30', creditLimit: 0, invoiceTitle: '', invoiceTaxNo: '', invoiceBank: '',
    invoiceAccount: '', remark: '',
  });
  createVisible.value = true;
  loadSales();
}

async function submitCreate() {
  if (!form.name?.trim()) return ElMessage.warning('客户名称必填');
  if (!form.contactName?.trim() || !form.contactPhone?.trim()) return ElMessage.warning('联系人和联系电话必填');
  saving.value = true;
  try {
    const r = await api.post('/customers', form);
    const entries = Object.entries(pendingQualFiles.value ?? {});
    if (entries.length && r?.id) {
      let failed = 0;
      for (const [category, file] of entries) {
        try { await api.post('/upload', { file, bizType: 'customer', bizId: String(r.id), category }); } catch { failed += 1; }
      }
      if (failed) ElMessage.warning(`${failed} 个资质附件上传失败，可在客户详情重新上传`);
    }
    pendingQualFiles.value = {};
    ElMessage.success(`客户档案已创建：${r.code}`);
    createVisible.value = false;
    await load();
  } catch (e: any) { ElMessage.error(e.message); } finally { saving.value = false; }
}

async function openApply() {
  Object.assign(applyForm, {
    customerName: '', customerType: 'MINING_OWNER', uscc: '', legalPerson: '',
    contactName: '', contactPhone: '', address: '',
  });
  applyPending.value = {};
  applyVisible.value = true;
}

async function submitApply() {
  if (!applyForm.customerName?.trim()) return ElMessage.warning('客户名称必填');
  if (!/^[0-9A-Z]{18}$/.test(String(applyForm.uscc ?? '').trim())) return ElMessage.warning('请填写 18 位统一社会信用代码（准入审批必填）');
  if (!applyForm.contactName?.trim()) return ElMessage.warning('联系人必填');
  if (!/^1\d{10}$/.test(String(applyForm.contactPhone ?? '').trim())) return ElMessage.warning('请填写 11 位手机号作为客户登录账号');
  applying.value = true;
  try {
    const entries = Object.entries(applyPending.value ?? {});
    const r = await api.post('/applies', { ...applyForm, qualFiles: entries.map(([, f]) => f.name) });
    if (entries.length && r?.leadId) {
      let failed = 0;
      for (const [category, file] of entries) {
        try { await api.post('/upload', { file, bizType: 'lead', bizId: String(r.leadId), category }); } catch { failed += 1; }
      }
      if (failed) ElMessage.warning(`${failed} 个资质附件上传失败，可在准入审批前重新提交`);
    }
    applyPending.value = {};
    ElMessage.success('报备已提交，进入准入审批流');
    applyVisible.value = false;
    tab.value = 'applies';
    await load();
  } catch (e: any) {
    ElMessage.error(e?.message || '报备提交失败');
  } finally {
    applying.value = false;
  }
}

async function approve(row: any) {
  try {
    await ElMessageBox.confirm(
      `确认通过「${row.customer_name}」的准入申请？通过后将生成正式客户档案。`,
      '客户准入审批',
      { confirmButtonText: '通过', cancelButtonText: '驳回', distinguishCancelAndClose: true, type: 'warning' },
    );
  } catch (e: any) {
    if (e !== 'cancel') return; // 关闭弹窗不做任何处理
    let reason = '';
    try {
      const r = await ElMessageBox.prompt('请填写驳回原因', '驳回申请', {
        inputPlaceholder: '如：无采矿许可证，赔付能力不足',
      });
      reason = r.value ?? '';
    } catch { return; }
    return decide(row, false, reason);
  }
  return decide(row, true, '');
}

async function decide(row: any, ok: boolean, reason: string) {
  decidingId.value = row.id;
  try {
    const r = await api.post(`/applies/${row.id}/approve`, { approve: ok, reason });
    if (ok) {
      const assignee = r?.originalAssignee || '—';
      const who = r?.delegated
        ? `（超管代批，原处理人：${assignee}）`
        : '';
      if (r?.finished || r?.state === 'ADMITTED') {
        const code = r?.customerCode ? `（${r.customerCode}）` : '';
        ElMessage.success(`已通过${who}，客户档案已生成${code}`);
      } else {
        const nextNode = (r?.nextNodes ?? []).filter(Boolean);
        const nextWho = (r?.nextAssignees ?? []).filter(Boolean);
        if (nextNode.length) {
          const nodes = nextNode.map((n: string) => n);
          ElMessage.success(
            `已通过${who}，流程进入「${nodes.join('、')}」${nextWho.length ? `（${nextWho.join('、')}）` : ''}`,
          );
        } else {
          ElMessage.success(`已通过${who}，流程进入下一节点`);
        }
      }
    } else {
      ElMessage.warning('已驳回，报备人可补充资料后重新提交');
    }
    await load();
  } catch (e: any) {
    ElMessage.error(decideErrorText(e?.message));
  } finally {
    decidingId.value = null;
  }
}

/** 后端审批报错中英双写：英文态不允许把中文报错直接抛给用户 */
function decideErrorText(raw: string | undefined): string {
  const msg = String(raw ?? '').trim();
  if (!msg) return '审批失败，请稍后重试';
  const owner = msg.match(/当前审批节点由「(.+?)」处理/);
  if (owner) {
    return msg;
  }
  if (/该报备当前状态/.test(msg)) {
    return msg;
  }
  if (/没有该报备的待办|TASK_NOT_ASSIGNEE/.test(msg)) {
    return '当前账号不是该报备的审批人';
  }
  if (/无法连接|Network|fetch/i.test(msg)) {
    return '网络异常，请检查连接后重试';
  }
  return msg;
}

function openImport() { importRows.value = []; importFile.value = ''; importResult.value = null; importVisible.value = true; }

function parseCsv(text: string) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const split = (line: string) => {
    const out: string[] = []; let cur = ''; let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { if (quoted && line[i + 1] === '"') { cur += '"'; i++; } else quoted = !quoted; }
      else if (ch === ',' && !quoted) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur); return out.map((x) => x.trim());
  };
  const headers = split(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = split(line); const obj: any = {};
    headers.forEach((h, i) => {
      const key = ({ '客户名称': 'name', '客户简称': 'shortName', '统一社会信用代码': 'creditCode', '客户类型': 'customerType', '法定代表人': 'legalPerson', '联系人': 'contactName', '联系电话': 'contactPhone', '省份': 'province', '城市': 'city', '地址': 'address', '信用等级': 'level', '备注': 'remark' } as any)[h] ?? h;
      obj[key] = cells[i] ?? '';
    });
    return obj;
  }).filter((x) => x.name);
}

async function onFile(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  if (!f) return;
  if (f.size > 2 * 1024 * 1024) return ElMessage.error('CSV 文件不能超过 2MB');
  importFile.value = f.name;
  importRows.value = parseCsv(await f.text());
  importResult.value = null;
  if (!importRows.value.length) ElMessage.warning('未解析到有效数据，请检查表头与内容');
}

async function submitImport() {
  saving.value = true;
  try {
    importResult.value = await api.post('/customers/import', { rows: importRows.value, fileName: importFile.value });
    if (importResult.value.success) await load();
  } finally { saving.value = false; }
}

function downloadTemplate() {
  const csv = '客户名称,客户简称,统一社会信用代码,客户类型,法定代表人,联系人,联系电话,省份,城市,地址,信用等级,备注\n示例矿业有限公司,示例矿业,91000000XXXXXXXXXX,MINING_OWNER,张三,李四,13800000000,示例省,示例市,示例市XX区XX路,A,示例行\n';
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = '客户导入模板.csv'; a.click(); URL.revokeObjectURL(a.href);
}

async function openAllocate(row: any) { allocRow.value = row; allocSales.value = ''; await loadSales(); allocVisible.value = true; }

async function submitAllocate() {
  if (!allocSales.value) return ElMessage.warning('请选择业务员');
  await api.post(`/customers/${allocRow.value.id}/allocate`, { salesUserId: allocSales.value });
  ElMessage.success('分配成功');
  allocVisible.value = false;
  load();
}

onMounted(load);
</script>

<style scoped>
.head-actions { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.cell-title { font-weight: 500; color: var(--color-text-primary); }
.cell-sub { color: var(--color-text-tertiary); font-size: var(--font-size-xs); margin-top: var(--dimension-2); }
.ml-2 { margin-left: var(--space-2); }
.form-grid { column-gap: var(--space-5); }
.form-grid .span-2 { grid-column: 1 / -1; }
.import-bar { display: flex; align-items: center; gap: var(--space-3); }
.qual-box { width: 100%; display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); align-items: center; padding: var(--space-2); border: var(--dimension-1) dashed var(--color-border-strong); border-radius: var(--radius-sm); background: var(--color-surface-muted); }
.qual-ops { justify-self: start; display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.qual-list { display: flex; flex-wrap: wrap; gap: var(--space-2); }
</style>


