<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>合同管理</h2>
        <div class="sub">合同类型由「类型字典」定义字段结构；合同签署后按签署时的条款与字段快照锁定，变更走补充协议并生成新版本（条款库本身的修订见「合同基础配置」）。</div>
      </div>
      <div class="head-actions">
        <el-button v-if="store.can('contract:type:manage')" @click="openTypes">
          <el-icon><Setting /></el-icon><span>合同类型</span>
        </el-button>
        <el-button v-if="store.can('contract:create')" type="primary" @click="openCreate">
          <el-icon><Plus /></el-icon><span>新建合同</span>
        </el-button>
      </div>
    </div>

    <div class="card">
      <div class="toolbar">
        <el-input v-model="keyword" placeholder="合同编号 / 客户 / 名称" clearable style="width: var(--dimension-280)" @keyup.enter="load">
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <el-select v-model="typeFilter" clearable placeholder="合同类型" style="width: var(--dimension-170)" @change="load">
          <el-option v-for="t in types" :key="t.code" :label="t.name" :value="t.code" />
        </el-select>
        <el-select v-model="statusFilter" clearable placeholder="合同状态" style="width: var(--dimension-130)" @change="load">
          <el-option label="草稿" value="DRAFT" /><el-option label="已签署" value="SIGNED" /><el-option label="履约中" value="PERFORMING" />
          <el-option label="已到期" value="EXPIRED" /><el-option label="已终止" value="TERMINATED" />
        </el-select>
        <el-button @click="load">查询</el-button>
        <div class="right muted">{{ `共 ${total} 份合同` }}</div>
      </div>

      <el-table v-loading="loading" :data="rows" stripe @row-click="(r:any) => $router.push(`/contracts/${r.id}`)">
        <el-table-column label="合同" min-width="240">
          <template #default="{ row }">
            <div class="cell-title">{{ row.title || row.remark || '未命名合同' }}</div>
            <div class="cell-sub mono">{{ row.contract_no }} · {{ row.type_name }}</div>
          </template>
        </el-table-column>
        <el-table-column label="客户" :min-width="150" prop="customer_name" show-overflow-tooltip />
        <el-table-column label="金额" width="118" align="right"><template #default="{ row }"><b class="amount">{{ money(row.amount) }}</b></template></el-table-column>
        <el-table-column label="期限" width="146">
          <template #default="{ row }"><div class="mono date-line">{{ row.start_date || '—' }}</div><div class="mono date-line muted">至 {{ row.end_date || '—' }}</div></template>
        </el-table-column>
        <el-table-column label="补充协议" width="112" align="center">
          <template #default="{ row }"><el-tag v-if="row.amendment_count" size="small" type="warning" effect="plain">{{ row.amendment_count }} 份</el-tag><span v-else class="muted">—</span></template>
        </el-table-column>
        <el-table-column label="版本" width="80" align="center"><template #default="{ row }">v{{ row.version ?? 1 }}</template></el-table-column>
        <el-table-column label="状态" width="94">
          <template #default="{ row }"><el-tag size="small" :type="CONTRACT_STATE[row.status]?.type as any" effect="plain">{{ CONTRACT_STATE[row.status]?.label ?? row.status }}</el-tag></template>
        </el-table-column>
        <el-table-column label="" width="96" align="right">
          <template #default="{ row }">
            <el-button size="small" plain type="primary" @click.stop="$router.push(`/contracts/${row.id}`)">{{ '详情' }}</el-button>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination style="margin-top: var(--space-4); justify-content: flex-end" layout="total, prev, pager, next"
        :total="total" :page-size="pageSize" :current-page="page" @current-change="(p:number) => { page = p; load() }" />
    </div>

    <el-drawer v-model="createVisible" title="新建合同" size="72%">
      <el-form :model="form" :label-width="'var(--dimension-120)'" class="form-grid">
        <el-form-item label="客户" required>
          <el-select v-model="form.customerId" filterable style="width: 100%">
            <el-option v-for="c in customers" :key="c.id" :label="c.name" :value="String(c.id)" />
          </el-select>
        </el-form-item>
        <el-form-item label="合同类型" required>
          <el-select v-model="form.contractType" style="width: 100%" @change="onTypeChange">
            <el-option v-for="t in types" :key="t.code" :label="t.name" :value="t.code" />
          </el-select>
        </el-form-item>
        <el-form-item label="合同名称" required class="span-2"><el-input v-model="form.title" placeholder="如：2026 年度挖掘机租赁合同" /></el-form-item>
        <el-form-item label="开始日期" required><el-date-picker v-model="form.startDate" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="结束日期" required><el-date-picker v-model="form.endDate" type="date" value-format="YYYY-MM-DD" style="width:100%" /></el-form-item>
        <el-form-item label="合同金额(元)"><el-input-number v-model="form.amount" :min="0" :controls="false" style="width:100%" /></el-form-item>
        <el-form-item label="押金(元)"><el-input-number v-model="form.depositAmount" :min="0" :controls="false" style="width:100%" /></el-form-item>

        <div class="form-section span-2">类型条款字段 <span class="muted">{{ `（由合同类型 ${currentType?.name} 定义，必填项校验后落库）` }}</span></div>
        <template v-for="f in schema" :key="f.code">
          <el-form-item v-if="f.type === 'textarea'" :label="(f?.label ?? '')" :required="f.required" class="span-2">
            <el-input v-model="form.fieldValues[f.code]" type="textarea" :rows="2" />
          </el-form-item>
          <el-form-item v-else :label="(f?.label ?? '')" :required="f.required">
            <el-input-number v-if="f.type === 'number'" v-model="form.fieldValues[f.code]" :min="0" :controls="false" style="width:100%" />
            <el-select v-else-if="f.type === 'select'" v-model="form.fieldValues[f.code]" style="width:100%">
              <el-option v-for="o in f.options ?? []" :key="o" :label="o" :value="o" />
            </el-select>
            <el-input v-else v-model="form.fieldValues[f.code]" />
          </el-form-item>
        </template>

        <el-form-item label="付款条款" class="span-2"><el-input v-model="form.payTerms" type="textarea" :rows="2" :placeholder="'如：月结 30 天，先票后款'" /></el-form-item>
        <el-form-item label="备注" class="span-2"><el-input v-model="form.remark" type="textarea" :rows="2" /></el-form-item>
      </el-form>
      <el-alert type="info" :closable="false" show-icon style="margin-top: var(--space-3)" title="新建后为草稿；签署归档后即锁定，后续变更通过补充协议完成并自动升级版本。" />
      <template #footer>
        <el-button @click="createVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存草稿</el-button>
      </template>
    </el-drawer>

    <el-drawer v-model="typesVisible" title="合同类型字典" size="62%">
      <el-alert type="info" :closable="false" show-icon style="margin-bottom: var(--space-4)"
        title="类型字段结构决定新建合同的表单。新增类型无需改代码，配置字段后立即生效；停用类型不影响存量合同。" />
      <el-table :data="types" size="small">
        <el-table-column prop="code" label="编码" width="150"><template #default="{ row }"><span class="mono">{{ row.code }}</span></template></el-table-column>
        <el-table-column prop="name" label="名称" width="150" />
        <el-table-column prop="category" label="分类" width="100" />
        <el-table-column label="字段" min-width="260">
          <template #default="{ row }"><span class="muted">{{ (row.fields_schema ?? []).map((f:any) => fieldLabel(f)).join(' / ') || '未配置' }}</span></template>
        </el-table-column>
        <el-table-column label="状态" width="80"><template #default="{ row }"><el-tag size="small" :type="row.status === 'ENABLED' ? 'success' : 'info'" effect="plain">{{ row.status === 'ENABLED' ? '启用' : '停用' }}</el-tag></template></el-table-column>
        <el-table-column label="操作" width="80"><template #default="{ row }"><el-button link type="primary" @click="editType(row)">编辑</el-button></template></el-table-column>
      </el-table>
      <el-button type="primary" plain style="margin-top: var(--space-4)" @click="editType(null)">新增合同类型</el-button>

      <el-dialog v-model="typeEditVisible" :title="typeForm.id ? '编辑合同类型' : '新增合同类型'" width="var(--dimension-700)" append-to-body>
        <el-form :model="typeForm" label-width="var(--dimension-100)">
          <el-form-item label="编码" required><el-input v-model="typeForm.code" :disabled="!!typeForm.id" placeholder="大写字母与下划线" /></el-form-item>
          <el-form-item label="名称" required><el-input v-model="typeForm.name" /></el-form-item>
          <el-form-item label="分类"><el-select v-model="typeForm.category" style="width:100%"><el-option label="租赁" value="LEASE" /><el-option label="服务" value="SERVICE" /><el-option label="运输" value="TRANSPORT" /></el-select></el-form-item>
          <el-form-item label="状态"><el-switch v-model="typeForm.enabled" active-text="启用" inactive-text="停用" /></el-form-item>
          <el-form-item label="字段结构">
            <TypeFieldsEditor ref="fieldsEditor" v-model="typeFields" />
          </el-form-item>
        </el-form>
        <template #footer><el-button @click="typeEditVisible = false">取消</el-button><el-button type="primary" @click="submitType">保存</el-button></template>
      </el-dialog>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, CONTRACT_STATE, money, store } from '../api';
import TypeFieldsEditor from '../components/TypeFieldsEditor.vue';

const rows = ref<any[]>([]);
const types = ref<any[]>([]);
const customers = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const keyword = ref('');
const typeFilter = ref('');
const statusFilter = ref('');
const total = ref(0);
const page = ref(1);
const pageSize = 10;
const createVisible = ref(false);
const typesVisible = ref(false);
const typeEditVisible = ref(false);

const form = reactive<any>({ contractType: 'LEASE_MONTH', fieldValues: {} });
const typeForm = reactive<any>({ enabled: true, category: 'LEASE' });
const typeFields = ref<any[]>([]);
const fieldsEditor = ref<any>();

const currentType = computed(() => types.value.find((t) => t.code === form.contractType));
const schema = computed<any[]>(() => currentType.value?.fields_schema ?? []);
const fieldLabel = (f: any) => {
  const label = String(f?.label ?? '');
  const hasBracket = label.includes('（') || label.includes('(');
  const withUnit = !!f.unit && !hasBracket;
  if (!withUnit) return label;
  return `${label}（${f.unit}）`;
};

async function load() {
  loading.value = true;
  try {
    const r = await api.get(`/contracts?pageSize=${pageSize}&page=${page}&keyword=${encodeURIComponent(keyword.value)}&status=${statusFilter.value}`);
    rows.value = (r.list ?? []).filter((x: any) => !typeFilter.value || x.contract_type === typeFilter.value);
    total.value = r.total ?? rows.value.length;
  } finally { loading.value = false; }
}

async function loadTypes() { types.value = await api.get('/contracts/types'); }

async function loadCustomers() {
  if (customers.value.length) return;
  const r = await api.get('/customers?pageSize=200');
  customers.value = r.list ?? [];
}

function openCreate() {
  Object.assign(form, { customerId: '', contractType: 'LEASE_MONTH', title: '', startDate: '', endDate: '', amount: 0, depositAmount: 0, fieldValues: {}, payTerms: '', remark: '' });
  createVisible.value = true;
  loadCustomers();
}

function onTypeChange() { form.fieldValues = {}; }

async function submit() {
  if (!form.customerId || !form.title) return ElMessage.warning('客户与合同名称必填');
  if (!form.startDate || !form.endDate) return ElMessage.warning('合同起止日期必填');
  const missing = schema.value.filter((f: any) => f.required && (form.fieldValues[f.code] === undefined || form.fieldValues[f.code] === ''));
  if (missing.length) return ElMessage.warning(`类型必填项未填写：${missing.map((f: any) => fieldLabel(f)).join('、')}`);
  saving.value = true;
  try {
    await api.post('/contracts', form);
    ElMessage.success('合同草稿已创建');
    createVisible.value = false;
    await load();
  } catch (e: any) { ElMessage.error(e.message); } finally { saving.value = false; }
}

function openTypes() { typesVisible.value = true; }

function editType(row: any) {
  Object.assign(typeForm, {
    id: row?.id, code: row?.code ?? '', name: row?.name ?? '', category: row?.category ?? 'LEASE',
    enabled: (row?.status ?? 'ENABLED') === 'ENABLED',
  });
  typeFields.value = JSON.parse(JSON.stringify(row?.fields_schema ?? []));
  typeEditVisible.value = true;
}

async function submitType() {
  if (!typeForm.code || !typeForm.name) return ElMessage.warning('编码与名称必填');
  const invalid = fieldsEditor.value?.validate?.();
  if (invalid) return ElMessage.warning(invalid);
  const fields = typeFields.value;
  const body = { code: typeForm.code, name: typeForm.name, category: typeForm.category, status: typeForm.enabled ? 'ENABLED' : 'DISABLED', fieldsSchema: fields };
  try {
    if (typeForm.id) await api.put(`/contracts/types/${typeForm.id}`, body);
    else await api.post('/contracts/types', body);
    ElMessage.success('合同类型已保存');
    typeEditVisible.value = false;
    await loadTypes();
  } catch (e: any) { ElMessage.error(e.message); }
}

onMounted(async () => { await Promise.all([loadTypes(), load()]); });
</script>

<style scoped>
.head-actions { display: flex; gap: var(--space-2); }
.cell-title { font-weight: 500; color: var(--color-text-primary); }
.cell-sub { color: var(--color-text-tertiary); font-size: var(--font-size-xs); margin-top: var(--dimension-2); }
.date-line { font-size: var(--font-size-xs); line-height: var(--line-height-base); white-space: nowrap; }
.link { color: var(--color-accent); font-size: var(--font-size-xs); white-space: nowrap; }
.form-grid { column-gap: var(--space-5); }
.form-grid .span-2 { grid-column: 1 / -1; }
.form-section { font-size: var(--font-size-sm); font-weight: 500; color: var(--color-text-secondary); border-top: var(--dimension-1) solid var(--color-border); padding-top: var(--space-3); margin: var(--space-2) 0 var(--space-1); }
</style>


