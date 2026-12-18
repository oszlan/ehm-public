<template>
  <div class="user-panel">
    <div class="filter-bar">
      <el-input v-model="filters.keyword" placeholder="姓名 / 登录名 / 手机号" clearable class="w220" @keyup.enter="reload">
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <el-select v-model="filters.userType" placeholder="账号类型" clearable class="w150">
        <el-option label="内部员工" value="INTERNAL" />
        <el-option label="业务/外勤" value="STAFF" />
      </el-select>
      <el-select v-model="filters.status" placeholder="状态" clearable class="w110">
        <el-option label="启用" value="ENABLED" />
        <el-option label="停用" value="DISABLED" />
      </el-select>
      <el-tree-select
        v-model="filters.orgId"
        :data="orgs"
        :props="{ label: 'name', value: 'id', children: 'children' }"
        check-strictly
        clearable
        placeholder="所属组织"
        class="w190"
      />
      <el-select v-model="filters.roleId" placeholder="角色" clearable class="w160">
        <el-option v-for="r in roles" :key="r.id" :label="r.name" :value="r.id" />
      </el-select>
      <el-button type="primary" @click="reload">查询</el-button>
      <el-button @click="resetFilters">重置</el-button>
      <div class="right">
        <el-button type="primary" :disabled="!can('system:user:create')" @click="openCreate">
          <el-icon><Plus /></el-icon>新增人员
        </el-button>
      </div>
    </div>

    <div class="table-wrap">
      <el-table :data="rows" v-loading="loading" stripe>
        <el-table-column label="人员 / 组织" min-width="260">
          <template #default="{ row }">
            <div class="person">
              <span class="avatar">{{ avatarText(row) }}</span>
              <div class="p-info">
                <div class="p-name">
                  {{ row.name }}
                  <el-tag v-if="row.isSuper" size="small" type="danger" effect="plain">超管</el-tag>
                  <el-tag v-if="row.status === 'DISABLED'" size="small" type="info" effect="plain">停用</el-tag>
                </div>
                <div class="p-sub mono">{{ row.username }} · {{ row.userType === 'INTERNAL' ? '内部员工' : '外勤/业务' }}</div>
                <div class="p-sub org-line">
                  {{ row.orgs?.length ? row.orgs.map((o: any) => o.name).join(' / ') : '未分配组织' }}
                </div>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="角色" min-width="130">
          <template #default="{ row }">
            <span v-if="!row.roles?.length" class="muted">未分配</span>
            <el-tag v-for="r in row.roles" :key="r.id" size="small" effect="plain" class="role-tag">{{ r.name }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="170">
          <template #default="{ row }">
            <div class="ops">
              <el-button link type="primary" size="small" @click="openDetail(row)">详情</el-button>
              <el-button link type="primary" size="small" :disabled="!can('system:user:update')" @click="openEdit(row)">编辑</el-button>
              <el-dropdown trigger="click" @command="(c: string) => onMore(c, row)">
                <el-button link size="small">更多<el-icon class="el-icon--right"><ArrowDown /></el-icon></el-button>
                <template #dropdown>
                  <el-dropdown-menu>
                    <el-dropdown-item command="reset" :disabled="!can('system:user:reset')">重置口令</el-dropdown-item>
                    <el-dropdown-item command="unlock" :disabled="!can('system:user:update')">解除锁定</el-dropdown-item>
                    <el-dropdown-item command="status" :disabled="!can('system:user:update')">
                      {{ row.status === 'ENABLED' ? '停用账号' : '启用账号' }}
                    </el-dropdown-item>
                    <el-dropdown-item command="delete" divided :disabled="!can('system:user:delete')">删除账号</el-dropdown-item>
                  </el-dropdown-menu>
                </template>
              </el-dropdown>
            </div>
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

    <!-- 新增 / 编辑 -->
    <el-drawer v-model="formDrawer" :title="editing ? '编辑人员' : '新增人员'" size="var(--dimension-520)" destroy-on-close>
      <el-form :model="form" label-width="var(--dimension-96)">
        <el-form-item label="登录名" required>
          <el-input v-model="form.username" :disabled="editing" maxlength="64" placeholder="英文、数字，创建后不可改" />
        </el-form-item>
        <el-form-item label="姓名" required>
          <el-input v-model="form.name" maxlength="64" />
        </el-form-item>
        <el-form-item label="手机号">
          <el-input v-model="form.phone" maxlength="20" placeholder="用于登录与通知" />
        </el-form-item>
        <el-form-item label="邮箱">
          <el-input v-model="form.email" maxlength="128" />
        </el-form-item>
        <el-form-item label="账号类型">
          <el-radio-group v-model="form.userType">
            <el-radio-button value="INTERNAL">内部员工</el-radio-button>
            <el-radio-button value="STAFF">外勤/业务</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <el-form-item v-if="isSuperUser" label="超级管理员">
          <el-switch v-model="form.isSuper" />
          <span class="hint">拥有全部权限，仅超级管理员可设置</span>
        </el-form-item>
        <el-form-item label="所属组织" required>
          <el-select v-model="form.orgIds" multiple filterable placeholder="可多选" style="width: 100%">
            <el-option v-for="o in flatOrgs" :key="o.id" :label="o.name" :value="o.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="主组织" required>
          <el-select v-model="form.primaryOrgId" placeholder="选择主组织" style="width: 100%">
            <el-option v-for="id in form.orgIds" :key="id" :label="orgName(id)" :value="id" />
          </el-select>
        </el-form-item>
        <el-form-item label="角色" required>
          <el-select v-model="form.roleIds" multiple filterable placeholder="至少选择一个角色" style="width: 100%">
            <el-option v-for="r in roles" :key="r.id" :label="`${r.name}（${r.code}）`" :value="r.id" :disabled="r.status === 'DISABLED'" />
          </el-select>
        </el-form-item>
        <el-form-item v-if="!editing" label="初始口令">
          <el-input v-model="form.password" type="password" show-password placeholder="留空使用系统默认口令" />
        </el-form-item>
        <el-form-item label="备注">
          <el-input v-model="form.remark" type="textarea" :rows="2" maxlength="200" show-word-limit />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="formDrawer = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="save">保存</el-button>
      </template>
    </el-drawer>

    <!-- 详情 -->
    <el-drawer v-model="detailDrawer" title="人员详情" size="var(--dimension-480)">
      <template v-if="detail">
        <div class="detail-top">
          <span class="avatar lg">{{ avatarText(detail) }}</span>
          <div>
            <h3>{{ detail.name }} <el-tag v-if="detail.isSuper" size="small" type="danger" effect="plain">超管</el-tag></h3>
            <p class="mono">{{ detail.username }} · {{ detail.userType === 'INTERNAL' ? '内部员工' : '外勤/业务' }}</p>
          </div>
        </div>
        <dl class="detail-list">
          <dt>手机号</dt><dd>{{ detail.phone || '—' }}</dd>
          <dt>邮箱</dt><dd>{{ detail.email || '—' }}</dd>
          <dt>状态</dt><dd>{{ detail.status === 'ENABLED' ? '启用' : '停用' }}</dd>
          <dt>所属组织</dt><dd>{{ detail.orgs?.map((o: any) => o.name + (o.isPrimary ? '（主）' : '')).join('、') || '—' }}</dd>
          <dt>角色</dt><dd>{{ detail.roles?.map((r: any) => r.name).join('、') || '—' }}</dd>
          <dt>最近登录</dt><dd>{{ detail.lastLoginAt ? formatDateTime(detail.lastLoginAt) : '从未登录' }}</dd>
          <dt>锁定截止</dt><dd>{{ detail.lockedUntil ? formatDateTime(detail.lockedUntil) : '未锁定' }}</dd>
          <dt>连续失败</dt><dd>{{ detail.loginFailCount ?? 0 }} 次</dd>
          <dt>备注</dt><dd>{{ detail.remark || '—' }}</dd>
        </dl>
      </template>
    </el-drawer>

    <!-- 重置口令 -->
    <el-dialog v-model="pwdDialog" title="重置登录口令" width="var(--dimension-420)">
      <el-form label-width="var(--dimension-80)">
        <el-form-item label="新口令">
          <el-input v-model="pwd" type="password" show-password placeholder="至少 8 位" />
        </el-form-item>
      </el-form>
      <p class="hint">重置后该账号的登录失败次数与锁定状态将同步清零。</p>
      <template #footer>
        <el-button @click="pwdDialog = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="doReset">确认重置</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage, ElMessageBox } from 'element-plus';
import { api, store } from '../../api';
import { formatDateTime } from '../../utils/datetime';

const rows = ref<any[]>([]);
const roles = ref<any[]>([]);
const orgs = ref<any[]>([]);
const loading = ref(false);
const saving = ref(false);
const total = ref(0);
const page = ref(1);
const pageSize = ref(20);
const filters = reactive({ keyword: '', userType: '', status: '', orgId: '', roleId: '' });
const avatarText = (row: any) => ((String(row.name || '?').slice(0, 1)));

const formDrawer = ref(false);
const detailDrawer = ref(false);
const detail = ref<any>(null);
const editing = ref(false);
const pwdDialog = ref(false);
const pwd = ref('');
const pwdTarget = ref<any>(null);

const form = reactive({
  id: '', username: '', name: '', phone: '', email: '', userType: 'INTERNAL', isSuper: false,
  orgIds: [] as string[], primaryOrgId: '', roleIds: [] as string[], password: '', remark: '',
});

const isSuperUser = computed(() => !!store.user?.perms?.includes('*'));
const flatOrgs = computed(() => {
  const out: any[] = [];
  const walk = (nodes: any[]) => nodes.forEach((n) => { out.push(n); walk(n.children ?? []); });
  walk(orgs.value);
  return out;
});
function orgName(id: string) {
  return flatOrgs.value.find((o) => o.id === id)?.name ?? id;
}
function can(code: string) {
  return store.can(code);
}

async function load() {
  loading.value = true;
  try {
    const r = await api.get(
      `/system/users?page=${page.value}&pageSize=${pageSize.value}&keyword=${encodeURIComponent(filters.keyword)}` +
        `&userType=${filters.userType}&status=${filters.status}&orgId=${filters.orgId}&roleId=${filters.roleId}`,
    );
    rows.value = r.list ?? [];
    total.value = r.total ?? 0;
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    loading.value = false;
  }
}

function reload() {
  page.value = 1;
  load();
}
function resetFilters() {
  Object.assign(filters, { keyword: '', userType: '', status: '', orgId: '', roleId: '' });
  reload();
}

function resetForm() {
  Object.assign(form, {
    id: '', username: '', name: '', phone: '', email: '', userType: 'INTERNAL', isSuper: false,
    orgIds: [], primaryOrgId: '', roleIds: [], password: '', remark: '',
  });
}
function openCreate() {
  editing.value = false;
  resetForm();
  formDrawer.value = true;
}
function openEdit(row: any) {
  editing.value = true;
  Object.assign(form, {
    id: row.id, username: row.username, name: row.name, phone: row.phone ?? '', email: row.email ?? '',
    userType: row.userType ?? 'INTERNAL', isSuper: !!row.isSuper,
    orgIds: (row.orgs ?? []).map((o: any) => o.id),
    primaryOrgId: (row.orgs ?? []).find((o: any) => o.isPrimary)?.id ?? row.orgs?.[0]?.id ?? '',
    roleIds: (row.roles ?? []).map((r: any) => r.id),
    password: '', remark: row.remark ?? '',
  });
  formDrawer.value = true;
}
async function openDetail(row: any) {
  detailDrawer.value = true;
  detail.value = null;
  try {
    detail.value = await api.get(`/system/users/${row.id}`);
  } catch (e: any) {
    ElMessage.error(e.message);
  }
}

async function save() {
  if (!form.name || (!editing.value && !form.username)) return ElMessage.warning('请填写姓名与登录名');
  if (!form.orgIds.length) return ElMessage.warning('至少选择一个组织');
  if (!form.primaryOrgId) form.primaryOrgId = form.orgIds[0];
  if (!form.roleIds.length) return ElMessage.warning('至少选择一个角色');
  saving.value = true;
  try {
    if (editing.value) await api.put(`/system/users/${form.id}`, { ...form, realName: form.name });
    else await api.post('/system/users', { ...form, realName: form.name });
    ElMessage.success(editing.value ? '人员信息已更新' : '人员已创建');
    formDrawer.value = false;
    load();
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

async function onMore(cmd: string, row: any) {
  if (cmd === 'reset') {
    pwdTarget.value = row;
    pwd.value = '';
    pwdDialog.value = true;
  } else if (cmd === 'unlock') {
    try {
      await api.post(`/system/users/${row.id}/unlock`);
      ElMessage.success('已解除锁定');
      load();
    } catch (e: any) {
      ElMessage.error(e.message);
    }
  } else if (cmd === 'status') {
    const next = row.status === 'ENABLED' ? 'DISABLED' : 'ENABLED';
    try {
      await ElMessageBox.confirm(`确认${next === 'ENABLED' ? '启用' : '停用'}「${row.name}」的账号？`, '账号状态', { type: 'warning' });
      await api.put(`/system/users/${row.id}/status`, { status: next });
      ElMessage.success('状态已更新');
      load();
    } catch (e: any) {
      if (e !== 'cancel') ElMessage.error(e?.message ?? '操作失败');
    }
  } else if (cmd === 'delete') {
    try {
      await ElMessageBox.confirm(`删除后不可登录且组织/角色关联将解除，确认删除「${row.name}」？`, '删除账号', { type: 'warning' });
      await api.del(`/system/users/${row.id}`);
      ElMessage.success('账号已删除');
      load();
    } catch (e: any) {
      if (e !== 'cancel') ElMessage.error(e?.message ?? '删除失败');
    }
  }
}

async function doReset() {
  if (pwd.value.length < 8) return ElMessage.warning('口令至少 8 位');
  saving.value = true;
  try {
    await api.post(`/system/users/${pwdTarget.value.id}/reset-password`, { password: pwd.value });
    ElMessage.success('口令已重置');
    pwdDialog.value = false;
  } catch (e: any) {
    ElMessage.error(e.message);
  } finally {
    saving.value = false;
  }
}

onMounted(async () => {
  await load();
  try {
    const [r, o] = await Promise.all([api.get('/system/roles'), api.get('/system/orgs')]);
    roles.value = r.roles ?? [];
    orgs.value = o ?? [];
  } catch { /* 权限不足时保持空 */ }
});
</script>

<style scoped>
.filter-bar {
  display: flex;
  gap: var(--space-2);
  flex-wrap: wrap;
  align-items: center;
  padding: var(--space-3);
  background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-md);
  margin-bottom: var(--space-3);
}
.w110 { width: var(--dimension-110); }
.w130 { width: var(--dimension-130); }
.w150 { width: var(--dimension-160); }
.w160 { width: var(--dimension-160); }
.w190 { width: var(--dimension-190); }
.w220 { width: var(--dimension-220); }
.table-wrap {
  background: var(--color-surface);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-4);
}
.person { display: flex; align-items: center; gap: var(--space-2); }
.avatar {
  width: var(--dimension-32); height: var(--dimension-32); border-radius: var(--radius-sm);
  background: var(--color-brand-800); color: var(--color-text-inverse);
  display: flex; align-items: center; justify-content: center; font-size: var(--font-size-sm); font-weight: 500;
  flex-shrink: 0;
}
.avatar.lg { width: var(--dimension-48); height: var(--dimension-48); font-size: var(--font-size-lg); }
.p-info { min-width: 0; }
.p-name { font-size: var(--font-size-sm); color: var(--color-text-primary); display: flex; align-items: center; gap: var(--space-1); }
.p-sub { font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.org-line { color: var(--color-text-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: var(--dimension-260); }
.ops { display: flex; align-items: center; gap: var(--space-1); white-space: nowrap; }
.ops :deep(.el-button + .el-button) { margin-left: 0; }
.type-text { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
.role-tag { margin: var(--dimension-1) var(--dimension-4) var(--dimension-1) 0; }
.time { font-size: var(--font-size-xs); color: var(--color-text-tertiary); }
.detail-top { display: flex; gap: var(--space-3); align-items: center; padding-bottom: var(--space-4); border-bottom: var(--dimension-1) solid var(--color-border); }
.detail-top h3 { margin: 0; font-size: var(--font-size-lg); color: var(--color-text-primary); display: flex; gap: var(--space-2); align-items: center; }
.detail-top p { margin: var(--space-1) 0 0; color: var(--color-text-tertiary); font-size: var(--font-size-xs); }
.detail-list { display: grid; grid-template-columns: var(--dimension-96) 1fr; gap: var(--space-3); margin: var(--space-4) 0 0; font-size: var(--font-size-sm); }
.detail-list dt { color: var(--color-text-tertiary); }
.detail-list dd { margin: 0; color: var(--color-text-primary); word-break: break-all; }
.hint { font-size: var(--font-size-xs); color: var(--color-text-tertiary); margin-left: var(--space-2); }
</style>



