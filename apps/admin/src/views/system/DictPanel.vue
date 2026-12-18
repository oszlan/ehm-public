<template>
  <div>
    <div class="panel-head">
      <div><h3>数据字典</h3><p>统一维护业务枚举。已被业务引用的字典项建议停用而非删除，避免历史数据失去标签。</p></div>
      <div class="ops">
        <el-button @click="loadTypes">刷新</el-button>
        <el-button type="primary" :disabled="!editable" @click="openType()">新增字典类型</el-button>
      </div>
    </div>

    <div class="dict-layout">
      <aside class="group-list">
        <div class="col-title">业务域</div>
        <button v-for="g in groups" :key="g.code" class="group-item" :class="{ active: currentGroup?.code === g.code }" @click="pickGroup(g)">
          <span class="gn">{{ g.name }}</span>
          <span class="gc">{{ g.types.length }} 类</span>
          <span class="gd">{{ g.desc }}</span>
        </button>
      </aside>

      <aside class="type-list">
        <div class="col-title">字典类型</div>
        <el-input v-model="typeKeyword" placeholder="搜索当前业务域" clearable size="small" style="margin-bottom: var(--space-2)" />
        <button v-for="t in filteredTypes" :key="t.code" class="type-item" :class="{ active: current?.code === t.code }" @click="pick(t)">
          <span class="tn">{{ t.name }}</span>
          <span class="tc mono">{{ t.code }}</span>
          <el-tag v-if="t.status !== 'ENABLED'" size="small" type="info">停用</el-tag>
        </button>
        <el-empty v-if="!filteredTypes.length" description="当前业务域暂无字典" :image-size="54" />
      </aside>

      <section class="items">
        <template v-if="current">
          <div class="items-head">
            <div>
              <div class="crumbs"><span>{{ currentGroup?.name }}</span><i>/</i><b>{{ current.name }}</b></div>
              <div class="muted mono">{{ current.code }} · {{ current.remark || '暂无说明' }}</div>
            </div>
            <div class="ops">
              <el-button size="small" :disabled="!editable" @click="openType(current)">编辑类型</el-button>
              <el-button size="small" type="primary" :disabled="!editable" @click="openItem()">新增字典项</el-button>
              <el-popconfirm title="仅空字典可删除，确认？" @confirm="removeType">
                <template #reference><el-button size="small" type="danger" plain :disabled="!editable">删除类型</el-button></template>
              </el-popconfirm>
            </div>
          </div>
          <el-table :data="items" v-loading="itemsLoading" size="small">
            <el-table-column label="显示名称" min-width="110">
              <template #default="{ row }"><span class="swatch" :style="{ background: row.color || 'var(--color-border)' }" :title="row.color || '未设置色标'"></span> {{ row.label }}</template>
            </el-table-column>
            <el-table-column prop="value" label="值" width="84"><template #default="{ row }"><span class="mono">{{ row.value }}</span></template></el-table-column>
            <el-table-column prop="sort" label="排序" width="48" align="right" />
            <el-table-column prop="status" label="状态" width="64"><template #default="{ row }"><el-tag size="small" :type="row.status === 'ENABLED' ? 'success' : 'info'">{{ row.status === 'ENABLED' ? '启用' : '停用' }}</el-tag></template></el-table-column>
            <el-table-column label="操作" width="92" fixed="right">
              <template #default="{ row }">
                <span class="row-ops">
                  <el-button link type="primary" :disabled="!editable" @click="openItem(row)">编辑</el-button>
                  <el-popconfirm title="确认删除该字典项？" @confirm="removeItem(row)">
                    <template #reference><el-button link type="danger" :disabled="!editable">删除</el-button></template>
                  </el-popconfirm>
                </span>
              </template>
            </el-table-column>
          </el-table>
          <el-empty v-if="!items.length" description="该字典暂无字典项" :image-size="60" />
        </template>
        <el-empty v-else description="请选择业务域下的字典类型" />
      </section>
    </div>

    <el-dialog v-model="typeDlg" :title="typeForm.id ? '编辑字典类型' : '新增字典类型'" width="var(--dimension-480)">
      <el-form :model="typeForm" label-width="var(--dimension-80)">
        <el-form-item label="编码" required><el-input v-model="typeForm.code" :disabled="!!typeForm.id" placeholder="equipment_category" /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="typeForm.name" /></el-form-item>
        <el-form-item label="状态"><el-switch v-model="typeForm.enabled" active-text="启用" inactive-text="停用" /></el-form-item>
        <el-form-item label="说明"><el-input v-model="typeForm.remark" type="textarea" :rows="2" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="typeDlg = false">取消</el-button><el-button type="primary" @click="saveType">确定</el-button></template>
    </el-dialog>

    <el-dialog v-model="itemDlg" :title="itemForm.id ? '编辑字典项' : '新增字典项'" width="var(--dimension-500)">
      <el-form :model="itemForm" label-width="var(--dimension-80)">
        <el-form-item label="字典"><el-input :model-value="current?.name" disabled /></el-form-item>
        <el-form-item label="值" required><el-input v-model="itemForm.value" :disabled="!!itemForm.id" /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="itemForm.label" /></el-form-item>
        <el-form-item label="排序"><el-input-number v-model="itemForm.sort" :min="0" :max="9999" /></el-form-item>
        <el-form-item label="色标"><el-input v-model="itemForm.color" placeholder="如 #F2B705，可留空" /></el-form-item>
        <el-form-item label="状态"><el-switch v-model="itemForm.enabled" active-text="启用" inactive-text="停用" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="itemDlg = false">取消</el-button><el-button type="primary" @click="saveItem">确定</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, store } from '../../api';

const types = ref<any[]>([]);
const items = ref<any[]>([]);
const current = ref<any>(null);
const currentGroup = ref<any>(null);
const typeKeyword = ref('');
const itemsLoading = ref(false);
let itemRequestSeq = 0;
const editable = computed(() => store.can('system:dict:update'));
const typeDlg = ref(false);
const itemDlg = ref(false);
const typeForm = reactive<any>({ id: '', code: '', name: '', remark: '', enabled: true });
const itemForm = reactive<any>({ id: '', value: '', label: '', sort: 0, color: '', enabled: true });

/** 业务域是稳定的产品信息架构，不依赖数据库迁移；新增字典编码未归类时进入“其他”。 */
const GROUP_DEFS = [
  { code: 'customer', name: '客户与合同', desc: '客户准入、合同类型与状态', codes: ['customer_type', 'customer_source', 'contract_type', 'contract_status', 'rent_type', 'deposit_status'] },
  { code: 'equipment', name: '设备与资产', desc: '设备档案、证照与维修', codes: ['equipment_category', 'equipment_status', 'cert_type', 'repair_status'] },
  { code: 'order', name: '订单与作业', desc: '派单、服务与现场填报', codes: ['order_status', 'service_type', 'addon_type', 'worklog_status', 'cost_bearer'] },
  { code: 'finance', name: '财务与结算', desc: '单据审批、结算与风险', codes: ['bill_state', 'settle_status', 'risk_level'] },
];
const groups = computed(() => {
  const used = new Set<string>();
  const list = GROUP_DEFS.map((g) => {
    const rows = types.value.filter((t) => g.codes.includes(t.code));
    rows.forEach((t) => used.add(t.code));
    return { ...g, types: rows };
  });
  const rest = types.value.filter((t) => !used.has(t.code));
  if (rest.length) list.push({ code: 'other', name: '其他字典', desc: '未归入业务域的扩展字典', types: rest });
  return list.filter((g) => g.types.length);
});
const filteredTypes = computed(() => {
  const k = typeKeyword.value.trim().toLowerCase();
  const rows = currentGroup.value?.types ?? [];
  return k ? rows.filter((t) => `${t.code}${t.name}`.toLowerCase().includes(k)) : rows;
});

async function loadTypes() {
  const r = await api.get('/system/dict-types', { pageSize: 200 });
  types.value = r.list ?? r ?? [];
  const targetCode = current.value?.code;
  const target = targetCode ? types.value.find((x) => x.code === targetCode) : null;
  if (target) {
    current.value = target;
    currentGroup.value = groups.value.find((g) => g.types.some((t) => t.code === target.code)) ?? groups.value[0];
  } else if (groups.value.length) {
    pickGroup(groups.value[0]);
  } else {
    current.value = null;
    currentGroup.value = null;
    items.value = [];
  }
}
function pickGroup(g: any) {
  currentGroup.value = g;
  typeKeyword.value = '';
  const keep = g.types.find((t: any) => t.code === current.value?.code);
  pick(keep ?? g.types[0]);
}
async function loadItems() {
  const seq = ++itemRequestSeq;
  const code = current.value?.code;
  if (!code) { items.value = []; return; }
  itemsLoading.value = true;
  try {
    const r = await api.get('/system/dict-items', { dictCode: code, pageSize: 200 });
    if (seq !== itemRequestSeq || current.value?.code !== code) return;
    items.value = (r.list ?? r ?? []).filter((x: any) => !x.dictCode || x.dictCode === code || x.dict_code === code);
  } finally {
    if (seq === itemRequestSeq) itemsLoading.value = false;
  }
}
function pick(t: any) {
  if (!t) { current.value = null; items.value = []; return; }
  current.value = t;
  items.value = [];
  typeKeyword.value = '';
  loadItems();
}
function openType(t?: any) {
  Object.assign(typeForm, t ? { id: String(t.id), code: t.code, name: t.name, remark: t.remark ?? '', enabled: t.status !== 'DISABLED' } : { id: '', code: '', name: '', remark: '', enabled: true });
  typeDlg.value = true;
}
async function saveType() {
  if (!typeForm.code || !typeForm.name) return ElMessage.warning('编码与名称必填');
  const body = { code: typeForm.code, name: typeForm.name, remark: typeForm.remark, status: typeForm.enabled ? 'ENABLED' : 'DISABLED' };
  if (typeForm.id) await api.put(`/system/dict-types/${typeForm.id}`, body);
  else await api.post('/system/dict-types', body);
  ElMessage.success('已保存'); typeDlg.value = false; loadTypes();
}
async function removeType() {
  if (!current.value) return;
  await api.del(`/system/dict-types/${current.value.id}`);
  current.value = null; items.value = []; ElMessage.success('已删除'); loadTypes();
}
function openItem(row?: any) {
  Object.assign(itemForm, row ? { id: String(row.id), value: row.value, label: row.label, sort: row.sort ?? 0, color: row.color ?? '', enabled: row.status !== 'DISABLED' } : { id: '', value: '', label: '', sort: 0, color: '', enabled: true });
  itemDlg.value = true;
}
async function saveItem() {
  if (!itemForm.value || !itemForm.label) return ElMessage.warning('值与名称必填');
  const body = { dictCode: current.value.code, value: itemForm.value, label: itemForm.label, sort: Number(itemForm.sort), color: itemForm.color || undefined, status: itemForm.enabled ? 'ENABLED' : 'DISABLED' };
  if (itemForm.id) await api.put(`/system/dict-items/${itemForm.id}`, body);
  else await api.post('/system/dict-items', body);
  ElMessage.success('已保存'); itemDlg.value = false; loadItems();
}
async function removeItem(row: any) {
  await api.del(`/system/dict-items/${row.id}`); ElMessage.success('已删除'); loadItems();
}
onMounted(loadTypes);
</script>

<style scoped>
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); margin-bottom: var(--space-4); }
.panel-head h3 { margin: 0; font-size: var(--font-size-lg); }
.panel-head p { margin: var(--space-1) 0 0; color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.ops { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
.dict-layout { display: grid; grid-template-columns: var(--dimension-180) var(--dimension-240) minmax(0, 1fr); gap: var(--space-3); align-items: start; }
.group-list, .type-list { border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-2); max-height: var(--dimension-620); overflow: auto; background: var(--color-surface); }
.col-title { font-size: var(--font-size-xs); color: var(--color-text-tertiary); padding: var(--space-1) var(--space-2) var(--space-2); }
.group-item { width: 100%; display: grid; grid-template-columns: 1fr auto; gap: var(--dimension-2) var(--space-2); padding: var(--space-3); border: var(--dimension-1) solid transparent; border-radius: var(--radius-sm); background: transparent; cursor: pointer; text-align: left; font-family: inherit; margin-bottom: var(--dimension-2); }
.group-item:hover { background: var(--color-surface-hover); }
.group-item.active { background: var(--color-accent-soft); border-color: var(--color-accent); }
.gn { font-size: var(--font-size-sm); color: var(--color-text-primary); font-weight: 500; }
.gc { font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.gd { grid-column: span 2; font-size: var(--dimension-10); color: var(--color-text-tertiary); line-height: var(--line-height-base); }
.type-item { width: 100%; display: grid; grid-template-columns: 1fr auto; gap: var(--dimension-2) var(--space-2); padding: var(--space-2) var(--space-3); border: var(--dimension-1) solid transparent; border-radius: var(--radius-sm); background: transparent; cursor: pointer; text-align: left; font-family: inherit; }
.type-item:hover { background: var(--color-surface-hover); }
.type-item.active { background: var(--color-accent-soft); border-color: var(--color-accent); }
.tn { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.tc { font-size: var(--dimension-10); color: var(--color-text-tertiary); grid-column: span 2; overflow: hidden; text-overflow: ellipsis; }
.items { min-width: 0; border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-3); background: var(--color-surface); }
.items-head { display: flex; justify-content: space-between; gap: var(--space-3); align-items: flex-start; padding: 0 0 var(--space-3); flex-wrap: wrap; }
.ops { width: 100%; justify-content: flex-start; }
.crumbs { display: flex; align-items: center; gap: var(--space-1); font-size: var(--font-size-sm); color: var(--color-text-tertiary); }
.crumbs i { font-style: normal; opacity: .5; }
.crumbs b { color: var(--color-text-primary); font-weight: 500; }
.row-ops { display: inline-flex; align-items: center; gap: var(--space-2); white-space: nowrap; }
.row-ops :deep(.el-button + .el-button) { margin-left: 0; }
.mono { font-family: var(--font-family-mono); }
.muted { color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.swatch { display: inline-block; width: var(--dimension-10); height: var(--dimension-10); border-radius: var(--radius-xs); border: var(--dimension-1) solid var(--color-border); margin-right: var(--space-1); vertical-align: middle; }
@media (max-width: 1180px) { .dict-layout { grid-template-columns: var(--dimension-160) var(--dimension-210) minmax(0, 1fr); } }
@media (max-width: 980px) { .dict-layout { grid-template-columns: 1fr; } .group-list, .type-list { max-height: var(--dimension-240); } }
</style>
