<template>
  <div>
    <div class="panel-head">
      <div><h3>消息模板</h3><p>站内信、短信等通知内容模板。模板变量使用 <span class="mono">{{ tplVar }}</span> 占位（如 {{ tplCode }}、{{ tplCustomer }}、{{ tplDate }}），由业务事件填充。</p></div>
      <div class="ops">
        <el-input v-model="keyword" placeholder="搜索编码或名称" clearable style="width: var(--dimension-210)" @change="load" />
        <el-button @click="load">刷新</el-button>
        <el-button type="primary" :disabled="!editable" @click="open()">新增模板</el-button>
      </div>
    </div>

    <el-table :data="rows" size="small" v-loading="loading">
      <el-table-column prop="code" label="编码" min-width="170"><template #default="{ row }"><span class="mono">{{ row.code }}</span></template></el-table-column>
      <el-table-column prop="name" label="名称" min-width="170" />
      <el-table-column prop="channel" label="渠道" width="100"><template #default="{ row }">{{ CHANNEL[row.channel] ?? row.channel }}</template></el-table-column>
      <el-table-column prop="biz_type" label="业务类型" width="140" />
      <el-table-column prop="title_tpl" label="标题模板" min-width="220" show-overflow-tooltip />
      <el-table-column prop="content_tpl" label="内容模板" min-width="260" show-overflow-tooltip />
      <el-table-column prop="status" label="状态" width="90"><template #default="{ row }"><el-tag size="small" :type="row.status === 'ENABLED' ? 'success' : 'info'">{{ row.status === 'ENABLED' ? '启用' : '停用' }}</el-tag></template></el-table-column>
      <el-table-column label="操作" width="140" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" :disabled="!editable" @click="open(row)">编辑</el-button>
          <el-popconfirm title="确认停用该模板？" @confirm="remove(row)">
            <template #reference><el-button link type="danger" :disabled="!editable">停用</el-button></template>
          </el-popconfirm>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog v-model="dlg" :title="form.id ? '编辑模板' : '新增模板'" width="var(--dimension-680)">
      <el-form :model="form" label-width="var(--dimension-90)">
        <el-form-item label="编码" required><el-input v-model="form.code" :disabled="!!form.id" placeholder="ORDER_APPROVED" /></el-form-item>
        <el-form-item label="名称" required><el-input v-model="form.name" /></el-form-item>
        <el-form-item label="渠道">
          <el-select v-model="form.channel" style="width: 100%">
            <el-option v-for="(v, k) in CHANNEL" :key="k" :label="v" :value="k" />
          </el-select>
        </el-form-item>
        <el-form-item label="业务类型"><el-input v-model="form.bizType" placeholder="ORDER / CONTRACT / BILL" /></el-form-item>
        <el-form-item label="标题"><el-input v-model="form.titleTpl" /></el-form-item>
        <el-form-item label="内容"><el-input v-model="form.contentTpl" type="textarea" :rows="5" /></el-form-item>
        <el-form-item label="状态"><el-switch v-model="form.enabled" active-text="启用" inactive-text="停用" /></el-form-item>
        <el-form-item label="备注"><el-input v-model="form.remark" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="dlg = false">取消</el-button><el-button type="primary" @click="save">保存</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, store } from '../../api';

const CHANNEL: Record<string, string> = { INBOX: '站内信', SMS: '短信', WECHAT: '微信', EMAIL: '邮件' };
const tplVar = '{{变量名}}';
const tplCode = '{{code}}';
const tplCustomer = '{{customer}}';
const tplDate = '{{date}}';
const rows = ref<any[]>([]);
const keyword = ref('');
const loading = ref(false);
const dlg = ref(false);
const editable = computed(() => store.can('system:config:update'));
const form = reactive<any>({ id: '', code: '', name: '', channel: 'INBOX', bizType: '', titleTpl: '', contentTpl: '', enabled: true, remark: '' });

async function load() {
  loading.value = true;
  try { const r = await api.get('/system/notice-templates', { keyword: keyword.value }); rows.value = r.list ?? r ?? []; }
  finally { loading.value = false; }
}
function open(row?: any) {
  Object.assign(form, row ? { id: String(row.id), code: row.code, name: row.name, channel: row.channel, bizType: row.biz_type ?? '', titleTpl: row.title_tpl ?? '', contentTpl: row.content_tpl ?? '', enabled: row.status !== 'DISABLED', remark: row.remark ?? '' } : { id: '', code: '', name: '', channel: 'INBOX', bizType: '', titleTpl: '', contentTpl: '', enabled: true, remark: '' });
  dlg.value = true;
}
async function save() {
  if (!form.code || !form.name) return ElMessage.warning('编码与名称必填');
  const body = { code: form.code, name: form.name, channel: form.channel, bizType: form.bizType || null, titleTpl: form.titleTpl, contentTpl: form.contentTpl, status: form.enabled ? 'ENABLED' : 'DISABLED', remark: form.remark };
  if (form.id) await api.put(`/system/notice-templates/${form.id}`, body);
  else await api.post('/system/notice-templates', body);
  ElMessage.success('已保存'); dlg.value = false; load();
}
async function remove(row: any) { await api.del(`/system/notice-templates/${row.id}`); ElMessage.success('已停用'); load(); }
onMounted(load);
</script>

<style scoped>
.panel-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--space-4); margin-bottom: var(--space-4); }
.panel-head h3 { margin: 0; font-size: var(--font-size-lg); }
.panel-head p { margin: var(--space-1) 0 0; color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.ops { display: flex; gap: var(--space-2); align-items: center; }
.mono { font-family: var(--font-family-mono); }
</style>
