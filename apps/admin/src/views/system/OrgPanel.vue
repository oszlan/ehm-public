<template>
  <div class="org-layout">
    <section class="panel tree-panel">
      <div class="panel-head">
        <div>
          <h3>组织架构</h3>
          <p>最多 5 层，项目部可独立核算</p>
        </div>
        <el-button type="primary" size="small" :disabled="!can('system:org:create')" @click="openCreate()">
          <el-icon><Plus /></el-icon>新增
        </el-button>
      </div>
      <el-input v-model="filter" placeholder="搜索组织名称 / 编码" clearable class="search">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <div class="tree-wrap" v-loading="loading">
        <el-tree
          ref="treeRef"
          :data="tree"
          node-key="id"
          :props="{ label: 'name', children: 'children' }"
          :filter-node-method="filterNode"
          :expand-on-click-node="false"
          highlight-current
          default-expand-all
          @node-click="select"
        >
          <template #default="{ data }">
            <div class="org-node">
              <span class="org-name" :title="data.name">{{ data.name }}</span>
              <span class="org-count">{{ data.memberCount || 0 }}人</span>
              <span v-if="data.isAccountingUnit" class="badge">核算</span>
              <span v-if="data.status === 'DISABLED'" class="badge off">停用</span>
            </div>
          </template>
        </el-tree>
        <el-empty v-if="!loading && !tree.length" description="暂无组织，请先新增根组织" :image-size="70" />
      </div>
    </section>

    <section class="panel detail-panel" v-loading="detailLoading">
      <template v-if="detail">
        <div class="detail-head">
          <div>
            <div class="title-row">
              <h2>{{ detail.name }}</h2>
              <el-tag :type="detail.status === 'ENABLED' ? 'success' : 'info'" effect="plain" size="small">
                {{ detail.status === 'ENABLED' ? '启用' : '停用' }}
              </el-tag>
              <el-tag v-if="detail.isAccountingUnit" effect="plain" size="small">独立核算</el-tag>
            </div>
            <div class="code">{{ detail.code }} · {{ typeText(detail.type) }} · 第 {{ detail.level }} 层</div>
          </div>
          <div class="actions">
            <el-button size="small" :disabled="!can('system:org:create')" @click="openCreate(detail)">
              新增下级
            </el-button>
            <el-button size="small" :disabled="!can('system:org:update')" @click="openEdit">编辑</el-button>
            <el-button size="small" type="danger" plain :disabled="!can('system:org:delete')" @click="remove">删除</el-button>
          </div>
        </div>

        <div class="stat-grid">
          <div class="stat"><span>人员</span><strong>{{ detail.stats.members }}</strong></div>
          <div class="stat"><span>客户</span><strong>{{ detail.stats.customers }}</strong></div>
          <div class="stat"><span>设备</span><strong>{{ detail.stats.equipments }}</strong></div>
          <div class="stat"><span>订单</span><strong>{{ detail.stats.orders }}</strong></div>
        </div>

        <div class="info-card">
          <h4>基本信息</h4>
          <dl class="info-grid">
            <dt>负责人</dt><dd>{{ detail.leaderName || '未设置' }}</dd>
            <dt>组织编码</dt><dd class="mono">{{ detail.code }}</dd>
            <dt>组织类型</dt><dd>{{ typeText(detail.type) }}</dd>
            <dt>层级</dt><dd>第 {{ detail.level }} 层</dd>
            <dt>排序</dt><dd>{{ detail.sort }}</dd>
            <dt>状态</dt><dd>{{ detail.status === 'ENABLED' ? '启用' : '停用' }}</dd>
            <dt>组织路径</dt><dd class="mono path">{{ detail.path }}</dd>
            <dt>备注</dt><dd>{{ detail.remark || '—' }}</dd>
          </dl>
        </div>

        <div class="info-card">
          <h4>下级组织 <span class="count">{{ detail.children?.length || 0 }}</span></h4>
          <div v-if="detail.children?.length" class="child-list">
            <button v-for="c in detail.children" :key="c.id" class="child" @click="select(c)">
              <span>{{ c.name }}</span>
              <small>{{ c.memberCount }} 人 · {{ typeText(c.type) }}</small>
            </button>
          </div>
          <el-empty v-else description="暂无下级组织" :image-size="56" />
        </div>
      </template>
      <el-empty v-else description="选择左侧组织查看详情" :image-size="90" />
    </section>

    <el-dialog v-model="dialog" :title="editing ? '编辑组织' : '新增组织'" width="var(--dimension-560)" destroy-on-close>
      <el-form :model="form" label-width="var(--dimension-96)" label-position="right">
        <el-form-item label="上级组织">
          <el-tree-select
            v-model="form.parentId"
            :data="tree"
            :props="{ label: 'name', value: 'id', children: 'children' }"
            check-strictly
            clearable
            placeholder="不选则为根组织"
            :disabled="editing"
            style="width: 100%"
          />
        </el-form-item>
        <el-form-item label="组织编码" required>
          <el-input v-model="form.code" :disabled="editing" maxlength="64" placeholder="如 YN-JS-01" />
        </el-form-item>
        <el-form-item label="组织名称" required>
          <el-input v-model="form.name" maxlength="128" placeholder="如 示例矿业集团有限公司" />
        </el-form-item>
        <el-form-item label="组织类型">
          <el-radio-group v-model="form.type">
            <el-radio-button value="GROUP">集团</el-radio-button>
            <el-radio-button value="COMPANY">公司</el-radio-button>
            <el-radio-button value="PROJECT">项目部</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="负责人">
          <el-select v-model="form.leaderUserId" filterable clearable placeholder="选择负责人" style="width: 100%">
            <el-option v-for="u in users" :key="u.id" :label="`${u.name}（${u.username}）`" :value="u.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="独立核算">
          <el-switch v-model="form.isAccountingUnit" />
          <span class="form-hint">开启后该组织可独立出具经营与结算口径</span>
        </el-form-item>
        <el-form-item label="排序">
          <el-input-number v-model="form.sort" :min="0" :max="9999" />
        </el-form-item>
        <el-form-item v-if="editing" label="状态">
          <el-radio-group v-model="form.status">
            <el-radio-button value="ENABLED">启用</el-radio-button>
            <el-radio-button value="DISABLED">停用</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, store } from '../../api';

interface OrgNode {
  id: string;
  parentId: string;
  code: string;
  name: string;
  type: string;
  level: number;
  path: string;
  leaderUserId: string | null;
  leaderName: string | null;
  isAccountingUnit: boolean;
  status: string;
  sort?: number;
  remark?: string;
  memberCount: number;
  children: OrgNode[];
}

const tree = ref<OrgNode[]>([]);
const users = ref<any[]>([]);
const filter = ref('');
const loading = ref(false);
const detailLoading = ref(false);
const detail = ref<any>(null);
const dialog = ref(false);
const editing = ref(false);
const saving = ref(false);
const treeRef = ref();

const form = reactive({
  id: '',
  parentId: '',
  code: '',
  name: '',
  type: 'COMPANY',
  leaderUserId: '',
  isAccountingUnit: false,
  sort: 0,
  status: 'ENABLED',
  remark: '',
});

function can(code: string) {
  return store.can(code);
}
function typeText(t: string) {
  return ({ GROUP: '集团', COMPANY: '公司', PROJECT: '项目部' } as Record<string, string>)[t] ?? t;
}

async function loadTree() {
  loading.value = true;
  try {
    tree.value = await api.get('/system/orgs');
  } finally {
    loading.value = false;
  }
}

async function loadDetail(id: string) {
  detailLoading.value = true;
  try {
    detail.value = await api.get(`/system/orgs/${id}`);
  } finally {
    detailLoading.value = false;
  }
}

function select(node: OrgNode) {
  loadDetail(node.id);
}

function filterNode(value: string, data: OrgNode) {
  if (!value) return true;
  return data.name.includes(value) || data.code.includes(value);
}
watch(filter, (v) => treeRef.value?.filter(v));

function resetForm() {
  Object.assign(form, {
    id: '', parentId: '', code: '', name: '', type: 'COMPANY', leaderUserId: '',
    isAccountingUnit: false, sort: 0, status: 'ENABLED', remark: '',
  });
}

function openCreate(parent?: any) {
  editing.value = false;
  resetForm();
  form.parentId = parent?.id ?? '';
  dialog.value = true;
}

function openEdit() {
  editing.value = true;
  Object.assign(form, {
    id: detail.value.id,
    parentId: detail.value.parentId === '0' ? '' : detail.value.parentId,
    code: detail.value.code,
    name: detail.value.name,
    type: detail.value.type,
    leaderUserId: detail.value.leaderUserId ?? '',
    isAccountingUnit: !!detail.value.isAccountingUnit,
    sort: detail.value.sort ?? 0,
    status: detail.value.status,
    remark: detail.value.remark ?? '',
  });
  dialog.value = true;
}

async function save() {
  if (!form.code || !form.name) {
    ElMessage.warning('请填写组织编码和名称');
    return;
  }
  saving.value = true;
  try {
    const payload = { ...form, parentId: form.parentId || undefined };
    if (editing.value) await api.put(`/system/orgs/${form.id}`, payload);
    else await api.post('/system/orgs', payload);
    ElMessage.success(editing.value ? '组织已更新' : '组织已创建');
    dialog.value = false;
    await loadTree();
    if (form.id) await loadDetail(form.id);
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function remove() {
  try {
    await ElMessageBox.confirm(`确认删除组织「${detail.value.name}」？仅当无下级、人员、客户、设备与订单时可删除。`, '删除组织', { type: 'warning' });
    await api.del(`/system/orgs/${detail.value.id}`);
    ElMessage.success('组织已删除');
    detail.value = null;
    await loadTree();
  } catch (e: any) {
    if (e !== 'cancel') ElMessage.error(e?.message ?? '删除失败');
  }
}

onMounted(async () => {
  await loadTree();
  const first = tree.value?.[0];
  if (first) await loadDetail(first.id);
  try {
    const r = await api.get('/system/users?pageSize=200&status=ENABLED');
    users.value = r.list ?? [];
  } catch { /* 无人员查看权限时仅影响负责人选择 */ }
});
</script>

<style scoped>
.org-layout { display: grid; grid-template-columns: var(--dimension-340) minmax(0, 1fr); gap: var(--space-4); align-items: start; }
.panel {
  background: var(--color-surface);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-4);
  min-width: 0;
}
.tree-panel { position: sticky; top: var(--space-4); }
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: var(--space-3); }
.panel-head h3 { margin: 0; font-size: var(--font-size-lg); font-weight: 500; color: var(--color-text-primary); }
.panel-head p { margin: var(--dimension-2) 0 0; font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.search { margin-bottom: var(--space-3); }
.tree-wrap { max-height: calc(100vh - var(--dimension-320)); overflow: auto; }
.org-node { display: flex; align-items: center; gap: var(--space-2); width: 100%; min-width: 0; padding-right: var(--space-2); }
.org-name { font-size: var(--font-size-sm); color: var(--color-text-primary); min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.org-count, .badge { flex: none; white-space: nowrap; }
.org-count { font-size: var(--dimension-10); color: var(--color-text-tertiary); background: var(--color-surface-muted); border-radius: var(--radius-pill); padding: var(--dimension-1) var(--dimension-6); }
.badge { font-size: var(--dimension-10); color: var(--color-accent-strong); border: var(--dimension-1) solid var(--color-accent); border-radius: var(--radius-xs); padding: 0 var(--dimension-4); }
.badge.off { color: var(--color-text-tertiary); border-color: var(--color-border-strong); }

.detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); flex-wrap: wrap; row-gap: var(--space-3); }
.detail-head > div:first-child { min-width: 0; flex: 1 1 240px; }
.title-row { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; row-gap: var(--space-2); }
.title-row h2 { margin: 0; font-size: var(--font-size-xl); color: var(--color-text-primary); min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.title-row :deep(.el-tag) { flex: none; }
.code { margin-top: var(--space-2); font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.actions { display: flex; gap: var(--space-2); flex-shrink: 0; flex-wrap: wrap; margin-left: auto; }

.stat-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(var(--dimension-80), 1fr)); gap: var(--space-3); margin: var(--space-4) 0; }
.stat {
  background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-md);
  padding: var(--space-3) var(--space-4);
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.stat span { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.stat strong { font-size: var(--font-size-xl); color: var(--color-text-primary); font-variant-numeric: tabular-nums; }

.info-card { border-top: var(--dimension-1) solid var(--color-border); padding-top: var(--space-4); margin-top: var(--space-4); }
.info-card h4 { margin: 0 0 var(--space-3); font-size: var(--font-size-sm); color: var(--color-text-primary); display: flex; align-items: center; gap: var(--space-2); }
.count { font-size: var(--dimension-10); color: var(--color-text-tertiary); background: var(--color-surface-muted); padding: var(--dimension-1) var(--dimension-6); border-radius: var(--radius-pill); font-weight: 400; }
.info-grid { display: grid; grid-template-columns: var(--dimension-132) 1fr var(--dimension-132) 1fr; gap: var(--space-3); margin: 0; font-size: var(--font-size-sm); }
.info-grid dt { color: var(--color-text-tertiary); }
.info-grid dd { margin: 0; color: var(--color-text-primary); word-break: break-all; }
.info-grid .path { font-size: var(--font-size-xs); color: var(--color-text-secondary); }

.child-list { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); }
.child {
  text-align: left;
  border: var(--dimension-1) solid var(--color-border);
  background: var(--color-surface);
  border-radius: var(--radius-md);
  padding: var(--space-3);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: var(--dimension-2);
  font-family: inherit;
}
.child:hover { border-color: var(--color-accent); background: var(--color-surface-hover); }
.child span { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.child small { color: var(--color-text-tertiary); font-size: var(--dimension-10); }
.form-hint { margin-left: var(--space-3); font-size: var(--font-size-xs); color: var(--color-text-tertiary); }

@media (max-width: 1100px) {
  .org-layout { grid-template-columns: 1fr; }
  .tree-panel { position: static; }
  .info-grid { grid-template-columns: var(--dimension-80) 1fr; }
}
</style>



