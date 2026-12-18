<template>
  <div class="account-panel">
    <div class="notice">
      <el-icon><InfoFilled /></el-icon>
      <div>
        <strong>客户账号独立于内部员工。</strong>
        账号主体为客户经办人，使用手机号验证码登录；仅「已准入」客户可开号，每个客户至少保留一个启用的管理员账号。
      </div>
    </div>

    <div class="filter-bar">
      <el-input v-model="filters.keyword" placeholder="姓名 / 手机号" clearable class="w220" @keyup.enter="reload">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-select v-model="filters.status" placeholder="状态" clearable class="w110">
        <el-option label="启用" value="ENABLED" />
        <el-option label="停用" value="DISABLED" />
      </el-select>
      <el-button type="primary" @click="reload">查询</el-button>
      <el-button @click="resetFilters">重置</el-button>
      <div class="right">
        <el-button type="primary" :disabled="!can('system:account:create')" @click="openCreate">
          <el-icon><Plus /></el-icon>开通客户账号
        </el-button>
      </div>
    </div>

    <div class="table-wrap">
      <el-table :data="rows" v-loading="loading" stripe>
        <el-table-column label="客户" min-width="200">
          <template #default="{ row }">
            <div class="cust">{{ row.customerName }}</div>
            <div class="sub mono">客户 ID {{ row.customerId }}</div>
          </template>
        </el-table-column>
        <el-table-column label="经办人" min-width="170">
          <template #default="{ row }">
            <div class="cust">{{ row.name }}</div>
            <div class="sub mono">{{ row.phone }} · {{ row.position || '未填写岗位' }}</div>
          </template>
        </el-table-column>
        <el-table-column label="账号角色" width="120">
          <template #default="{ row }">
            <el-tag :type="row.role === 'ADMIN' ? 'warning' : 'info'" size="small" effect="plain">
              {{ row.role === 'ADMIN' ? '客户管理员' : '经办人' }}
            </el-tag>
            <div class="sub status-line" :class="row.status === 'ENABLED' ? 'on' : 'off'">
              <i></i>{{ row.status === 'ENABLED' ? '启用' : '停用' }}
            </div>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button link type="primary" size="small" :disabled="!can('system:account:update')" @click="openEdit(row)">编辑</el-button>
            <el-dropdown trigger="click" @command="(c: string) => onMore(c, row)">
              <el-button link size="small">更多<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
              <template #dropdown>
                <el-dropdown-menu>
                  <el-dropdown-item command="toggle" :disabled="!can('system:account:update')">
                    {{ row.status === 'ENABLED' ? '停用账号' : '启用账号' }}
                  </el-dropdown-item>
                  <el-dropdown-item command="delete" divided :disabled="!can('system:account:delete')">删除账号</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </template>
        </el-table-column>
      </el-table>
      <el-pagination
        v-model:current-page="page"
        v-model:page-size="pageSize"
        :total="total"
        :page-sizes="[20, 50, 100]"
        layout="total, sizes, prev, pager, next"
        @current-change="load"
        @size-change="load"
      />
    </div>

    <el-dialog v-model="dialog" :title="editing ? '编辑客户账号' : '开通客户账号'" width="var(--dimension-540)" destroy-on-close>
      <el-form :model="form" label-width="var(--dimension-92)">
        <el-form-item label="所属客户" required>
          <el-select
            v-model="form.customerId"
            filterable
            remote
            :remote-method="searchCustomers"
            :loading="custLoading"
            placeholder="输入客户名称搜索（仅已准入）"
            style="width: 100%"
            :disabled="editing"
          >
            <el-option v-for="c in customers" :key="c.id" :label="c.name" :value="c.id">
              <div class="opt">
                <span>{{ c.name }}</span>
                <small class="mono">{{ c.customer_no }}</small>
              </div>
            </el-option>
          </el-select>
        </el-form-item>
        <el-form-item label="姓名" required>
          <el-input v-model="form.name" maxlength="64" />
        </el-form-item>
        <el-form-item label="手机号" required>
          <el-input v-model="form.phone" maxlength="11" placeholder="用于接收登录验证码" />
        </el-form-item>
        <el-form-item label="岗位">
          <el-input v-model="form.position" maxlength="64" placeholder="如 设备主管 / 财务" />
        </el-form-item>
        <el-form-item label="账号角色">
          <el-radio-group v-model="form.role">
            <el-radio-button value="ADMIN">客户管理员</el-radio-button>
            <el-radio-button value="STAFF">经办人</el-radio-button>
          </el-radio-group>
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
import { onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, store } from '../../api';

const rows = ref<any[]>([]);
const customers = ref<any[]>([]);
const loading = ref(false);
const custLoading = ref(false);
const saving = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const dialog = ref(false);
const editing = ref(false);
const filters = reactive({ keyword: '', status: '' });
const form = reactive({ id: '', customerId: '', name: '', phone: '', position: '', role: 'STAFF' });

function can(code: string) {
  return store.can(code);
}
async function load() {
  loading.value = true;
  try {
    const r = await api.get(
      `/system/customer-accounts?page=${page.value}&pageSize=${pageSize.value}` +
        `&keyword=${encodeURIComponent(filters.keyword)}&status=${filters.status}`,
    );
    rows.value = r.list ?? [];
    total.value = r.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}

async function searchCustomers(keyword: string) {
  custLoading.value = true;
  try {
    const r = await api.get(`/customers?pageSize=200&keyword=${encodeURIComponent(keyword || '')}`);
    customers.value = (r.list ?? []).filter((c: any) => c.status === 'ADMITTED');
  } catch {
    customers.value = [];
  } finally {
    custLoading.value = false;
  }
}

function reload() {
  page.value = 1;
  load();
}
function resetFilters() {
  filters.keyword = '';
  filters.status = '';
  reload();
}
function openCreate() {
  editing.value = false;
  Object.assign(form, { id: '', customerId: '', name: '', phone: '', position: '', role: 'STAFF' });
  dialog.value = true;
  searchCustomers('');
}
function openEdit(row: any) {
  editing.value = true;
  Object.assign(form, {
    id: row.id, customerId: row.customerId, name: row.name, phone: row.phone,
    position: row.position ?? '', role: row.role,
  });
  customers.value = [{ id: row.customerId, name: row.customerName, customer_no: row.customerId }];
  dialog.value = true;
}
async function save() {
  if (!form.customerId || !form.name || !/^1[3-9]\d{9}$/.test(form.phone)) {
    return ElMessage.warning('请填写客户、姓名和正确的手机号');
  }
  saving.value = true;
  try {
    if (editing.value) await api.put(`/system/customer-accounts/${form.id}`, form);
    else await api.post('/system/customer-accounts', form);
    ElMessage.success(editing.value ? '客户账号已更新' : '客户账号已开通');
    dialog.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}
async function toggle(row: any) {
  const next = row.status === 'ENABLED' ? 'DISABLED' : 'ENABLED';
  try {
    await ElMessageBox.confirm(`确认${next === 'ENABLED' ? '启用' : '停用'}「${row.name}」的客户账号？`, '账号状态', { type: 'warning' });
    await api.post(`/system/customer-accounts/${row.id}/status`, { status: next });
    ElMessage.success('状态已更新');
    load();
  } catch (e: any) {
    if (e !== 'cancel') ElMessage.error(e?.message ?? '操作失败');
  }
}
async function remove(row: any) {
  try {
    await ElMessageBox.confirm(`删除后「${row.name}」将无法登录客户端，确认删除？`, '删除客户账号', { type: 'warning' });
    await api.del(`/system/customer-accounts/${row.id}`);
    ElMessage.success('客户账号已删除');
    load();
  } catch (e: any) {
    if (e !== 'cancel') ElMessage.error(e?.message ?? '删除失败');
  }
}

function onMore(cmd: string, row: any) {
  if (cmd === 'toggle') toggle(row);
  else if (cmd === 'delete') remove(row);
}

onMounted(load);
</script>

<style scoped>
.notice {
  display: flex;
  gap: var(--space-3);
  align-items: flex-start;
  background: var(--color-accent-soft);
  border: var(--dimension-1) solid var(--color-border);
  border-left: var(--dimension-3) solid var(--color-accent);
  border-radius: var(--radius-md);
  padding: var(--space-3) var(--space-4);
  color: var(--color-text-secondary);
  font-size: var(--font-size-xs);
  line-height: 1.8;
  margin-bottom: var(--space-3);
}
.notice .el-icon { color: var(--color-accent-strong); margin-top: var(--dimension-2); }
.notice strong { color: var(--color-text-primary); }
.filter-bar {
  display: flex; gap: var(--space-2); flex-wrap: wrap; align-items: center;
  padding: var(--space-3); background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-md); margin-bottom: var(--space-3);
}
.w110 { width: var(--dimension-110); }
.w220 { width: var(--dimension-220); }
.table-wrap { background: var(--color-surface); border: var(--dimension-1) solid var(--color-border); border-radius: var(--radius-lg); padding: var(--space-4); }
.cust { font-size: var(--font-size-sm); color: var(--color-text-primary); }
.sub { font-size: var(--dimension-10); color: var(--color-text-tertiary); margin-top: var(--dimension-2); }
.status { display: inline-flex; align-items: center; gap: var(--dimension-5); font-size: var(--font-size-xs); }
.status i { width: var(--dimension-6); height: var(--dimension-6); border-radius: 50%; background: currentColor; }
.status.on { color: var(--color-success); }
.status.off { color: var(--color-text-tertiary); }
.status-line { display: inline-flex; align-items: center; gap: var(--dimension-5); margin-top: var(--dimension-3); }
.status-line i { width: var(--dimension-6); height: var(--dimension-6); border-radius: 50%; background: currentColor; }
.status-line.on { color: var(--color-success); }
.status-line.off { color: var(--color-text-tertiary); }
.opt { display: flex; justify-content: space-between; gap: var(--space-4); }
</style>


