<template>
  <div class="m-page">
    <section class="todo-head">
      <div class="todo-count">
        <span>待我处理</span>
        <strong>{{ tasks.length }}</strong>
        <em>条</em>
      </div>
      <div class="todo-copy">
        <strong>{{ tasks.length ? '请及时处理现场单据' : '今天的审批已清空' }}</strong>
        <p>{{ tasks.length ? '审批结果会实时回写流程与消息中心。' : '新的客户需求、变更或退场单据到达后会出现在这里。' }}</p>
      </div>
    </section>

    <section class="m-section">
      <div class="m-section-head">
        <h2>待办列表</h2>
        <span class="m-meta">按到达时间排序</span>
      </div>
      <div class="m-list">
        <div v-for="t in tasks" :key="t.id" class="todo-card">
          <div class="todo-top">
            <StatusPill tone="warning">待审批</StatusPill>
            <span class="m-meta">{{ shortTime(t.createdAt) }}</span>
          </div>
          <h3>{{ t.title }}</h3>
          <p>{{ t.node_name || '审批节点' }} · {{ t.initiator_name || '发起人' }}</p>
          <div class="todo-meta">
            <span><MIcon name="file" :size="13" />{{ typeLabel(t) }}</span>
            <span v-if="t.bizNo"><MIcon name="orders" :size="13" />{{ t.bizNo }}</span>
          </div>
          <div class="todo-actions">
            <van-button size="small" plain type="danger" @click="openHandle(t, 'REJECT')">驳回</van-button>
            <van-button size="small" type="primary" @click="openHandle(t, 'APPROVE')">同意</van-button>
          </div>
        </div>
        <div v-if="!tasks.length" class="m-empty">
          <span class="m-empty-icon"><MIcon name="check" :size="28" /></span>
          <strong>没有待处理单据</strong>
          <span>客户提交需求或订单发生变更时，会按流程节点推送到这里。</span>
        </div>
      </div>
    </section>

    <van-popup v-model:show="showHandle" position="bottom" round>
      <div class="handle-sheet">
        <div class="handle-head">
          <div>
            <p class="m-eyebrow">{{ action === 'APPROVE' ? '同意' : '驳回' }}</p>
            <h2>{{ action === 'APPROVE' ? '确认同意该单据？' : '确认驳回该单据？' }}</h2>
          </div>
          <button class="handle-close" @click="showHandle = false"><MIcon name="close" :size="18" /></button>
        </div>
        <p class="handle-title">{{ current?.title }}</p>
        <textarea v-model="opinion" rows="3" class="handle-input" :placeholder="action === 'APPROVE' ? '审批意见，如：现场已核实，同意' : '请说明驳回原因，便于发起人补充'"></textarea>
        <div class="m-form-actions">
          <van-button plain block @click="showHandle = false">取消</van-button>
          <van-button :type="action === 'APPROVE' ? 'primary' : 'danger'" :plain="action !== 'APPROVE'" block :loading="loading" @click="confirmHandle">
            {{ action === 'APPROVE' ? '确认同意' : '确认驳回' }}
          </van-button>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { showSuccessToast, showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import StatusPill from '../components/StatusPill.vue';
import { api } from '../api';

const tasks = ref<any[]>([]);
const types = ref<any[]>([]);
const showHandle = ref(false);
const current = ref<any>(null);
const action = ref('APPROVE');
const opinion = ref('');
const loading = ref(false);

function typeLabel(t: any) {
  return t.type_name || types.value.find((x) => x.code === t.bill_type)?.name || t.bill_type || '业务单据';
}

function shortTime(v: string) {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v).slice(5, 16);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function openHandle(t: any, act: string) {
  current.value = t;
  action.value = act;
  opinion.value = act === 'APPROVE' ? '现场已核实，同意' : '';
  showHandle.value = true;
}

async function load() {
  try {
    const [t, ty] = await Promise.all([
      api.get('/tasks/mine'),
      api.get('/bill-types').catch(() => []),
    ]);
    tasks.value = t;
    types.value = ty ?? [];
  } catch (e: any) {
    showToast(e.message);
  }
}

async function confirmHandle() {
  if (!current.value) return;
  if (action.value === 'REJECT' && !opinion.value.trim()) return showToast('请填写驳回原因');
  loading.value = true;
  try {
    const r = await api.post(`/tasks/${current.value.id}/handle`, { action: action.value, opinion: opinion.value.trim() });
    showHandle.value = false;
    showSuccessToast(r.instanceState === 'COMPLETED' ? '流程已完成' : '已处理');
    load();
  } catch (e: any) {
    showToast(e.message);
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.todo-head {
  margin: var(--m-space-4) var(--m-page-padding) 0;
  padding: var(--m-space-4);
  border-radius: var(--m-radius-card);
  background: var(--m-card-gradient);
  border: var(--m-border-width) solid var(--m-border);
  box-shadow: var(--m-shadow-raised);
  display: flex;
  align-items: center;
  gap: var(--m-space-4);
}
.todo-count { flex: none; display: flex; align-items: baseline; gap: var(--m-space-1); padding-right: var(--m-space-4); border-right: var(--m-border-width) solid var(--m-border-subtle); }
.todo-count span { font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.todo-count strong { font-size: calc(var(--m-font-hero) + var(--m-font-2xs)); line-height: 1; font-weight: var(--m-weight-bold); color: var(--m-accent-text); font-variant-numeric: tabular-nums; }
.todo-count em { font-style: normal; font-size: var(--m-font-2xs); color: var(--m-text-tertiary); }
.todo-copy { min-width: 0; }
.todo-copy strong { font-size: var(--m-font-sm); color: var(--m-text-primary); font-weight: var(--m-weight-semibold); }
.todo-copy p { margin: var(--m-space-1) 0 0; font-size: var(--m-font-2xs); line-height: var(--m-line); color: var(--m-text-tertiary); }
.todo-card { padding: var(--m-space-4); border-radius: var(--m-radius-metric); border: var(--m-border-width) solid var(--m-border); background: var(--m-card-gradient); box-shadow: var(--m-shadow-card); }
.todo-top { display: flex; align-items: center; justify-content: space-between; gap: var(--m-space-2); }
.todo-card h3 { margin: var(--m-space-3) 0 var(--m-space-1); font-size: var(--m-font-md); line-height: var(--m-line); font-weight: var(--m-weight-semibold); color: var(--m-text-primary); }
.todo-card p { margin: 0; font-size: var(--m-font-xs); color: var(--m-text-tertiary); }
.todo-meta { display: flex; flex-wrap: wrap; gap: var(--m-space-2); margin-top: var(--m-space-3); }
.todo-meta span { display: inline-flex; align-items: center; gap: var(--m-space-1); height: var(--m-space-6); padding: 0 var(--m-space-2); border-radius: var(--m-radius-pill); background: var(--m-surface-inset); color: var(--m-text-tertiary); font-size: var(--m-font-2xs); }
.todo-actions { display: flex; justify-content: flex-end; gap: var(--m-space-2); margin-top: var(--m-space-3); padding-top: var(--m-space-3); border-top: var(--m-border-width) solid var(--m-border-subtle); }
.handle-sheet { padding: var(--m-space-5) var(--m-space-4) calc(var(--m-space-5) + var(--m-safe-bottom)); }
.handle-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--m-space-3); }
.handle-head h2 { margin: var(--m-space-1) 0 0; font-size: var(--m-font-lg); color: var(--m-text-primary); }
.handle-close { width: var(--m-space-8); height: var(--m-space-8); border: var(--m-border-width) solid var(--m-border); border-radius: var(--m-radius-sm); background: var(--m-surface-muted); display: grid; place-items: center; color: var(--m-text-tertiary); }
.handle-title { margin: var(--m-space-4) 0 var(--m-space-2); font-size: var(--m-font-sm); color: var(--m-text-secondary); line-height: var(--m-line); }
.handle-input { width: 100%; border: var(--m-border-width) solid var(--m-border-subtle); background: var(--m-field-bg); color: var(--m-text-primary); border-radius: var(--m-radius-sm); padding: var(--m-space-3); font-family: inherit; font-size: var(--m-font-sm); line-height: var(--m-line); resize: none; outline: none; box-shadow: var(--m-shadow-inset); }
</style>
