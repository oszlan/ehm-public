<template>
  <div class="page system-page">
    <div class="page-head">
      <div>
        <h2>系统设置</h2>
        <div class="sub">
          统一管理组织架构、内部人员、客户账号与角色权限。所有写操作均记录审计日志，权限校验由后端强制执行，前端仅做入口收敛。
        </div>
      </div>
      <div class="page-head-actions">
        <span class="secure"><el-icon><Lock /></el-icon>权限由后端强制校验</span>
      </div>
    </div>

    <div class="settings-layout">
      <aside class="side-nav">
        <button
          v-for="t in visibleTabs"
          :key="t.key"
          class="nav-item"
          :class="{ active: active === t.key }"
          @click="active = t.key"
        >
          <span class="ico"><el-icon><component :is="t.icon" /></el-icon></span>
          <span class="txt">
            <strong>{{ t.label }}</strong>
            <small>{{ t.desc }}</small>
          </span>
        </button>
        <div class="side-foot">
          <h5>安全基线</h5>
          <ul>
            <li>组织最多 5 层</li>
            <li>内置角色不可删除</li>
            <li>超管至少保留一个</li>
            <li>字段权限控制敏感成本</li>
          </ul>
        </div>
      </aside>

      <section class="content">
        <OrgPanel v-if="active === 'org'" />
        <UserPanel v-else-if="active === 'user'" />
        <AccountPanel v-else-if="active === 'account'" />
        <RolePanel v-else-if="active === 'role'" />
        <ConfigPanel v-else-if="active === 'config'" />
        <DictPanel v-else-if="active === 'dict'" />
        <NumberPanel v-else-if="active === 'number'" />
        <NoticePanel v-else-if="active === 'notice'" />
        <AuditPanel v-else-if="active === 'audit'" />
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { store } from '../api';
import OrgPanel from './system/OrgPanel.vue';
import UserPanel from './system/UserPanel.vue';
import AccountPanel from './system/AccountPanel.vue';
import RolePanel from './system/RolePanel.vue';
import ConfigPanel from './system/ConfigPanel.vue';
import DictPanel from './system/DictPanel.vue';
import NumberPanel from './system/NumberPanel.vue';
import NoticePanel from './system/NoticePanel.vue';
import AuditPanel from './system/AuditPanel.vue';

const active = ref('org');

const tabs = [
  { key: 'org', label: '组织架构', desc: '集团 / 公司 / 项目部', icon: 'OfficeBuilding', perm: 'system:org:list' },
  { key: 'user', label: '内部人员', desc: '员工账号与角色分配', icon: 'User', perm: 'system:user:list' },
  { key: 'account', label: '客户账号', desc: '客户经办人登录账号', icon: 'Avatar', perm: 'system:account:list' },
  { key: 'role', label: '角色权限', desc: '功能、数据与字段权限', icon: 'Key', perm: 'system:role:list' },
  { key: 'config', label: '参数配置', desc: '运行参数与业务开关', icon: 'SetUp', perm: 'system:config:list' },
  { key: 'dict', label: '数据字典', desc: '枚举、类型与状态字典', icon: 'Collection', perm: 'system:dict:update' },
  { key: 'number', label: '编号规则', desc: '单号前缀与流水', icon: 'Postcard', perm: 'system:number:list' },
  { key: 'notice', label: '消息模板', desc: '站内信与短信模板', icon: 'ChatDotSquare', perm: 'system:config:list' },
  { key: 'audit', label: '审计日志', desc: '全量写操作留痕', icon: 'Tickets', perm: 'system:audit:list' },
];

const visibleTabs = computed(() =>
  tabs.filter((t) => store.can(t.perm) || store.user?.perms?.includes('*')),
);
</script>

<style scoped>
.system-page { max-width: var(--dimension-1620); }
.secure {
  display: inline-flex; align-items: center; gap: var(--space-2);
  font-size: var(--font-size-xs); color: var(--color-text-secondary);
  background: var(--color-surface); border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-pill); padding: var(--dimension-6) var(--dimension-12);
}
.settings-layout { display: grid; grid-template-columns: var(--dimension-224) 1fr; gap: var(--space-4); align-items: start; }
.side-nav {
  position: sticky; top: var(--space-4);
  background: var(--color-surface);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-3);
}
.nav-item {
  width: 100%; display: flex; gap: var(--space-3); align-items: flex-start;
  border: var(--dimension-1) solid transparent; background: transparent; border-radius: var(--radius-md);
  padding: var(--space-3); cursor: pointer; text-align: left; font-family: inherit;
  transition: background-color var(--motion-base), border-color var(--motion-base);
}
.nav-item:hover { background: var(--color-surface-hover); }
.nav-item.active { background: var(--color-accent-soft); border-color: var(--color-accent); }
.ico {
  width: var(--dimension-30); height: var(--dimension-30); border-radius: var(--radius-sm);
  background: var(--color-surface-muted); color: var(--color-text-secondary);
  display: flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.nav-item.active .ico { background: var(--color-accent); color: var(--color-accent-contrast); }
.txt { display: flex; flex-direction: column; gap: var(--dimension-2); }
.txt strong { font-size: var(--font-size-sm); color: var(--color-text-primary); font-weight: 500; }
.txt small { font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.side-foot { border-top: var(--dimension-1) solid var(--color-border); margin-top: var(--space-3); padding: var(--space-3); }
.side-foot h5 { margin: 0 0 var(--space-2); font-size: var(--dimension-10); letter-spacing: var(--dimension-1); color: var(--color-text-tertiary); font-weight: 500; }
.side-foot ul { margin: 0; padding-left: var(--space-4); color: var(--color-text-tertiary); font-size: var(--dimension-10); line-height: 2; }
.content { min-width: 0; }

@media (max-width: 1180px) {
  .settings-layout { grid-template-columns: 1fr; }
  .side-nav {
    position: static;
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: var(--space-2);
    overflow: visible;
  }
  .nav-item { min-width: 0; padding: var(--space-2); gap: var(--space-2); align-items: center; }
  .nav-item .ico { width: var(--dimension-28); height: var(--dimension-28); }
  .txt small { display: none; }
  .side-foot { display: none; }
}
@media (max-width: 760px) {
  .side-nav { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>


