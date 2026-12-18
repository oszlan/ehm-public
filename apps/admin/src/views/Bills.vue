<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>单据与待办</h2>
        <div class="sub">所有单据共用九态；能不能发起、走几个节点、谁来会签，全部由类型字典 + 流程模板决定</div>
      </div>
      <el-button v-if="store.can('billtype:manage')" type="primary" plain @click="typeVisible = true">
        <el-icon><Plus /></el-icon>新增单据类型
      </el-button>
    </div>

    <div class="card">
      <el-tabs v-model="tab">
        <el-tab-pane :label="`我的待办（${tasks.length}）`" name="todo">
          <div v-loading="loading" class="entity-list" v-if="tasks.length">
            <div v-for="row in tasks" :key="row.id" class="entity-row task-row">
              <div class="er-main">
                <div class="er-title">{{ row.title }}</div>
                <div class="er-sub">{{ typeLabel(row.bill_type) }} · 发起人 {{ row.initiator_name }}</div>
              </div>
              <div class="er-meta">
                <div><span>当前节点</span>{{ row.node_name }}</div>
                <div><span>提交时间</span>{{ row.instance_created || '—' }}</div>
              </div>
              <div class="er-figure">
                <span>流程状态</span>
                <b class="node-text">待我处理</b>
              </div>
              <div class="er-action task-actions">
                <el-button size="small" type="primary" @click="openHandle(row)">审批</el-button>
                <el-button size="small" text @click="viewInstance(row.instance_id)">轨迹</el-button>
              </div>
            </div>
          </div>
          <el-empty v-if="!tasks.length" description="暂无待办" :image-size="80" />
        </el-tab-pane>

        <el-tab-pane label="全部单据" name="instances">
          <div class="entity-list" v-if="instances.length">
            <div v-for="row in instances" :key="row.id" class="entity-row bill-row" @click="viewInstance(row.id)">
              <div class="er-main">
                <div class="er-title">
                  <span class="mono">{{ row.biz_no }}</span>
                  <el-tag size="small" :type="BILL_STATE[row.state]?.type as any" effect="plain">{{ BILL_STATE[row.state]?.label ?? row.state }}</el-tag>
                </div>
                <div class="er-sub">{{ row.title }}</div>
              </div>
              <div class="er-meta">
                <div><span>类型</span>{{ typeLabel(row.bill_type) }}</div>
                <div><span>发起人</span>{{ row.initiator_name }}</div>
              </div>
              <div class="er-meta">
                <div><span>{{ '待处理' }}</span>{{ row.pending_tasks ?? 0 }}{{ ' 项' }}</div>
                <div><span>{{ '创建' }}</span>{{ (row.created_at || '—').slice(0, 10) }}</div>
              </div>
              <div class="er-action">轨迹 →</div>
            </div>
          </div>
          <el-empty v-else description="暂无单据" :image-size="80" />
        </el-tab-pane>

        <el-tab-pane label="单据类型字典" name="types">
          <el-alert type="info" :closable="false" show-icon style="margin-bottom: var(--dimension-10)"
            title="新增业务类型不需要发版：配置类型、允许的发起身份、表单字段与流程模板即可生效。" />
          <div class="entity-list">
            <div v-for="row in types" :key="row.code" class="entity-row type-row">
              <div class="er-main">
                <div class="er-title">{{ row.name }}</div>
                <div class="er-sub mono">{{ row.code }}</div>
              </div>
              <div class="er-meta">
                <div><span>业务模块</span>{{ moduleLabel(row.module) }}</div>
                <div class="initiators">
                  <span>允许发起</span>
                  <el-tag v-for="r in String(row.initiators).split(',')" :key="r" size="small" effect="plain">{{ r === 'STAFF' ? '内部员工' : '客户' }}</el-tag>
                </div>
              </div>
              <div class="er-meta">
                <div><span>审批</span>{{ row.need_flow ? '需审批' : '直接生效' }}</div>
                <div><span>流程模板</span>
                  <el-link type="primary" @click="$router.push('/designer')">{{ templates.find(t => t.bill_type === row.code) ? '已配置' : '未配置' }}</el-link>
                </div>
              </div>
              <div class="er-figure">
                <span>状态</span>
                <b class="node-text">{{ row.need_flow ? '流程管控' : '免审' }}</b>
              </div>
              <div class="er-action">字典 →</div>
            </div>
            <el-empty v-if="!types.length" description="暂无单据类型" :image-size="80" />
          </div>
        </el-tab-pane>
      </el-tabs>
    </div>

    <el-dialog v-model="handleVisible" title="审批" width="var(--dimension-560)">
      <div v-if="currentTask">
        <div style="font-size: var(--dimension-15); color: var(--color-text-primary); margin-bottom: var(--dimension-6)">{{ currentTask.title }}</div>
        <div class="muted" style="margin-bottom: var(--dimension-14)">
          节点：{{ currentTask.node_name }} · 发起人：{{ currentTask.initiator_name }} · 类型：{{ typeLabel(currentTask.bill_type) }}
        </div>
        <div v-if="currentTask.form_fields?.length" class="form-brief">
          <div v-for="f in currentTask.form_fields" :key="f.label" class="brief-row">
            <span>{{ (f?.label ?? '') }}</span>
            <b>{{ f.value }}</b>
          </div>
        </div>
        <el-input v-model="opinion" type="textarea" :rows="3" placeholder="审批意见" />
      </div>
      <template #footer>
        <el-button @click="handleVisible = false">取消</el-button>
        <el-button type="danger" plain @click="handle('REJECT')">驳回</el-button>
        <el-button type="primary" @click="handle('APPROVE')">同意</el-button>
      </template>
    </el-dialog>

    <el-drawer v-model="traceVisible" title="流程轨迹" size="var(--dimension-560)">
      <div v-if="trace">
        <el-steps direction="vertical" :active="traceActive" finish-status="success" style="margin-bottom: var(--dimension-16)">
          <el-step v-for="n in trace.instance.graph?.nodes ?? []" :key="n.id" :title="n.name"
            :description="n.multiMode === 'AND' && n.type === 'approve' ? '会签（全部通过才流转）' : n.type === 'approve' ? '审批节点' : ''" />
        </el-steps>
        <el-table :data="trace.tasks" size="small">
          <el-table-column prop="node_name" label="节点" width="130" />
          <el-table-column prop="assignee_name" label="处理人" width="100" />
          <el-table-column label="动作" width="90">
            <template #default="{ row }">{{ { APPROVE: '同意', REJECT: '驳回' }[row.action as string] ?? '待处理' }}</template>
          </el-table-column>
          <el-table-column prop="opinion" label="意见" min-width="140" show-overflow-tooltip />
          <el-table-column prop="finished_at" label="完成时间" width="160" />
        </el-table>
      </div>
    </el-drawer>

    <el-dialog v-model="typeVisible" title="新增单据类型" width="var(--dimension-540)">
      <el-form :model="typeForm" :label-width="'var(--dimension-100)'">
        <el-form-item label="类型编码" required><el-input v-model="typeForm.code" placeholder="如 DEPOSIT_REFUND" /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="typeForm.name" /></el-form-item>
        <el-form-item label="业务模块"><el-input v-model="typeForm.module" placeholder="如 财务" /></el-form-item>
        <el-form-item label="允许发起">
          <el-checkbox-group v-model="typeForm.initiators">
            <el-checkbox label="STAFF">内部员工</el-checkbox>
            <el-checkbox label="CUSTOMER">客户</el-checkbox>
          </el-checkbox-group>
        </el-form-item>
        <el-form-item label="需要审批"><el-switch v-model="typeForm.needFlow" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="typeVisible = false">取消</el-button>
        <el-button type="primary" @click="submitType">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, BILL_STATE, store } from '../api';

const tab = ref('todo');
const tasks = ref<any[]>([]);
const instances = ref<any[]>([]);
const types = ref<any[]>([]);
const templates = ref<any[]>([]);
const loading = ref(false);
const handleVisible = ref(false);
const currentTask = ref<any>(null);
const opinion = ref('');
const traceVisible = ref(false);
const trace = ref<any>(null);
const typeVisible = ref(false);
const typeForm = reactive<any>({ initiators: ['STAFF'], needFlow: true, module: '' });

/** 单据类型码 → 类型中文名（与类型字典对齐），避免待办/审批弹窗暴露英文编码 */
function typeLabel(code: string) {
  if (!code) return '—';
  return types.value.find((t) => t.code === code)?.name ?? code;
}

/** 业务模块：历史数据存的是 CRM/ORDER 等码值，统一转中文展示 */
const DOMAIN_ZH: Record<string, string> = {
  CRM: '客户', ORDER: '订单', SETTLEMENT: '结算', FINANCE: '财务', SERVICE: '服务',
};
function moduleLabel(v?: string) {
  if (!v) return '通用';
  return DOMAIN_ZH[v] ?? v;
}

const traceActive = computed(() => {
  if (!trace.value) return 0;
  const nodes = trace.value.instance.graph?.nodes ?? [];
  const idx = nodes.findIndex((n: any) => n.id === trace.value.instance.current_node);
  return trace.value.instance.state === 'COMPLETED' ? nodes.length : Math.max(0, idx);
});

async function load() {
  loading.value = true;
  try {
    if (store.can('flow:audit')) tasks.value = await api.get('/tasks/mine');
    const inst = await api.get('/instances?pageSize=50');
    instances.value = inst.list;
    types.value = await api.get('/bill-types');
    templates.value = await api.get('/templates');
  } finally {
    loading.value = false;
  }
}

function openHandle(task: any) {
  currentTask.value = task;
  opinion.value = '';
  handleVisible.value = true;
}

async function handle(action: string) {
  try {
    const r = await api.post(`/tasks/${currentTask.value.id}/handle`, { action, opinion: opinion.value });
    if (r.waiting) ElMessage.warning(`已同意，等待会签：${r.waiting.join('、')}`);
    else if (r.instanceState === 'COMPLETED') ElMessage.success('流程已完成');
    else ElMessage.success(`已流转到「${r.nextNode ?? '下一节点'}」`);
    handleVisible.value = false;
    load();
    window.dispatchEvent(new Event('todo:refresh'));
  } catch (e: any) {
    ElMessage.error(e?.message || '审批操作失败');
  }
}

async function viewInstance(id: string) {
  trace.value = await api.get(`/instances/${id}`);
  traceVisible.value = true;
}

async function submitType() {
  if (!typeForm.code || !typeForm.name) return ElMessage.warning('编码与名称必填');
  await api.post('/bill-types', {
    code: typeForm.code, name: typeForm.name, module: typeForm.module || '其他',
    initiators: typeForm.initiators.join(','), needFlow: typeForm.needFlow,
  });
  ElMessage.success('类型已新增，可在流程设计器中配置流程');
  typeVisible.value = false;
  load();
}

onMounted(load);
</script>

<style scoped>
.entity-row .er-sub { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.task-row { grid-template-columns: minmax(var(--dimension-180), 1.6fr) minmax(var(--dimension-150), 1fr) var(--dimension-92) var(--dimension-122); }
.bill-row { grid-template-columns: minmax(var(--dimension-230), 1.7fr) minmax(var(--dimension-105), .8fr) var(--dimension-110) var(--dimension-44); }
.task-actions { display: flex; justify-content: flex-end; gap: var(--space-1); }
.task-actions :deep(.el-button + .el-button) { margin-left: 0; }
.type-row { grid-template-columns: minmax(var(--dimension-150), 1.4fr) minmax(var(--dimension-130), 1fr) minmax(var(--dimension-140), 1fr) var(--dimension-80) var(--dimension-44); }
.initiators { display: flex; align-items: center; gap: var(--dimension-4); }
.initiators span { margin-right: var(--dimension-2); }
.form-brief {
  margin-bottom: var(--dimension-14);
  padding: var(--dimension-10) var(--dimension-12);
  border-radius: var(--radius-md);
  background: var(--color-surface-muted);
  border: var(--border-width) solid var(--color-border);
  display: grid;
  gap: var(--dimension-6);
}
.brief-row { display: flex; gap: var(--dimension-12); font-size: var(--font-size-xs); line-height: 1.5; }
.brief-row span { flex: none; width: var(--dimension-88); color: var(--color-text-secondary); }
.brief-row b { font-weight: var(--weight-medium); color: var(--color-text-primary); }
</style>



