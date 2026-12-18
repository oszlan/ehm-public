<template>
  <div class="role-panel">
    <div class="summary">
      <div class="sum-item">
        <span>角色总数</span><strong>{{ roles.length }}</strong>
      </div>
      <div class="sum-item">
        <span>启用角色</span><strong>{{ roles.filter((r) => r.status === 'ENABLED').length }}</strong>
      </div>
      <div class="sum-item">
        <span>权限点</span><strong>{{ perms.length }}</strong>
      </div>
      <div class="right">
        <el-button type="primary" :disabled="!can('system:role:create')" @click="openCreate">
          <el-icon><Plus /></el-icon>新增角色
        </el-button>
      </div>
    </div>

    <div class="role-groups">
      <section v-for="g in roleGroups" :key="g.key" class="role-group">
        <header class="group-head">
          <h3>{{ g.label }}</h3>
          <span class="muted">{{ g.items.length }} 个角色</span>
        </header>
        <div class="table-wrap">
          <el-table :data="g.items" v-loading="loading" stripe>
        <el-table-column label="角色" min-width="180">
          <template #default="{ row }">
            <div class="role-name">
              <span class="rn-text">{{ row.name }}</span>
              <el-tag v-if="row.is_system" size="small" type="warning" effect="plain">内置</el-tag>
              <el-tag v-if="row.status === 'DISABLED'" size="small" type="info" effect="plain">停用</el-tag>
            </div>
            <div class="sub mono">{{ row.code }}</div>
          </template>
        </el-table-column>
        <el-table-column label="数据范围" :width="'110'">
          <template #default="{ row }"><span class="scope">{{ scopeText(row.data_scope) }}</span></template>
        </el-table-column>
        <el-table-column label="分区" :width="'100'">
          <template #default="{ row }">
            <el-tag size="small" :type="row.category === 'EXTERNAL' ? 'success' : 'info'" effect="plain">
              {{ row.category === 'EXTERNAL' ? '外部' : '内部' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="关联" :width="'160'">
          <template #default="{ row }">
            <span class="counts">
              <span>人员 <b>{{ row.userCount ?? 0 }}</b> · 权限 <b>{{ row.permissionCount ?? 0 }}</b> · 字段 <b>{{ row.fieldCount ?? 0 }}</b></span>
            </span>
          </template>
        </el-table-column>
        <el-table-column label="操作" :width="'130'">
          <template #default="{ row }">
            <div class="row-actions">
            <el-button link type="primary" size="small" :disabled="!can('system:role:grant')" @click="openPerms(row)">{{ '功能权限' }}</el-button>
            <el-dropdown trigger="click" @command="(c: string) => onMore(c, row)">
              <el-button link size="small">{{ '更多' }}<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="fields" :disabled="!can('system:role:grant')">字段权限</el-dropdown-item>
                  <el-dropdown-item command="edit" :disabled="!can('system:role:update')">编辑角色</el-dropdown-item>
                  <el-dropdown-item command="delete" divided :disabled="row.is_system || !can('system:role:delete')">删除角色</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            </div>
          </template>
        </el-table-column>
          </el-table>
        </div>
      </section>
    </div>

    <!-- 角色表单 -->
    <el-dialog v-model="dialog" :title="editing ? '编辑角色' : '新增角色'" width="var(--dimension-520)" destroy-on-close>
      <el-form :model="form" label-width="var(--dimension-92)">
        <el-form-item label="角色编码" required>
          <el-input v-model="form.code" :disabled="editing" maxlength="64" placeholder="如 SALES_EAST" />
        </el-form-item>
        <el-form-item label="角色名称" required>
          <el-input v-model="form.name" maxlength="64" placeholder="如 华东业务员" />
        </el-form-item>
        <el-form-item label="数据范围">
          <el-select v-model="form.dataScope" style="width: 100%" :disabled="editing && form.isSystem">
            <el-option v-for="(v, k) in SCOPES" :key="k" :label="v" :value="k" />
          </el-select>
        </el-form-item>
        <el-form-item label="角色分区">
          <el-select v-model="form.category" style="width: 100%" :disabled="editing">
            <el-option label="内部角色（员工、管理岗）" value="INTERNAL" />
            <el-option label="外部角色（客户、合作方等非内部身份）" value="EXTERNAL" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="editing" label="状态">
          <el-radio-group v-model="form.status" :disabled="form.isSystem">
            <el-radio-button value="ENABLED">启用</el-radio-button>
            <el-radio-button value="DISABLED">停用</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item label="排序">
          <el-input-number v-model="form.sort" :min="0" :max="9999" />
        </el-form-item>
        <el-form-item label="说明">
          <el-input v-model="form.remark" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-dialog>

    <!-- 功能权限 -->
    <el-drawer v-model="permDrawer" :title="`功能权限 · ${activeRole?.name ?? ''}`" size="var(--dimension-760)" destroy-on-close>
      <div class="perm-toolbar">
        <el-input v-model="permKeyword" placeholder="搜索权限点名称 / 编码" clearable class="w260">
          <template #prefix><el-icon><Search /></el-icon></template>
        </el-input>
        <span class="muted">已选 {{ selectedPerms.length }} / {{ perms.length }}</span>
        <div class="right">
          <el-button size="small" @click="selectedPerms = perms.map((p) => p.id)">全选</el-button>
          <el-button size="small" @click="selectedPerms = []">清空</el-button>
        </div>
      </div>
      <div class="perm-groups">
        <section v-for="g in filteredPermGroups" :key="g.key" class="perm-group">
          <header>
            <div>
              <h4>{{ g.label }}</h4>
              <span class="sub">{{ g.checkedCount }} / {{ g.items.length }}</span>
            </div>
            <el-checkbox
              :model-value="g.items.every((p: any) => selectedPerms.includes(p.id))"
              :indeterminate="g.checkedCount > 0 && g.checkedCount < g.items.length"
              @change="(v: boolean) => toggleGroup(g.items, v)"
            >
              全选
            </el-checkbox>
          </header>
          <div class="perm-items">
            <el-checkbox-group v-model="selectedPerms">
              <el-checkbox v-for="p in g.items" :key="p.id" :value="p.id" class="perm-check">
                <span class="p-name">{{ p.name }}</span>
                <span class="p-code mono">{{ p.code }}</span>
              </el-checkbox>
            </el-checkbox-group>
          </div>
        </section>
      </div>
      <template #footer>
        <el-button @click="permDrawer = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="savePerms">保存授权</el-button>
      </template>
    </el-drawer>

    <!-- 字段权限 -->
    <el-drawer v-model="fieldDrawer" :title="`字段权限 · ${activeRole?.name ?? ''}`" size="var(--dimension-720)" destroy-on-close>
      <p class="drawer-tip">
        仅控制敏感字段。未勾选「可见」的字段不会出现在接口响应、导出和页面中；「可编辑」需以「可见」为前提。
      </p>
      <div class="field-layout">
        <aside class="field-nav">
          <button
            v-for="r in FIELD_CATALOG"
            :key="r.key"
            class="field-nav-item"
            :class="{ active: fieldResource === r.key }"
            @click="fieldResource = r.key"
          >
            <span>{{ r.label }}</span>
            <small>{{ r.fields.length }} 个字段</small>
          </button>
        </aside>
        <div class="field-table">
          <el-table :data="fieldEditRows" size="small" border>
            <el-table-column prop="label" label="字段" min-width="160" />
            <el-table-column prop="code" label="字段编码" min-width="170">
              <template #default="{ row }"><span class="mono">{{ row.code }}</span></template>
            </el-table-column>
            <el-table-column label="可见" width="80" align="center">
              <template #default="{ row }">
                <el-checkbox v-model="row.canView" @change="(v: any) => !v && (row.canEdit = false)" />
              </template>
            </el-table-column>
            <el-table-column label="可编辑" width="90" align="center">
              <template #default="{ row }">
                <el-checkbox v-model="row.canEdit" :disabled="!row.canView" />
              </template>
            </el-table-column>
          </el-table>
        </div>
      </div>
      <template #footer>
        <el-button @click="fieldDrawer = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="saveFields">保存字段授权</el-button>
      </template>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, store } from '../../api';

const SCOPES: Record<string, string> = {
  ALL: '全部数据',
  ORG_AND_CHILD: '本组织及下级',
  ORG: '本组织',
  SELF: '本人负责',
  CUSTOM: '自定义组织',
};

const MODULE_LABEL: Record<string, string> = {
  system: '系统管理', crm: '客户管理', equipment: '设备台账', contract: '合同管理',
  order: '租赁订单', worklog: '工时方量', settlement: '结算管理', finance: '财务应收',
  bill: '单据中心', engine: '流程引擎', report: '经营报表', portal: '客户门户',
  dashboard: '工作台', base: '基础资料', execution: '履约执行', service: '客户服务',
};

const FIELD_CATALOG = [
  { key: 'equipment', label: '设备台账', fields: [
    { code: 'lease_in_price', label: '租入价（上游成本）' },
    { code: 'supplier_id', label: '上游供应商' },
    { code: 'upstream_contract_id', label: '上游合同' },
  ] },
  { key: 'order', label: '租赁订单', fields: [
    { code: 'gross_profit', label: '毛利额' },
    { code: 'gross_margin', label: '毛利率' },
    { code: 'cost_amount', label: '成本金额' },
  ] },
  { key: 'upstream_contract', label: '上游合同', fields: [{ code: 'all', label: '合同全部字段' }] },
  { key: 'settlement_line', label: '结算明细', fields: [
    { code: 'unit_price', label: '结算单价' },
    { code: 'system_amount', label: '系统金额' },
  ] },
  { key: 'customer', label: '客户档案', fields: [
    { code: 'credit_limit', label: '授信额度' },
    { code: 'bank_account', label: '银行账户' },
  ] },
];

const roles = ref<any[]>([]);
const perms = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const dialog = ref(false);
const editing = ref(false);
const permDrawer = ref(false);
const fieldDrawer = ref(false);
const activeRole = ref<any>(null);
const selectedPerms = ref<string[]>([]);
const permKeyword = ref('');
const fieldResource = ref('equipment');
const fieldRows = ref<Record<string, any[]>>({});
const fieldEditRows = ref<any[]>([]);

const form = reactive({ id: '', code: '', name: '', dataScope: 'SELF', category: 'INTERNAL', sort: 0, status: 'ENABLED', remark: '', isSystem: false });

const roleGroups = computed(() => [
  { key: 'INTERNAL', label: '内部角色', items: roles.value.filter((r) => r.category !== 'EXTERNAL') },
  { key: 'EXTERNAL', label: '外部角色', items: roles.value.filter((r) => r.category === 'EXTERNAL') },
]);

function can(code: string) {
  return store.can(code);
}
function scopeText(v: string) {
  return SCOPES[v] ?? v;
}

const filteredPermGroups = computed(() => {
  const kw = permKeyword.value.trim().toLowerCase();
  const map = new Map<string, any[]>();
  for (const p of perms.value) {
    if (kw && !`${p.name}${p.code}`.toLowerCase().includes(kw)) continue;
    const key = p.module ?? p.code.split(':')[0];
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(p);
  }
  return [...map.entries()].map(([key, items]) => ({
    key,
    label: MODULE_LABEL[key] ?? key,
    items,
    checkedCount: items.filter((p: any) => selectedPerms.value.includes(p.id)).length,
  }));
});

function buildFieldRows() {
  const def = FIELD_CATALOG.find((r) => r.key === fieldResource.value);
  const saved = fieldRows.value[fieldResource.value] ?? [];
  fieldEditRows.value = (def?.fields ?? []).map((f) => ({
    ...f,
    canView: !!saved.find((s: any) => s.fieldCode === f.code && s.canView),
    canEdit: !!saved.find((s: any) => s.fieldCode === f.code && s.canEdit),
  }));
}
watch(fieldResource, buildFieldRows);

async function load() {
  loading.value = true;
  try {
    const r = await api.get('/system/roles');
    roles.value = r.roles ?? [];
    perms.value = r.perms ?? [];
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}

function openCreate() {
  editing.value = false;
  Object.assign(form, { id: '', code: '', name: '', dataScope: 'SELF', category: 'INTERNAL', sort: 0, status: 'ENABLED', remark: '', isSystem: false });
  dialog.value = true;
}
function openEdit(row: any) {
  editing.value = true;
  Object.assign(form, {
    id: row.id, code: row.code, name: row.name, dataScope: row.data_scope, category: row.category ?? 'INTERNAL',
    sort: row.sort ?? 0, status: row.status, remark: row.remark ?? '', isSystem: !!row.is_system,
  });
  dialog.value = true;
}
async function save() {
  if (!form.code || !form.name) return ElMessage.warning('请填写角色编码与名称');
  saving.value = true;
  try {
    if (editing.value) await api.put(`/system/roles/${form.id}`, form);
    else await api.post('/system/roles', form);
    ElMessage.success(editing.value ? '角色已更新' : '角色已创建');
    dialog.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}
async function remove(row: any) {
  try {
    await ElMessageBox.confirm(`确认删除角色「${row.name}」？已分配人员的角色不可删除。`, '删除角色', { type: 'warning' });
    await api.del(`/system/roles/${row.id}`);
    ElMessage.success('角色已删除');
    load();
  } catch (e: any) {
    if (e !== 'cancel') ElMessage.error(e?.message ?? '删除失败');
  }
}

function onMore(cmd: string, row: any) {
  if (cmd === 'fields') openFields(row);
  else if (cmd === 'edit') openEdit(row);
  else if (cmd === 'delete') remove(row);
}

function openPerms(row: any) {
  activeRole.value = row;
  selectedPerms.value = [...(row.perms ?? [])];
  permKeyword.value = '';
  permDrawer.value = true;
}
function toggleGroup(items: any[], checked: boolean) {
  const ids = new Set(selectedPerms.value);
  items.forEach((p) => (checked ? ids.add(p.id) : ids.delete(p.id)));
  selectedPerms.value = [...ids];
}
async function savePerms() {
  saving.value = true;
  try {
    await api.put(`/system/roles/${activeRole.value.id}/perms`, { perms: selectedPerms.value });
    ElMessage.success('功能权限已保存');
    permDrawer.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function openFields(row: any) {
  activeRole.value = row;
  fieldResource.value = 'equipment';
  fieldRows.value = {};
  fieldDrawer.value = true;
  try {
    const list = await api.get(`/system/roles/${row.id}/fields`);
    const grouped: Record<string, any[]> = {};
    for (const f of list ?? []) (grouped[f.resource] ??= []).push(f);
    fieldRows.value = grouped;
    buildFieldRows();
  } catch (e: any) {
    ElMessage.error(e.message);
  }
}
async function saveFields() {
  saving.value = true;
  try {
    const items = fieldEditRows.value.map((f) => ({ fieldCode: f.code, canView: f.canView, canEdit: f.canEdit }));
    await api.put(`/system/roles/${activeRole.value.id}/fields`, { resource: fieldResource.value, items });
    ElMessage.success('字段权限已保存');
    fieldDrawer.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

onMounted(load);
</script>

<style scoped>
.summary {
  display: flex; gap: var(--space-4); align-items: center; flex-wrap: wrap;
  background: var(--color-surface); border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-lg); padding: var(--space-4); margin-bottom: var(--space-3);
}
.sum-item { display: flex; flex-direction: column; gap: var(--dimension-2); padding-right: var(--space-5); border-right: var(--dimension-1) solid var(--color-border); }
.sum-item span { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.sum-item strong { font-size: var(--font-size-xl); color: var(--color-text-primary); font-variant-numeric: tabular-nums; }
.role-groups { display: flex; flex-direction: column; gap: var(--space-4); }
.role-group { display: flex; flex-direction: column; gap: var(--space-2); }
.group-head { display: flex; align-items: baseline; gap: var(--space-2); padding: 0 var(--space-1); }
.group-head h3 { margin: 0; font-size: var(--font-size-sm); color: var(--color-text-primary); }
.group-head .muted { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.table-wrap { background: var(--color-surface); border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-4); }
.role-name { font-size: var(--font-size-sm); color: var(--color-text-primary); display: flex; align-items: center; gap: var(--space-2); white-space: nowrap; }
.rn-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row-actions { display: inline-flex; align-items: center; gap: var(--space-2); }
.sub { font-size: var(--dimension-10); color: var(--color-text-tertiary); margin-top: var(--dimension-2); }
.scope { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.counts { display: flex; gap: var(--space-2); font-size: var(--dimension-11); color: var(--color-text-tertiary); white-space: nowrap; }
.counts > span { white-space: nowrap; }
.counts b { color: var(--color-text-secondary); font-weight: 500; font-variant-numeric: tabular-nums; }

.perm-toolbar { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-4); }
.w260 { width: var(--dimension-260); }
.perm-groups { display: flex; flex-direction: column; gap: var(--space-3); }
.perm-group { border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); overflow: hidden; }
.perm-group header {
  display: flex; justify-content: space-between; align-items: center;
  padding: var(--space-3) var(--space-4); background: var(--color-surface-muted);
  border-bottom: var(--dimension-1) solid var(--color-border);
}
.perm-group h4 { margin: 0; font-size: var(--font-size-sm); color: var(--color-text-primary); }
.perm-group header .sub { font-size: var(--dimension-10); }
.perm-items { padding: var(--space-3) var(--space-4); }
.perm-items :deep(.el-checkbox-group) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-1) var(--space-4); }
.perm-check { margin-right: 0; height: var(--dimension-30); }
.p-name { font-size: var(--font-size-xs); color: var(--color-text-primary); }
.p-code { font-size: var(--dimension-10); color: var(--color-text-tertiary); margin-left: var(--space-2); }

.drawer-tip { font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: 1.8; margin: 0 0 var(--space-4); }
.field-layout { display: grid; grid-template-columns: var(--dimension-180) 1fr; gap: var(--space-4); }
.field-nav { display: flex; flex-direction: column; gap: var(--space-1); }
.field-nav-item {
  text-align: left; border: var(--dimension-1) solid transparent; background: transparent;
  border-radius: var(--radius-sm); padding: var(--space-2) var(--space-3); cursor: pointer;
  display: flex; flex-direction: column; gap: var(--dimension-2); font-family: inherit;
}
.field-nav-item:hover { background: var(--color-surface-hover); }
.field-nav-item.active { background: var(--color-accent-soft); border-color: var(--color-accent); }
.field-nav-item span { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.field-nav-item small { font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.field-table { min-width: 0; }
</style>



