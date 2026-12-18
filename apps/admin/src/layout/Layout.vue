<template>
  <div class="shell" :class="{ collapsed }">
    <aside class="aside">
      <div class="logo">
        <div class="mark"><img v-if="brand.logoUrl" :src="brand.logoUrl" alt="logo" /><template v-else>{{ brand.logoText || brand.name?.slice(0, 1) }}</template></div>
        <div class="txt" v-show="!collapsed">
          <div class="name">{{ brand.name }}</div>
          <div class="desc">{{ brand.loginSubtitle }}</div>
        </div>
      </div>

      <nav class="nav">
        <div v-for="g in menus" :key="g.title" class="nav-group">
          <div class="nav-label" v-show="!collapsed">{{ g.title }}</div>
          <router-link
            v-for="m in g.items"
            :key="m.path"
            :to="m.path"
            class="nav-item"
            :class="{ active: activePath === m.path }"
            :title="collapsed ? m.title : ''"
          >
            <el-icon class="ico"><component :is="m.icon" /></el-icon>
            <span class="label" v-show="!collapsed">{{ m.title }}</span>
            <span v-if="m.path === '/bills' && todoCount" class="dot">{{ todoCount > 99 ? '99+' : todoCount }}</span>
          </router-link>
        </div>
      </nav>

      <div class="aside-foot">
        <router-link to="/settings/personal" class="foot-link" :title="collapsed ? '个性化设置' : ''">
          <el-icon><Brush /></el-icon>
          <span v-show="!collapsed">个性化设置</span>
        </router-link>
        <div class="ver" v-show="!collapsed">{{ versionText }}</div>
      </div>
    </aside>

    <div class="body">
      <header class="header">
        <div class="left">
          <button class="icon-btn" @click="collapsed = !collapsed" :title="collapsed ? '展开菜单' : '收起菜单'">
            <el-icon><Fold v-if="!collapsed" /><Expand v-else /></el-icon>
          </button>
          <div class="crumb">
            <span class="parent">{{ route.meta?.group ?? '工作台' }}</span>
            <el-icon class="sep"><ArrowRight /></el-icon>
            <span class="current">{{ routeTitle }}</span>
          </div>
        </div>
        <div class="right">
          <span class="scope">
            <el-icon><Connection /></el-icon>
            {{ '数据范围：' }}{{ scopeText }}
          </span>
          <button class="icon-btn" @click="switchTheme" :title="themeTitle">
            <el-icon><Sunny v-if="currentTheme === 'industrial'" /><Moon v-else /></el-icon>
          </button>
          <button class="icon-btn bell" @click="openTodo" title="待办">
            <el-icon><Bell /></el-icon>
            <span v-if="todoCount" class="bell-dot">{{ todoCount > 99 ? '99+' : todoCount }}</span>
          </button>
          <div class="divider"></div>
          <el-dropdown @command="onCommand" trigger="click">
            <span class="user">
              <span class="avatar">{{ avatarText }}</span>
              <span class="uinfo">
                <span class="uname">{{ store.user?.name }}</span>
                <span class="urole">{{ (store.user?.roles ?? []).slice(0, 1).join('') || '成员' }}</span>
              </span>
              <el-icon class="caret"><ArrowDown /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="personal">
                  <el-icon><Brush /></el-icon>个性化设置
                </el-dropdown-item>
                <el-dropdown-item command="me">
                  <el-icon><Lock /></el-icon>当前权限（{{ store.user?.perms.length }} 项）
                </el-dropdown-item>
                <el-dropdown-item command="logout" divided>
                  <el-icon><SwitchButton /></el-icon>退出登录
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </header>

      <main class="main">
        <router-view v-slot="{ Component }">
          <component :is="Component" />
        </router-view>
      </main>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ElMessageBox } from 'element-plus';
import { api, store } from '../api';
import { THEMES, THEME_EVENT, getTheme, toggleTheme, type ThemeId } from '../theme';
import { enterBlockOnAppear, popOnce } from '../motion';

const route = useRoute();
const router = useRouter();
const todoCount = ref(0);
const sysVersion = ref('1.0');
/** 版本号展示：开发态后端返回 dev，不要显示成「vdev」 */
const versionText = computed(() => (sysVersion.value === 'dev' ? '开发版 · 审计留痕' : `生产版 v${sysVersion.value} · 审计留痕`));
/** 头像首字：取姓名首字 */
const avatarText = computed(() => store.user?.name?.slice(0, 1) || 'U');
const collapsed = ref(false);
const currentTheme = ref<ThemeId>(getTheme());
const themeTitle = computed(() => `切换为${currentTheme.value === 'industrial' ? THEMES[1].name : THEMES[0].name}`);
const brand = reactive<any>({ name: 'EquipHire Management', shortName: 'EHM', logoText: 'EHM', logoUrl: '', loginSubtitle: '工程机械租赁一体化管理平台', labels: {} });

function switchTheme() {
  currentTheme.value = toggleTheme();
}

const allGroups = [
  {
    title: '概览',
    items: [{ path: '/dashboard', title: '工作台', icon: 'Odometer', perm: 'dashboard:view' }],
  },
  {
    title: '业务运营',
    items: [
      { path: '/customers', title: '客户管理', icon: 'OfficeBuilding', perm: 'customer:read' },
      { path: '/contracts', title: '合同管理', icon: 'Document', perm: 'contract:read' },
      { path: '/contracts/settings', title: '合同基础配置', icon: 'Files', perm: 'contract:read' },
      { path: '/orders', title: '租赁订单', icon: 'Tickets', perm: 'order:read' },
      { path: '/equipments', title: '设备台账', icon: 'Van', perm: 'equipment:read' },
      { path: '/worklogs', title: '工时与方量', icon: 'AlarmClock', perm: 'worklog:read' },
    ],
  },
  {
    title: '财务结算',
    items: [
      { path: '/settlements', title: '结算复核', icon: 'Money', perm: 'settlement:read' },
      { path: '/finance', title: '应收与核销', icon: 'Wallet', perm: 'finance:read' },
    ],
  },
  {
    title: '流程中心',
    items: [
      { path: '/bills', title: '单据与待办', icon: 'SetUp', perm: 'flow:read' },
      { path: '/designer', title: '流程设计器', icon: 'Share', perm: 'flow:design' },
    ],
  },
  {
    title: '经营分析',
    items: [{ path: '/reports', title: '经营报表', icon: 'DataLine', perm: 'report:sales' }],
  },
  {
    title: '系统管理',
    items: [
      { path: '/system', title: '系统设置', icon: 'Setting', perm: 'system:user' },
    ],
  },
];

const LABEL_KEY: Record<string, string> = {
  '/customers': 'customer', '/contracts': 'contract', '/orders': 'order', '/equipments': 'equipment',
  '/worklogs': 'worklog', '/settlements': 'settlement', '/finance': 'finance', '/reports': 'report',
};

const menus = computed(() =>
  allGroups
    .map((g) => ({ ...g, items: g.items.filter((m) => !m.perm || store.can(m.perm)).map((m) => ({ ...m, title: brand.labels?.[LABEL_KEY[m.path]] || m.title })) }))
    .filter((g) => g.items.length),
);

const activePath = computed(() => {
  const all = menus.value.flatMap((g) => g.items.map((m) => m.path)).filter((p) => isActive(p));
  return all.sort((a, b) => b.length - a.length)[0] ?? '';
});

function applyTitle() {
  const subtitle = brand.loginSubtitle || '';
  document.title = subtitle ? `${brand.name} · ${subtitle}` : brand.name;
}

async function loadBrand() {
  try {
    Object.assign(brand, await api.get('/system/branding'));
    applyTitle();
  } catch { /* keep defaults */ }
}

async function loadVersion() {
  try {
    const h = await api.get('/health');
    if (h?.version) sysVersion.value = h.version;
  } catch { /* 保留默认版本号 */ }
}

const SCOPE_TEXT: Record<string, string> = {
  ALL: '全部数据',
  ORG_AND_CHILD: '本组织及下级',
  ORG_TREE: '本组织及下级',
  ORG: '本组织',
  SELF: '本人负责',
  CUSTOM: '自定义',
};

const scopeText = computed(() => SCOPE_TEXT[store.user?.dataScope ?? 'SELF'] ?? SCOPE_TEXT.SELF);
const routeTitle = computed(() => {
  for (const g of menus.value) {
    const hit = g.items.find((m) => route.path === m.path);
    if (hit) return hit.title;
  }
  return route.meta?.title ?? '';
});

function isActive(path: string) {
  return route.path === path || route.path.startsWith(path + '/');
}

async function loadTodo() {
  if (!store.can('flow:audit')) return;
  try {
    const list = await api.get('/tasks/mine');
    todoCount.value = list.length;
  } catch {
    /* ignore */
  }
}

async function openTodo() {
  router.push('/bills');
}

async function onCommand(cmd: string) {
  if (cmd === 'logout') {
    store.logout();
    router.push('/login');
    return;
  }
  if (cmd === 'personal') {
    router.push('/settings/personal');
    return;
  }
  if (cmd === 'me') {
    ElMessageBox.alert((store.user?.perms ?? []).join('、') || '无', `角色：${(store.user?.roles ?? []).join('、') || '未分配'}`, {
      confirmButtonText: '知道了',
    });
  }
}

onMounted(() => {
  loadTodo(); loadBrand(); loadVersion();
  window.addEventListener(THEME_EVENT, syncTheme); window.addEventListener('todo:refresh', loadTodo);
  runPageMotion();
});
onBeforeUnmount(() => { window.removeEventListener(THEME_EVENT, syncTheme); window.removeEventListener('todo:refresh', loadTodo); });
watch(() => route.path, () => { loadTodo(); runPageMotion(); });

/**
 * 路由切换后的入场动效：卡片/列表行按顺序轻微错峰。
 * 只做一次性入场，不改变任何布局尺寸，避免和表格的宽度计算打架。
 *
 * 时序上要处理两件事：router-view 是 out-in 过渡（切换瞬间 DOM 里还是上一页），
 * 以及不少页面是「先骨架、后数据」。所以这里先等新页面挂上，再用 enterBlockOnAppear
 * 把之后 1.2 秒内补上来的内容也一起带入，避免内容硬切出来。
 */
const MOTION_SELECTOR = '.page > .card, .page .card:not(.card .card), .page .kpi, .page .entity-row, .page .el-table__row';

function runPageMotion() {
  const stalePage = document.querySelector<HTMLElement>('.main .page');
  let tries = 0;
  const tick = () => {
    const main = document.querySelector<HTMLElement>('.main');
    if (!main) return;
    const page = main.querySelector<HTMLElement>('.page');
    const freshPage = !!page && page !== stalePage;
    if (freshPage || tries >= 10) {
      enterBlockOnAppear(main, MOTION_SELECTOR, { step: 28, duration: 300, window: 1800 });
      popOnce(document.querySelector('.nav-item.active'), { scale: 0.97, duration: 220 });
      return;
    }
    tries += 1;
    window.setTimeout(tick, 40);
  };
  nextTick(tick);
}

function syncTheme(e: Event) {
  currentTheme.value = (e as CustomEvent<{ theme: ThemeId }>).detail.theme;
}
</script>

<style scoped>
.shell {
  display: flex;
  height: 100vh;
  background: var(--color-bg);
}

.aside {
  width: var(--sidebar-width);
  height: 100vh;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--color-sidebar);
  display: flex;
  flex-direction: column;
  transition: width var(--motion-base);
  border-right: var(--dimension-1) solid var(--color-sidebar-border);
}
.collapsed .aside { width: var(--sidebar-width-collapsed); }

.logo {
  height: var(--header-height);
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 0 var(--space-4);
  border-bottom: var(--dimension-1) solid var(--color-sidebar-border);
  flex-shrink: 0;
}
.mark {
  width: var(--dimension-36);
  height: var(--dimension-36);
  flex-shrink: 0;
  border-radius: var(--radius-sm);
  background: linear-gradient(135deg, var(--color-accent-strong), var(--color-accent));
  color: var(--color-accent-contrast);
  font-weight: var(--weight-bold);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--dimension-18);
  box-shadow: var(--shadow-xs);
}
.txt {
  min-width: 0;
}
.txt .name {
  color: var(--color-sidebar-strong);
  font-size: var(--font-size-sm);
  letter-spacing: 0;
  font-weight: var(--weight-medium);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.txt .desc {
  color: var(--color-sidebar-muted);
  font-size: var(--dimension-10);
  margin-top: var(--dimension-2);
  letter-spacing: var(--dimension-1);
  white-space: nowrap;
}

.nav {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: var(--space-3) var(--space-2);
}
.nav::-webkit-scrollbar { width: var(--dimension-4); }
.nav::-webkit-scrollbar-thumb { background: var(--color-sidebar-border); border-radius: var(--radius-pill); }

.nav-group + .nav-group { margin-top: var(--space-4); }
.nav-label {
  color: var(--color-sidebar-muted);
  font-size: var(--dimension-10-5);
  letter-spacing: var(--dimension-1-6);
  padding: 0 var(--space-3) var(--space-2);
  text-transform: uppercase;
  font-weight: var(--weight-medium);
}
.nav-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  height: var(--dimension-40);
  padding: 0 var(--space-3);
  margin-bottom: var(--dimension-2);
  border-radius: var(--radius-sm);
  color: var(--color-sidebar-text);
  font-size: var(--font-size-sm);
  transition: background-color var(--motion-base), color var(--motion-base);
  white-space: nowrap;
}
.nav-item:hover { background: var(--color-sidebar-hover); color: var(--color-sidebar-strong); }
.nav-item.active {
  background: var(--color-sidebar-active);
  color: var(--color-sidebar-active-text);
  font-weight: var(--weight-medium);
}
.nav-item.active::before {
  content: '';
  position: absolute;
  left: calc(var(--dimension-8) * -1);
  top: var(--dimension-9);
  bottom: var(--dimension-9);
  width: var(--dimension-3);
  border-radius: 0 var(--radius-pill) var(--radius-pill) 0;
  background: var(--color-accent);
}
.collapsed .nav-item { justify-content: center; padding: 0; }
.ico { font-size: var(--dimension-17); }
.dot,
.bell-dot {
  margin-left: auto;
  min-width: var(--dimension-18);
  height: var(--dimension-18);
  padding: 0 var(--dimension-5);
  border-radius: var(--radius-pill);
  background: var(--color-danger);
  color: var(--color-text-inverse);
  font-size: var(--dimension-10);
  line-height: var(--dimension-18);
  text-align: center;
}
.collapsed .dot { position: absolute; top: var(--dimension-4); right: var(--dimension-6); margin: 0; }

.aside-foot {
  border-top: var(--dimension-1) solid var(--color-sidebar-border);
  padding: var(--space-3);
  flex-shrink: 0;
}
.foot-link {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-sidebar-text);
  font-size: var(--font-size-xs);
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  transition: background-color var(--motion-base), color var(--motion-base);
}
.foot-link:hover { background: var(--color-sidebar-hover); color: var(--color-sidebar-strong); }
.collapsed .foot-link { justify-content: center; }
.ver { color: var(--color-sidebar-muted); font-size: var(--dimension-10); margin-top: var(--space-2); padding-left: var(--space-2); }

.body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.header {
  height: var(--header-height);
  flex-shrink: 0;
  background: var(--color-header);
  backdrop-filter: blur(var(--dimension-12));
  border-bottom: var(--dimension-1) solid var(--color-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 var(--space-5);
  position: relative;
  z-index: 10;
}
.left,
.right { display: flex; align-items: center; gap: var(--space-3); }
.left { min-width: 0; flex: 1; overflow: hidden; }
.right { flex-shrink: 0; }
.icon-btn {
  border: 0;
  background: transparent;
  width: var(--dimension-32);
  height: var(--dimension-32);
  border-radius: var(--radius-sm);
  color: var(--color-text-secondary);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  transition: background-color var(--motion-base), color var(--motion-base);
}
.icon-btn:hover { background: var(--color-surface-hover); color: var(--color-text-primary); }

.crumb { display: flex; align-items: center; gap: var(--space-2); font-size: var(--font-size-sm); white-space: nowrap; flex-shrink: 0; }
.crumb .parent { color: var(--color-text-tertiary); }
.crumb .sep { font-size: var(--dimension-11); color: var(--color-text-tertiary); }
.crumb .current { color: var(--color-text-primary); font-weight: var(--weight-medium); }

.scope {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-text-secondary);
  background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-pill);
  padding: var(--dimension-4) var(--dimension-10);
  font-size: var(--font-size-xs);
  white-space: nowrap;
  max-width: var(--dimension-230);
  overflow: hidden;
  text-overflow: ellipsis;
}
.bell-dot {
  position: absolute;
  top: var(--dimension-2);
  right: 0;
  margin: 0;
  min-width: var(--dimension-16);
  height: var(--dimension-16);
  line-height: var(--dimension-16);
  font-size: var(--dimension-9);
}
.divider { width: var(--dimension-1); height: var(--dimension-22); background: var(--color-border); }

.user { display: flex; align-items: center; gap: var(--space-2); cursor: pointer; padding: var(--dimension-4) var(--dimension-6); border-radius: var(--radius-sm); transition: background-color var(--motion-base); }
.user:hover { background: var(--color-surface-hover); }
.avatar {
  width: var(--dimension-32);
  height: var(--dimension-32);
  border-radius: var(--radius-sm);
  background: var(--color-avatar-bg);
  color: var(--color-avatar-text);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--font-size-sm);
  font-weight: var(--weight-medium);
}
.uinfo { display: flex; flex-direction: column; line-height: var(--line-height-snug); }
.uname { font-size: var(--font-size-sm); color: var(--color-text-primary); font-weight: var(--weight-medium); }
.urole { font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.caret { font-size: var(--dimension-11); color: var(--color-text-tertiary); }

.main { flex: 1; overflow-y: auto; background: var(--color-bg); }

@media (max-width: 1280px) {
  .scope { display: none; }
}
@media (max-width: 900px) {
  .urole { display: none; }
}
</style>

