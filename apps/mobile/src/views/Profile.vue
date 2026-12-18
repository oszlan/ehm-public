<template>
  <div class="m-page">
    <section class="profile-hero">
      <div class="profile-avatar">{{ avatarText }}</div>
      <div class="m-grow">
        <p class="m-eyebrow">{{ isStaff ? '员工账号' : '客户账号' }}</p>
        <h1>{{ u.name || store.user?.name }}</h1>
        <p>{{ roleText }} · {{ u.username || '' }}</p>
      </div>
      <span class="profile-badge"><MIcon name="shield" :size="14" />已认证</span>
    </section>

    <div class="profile-stats">
      <div class="profile-stat"><strong>{{ store.todoCount }}</strong><span>待办</span></div>
      <div class="profile-stat"><strong>{{ queueCount }}</strong><span>{{ '离线队列' }}</span></div>
      <div class="profile-stat"><strong>{{ permText }}</strong><span>{{ '功能权限' }}</span></div>
    </div>

    <section class="m-section">
      <div class="m-section-head"><h2>界面主题</h2><span class="m-meta">与后台账号偏好同步</span></div>
      <div class="theme-grid">
        <button class="theme-card" :class="{ 'is-on': theme === 'industrial' }" @click="chooseTheme('industrial')">
          <div class="theme-preview industrial">
            <span class="tp-bar"></span><span class="tp-line"></span><span class="tp-line is-short"></span>
            <span class="tp-cards"><i></i><i></i></span>
          </div>
          <span class="theme-card-label"><strong>{{ '工业黄黑' }}</strong><span v-if="theme === 'industrial'">{{ '使用中' }}</span></span>
        </button>
        <button class="theme-card" :class="{ 'is-on': theme === 'tech' }" @click="chooseTheme('tech')">
          <div class="theme-preview tech">
            <span class="tp-bar"></span><span class="tp-line"></span><span class="tp-line is-short"></span>
            <span class="tp-cards"><i></i><i></i></span>
          </div>
          <span class="theme-card-label"><strong>{{ '科技蓝绿' }}</strong><span v-if="theme === 'tech'">{{ '使用中' }}</span></span>
        </button>
      </div>
    </section>

    <section class="m-section">
      <div class="m-section-head"><h2>业务入口</h2></div>
      <div class="m-card menu-card">
        <button v-if="can('contract:list')" class="menu-row" @click="$router.push('/contracts')">
          <span class="menu-icon"><MIcon name="file" :size="18" /></span>
          <span class="menu-text"><strong>我的合同</strong><span>合同归档、履约期与押金</span></span>
          <MIcon name="arrowRight" :size="16" />
        </button>
        <button v-if="can('equipment:list')" class="menu-row" @click="$router.push('/equipments')">
          <span class="menu-icon"><MIcon name="truck" :size="18" /></span>
          <span class="menu-text"><strong>我的设备</strong><span>设备档案、状态与所在项目</span></span>
          <MIcon name="arrowRight" :size="16" />
        </button>
        <button v-if="can('finance:receivable:list')" class="menu-row" @click="$router.push('/bills')">
          <span class="menu-icon"><MIcon name="wallet" :size="18" /></span>
          <span class="menu-text"><strong>账单与收款</strong><span>应收、回款与核销进度</span></span>
          <MIcon name="arrowRight" :size="16" />
        </button>
        <button v-if="can('finance:invoice:list')" class="menu-row" @click="$router.push('/invoices')">
          <span class="menu-icon"><MIcon name="receipt" :size="18" /></span>
          <span class="menu-text"><strong>发票</strong><span>开票记录与票据状态</span></span>
          <MIcon name="arrowRight" :size="16" />
        </button>
        <button class="menu-row" @click="$router.push('/messages')">
          <span class="menu-icon"><MIcon name="chat" :size="18" /></span>
          <span class="menu-text"><strong>消息中心</strong><span>审批待办与业务提醒</span></span>
          <MIcon name="arrowRight" :size="16" />
        </button>
      </div>
    </section>

    <section class="m-section">
      <div class="m-section-head"><h2>账号与安全</h2></div>
      <div class="m-card menu-card">
        <div class="menu-row">
          <span class="menu-icon"><MIcon name="user" :size="18" /></span>
          <span class="menu-text"><strong>登录账号</strong><span>{{ u.username || '—' }}</span></span>
          <span class="m-pill tone-muted">{{ isStaff ? '员工' : '客户' }}</span>
        </div>
        <button v-if="isStaff" class="menu-row" @click="$router.push('/change-password')">
          <span class="menu-icon"><MIcon name="lock" :size="18" /></span>
          <span class="menu-text"><strong>修改口令</strong><span>建议定期更换，避免共享账号</span></span>
          <MIcon name="arrowRight" :size="16" />
        </button>
        <button v-if="queueCount" class="menu-row" @click="syncOffline">
          <span class="menu-icon"><MIcon name="refresh" :size="18" /></span>
          <span class="menu-text"><strong>离线队列</strong><span>{{ queueCount }} 条报工等待补传</span></span>
          <span class="m-pill tone-warning">去同步</span>
        </button>
        <div class="menu-row">
          <span class="menu-icon"><MIcon name="shield" :size="18" /></span>
          <span class="menu-text"><strong>数据范围</strong><span>{{ scopeText }} · 组织 {{ (u.orgIds || []).join('、') || '—' }}</span></span>
        </div>
      </div>
    </section>

    <section class="m-section">
      <button class="logout-btn" @click="logout"><MIcon name="logout" :size="18" />退出登录</button>
      <p class="profile-version">EquipHire Management 随身工作台 v3.0 · 生产版</p>
    </section>
  </div></template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { showSuccessToast, showToast } from 'vant';
import MIcon from '../components/MIcon.vue';
import { api, offline, store } from '../api';
import { getTheme, setTheme, type ThemeId } from '../theme';

const router = useRouter();
const isStaff = store.user?.type !== 'CUSTOMER';
const u = reactive<any>({});
const theme = ref<ThemeId>(getTheme());
const queueCount = ref(offline.count());

const avatarText = computed(() => (u.name || store.user?.name || 'E').slice(0, 1));
const permText = computed(() => {
  const perms = u.perms || store.user?.perms || [];
  return perms.includes('*') ? '全部' : String(perms.length);
});
// 角色码 → 中文角色名，不把枚举直接抛给用户
const ROLE_ZH: Record<string, string> = {
  SUPER_ADMIN: '超级管理员', ADMIN: '系统管理员', SALES: '业务员', PM: '项目经理',
  FINANCE: '财务', OPS_DIRECTOR: '运营总监', GM: '总经理',
  CUSTOMER_ADMIN: '客户管理员', CUSTOMER_OPERATOR: '客户经办人',
};
const roleText = computed(() => {
  const roles = (u.roles || store.user?.roles || []).map((r: string) => ROLE_ZH[r] ?? r);
  return roles.join(' / ') || (isStaff ? '员工' : '客户');
});

/** 数据范围枚举 → 中文，避免直接把 SELF/ORG 之类的码值抛给用户 */
const SCOPE_ZH: Record<string, string> = {
  ALL: '全部数据', ORG: '本组织及下级', ORG_ONLY: '本组织', SELF: '本人',
  CUSTOMER: '本客户', PROJECT: '本项目', DEPT: '本部门',
};
const scopeText = computed(() => {
  const list = (u.dataScopes || store.user?.dataScopes || []) as string[];
  if (!list.length) return '本人';
  return list.map((s) => SCOPE_ZH[s] ?? s).join(' / ');
});

function can(code: string) { return store.can(code); }

function chooseTheme(t: ThemeId) {
  theme.value = t;
  setTheme(t);
  showSuccessToast(t === 'industrial' ? '已切换为工业黄黑' : '已切换为科技蓝绿');
}

async function syncOffline() {
  try {
    const r = await offline.sync();
    queueCount.value = offline.count();
    showSuccessToast(`已同步 ${r.accepted} 条`);
  } catch (e: any) { showToast(e.message); }
}

function logout() { store.logout(); router.replace('/login'); }

onMounted(async () => {
  try { Object.assign(u, await api.get('/profile')); } catch { /* 使用登录缓存 */ }
});
</script>

<style scoped>
.profile-badge { flex: none; align-self: flex-start; display: inline-flex; align-items: center; gap: var(--m-space-1); height: var(--m-space-6); padding: 0 var(--m-space-2); border-radius: var(--m-radius-pill); background: var(--m-on-command-soft); border: var(--m-border-width) solid var(--m-on-command-strong); font-size: var(--m-font-2xs); color: var(--m-command-text); }
.profile-stats { margin: var(--m-space-3) var(--m-page-padding) 0; display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--m-space-2); }
.menu-row { width: 100%; text-align: left; border: 0; background: transparent; }
.tp-line.is-short { width: 56%; }
.logout-btn { width: 100%; height: var(--m-space-9); border-radius: var(--m-radius-control); border: var(--m-border-width) solid var(--m-danger-soft); background: var(--m-danger-soft); color: var(--m-danger); font-size: var(--m-font-sm); font-weight: var(--m-weight-semibold); display: flex; align-items: center; justify-content: center; gap: var(--m-space-2); }
.profile-version { margin: var(--m-space-4) 0 var(--m-space-2); text-align: center; font-size: var(--m-font-2xs); color: var(--m-text-weak); }
</style>
