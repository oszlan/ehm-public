<template>
  <div class="audit-panel">
    <div class="filter-bar">
      <el-input v-model="filters.keyword" placeholder="操作人" clearable class="w180" @keyup.enter="reload">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-select v-model="filters.module" placeholder="模块" clearable class="w190">
        <el-option v-for="m in modules" :key="m.value" :label="m.label" :value="m.value" />
      </el-select>
      <el-date-picker
        v-model="range"
        type="daterange"
        value-format="YYYY-MM-DD"
        start-placeholder="开始日期"
        end-placeholder="结束日期"
        class="w260"
      />
      <el-button type="primary" @click="reload">查询</el-button>
      <el-button @click="reset">重置</el-button>
    </div>

    <div class="table-wrap">
      <el-table :data="rows" v-loading="loading" stripe>
        <el-table-column label="时间" width="160">
          <template #default="{ row }"><span class="mono time">{{ formatDateTime(row.created_at ?? row.createdAt, { seconds: true }) }}</span></template>
        </el-table-column>
        <el-table-column label="操作人" width="140">
          <template #default="{ row }">{{ row.operator_name ?? row.operatorName ?? '—' }}</template>
        </el-table-column>
        <el-table-column label="模块" width="140">
          <template #default="{ row }"><span class="module">{{ moduleText(row.module) }}</span></template>
        </el-table-column>
        <el-table-column label="动作" width="150">
          <template #default="{ row }"><span class="action">{{ actionText(row.action) }}</span></template>
        </el-table-column>
        <el-table-column label="对象" min-width="210">
          <template #default="{ row }">
            <span class="target mono">{{ row.target_type ?? row.targetType }}</span>
            <span class="sub mono">#{{ row.target_id ?? row.targetId ?? '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="变更" min-width="120">
          <template #default="{ row }">
            <el-button link type="primary" size="small" @click="open(row)">查看前后值</el-button>
          </template>
        </el-table-column>
        <el-table-column prop="trace_id" label="Trace ID" min-width="180" show-overflow-tooltip>
          <template #default="{ row }"><span class="mono sub">{{ row.trace_id ?? row.traceId ?? '—' }}</span></template>
        </el-table-column>
      </el-table>
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[50, 100, 200]"
        layout="total, sizes, prev, pager, next"
        @current-change="load"
        @size-change="load"
      />
    </div>

    <el-drawer v-model="drawer" title="审计明细" size="var(--dimension-600)">
      <template v-if="current">
        <dl class="detail-list">
          <dt>操作时间</dt><dd>{{ formatDateTime(current.created_at ?? current.createdAt, { seconds: true }) }}</dd>
          <dt>操作人</dt><dd>{{ current.operator_name ?? current.operatorName ?? '—' }}</dd>
          <dt>模块 / 动作</dt><dd>{{ moduleText(current.module) }} / {{ actionText(current.action) }}</dd>
          <dt>对象</dt><dd class="mono">{{ current.target_type ?? current.targetType }} #{{ current.target_id ?? current.targetId }}</dd>
          <dt>Trace ID</dt><dd class="mono">{{ current.trace_id ?? current.traceId ?? '—' }}</dd>
        </dl>
        <div class="json-block">
          <h4>变更前</h4>
          <pre>{{ pretty(current.before_json ?? current.beforeJson ?? current.before) }}</pre>
        </div>
        <div class="json-block">
          <h4>变更后</h4>
          <pre>{{ pretty(current.after_json ?? current.afterJson ?? current.after) }}</pre>
        </div>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api } from '../../api';
import { formatDateTime } from '../../utils/datetime';

const rows = ref<any[]>([]);
const loading = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(50);
const range = ref<string[]>([]);
const drawer = ref(false);
const current = ref<any>(null);
const filters = reactive({ keyword: '', module: '' });

const modules = [
  { value: 'system.org', label: '组织管理' },
  { value: 'system.user', label: '人员账号' },
  { value: 'system.account', label: '客户账号' },
  { value: 'system.role', label: '角色权限' },
  { value: 'system.dict', label: '字典配置' },
  { value: 'system.config', label: '系统配置' },
  { value: 'system.number', label: '编码规则' },
  { value: 'crm', label: '客户管理' },
  { value: 'contract', label: '合同管理' },
  { value: 'contract.amend', label: '合同变更' },
  { value: 'contract.upstream', label: '上游合同' },
  { value: 'order', label: '租赁订单' },
  { value: 'settlement', label: '结算管理' },
  { value: 'finance.receipt', label: '收款管理' },
  { value: 'finance.writeoff', label: '收款核销' },
  { value: 'finance.deposit', label: '押金管理' },
  { value: 'finance.invoice', label: '发票管理' },
  { value: 'equipment', label: '设备台账' },
  { value: 'engine', label: '流程中心' },
  { value: 'execution', label: '执行过程' },
  { value: 'execution.worklog', label: '工时管理' },
  { value: 'execution.service', label: '服务工单' },
  { value: 'report', label: '经营报表' },
  { value: 'base', label: '基础资料' },
];

/** 模块码 → 中文：精确优先，未命中时按最长前缀（如 finance.receipt → 财务·收款） */
const MODULE_LABELS: Record<string, string> = {
  'system.org': '组织管理', 'system.user': '人员账号', 'system.account': '客户账号', 'system.role': '角色权限',
  'system.dict': '字典配置', 'system.config': '系统配置', 'system.number': '编码规则',
  'crm.lead': '线索管理', 'crm.customer': '客户管理', 'crm.assign': '客户分配', crm: '客户管理',
  contract: '合同管理', 'contract.amend': '合同变更', 'contract.upstream': '上游合同',
  order: '租赁订单', 'order.change': '订单变更',
  settlement: '结算管理', finance: '财务', 'finance.sync': '财务同步', 'finance.receipt': '收款管理',
  'finance.writeoff': '收款核销', 'finance.deposit': '押金管理', 'finance.invoice': '发票管理',
  equipment: '设备台账',
  'engine.type': '单据类型', 'engine.flow': '流程配置', 'engine.form': '表单设计', 'engine.bill': '审批单据', 'engine.task': '流程待办', engine: '流程中心',
  execution: '执行过程', 'execution.worklog': '工时管理', 'execution.service': '服务工单',
  report: '经营报表', 'base.supplier': '供应商', base: '基础资料',
  http: '接口留痕',
};

function moduleText(v: string) {
  if (!v) return '—';
  if (MODULE_LABELS[v]) return MODULE_LABELS[v];
  const prefixes = Object.keys(MODULE_LABELS).filter((k) => v.startsWith(`${k}.`));
  if (prefixes.length) {
    prefixes.sort((a, b) => b.length - a.length);
    return MODULE_LABELS[prefixes[0]];
  }
  return v;
}
const ACTIONS: Record<string, string> = {
  CREATE: '新增', CREATE_DIRECT: '直接建档', UPDATE: '修改', DELETE: '删除', STATUS: '状态变更', UNLOCK: '解除锁定',
  RESET_PASSWORD: '重置口令', GRANT_PERMISSION: '分配权限', GRANT_FIELD: '分配字段权限',
  ADD_MEMBER: '加入成员', REMOVE_MEMBER: '移出成员', COPY: '复制角色',
  APPROVE: '审批通过', REJECT: '驳回', WRITE_OFF: '核销', WRITEOFF: '核销',
  ADJUST: '金额调整', CONFIRM: '确认', SUBMIT: '提交', CANCEL: '取消', TERMINATE: '终止',
  SIGN: '签署', ISSUE: '开票', RED: '红冲', REFUND: '押金退款', OFFSET: '押金抵扣',
  ACCEPT: '受理', FINISH: '完工', DISPUTE: '发起异议', RESOLVE: '异议处理',
  ASSIGN: '分配', BATCH_ASSIGN: '批量分配', IMPORT: '导入', ENQUEUE: '入队同步',
  WITHDRAW: '撤回', TRANSFER: '转办', CREATE_TYPE: '新增类型', UPDATE_TYPE: '修改类型',
  DELETE_TYPE: '删除类型', DELETE_ITEM: '删除字典项',
  POST: '新增/提交', PUT: '修改', PATCH: '修改', GET: '查询',
};
function actionText(v: string) {
  if (!v) return '—';
  return ACTIONS[v] ?? v;
}
function pretty(v: any) {
  if (v === null || v === undefined) return '—';
  try {
    const obj = typeof v === 'string' ? JSON.parse(v) : v;
    return JSON.stringify(obj, null, 2);
  } catch {
    return String(v);
  }
}

async function load() {
  loading.value = true;
  try {
    const r = await api.get(
      `/system/audit-logs?page=${page.value}&pageSize=${pageSize.value}&keyword=${encodeURIComponent(filters.keyword)}` +
        `&module=${filters.module}&startDate=${range.value?.[0] ?? ''}&endDate=${range.value?.[1] ?? ''}`,
    );
    rows.value = r.list ?? [];
    total.value = r.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}
function reload() {
  page.value = 1;
  load();
}
function reset() {
  filters.keyword = '';
  filters.module = '';
  range.value = [];
  reload();
}
function open(row: any) {
  current.value = row;
  drawer.value = true;
}

onMounted(load);
</script>

<style scoped>
.filter-bar {
  display: flex; gap: var(--space-2); flex-wrap: wrap; align-items: center;
  padding: var(--space-3); background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); margin-bottom: var(--space-3);
}
.w180 { width: var(--dimension-180); }
.w190 { width: var(--dimension-190); }
.w260 { width: var(--dimension-260); }
.table-wrap { background: var(--color-surface); border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-4); }
.time { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.module { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.action { font-size: var(--font-size-xs); color: var(--color-text-primary); font-weight: 500; }
.target { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.sub { font-size: var(--dimension-10); color: var(--color-text-tertiary); margin-left: var(--space-2); }
.detail-list { display: grid; grid-template-columns: var(--dimension-100) 1fr; gap: var(--space-3); font-size: var(--font-size-sm); margin: 0 0 var(--space-4); }
.detail-list dt { color: var(--color-text-tertiary); }
.detail-list dd { margin: 0; color: var(--color-text-primary); word-break: break-all; }
.json-block { margin-bottom: var(--space-4); }
.json-block h4 { margin: 0 0 var(--space-2); font-size: var(--font-size-sm); color: var(--color-text-primary); }
.json-block pre {
  margin: 0; padding: var(--space-3); background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md);
  font-family: var(--font-mono); font-size: var(--font-size-xs); color: var(--color-text-secondary);
  max-height: var(--dimension-320); overflow: auto; white-space: pre-wrap; word-break: break-all;
}
</style>


