<template>
  <div class="tfe">
    <div class="tfe-head">
      <div>
        <div class="tfe-title">{{ '字段定义'}}</div>
        <div class="tfe-hint">{{ '字段编码用于存储，显示名称用于表单标签；配置后立即对新单据生效，历史单据保留原值。'}}</div>
      </div>
      <div class="tfe-head-ops">
        <span class="tfe-count">{{ rows.length }} {{ '个字段'}}</span>
        <el-button type="primary" plain size="small" @click="openEdit(null)">+ {{ '新增字段'}}</el-button>
      </div>
    </div>

    <el-table v-if="rows.length" :data="rows" size="small" border class="tfe-table">
      <el-table-column type="index" width="46" />
      <el-table-column :label="'字段编码'" min-width="140">
        <template #default="{ row }"><span class="mono">{{ row.code }}</span></template>
      </el-table-column>
      <el-table-column :label="'显示名称'" min-width="150">
        <template #default="{ row }">
          <div>{{ row.label || '—' }}</div>
        </template>
      </el-table-column>
      <el-table-column :label="'控件类型'" width="110">
        <template #default="{ row }">{{ typeLabel(row.type) }}</template>
      </el-table-column>
      <el-table-column :label="'必填'" width="76" align="center">
        <template #default="{ row }">
          <el-tag size="small" :type="row.required ? 'warning' : 'info'" effect="plain">{{ row.required ? ('是') : ('否') }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column :label="'单位 / 选项'" min-width="150">
        <template #default="{ row }">
          <span v-if="row.type === 'select'">{{ (row.options ?? []).join(' / ') || '—' }}</span>
          <span v-else>{{ row.unit || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column :label="'操作'" width="180" fixed="right">
        <template #default="{ $index }">
          <el-button link type="primary" size="small" @click="openEdit($index)">{{ '编辑'}}</el-button>
          <el-button link size="small" :disabled="$index === 0" @click="move($index, -1)">{{ '上移'}}</el-button>
          <el-button link type="danger" size="small" @click="remove($index)">{{ '删除'}}</el-button>
        </template>
      </el-table-column>
    </el-table>

    <div v-if="!rows.length" class="tfe-empty">{{ '尚未配置字段，新单据只显示基础字段。点击「新增字段」开始配置。'}}</div>

    <el-dialog v-model="dialogVisible" :title="editIndex === null ? ('新增字段') : ('编辑字段')" width="var(--dimension-560)" append-to-body>
      <el-form :model="draft" label-width="var(--dimension-110)">
        <el-form-item :label="'字段编码'" required>
          <el-input v-model="draft.code" placeholder="minHours" />
          <div class="tfe-tip">{{ '以字母开头，仅含字母、数字、下划线；保存后不建议再改。'}}</div>
        </el-form-item>
        <el-form-item :label="'显示名称'" required><el-input v-model="draft.label" placeholder="保底工时" /></el-form-item>
        <el-form-item :label="'控件类型'">
          <el-select v-model="draft.type" style="width: 100%" @change="onTypeChange">
            <el-option v-for="t in TYPES" :key="t.value" :label="t.label" :value="t.value" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="draft.type === 'select'" :label="'选项'" required>
          <el-input v-model="draft.optionsText" placeholder="我方,客户,按比例" />
          <div class="tfe-tip">{{ '多个选项用英文逗号分隔。'}}</div>
        </el-form-item>
        <template v-else>
          <el-form-item :label="'单位'"><el-input v-model="draft.unit" placeholder="h / 吨" /></el-form-item>
        </template>
        <el-form-item :label="'是否必填'"><el-switch v-model="draft.required" /></el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">{{ '取消'}}</el-button>
        <el-button type="primary" @click="saveDraft">{{ '保存字段'}}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { ElMessage } from 'element-plus';

interface FieldDef {
  code: string;
  label: string;
  type: string;
  unit?: string;
  required?: boolean;
  options?: string[];
  optionsText?: string;
}

const props = defineProps<{ modelValue?: FieldDef[] }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: FieldDef[]): void }>();

const TYPES = [
  { value: 'text', label: '单行文本' },
  { value: 'textarea', label: '多行文本' },
  { value: 'number', label: '数字' },
  { value: 'select', label: '下拉选择' },
  { value: 'boolean', label: '是/否开关' },
  { value: 'date', label: '日期' },
];
const typeLabel = (v: string) => {
  const t = TYPES.find((x) => x.value === v);
  return t ? (t.label) : v;
};

const rows = ref<FieldDef[]>([]);
const dialogVisible = ref(false);
const editIndex = ref<number | null>(null);
const draft = ref<FieldDef>({ code: '', label: '', type: 'text', required: false, optionsText: '' });
let localEditing = false;

function normalize(list: FieldDef[] = []) {
  return list.map((f) => ({
    ...f,
    code: f.code ?? '',
    label: f.label ?? '',
    type: f.type ?? 'text',
    required: !!f.required,
    optionsText: (f.options ?? []).join(','),
  }));
}

watch(
  () => props.modelValue,
  (v) => {
    if (localEditing) return;
    rows.value = normalize(v as FieldDef[]);
  },
  { immediate: true, deep: true },
);

function emitAll() {
  localEditing = true;
  emit(
    'update:modelValue',
    rows.value.map((f) => {
      const out: FieldDef = { code: f.code.trim(), label: f.label.trim(), type: f.type, required: !!f.required };
      if (f.unit?.trim()) out.unit = f.unit.trim();
      if (f.type === 'select') {
        out.options = (f.optionsText ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      }
      return out;
    }),
  );
  setTimeout(() => { localEditing = false; }, 0);
}

function openEdit(index: number | null) {
  editIndex.value = index;
  draft.value = index === null
    ? { code: '', label: '', type: 'text', required: false, unit: '', optionsText: '' }
    : { ...rows.value[index] };
  dialogVisible.value = true;
}

function onTypeChange() {
  if (draft.value.type === 'select') { draft.value.unit = ''; }
  else { draft.value.optionsText = ''; }
}

/** 编辑走弹窗逐个保存，避免"字段一多就无限向下滚"的表单堆叠 */
function saveDraft() {
  const d = draft.value;
  const code = d.code.trim();
  const label = d.label.trim();
  if (!code || !label) return ElMessage.warning('字段编码与显示名称必填');
  if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(code)) return ElMessage.warning('字段编码须以字母开头，仅含字母、数字、下划线');
  if (rows.value.some((f, i) => i !== editIndex.value && f.code.trim() === code)) return ElMessage.warning('字段编码不可重复');
  if (d.type === 'select' && !(d.optionsText ?? '').trim()) return ElMessage.warning('下拉选择必须配置选项');

  const next = [...rows.value];
  if (editIndex.value === null) next.push({ ...d });
  else next[editIndex.value] = { ...d };
  rows.value = next;
  dialogVisible.value = false;
  emitAll();
}

function remove(i: number) {
  rows.value.splice(i, 1);
  emitAll();
}

function move(i: number, delta: number) {
  const j = i + delta;
  if (j < 0 || j >= rows.value.length) return;
  const [row] = rows.value.splice(i, 1);
  rows.value.splice(j, 0, row);
  emitAll();
}

defineExpose({
  validate() {
    for (const [i, f] of rows.value.entries()) {
      if (!f.code?.trim() || !f.label?.trim()) return `第 ${i + 1} 行：字段编码与显示名称必填`;
      if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(f.code.trim())) return `第 ${i + 1} 行：字段编码须以字母开头，仅含字母、数字、下划线`;
      if (f.type === 'select' && !(f.optionsText ?? '').trim()) return `第 ${i + 1} 行：下拉选择必须配置选项`;
    }
    const codes = rows.value.map((f) => f.code.trim());
    if (new Set(codes).size !== codes.length) return '字段编码不可重复';
    return '';
  },
});
</script>

<style scoped>
.tfe { border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-3); background: var(--color-surface-muted); width: 100%; }
.tfe-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); margin-bottom: var(--space-3); }
.tfe-head-ops { display: flex; align-items: center; gap: var(--space-3); flex: none; }
.tfe-title { font-size: var(--font-size-sm); font-weight: 500; color: var(--color-text-primary); }
.tfe-hint { margin-top: var(--dimension-2); font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: var(--line-height-base); max-width: var(--dimension-520); }
.tfe-count { font-size: var(--font-size-xs); color: var(--color-text-secondary); white-space: nowrap; }
.tfe-table { background: var(--color-surface); }
.tfe-sub { font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.tfe-empty { padding: var(--space-5); text-align: center; color: var(--color-text-tertiary); font-size: var(--font-size-sm); }
.tfe-tip { margin-top: var(--dimension-2); font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: var(--line-height-base); }
@media (max-width: 900px) {
  .tfe-head { flex-direction: column; }
}
</style>
