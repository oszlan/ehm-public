<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>{{ '合同基础配置' }}</h2>
        <div class="sub">
          {{ '条款、模板与价格政策均可修订。生效口径统一为：已发生的按旧值、变更生效后的按新值 —— 已签合同保存条款与字段快照；价格政策修订会关闭旧值并生成新版本；已发布模板只增版本、不改旧版。' }}
        </div>
      </div>
      <div class="page-head-actions">
        <el-button v-if="active === 'clause'" type="primary" @click="openClause(null)">{{ '新增条款' }}</el-button>
        <el-button v-if="active === 'template'" type="primary" @click="openTemplate(null)">{{ '新增模板' }}</el-button>
        <el-button v-if="active === 'policy'" type="primary" @click="openPolicy(null)">{{ '新增价格政策' }}</el-button>
      </div>
    </div>

    <el-tabs v-model="active" class="config-tabs">
      <el-tab-pane :label="'条款库'" name="clause">
        <div class="toolbar">
          <el-input v-model="clauseKeyword" :placeholder="'按条款编码 / 名称搜索'" clearable class="w-search" @keyup.enter="loadClauses" />
          <el-button @click="loadClauses">{{ '查询' }}</el-button>
          <span class="hint">{{ '条款是合同字段与规则的唯一来源；修改只影响之后新建或续签的合同，已签合同按签署时的快照执行。' }}</span>
        </div>
        <el-table :data="clauses" v-loading="loading" stripe>
          <el-table-column prop="code" :label="'编码'" width="210" show-overflow-tooltip />
          <el-table-column :label="'条款名称 / 说明'" min-width="230">
            <template #default="{ row }">
              <div class="cl-name">{{ row.name }}</div>
              <div v-if="row.description" class="cl-desc">{{ row.description }}</div>
            </template>
          </el-table-column>
          <el-table-column prop="category" :label="'分类'" :width="96">
            <template #default="{ row }">{{ categoryLabel(row.category) }}</template>
          </el-table-column>
          <el-table-column prop="rule_type" :label="'规则类型'" :width="104">
            <template #default="{ row }">{{ ruleTypeLabel(row.rule_type) }}</template>
          </el-table-column>
          <el-table-column prop="value_type" :label="'值类型'" :width="94">
            <template #default="{ row }">{{ valueTypeLabel(row.value_type) }}</template>
          </el-table-column>
          <el-table-column prop="default_value" :label="'默认值'" :min-width="120" class-name="cell-wrap" />
          <el-table-column :label="'版本'" width="72" align="center"><template #default="{ row }">v{{ row.version ?? 1 }}</template></el-table-column>
          <el-table-column prop="status" :label="'状态'" :width="76">
            <template #default="{ row }"><el-tag :type="row.status === 'ENABLED' ? 'success' : 'info'">{{ row.status === 'ENABLED' ? '启用' : '停用' }}</el-tag></template>
          </el-table-column>
          <el-table-column :label="'操作'" :width="90" fixed="right">
            <template #default="{ row }">
              <el-button v-if="store.can('contract:clause:manage')" link type="primary" @click="openClause(row)">{{ '编辑' }}</el-button>
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane :label="'模板库'" name="template">
        <div class="toolbar">
          <span class="hint">{{ '草稿可改；已发布模板不可改写，修订会生成同编号的新版本草稿，历史合同仍引用原版本。' }}</span>
        </div>
        <el-table :data="templates" v-loading="loading" stripe>
          <el-table-column prop="code" :label="'模板编号'" width="190" />
          <el-table-column prop="name" :label="'模板名称'" min-width="160" />
          <el-table-column prop="type" :label="'类型'" width="110" />
          <el-table-column prop="version" :label="'版本'" width="72" />
          <el-table-column prop="status" :label="'状态'" width="110">
            <template #default="{ row }"><el-tag :type="row.status === 'PUBLISHED' ? 'success' : 'warning'">{{ row.status === 'PUBLISHED' ? '已发布' : '草稿' }}</el-tag></template>
          </el-table-column>
          <el-table-column prop="remark" :label="'备注'" min-width="160" show-overflow-tooltip />
          <el-table-column :label="'操作'" :width="190" fixed="right">
            <template #default="{ row }">
              <template v-if="row.status !== 'PUBLISHED'">
                <el-button link type="primary" @click="openTemplate(row)">{{ '编辑' }}</el-button>
                <el-button link type="success" @click="publishTemplate(row)">{{ '发布' }}</el-button>
              </template>
              <el-button v-else link type="primary" @click="reviseTemplate(row)">{{ '修订为新版本' }}</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>

      <el-tab-pane :label="'价格政策'" name="policy">
        <div class="toolbar">
          <span class="hint">{{ '客户自提单只能引用生效中的价格政策。修订价格时旧政策保留原价并截止到新价生效前一日，新政策从生效日启用。' }}</span>
        </div>
        <el-table :data="policies" v-loading="loading" stripe>
          <el-table-column prop="name" :label="'政策名称'" min-width="190">
            <template #default="{ row }">
              <div>{{ row.name }}</div>
              <div v-if="row.revision_no > 1" class="cell-sub">{{ `第 ${row.revision_no} 版` }}</div>
            </template>
          </el-table-column>
          <el-table-column prop="category" :label="'设备/服务类别'" width="150" />
          <el-table-column prop="model" :label="'型号/服务码'" width="140" />
          <el-table-column prop="rent_type" :label="'计价周期'" width="110" />
          <el-table-column :label="'单价'" width="150">
            <template #default="{ row }">{{ money(row.unit_price) }} <span class="muted">{{ row.unit }}</span></template>
          </el-table-column>
          <el-table-column prop="effective_from" :label="'生效日'" width="120" />
          <el-table-column prop="effective_to" :label="'失效日'" width="120" />
          <el-table-column prop="status" :label="'状态'" width="100">
            <template #default="{ row }"><el-tag :type="row.status === 'ENABLED' ? 'success' : 'info'">{{ row.status === 'ENABLED' ? '启用' : '停用' }}</el-tag></template>
          </el-table-column>
          <el-table-column :label="'操作'" :width="120" fixed="right">
            <template #default="{ row }">
              <el-button v-if="row.status === 'ENABLED'" link type="primary" @click="openPolicy(row)">{{ '修订价格' }}</el-button>
              <span v-else class="muted">{{ '已被新版本替代' }}</span>
            </template>
          </el-table-column>
        </el-table>
      </el-tab-pane>
    </el-tabs>

    <el-dialog v-model="clauseDialog" :title="clauseForm.id ? '编辑条款' : '新增条款'" width="var(--dimension-560)">
      <el-form :model="clauseForm" label-width="var(--dimension-110)">
        <el-form-item :label="'编码'" required><el-input v-model="clauseForm.code" :disabled="!!clauseForm.id" placeholder="BOTTOM_HOUR" /></el-form-item>
        <el-form-item :label="'名称'" required><el-input v-model="clauseForm.name" /></el-form-item>
        <el-form-item :label="'分类'"><el-select v-model="clauseForm.category"><el-option v-for="(v, k) in CLAUSE_CATEGORY" :key="k" :label="v" :value="k" /></el-select></el-form-item>
        <el-form-item :label="'规则类型'"><el-select v-model="clauseForm.ruleType"><el-option v-for="(v, k) in RULE_TYPE" :key="k" :label="v" :value="k" /></el-select></el-form-item>
        <el-form-item :label="'值类型'"><el-select v-model="clauseForm.valueType"><el-option v-for="(v, k) in VALUE_TYPE" :key="k" :label="v" :value="k" /></el-select></el-form-item>
        <el-form-item :label="'默认值'"><el-input v-model="clauseForm.defaultValue" /></el-form-item>
        <el-form-item v-if="clauseForm.id" :label="'状态'">
          <el-switch v-model="clauseForm.enabled" :active-text="'启用'" :inactive-text="'停用'" />
        </el-form-item>
        <el-form-item :label="'说明'"><el-input v-model="clauseForm.description" type="textarea" :rows="2" /></el-form-item>
      </el-form>
      <el-alert v-if="clauseForm.id" type="info" :closable="false" show-icon
        :title="'保存后版本号 +1。已签合同在签署时已保存条款快照，不受本次修改影响；之后新建/续签的合同使用新值。'" />
      <template #footer><el-button @click="clauseDialog = false">{{ '取消' }}</el-button><el-button type="primary" @click="saveClause">{{ '保存' }}</el-button></template>
    </el-dialog>

    <el-dialog v-model="templateDialog" :title="templateForm.id ? '编辑模板草稿' : '新增合同模板'" width="var(--dimension-620)">
      <el-form :model="templateForm" label-width="var(--dimension-110)">
        <el-form-item :label="'模板名称'" required><el-input v-model="templateForm.name" /></el-form-item>
        <el-form-item :label="'类型'"><el-select v-model="templateForm.type"><el-option v-for="(v, k) in TEMPLATE_TYPE" :key="k" :label="v" :value="k" /></el-select></el-form-item>
        <el-form-item :label="'模板正文'" required><el-input v-model="templateForm.content" type="textarea" :rows="8" :placeholder="'支持条款占位符，如 {{customerName}}'" /></el-form-item>
        <el-form-item :label="'备注'"><el-input v-model="templateForm.remark" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="templateDialog = false">{{ '取消' }}</el-button><el-button type="primary" @click="saveTemplate">{{ '保存草稿' }}</el-button></template>
    </el-dialog>

    <el-dialog v-model="policyDialog" :title="policyForm.id ? '修订价格政策' : '新增价格政策'" width="var(--dimension-640)">
      <el-form :model="policyForm" label-width="var(--dimension-130)">
        <el-form-item :label="'政策名称'" required><el-input v-model="policyForm.name" /></el-form-item>
        <el-form-item :label="'类别'" required><el-select v-model="policyForm.category"><el-option v-for="(v, k) in POLICY_CATEGORY" :key="k" :label="v" :value="k" /></el-select></el-form-item>
        <el-form-item :label="'型号/服务码'"><el-input v-model="policyForm.model" :placeholder="'为空表示该类别通用；附加服务填 OPERATOR/FUEL 等'" /></el-form-item>
        <el-form-item :label="'计价周期'"><el-select v-model="policyForm.rentType"><el-option v-for="(v, k) in RENT_TYPE" :key="k" :label="v" :value="k" /></el-select></el-form-item>
        <el-form-item :label="'单价'" required><el-input-number v-model="policyForm.unitPrice" :min="0" :precision="2" :step="100" class="w-input-sm" /></el-form-item>
        <el-form-item :label="'单位'"><el-input v-model="policyForm.unit" placeholder="CNY / unit / month" /></el-form-item>
        <el-form-item :label="policyForm.id ? '新价生效日' : '生效日'">
          <el-date-picker v-model="policyForm.effectiveFrom" type="date" value-format="YYYY-MM-DD" />
        </el-form-item>
        <el-form-item :label="'失效日'"><el-date-picker v-model="policyForm.effectiveTo" type="date" value-format="YYYY-MM-DD" /></el-form-item>
        <el-form-item :label="'修订说明'"><el-input v-model="policyForm.remark" type="textarea" :rows="2" :placeholder="'如：2027 年起上调 5%，经客户确认'" /></el-form-item>
      </el-form>
      <el-alert v-if="policyForm.id" type="warning" :closable="false" show-icon
        :title="'保存会同时执行两件事：把当前政策截止到新价生效前一日并停用；再以新价格、新生效日生成下一条政策。历史结算仍按旧政策解释。'" />
      <template #footer><el-button @click="policyDialog = false">{{ '取消' }}</el-button><el-button type="primary" @click="savePolicy">{{ policyForm.id ? '生成新版本' : '保存' }}</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, money, store } from '../api';

const active = ref('clause');
const loading = ref(false);
const clauses = ref<any[]>([]);
const templates = ref<any[]>([]);
const policies = ref<any[]>([]);
const clauseKeyword = ref('');
const clauseDialog = ref(false);
const templateDialog = ref(false);
const policyDialog = ref(false);

// 字典统一用「编码 → 中文」常量表；后续若改成接口下发，只需换成响应式来源
const CLAUSE_CATEGORY: Record<string, string> = { RENT: '租赁', SETTLE: '结算', SERVICE: '服务', BREACH: '违约' };
const RULE_TYPE: Record<string, string> = { TEXT: '文本规则', NUMBER: '数值规则', ENUM: '枚举规则', FORMULA: '公式' };
const VALUE_TYPE: Record<string, string> = { STRING: '文本', NUMBER: '数值', MONEY: '金额', ENUM: '枚举', DATE: '日期', BOOLEAN: '布尔', JSON: 'JSON' };
const TEMPLATE_TYPE: Record<string, string> = { LEASE: '租赁合同', AMENDMENT: '补充协议', SERVICE: '服务协议' };
const POLICY_CATEGORY: Record<string, string> = { EXCAVATOR: '挖掘机', TRUCK: '重型卡车', CRANE: '吊车', LOADER: '装载机', ADDON: '附加服务' };
const RENT_TYPE: Record<string, string> = { MONTH: '按月', DAY: '按日', HOUR: '按小时', FIXED: '固定价' };

// 历史数据里可能存在字典外的编码，按原值展示而不是显示空白
const labelOf = (map: Record<string, string>, v: string) => map[v] ?? v ?? '—';
const categoryLabel = (v: string) => labelOf(CLAUSE_CATEGORY.value, v);
const ruleTypeLabel = (v: string) => labelOf(RULE_TYPE.value, v);
const valueTypeLabel = (v: string) => labelOf(VALUE_TYPE.value, v);

const clauseForm = reactive<any>({ id: null, code: '', name: '', category: 'RENT', ruleType: 'TEXT', valueType: 'STRING', defaultValue: '', description: '', enabled: true });
const templateForm = reactive<any>({ id: null, name: '', type: 'LEASE', content: '', remark: '' });
const policyForm = reactive<any>({ id: null, name: '', category: 'EXCAVATOR', model: '', rentType: 'MONTH', unitPrice: 0, unit: 'CNY / unit / month', effectiveFrom: '', effectiveTo: '', remark: '' });

async function loadClauses() {
  loading.value = true;
  try {
    const r = await api.get(`/contracts/clauses?keyword=${encodeURIComponent(clauseKeyword.value)}&pageSize=200`);
    clauses.value = r.list ?? [];
  } catch (e: any) { ElMessage.error(e.message); } finally { loading.value = false; }
}
async function loadTemplates() {
  try { templates.value = (await api.get('/contracts/templates?pageSize=200')).list ?? []; } catch (e: any) { ElMessage.error(e.message); }
}
async function loadPolicies() {
  try { policies.value = (await api.get('/contracts/price-policies?pageSize=200')).list ?? []; } catch (e: any) { ElMessage.error(e.message); }
}

function openClause(row: any) {
  Object.assign(clauseForm, row
    ? { id: row.id, code: row.code, name: row.name, category: row.category, ruleType: row.rule_type, valueType: row.value_type, defaultValue: row.default_value ?? '', description: row.description ?? '', enabled: row.status === 'ENABLED' }
    : { id: null, code: '', name: '', category: 'RENT', ruleType: 'TEXT', valueType: 'STRING', defaultValue: '', description: '', enabled: true });
  clauseDialog.value = true;
}

async function saveClause() {
  if (!clauseForm.code || !clauseForm.name) return ElMessage.warning('编码与名称必填');
  const body = {
    code: clauseForm.code, name: clauseForm.name, category: clauseForm.category, ruleType: clauseForm.ruleType,
    valueType: clauseForm.valueType, defaultValue: clauseForm.defaultValue, description: clauseForm.description,
    status: clauseForm.enabled ? 'ENABLED' : 'DISABLED',
  };
  try {
    if (clauseForm.id) await api.put(`/contracts/clauses/${clauseForm.id}`, body);
    else await api.post('/contracts/clauses', body);
    clauseDialog.value = false;
    ElMessage.success(clauseForm.id
      ? '条款已更新（新版本对之后合同生效）'
      : '条款已新增');
    loadClauses();
  } catch (e: any) { ElMessage.error(e.message); }
}

function openTemplate(row: any) {
  Object.assign(templateForm, row
    ? { id: row.id, name: row.name, type: row.type, content: row.content ?? '', remark: row.remark ?? '' }
    : { id: null, name: '', type: 'LEASE', content: '', remark: '' });
  templateDialog.value = true;
}

async function saveTemplate() {
  if (!templateForm.name || !templateForm.content) return ElMessage.warning('名称与正文必填');
  try {
    if (templateForm.id) await api.put(`/contracts/templates/${templateForm.id}`, templateForm);
    else await api.post('/contracts/templates', templateForm);
    templateDialog.value = false;
    ElMessage.success('模板草稿已保存');
    loadTemplates();
  } catch (e: any) { ElMessage.error(e.message); }
}

async function reviseTemplate(row: any) {
  try {
    await api.post(`/contracts/templates/${row.id}/revision`, {});
    ElMessage.success('已生成新版本草稿，原已发布版本保持不变');
    loadTemplates();
  } catch (e: any) { ElMessage.error(e.message); }
}

async function publishTemplate(row: any) {
  try {
    await api.post(`/contracts/templates/${row.id}/publish`);
    ElMessage.success('已发布');
    loadTemplates();
  } catch (e: any) { ElMessage.error(e.message); }
}

function openPolicy(row: any) {
  Object.assign(policyForm, row
    ? { id: row.id, name: row.name, category: row.category ?? 'EXCAVATOR', model: row.model ?? '', rentType: row.rent_type, unitPrice: Number(row.unit_price ?? 0), unit: row.unit ?? '', effectiveFrom: '', effectiveTo: '', remark: '' }
    : { id: null, name: '', category: 'EXCAVATOR', model: '', rentType: 'MONTH', unitPrice: 0, unit: 'CNY / unit / month', effectiveFrom: '', effectiveTo: '', remark: '' });
  policyDialog.value = true;
}

async function savePolicy() {
  if (!policyForm.name || policyForm.unitPrice === null || policyForm.unitPrice === undefined) return ElMessage.warning('名称与单价必填');
  try {
    if (policyForm.id) await api.put(`/contracts/price-policies/${policyForm.id}`, policyForm);
    else await api.post('/contracts/price-policies', policyForm);
    policyDialog.value = false;
    ElMessage.success(policyForm.id
      ? '已生成新价格版本，旧价按原区间保留'
      : '价格政策已新增');
    loadPolicies();
  } catch (e: any) { ElMessage.error(e.message); }
}

onMounted(() => { loadClauses(); loadTemplates(); loadPolicies(); });
</script>

<style scoped>
.config-tabs { margin-top: var(--space-2); }
.toolbar { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-3); flex-wrap: wrap; }
.hint { color: var(--color-text-tertiary); font-size: var(--font-size-xs); line-height: var(--line-height-base); }
.muted { color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.cell-sub { color: var(--color-text-tertiary); font-size: var(--font-size-xs); margin-top: var(--dimension-2); }
.cl-name { line-height: var(--line-height-tight); }
.cl-desc { color: var(--color-text-tertiary); font-size: var(--font-size-xs); line-height: var(--line-height-tight); margin-top: var(--dimension-2); }
.w-search { max-width: var(--dimension-320); }
.w-input-sm { width: var(--dimension-220); }
</style>
