<template>
  <div class="qs">
    <div class="qs-head">
      <div class="qs-head-text">
        <div class="qs-title">{{ title }}</div>
        <div class="qs-hint">{{ hint }}</div>
      </div>
      <div class="qs-head-meta">
        <span class="qs-count">{{ filledCount }} / {{ checked.length }} 已上传</span>
      </div>
    </div>

    <div class="qs-picker">
      <div class="qs-picker-label">{{ '勾选需要提供的资料类型'}}</div>
      <el-checkbox-group v-model="checked" class="qs-checks" @change="onCheck">
        <el-checkbox
          v-for="c in categories"
          :key="c.code"
          :value="c.code"
          :disabled="!editable || !!fileOf(c.code)"
          :label="c.code"
        >
          {{ catLabel(c) }}
        </el-checkbox>
      </el-checkbox-group>
    </div>

    <div v-if="checkedDefs.length" class="qs-slots">
      <div v-for="c in checkedDefs" :key="c.code" class="qs-slot">
        <div class="qs-slot-head">
          <span class="qs-slot-name">{{ catLabel(c) }}</span>
          <el-tag v-if="c.cert" size="small" effect="plain" type="warning">{{ '证照'}}</el-tag>
          <el-tag v-if="isMain(c.code)" size="small" effect="dark" type="success">{{ '主照片'}}</el-tag>
        </div>

        <div v-if="fileOf(c.code)" class="qs-file">
          <span class="qs-icon" :class="kindClass(fileName(c.code))">{{ fileExt(fileName(c.code)) }}</span>
          <button type="button" class="qs-file-name" :title="fileName(c.code)" @click="openPreview(c.code)">
            {{ fileName(c.code) }}
          </button>
          <div class="qs-file-ops">
            <el-button link type="primary" size="small" @click="openPreview(c.code)">{{ '预览'}}</el-button>
            <el-button v-if="bizId" link size="small" @click="download(c.code)">{{ '下载'}}</el-button>
            <el-button v-if="editable && bizType === 'equipment' && c.code === 'PHOTO' && !isMain(c.code)" link type="success" size="small" @click="setMain(c.code)">
              {{ '设为主照片'}}
            </el-button>
            <template v-if="editable">
              <el-button link size="small" @click="choose(c.code)">{{ '替换'}}</el-button>
              <el-button link type="danger" size="small" @click="remove(c.code)">{{ '移除'}}</el-button>
            </template>
          </div>
          <div v-if="metaOf(c.code)" class="qs-file-meta">{{ metaOf(c.code) }}</div>
        </div>

        <button v-else type="button" class="qs-upload" :disabled="!editable || uploadingCode === c.code" @click="choose(c.code)">
          <el-icon><Upload /></el-icon>
          <span v-if="uploadingCode === c.code">{{ '上传中…'}}</span>
          <span v-else>{{ '点击上传附件'}}</span>
          <span class="qs-upload-sub">{{ acceptHint }}</span>
        </button>
      </div>
    </div>

    <div v-else class="qs-empty">
      {{ editable
        ? ('先勾选本单位能提供的资料类型，下方会按类型生成对应上传位。')
        : ('尚未登记资料类型。') }}
    </div>

    <input ref="inputRef" type="file" hidden :accept="accept" @change="onPick" />

    <el-dialog v-model="previewVisible" :title="previewName" width="min(1080px, 88vw)" top="6vh" append-to-body destroy-on-close>
      <div class="qs-preview" v-loading="previewLoading">
        <img v-if="previewKind === 'image' && previewUrl" :src="previewUrl" :alt="previewName" />
        <iframe v-else-if="previewKind === 'pdf' && previewUrl" :src="previewUrl" class="qs-preview-frame" />
        <div v-else-if="previewKind === 'office'" class="qs-preview-fallback">
          <span class="qs-icon lg" :class="kindClass(previewName)">{{ fileExt(previewName) }}</span>
          <div class="qs-preview-title">{{ previewName }}</div>
          <div class="qs-preview-note">
            {{ '浏览器不支持直接内嵌预览 Word / Excel，下载后可用 Office 打开，原件不会被改写。'}}
          </div>
        </div>
        <div v-else class="qs-preview-fallback">
          <el-icon><Document /></el-icon>
          <div class="qs-preview-note">{{ '该文件类型暂不支持预览，可下载后查看。'}}</div>
        </div>
      </div>
      <template #footer>
        <el-button @click="previewVisible = false">{{ '关闭'}}</el-button>
        <el-button v-if="bizId && previewCode" type="primary" @click="download(previewCode)">{{ '下载原件'}}</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { Document, Upload } from '@element-plus/icons-vue';
import { api } from '../api';

interface Cat { code: string; label: string; cert?: boolean }

const props = withDefaults(defineProps<{
  bizType: string;
  bizId?: string;
  title?: string;
  hint?: string;
  editable?: boolean;
  /** 未保存单据时的待上传文件：category → File */
  pending?: Record<string, File>;
  /** 未保存单据时预先勾选的类型 */
  defaultChecked?: string[];
  /** 需要展示的类型（按业务裁剪）；为空表示展示后端目录全部 */
  only?: string[];
  /** 设备主照片 file id（仅 equipment 域使用） */
  mainPhotoId?: string | null;
}>(), {
  bizId: '',
  title: '资质与证照',
  hint: '一类资料对应一个附件；支持 JPG/PNG/WEBP、PDF、DOC/DOCX、XLS/XLSX，单个不超过 20MB。',
  editable: true,
  pending: () => ({}),
  defaultChecked: () => [],
  only: () => [],
  mainPhotoId: null,
});

const emit = defineEmits<{
  (e: 'update:pending', v: Record<string, File>): void;
  (e: 'change', rows: any[]): void;
  (e: 'refresh'): void;
}>();

const accept = 'image/*,.pdf,.doc,.docx,.xls,.xlsx';
const acceptHint = '图片 / PDF / Word / Excel · ≤20MB';

const categories = ref<Cat[]>([]);
const rows = ref<any[]>([]);
const checked = ref<string[]>([]);
const inputRef = ref<HTMLInputElement>();
const activeCode = ref('');
const uploadingCode = ref('');
const objectUrls: string[] = [];

const previewVisible = ref(false);
const previewLoading = ref(false);
const previewUrl = ref('');
const previewName = ref('');
const previewCode = ref('');
const previewKind = ref<'image' | 'pdf' | 'office' | 'other'>('other');

const catLabel = (c: Cat) => c.label || c.code;
const checkedDefs = computed(() => checked.value.map((code) => categories.value.find((c) => c.code === code)).filter(Boolean) as Cat[]);
const filledCount = computed(() => checked.value.filter((code) => !!fileOf(code)).length);

function fileExt(name: string) {
  const m = /\.([a-zA-Z0-9]+)$/.exec(name ?? '');
  return (m?.[1] ?? 'file').toUpperCase().slice(0, 4);
}
function kindClass(name: string) {
  const ext = fileExt(name).toLowerCase();
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(ext)) return 'img';
  if (ext === 'pdf') return 'pdf';
  if (['doc', 'docx'].includes(ext)) return 'doc';
  if (['xls', 'xlsx', 'csv'].includes(ext)) return 'xls';
  return 'other';
}
function kindOf(name: string): 'image' | 'pdf' | 'office' | 'other' {
  const k = kindClass(name);
  if (k === 'img') return 'image';
  if (k === 'pdf') return 'pdf';
  if (k === 'doc' || k === 'xls') return 'office';
  return 'other';
}

/** 已保存单据：按类别取附件；未保存单据：取待上传 File */
function findRow(code: string) {
  return rows.value.find((r) => r.category === code);
}
function fileName(code: string) {
  return findRow(code)?.name || props.pending?.[code]?.name || '';
}
function fileOf(code: string) {
  return findRow(code) ?? props.pending?.[code] ?? null;
}
function isMain(code: string) {
  if (props.bizType !== 'equipment' || code !== 'PHOTO') return false;
  const row = findRow(code);
  return !!(row?.id && props.mainPhotoId && String(row.id) === String(props.mainPhotoId));
}
function metaOf(code: string) {
  const row = findRow(code);
  if (!row) return '';
  const parts: string[] = [];
  if (row.certNo) parts.push(`${'证号'} ${row.certNo}`);
  if (row.validUntil) parts.push(`${'有效期至'} ${String(row.validUntil).slice(0, 10)}`);
  if (row.size) parts.push(row.size > 1024 * 1024 ? `${(row.size / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(row.size / 1024))} KB`);
  return parts.join(' · ');
}

async function load() {
  rows.value.forEach((r) => r._url && URL.revokeObjectURL(r._url));
  const list = await api.get('/file-categories', { bizType: props.bizType }).catch(() => []);
  categories.value = (list ?? []).filter((c: Cat) => !props.only.length || props.only.includes(c.code));
  if (!props.bizId) {
    rows.value = [];
    const keep = checked.value.filter((c) => categories.value.some((x) => x.code === c));
    checked.value = [...new Set([...keep, ...props.defaultChecked.filter((c) => categories.value.some((x) => x.code === c))])];
    emit('change', []);
    return;
  }
  const files = await api.get('/files', { bizType: props.bizType, bizId: props.bizId }).catch(() => []);
  rows.value = files ?? [];
  // 已上传的类型自动勾选且锁定，保证"一个类型一个附件"不会被无意隐藏
  checked.value = [...new Set([...checked.value, ...rows.value.map((r) => r.category).filter(Boolean)])];
  emit('change', rows.value);
}

function onCheck() {
  // 取消勾选只影响本次要提交的类型；已上传附件保持可见
  checked.value = [...new Set([...checked.value, ...rows.value.map((r) => r.category).filter(Boolean)])];
}

function choose(code: string) {
  if (props.editable === false) return;
  activeCode.value = code;
  inputRef.value?.click();
}

async function onPick(ev: Event) {
  const input = ev.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  const code = activeCode.value;
  if (!file || !code) return;
  if (file.size > 20 * 1024 * 1024) return ElMessage.warning('文件超过 20MB，请压缩后重试');
  const kind = kindOf(file.name);
  if (!['image', 'pdf', 'office'].includes(kind)) return ElMessage.warning('仅支持图片、PDF、Word、Excel 文件');

  if (!props.bizId) {
    emit('update:pending', { ...(props.pending ?? {}), [code]: file });
    return;
  }

  const existed = findRow(code);
  if (existed) {
    try {
      await ElMessageBox.confirm(
        '该类型已有附件，替换会移除旧文件，确认继续？',
        '替换附件',
        { type: 'warning' },
      );
    } catch { return; }
    await api.del(`/files/${existed.id}`).catch(() => null);
  }
  uploadingCode.value = code;
  try {
    await api.post('/upload', { file, bizType: props.bizType, bizId: props.bizId, category: code });
    ElMessage.success('附件已上传');
    await load();
    emit('refresh');
  } catch (e: any) {
    ElMessage.error(e?.message || ('附件上传失败'));
  } finally {
    uploadingCode.value = '';
  }
}

async function remove(code: string) {
  const row = findRow(code);
  if (!row) {
    const next = { ...(props.pending ?? {}) };
    delete next[code];
    emit('update:pending', next);
    checked.value = checked.value.filter((c) => c !== code);
    return;
  }
  try {
    await ElMessageBox.confirm('确认移除该附件？', '移除附件', { type: 'warning' });
  } catch { return; }
  await api.del(`/files/${row.id}`);
  ElMessage.success('附件已移除');
  await load();
  emit('refresh');
}

async function setMain(code: string) {
  const row = findRow(code);
  if (!row) return;
  try {
    await api.put(`/equipments/${props.bizId}/main-photo`, { fileId: String(row.id) });
    ElMessage.success('已设为主照片');
    await load();
    emit('refresh');
  } catch (e: any) { ElMessage.error(e?.message || '设置失败'); }
}

async function openPreview(code: string) {
  const row = findRow(code);
  const file = props.pending?.[code];
  const name = row?.name || file?.name || '';
  if (!name) return;
  previewName.value = name;
  previewCode.value = code;
  previewKind.value = kindOf(name);
  previewVisible.value = true;
  previewUrl.value = '';
  if (previewKind.value === 'other' || previewKind.value === 'office') return;
  previewLoading.value = true;
  try {
    const url = file ? URL.createObjectURL(file) : await api.fileObjectUrl(String(row.id));
    if (!url) throw new Error('no url');
    previewUrl.value = url;
    objectUrls.push(url);
  } catch {
    previewKind.value = 'other';
  } finally {
    previewLoading.value = false;
  }
}

async function download(code: string) {
  const row = findRow(code);
  const file = props.pending?.[code];
  if (row) {
    try { await api.downloadFile(String(row.id), row.name); } catch (e: any) { ElMessage.error(e?.message || '下载失败'); }
    return;
  }
  if (file) {
    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url; a.download = file.name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

onBeforeUnmount(() => objectUrls.splice(0).forEach((u) => URL.revokeObjectURL(u)));
watch(() => [props.bizType, props.bizId, props.editable], load, { immediate: true });
watch(() => props.pending, () => {
  const withFiles = Object.keys(props.pending ?? {});
  checked.value = [...new Set([...checked.value, ...withFiles])];
}, { deep: true });

defineExpose({ reload: load });
</script>

<style scoped>
.qs { border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); background: var(--color-surface); overflow: hidden; }
.qs-head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--space-3); padding: var(--space-4); border-bottom: var(--dimension-1) solid var(--color-border); }
.qs-title { font-size: var(--font-size-sm); font-weight: 500; color: var(--color-text-primary); }
.qs-hint { margin-top: var(--dimension-2); font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: var(--line-height-base); }
.qs-count { font-size: var(--font-size-xs); color: var(--color-text-secondary); white-space: nowrap; }
.qs-picker { padding: var(--space-3) var(--space-4); background: var(--color-surface-muted); border-bottom: var(--dimension-1) solid var(--color-border); }
.qs-picker-label { font-size: var(--font-size-xs); color: var(--color-text-tertiary); margin-bottom: var(--space-2); }
.qs-checks { display: flex; flex-wrap: wrap; gap: var(--dimension-4) var(--space-4); }
.qs-slots { display: flex; flex-direction: column; }
.qs-slot { display: grid; grid-template-columns: var(--dimension-220) minmax(0, 1fr); gap: var(--space-4); align-items: center; padding: var(--space-3) var(--space-4); border-bottom: var(--dimension-1) dashed var(--color-border); }
.qs-slot:last-child { border-bottom: 0; }
.qs-slot-head { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.qs-slot-name { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.qs-upload { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--dimension-2); width: 100%; min-height: var(--dimension-64); padding: var(--space-2) var(--space-3); border: var(--dimension-1) dashed var(--color-border-strong); border-radius: var(--radius-sm); background: var(--color-surface); color: var(--color-text-secondary); font-size: var(--font-size-xs); cursor: pointer; transition: border-color var(--motion-base), color var(--motion-base); }
.qs-upload:hover { border-color: var(--color-accent); color: var(--color-accent); }
.qs-upload:disabled { cursor: not-allowed; opacity: 0.6; }
.qs-upload-sub { color: var(--color-text-tertiary); font-size: var(--dimension-10); }
.qs-file { display: grid; grid-template-columns: var(--dimension-40) minmax(0, 1fr) auto; gap: var(--space-2) var(--space-3); align-items: center; padding: var(--space-2) var(--space-3); border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-sm); background: var(--color-surface); }
.qs-icon { display: inline-flex; align-items: center; justify-content: center; width: var(--dimension-40); height: var(--dimension-40); border-radius: var(--radius-xs); font-size: var(--dimension-9); font-weight: 700; letter-spacing: 0.02em; color: #fff; background: var(--color-text-tertiary); }
.qs-icon.lg { width: var(--dimension-64); height: var(--dimension-64); font-size: var(--font-size-xs); }
.qs-icon.img { background: #6b4fbb; }
.qs-icon.pdf { background: #c0392b; }
.qs-icon.doc { background: #1f5fa8; }
.qs-icon.xls { background: #1e7d46; }
.qs-file-name { border: 0; background: none; padding: 0; text-align: left; font-size: var(--font-size-xs); color: var(--color-accent); cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qs-file-name:hover { text-decoration: underline; }
.qs-file-ops { display: flex; align-items: center; gap: var(--space-1); flex-wrap: wrap; justify-content: flex-end; }
.qs-file-meta { grid-column: 2 / -1; font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.qs-empty { padding: var(--space-6); text-align: center; font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: var(--line-height-base); }
.qs-preview { min-height: var(--dimension-320); display: flex; align-items: center; justify-content: center; background: var(--color-surface-muted); border-radius: var(--radius-sm); overflow: hidden; }
.qs-preview img { max-width: 100%; max-height: 72vh; object-fit: contain; }
.qs-preview-frame { width: 100%; height: 72vh; border: 0; background: #fff; }
.qs-preview-fallback { display: flex; flex-direction: column; align-items: center; gap: var(--space-3); padding: var(--space-8); text-align: center; }
.qs-preview-title { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.qs-preview-note { max-width: var(--dimension-520); font-size: var(--font-size-xs); color: var(--color-text-tertiary); line-height: var(--line-height-base); }
@media (max-width: 900px) {
  .qs-slot { grid-template-columns: 1fr; }
  .qs-file { grid-template-columns: var(--dimension-32) minmax(0, 1fr); }
  .qs-file-ops { grid-column: 1 / -1; justify-content: flex-start; }
}
</style>
