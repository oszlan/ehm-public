<template>
  <div>
    <div class="panel-head">
      <div><h3>参数配置</h3><p>键值型运行参数，变更即时留痕。品牌与登录页文案在「个性化设置」维护。</p></div>
      <div class="ops">
        <el-input v-model="keyword" placeholder="搜索参数键" clearable style="width: var(--dimension-220)" @change="load" />
        <el-button @click="load">刷新</el-button>
        <el-button type="primary" :disabled="!editable" @click="openCreate">新增参数</el-button>
      </div>
    </div>

    <el-alert v-if="!editable" type="info" :closable="false" show-icon title="当前角色仅可查看参数，修改需「系统参数维护」权限。" style="margin-bottom: var(--space-3)" />

    <el-table :data="rows" size="small" v-loading="loading">
      <el-table-column prop="key" label="参数键" min-width="230">
        <template #default="{ row }"><span class="mono">{{ row.key }}</span></template>
      </el-table-column>
      <el-table-column prop="value" label="参数值" min-width="300">
        <template #default="{ row }">
          <el-input v-if="row._edit" v-model="row.value" size="small" />
          <span v-else class="value">{{ row.value || '—' }}</span>
        </template>
      </el-table-column>
      <el-table-column prop="type" label="类型" width="100" />
      <el-table-column prop="remark" label="说明" min-width="220" show-overflow-tooltip />
      <el-table-column label="操作" width="170" fixed="right">
        <template #default="{ row }">
          <template v-if="editable">
            <el-button v-if="!row._edit" link type="primary" @click="row._edit = true">编辑</el-button>
            <template v-else>
              <el-button link type="success" @click="save(row)">保存</el-button>
              <el-button link @click="row._edit = false; load()">取消</el-button>
            </template>
            <el-popconfirm title="确认删除该参数？" @confirm="remove(row)">
              <template #reference><el-button link type="danger">删除</el-button></template>
            </el-popconfirm>
          </template>
          <span v-else class="muted">只读</span>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dlg" title="新增参数" width="var(--dimension-520)">
      <el-form :model="form" label-width="var(--dimension-90)">
        <el-form-item label="参数键" required><el-input v-model="form.key" placeholder="module.feature.option" /></el-form-item>
        <el-form-item label="参数值"><el-input v-model="form.value" type="textarea" :rows="3" /></el-form-item>
        <el-form-item label="类型">
          <el-select v-model="form.type" style="width: 100%">
            <el-option v-for="t in ['STRING','NUMBER','BOOLEAN','JSON']" :key="t" :label="t" :value="t" />
          </el-select>
        </el-form-item>
        <el-form-item label="说明"><el-input v-model="form.remark" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="dlg = false">取消</el-button><el-button type="primary" @click="create">确定</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, store } from '../../api';

const rows = ref<any[]>([]);
const keyword = ref('');
const loading = ref(false);
const dlg = ref(false);
const editable = computed(() => store.can('system:config:update'));
const form = reactive({ key: '', value: '', type: 'STRING', remark: '' });

async function load() {
  loading.value = true;
  try { rows.value = (await api.get('/system/configs', { keyword: keyword.value })) ?? []; }
  finally { loading.value = false; }
}
function openCreate() { Object.assign(form, { key: '', value: '', type: 'STRING', remark: '' }); dlg.value = true; }
async function create() {
  if (!form.key) return ElMessage.warning('请输入参数键');
  await api.post('/system/configs', form);
  ElMessage.success('参数已创建'); dlg.value = false; load();
}
async function save(row: any) {
  await api.put('/system/configs', { items: [{ key: row.key, value: row.value }] });
  ElMessage.success('已保存'); row._edit = false;
}
async function remove(row: any) {
  await api.del(`/system/configs/${encodeURIComponent(row.key)}`);
  ElMessage.success('已删除'); load();
}
onMounted(load);
</script>

<style scoped>
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); margin-bottom: var(--space-4); }
.panel-head h3 { margin: 0; font-size: var(--font-size-lg); }
.panel-head p { margin: var(--space-1) 0 0; color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.ops { display: flex; gap: var(--space-2); align-items: center; }
.mono { font-family: var(--font-family-mono); font-size: var(--font-size-xs); }
.value { word-break: break-all; }
</style>
