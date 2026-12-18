<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h2>个性化设置</h2>
        <div class="sub">
          主题只影响当前浏览器，所有颜色、间距、圆角与阴影均由设计令牌驱动。切换后立即生效，可随时恢复默认。
        </div>
      </div>
      <div class="page-head-actions">
        <el-button plain @click="reset">恢复默认</el-button>
      </div>
    </div>

    <section class="block">
      <div class="block-head">
        <div>
          <h3>界面主题</h3>
          <p>两套主题共用同一套组件与信息层级，仅替换色彩令牌。</p>
        </div>
        <span class="current">当前：{{ currentName }}</span>
      </div>

      <div class="theme-grid">
        <button
          v-for="t in THEMES"
          :key="t.id"
          class="theme-card"
          :class="{ selected: theme === t.id }"
          @click="choose(t.id)"
        >
          <div class="preview" :style="{ background: t.preview.bg }">
            <div class="p-side" :style="{ background: t.preview.side }">
              <i class="p-logo" :style="{ background: t.preview.accent }"></i>
              <i v-for="n in 5" :key="n" class="p-nav" :class="{ on: n === 2 }" :style="n === 2 ? { background: t.preview.accent } : {}"></i>
            </div>
            <div class="p-main">
              <div class="p-top" :style="{ background: t.preview.surface, borderColor: t.preview.bg }"></div>
              <div class="p-body">
                <div class="p-kpis">
                  <span v-for="n in 3" :key="n" class="p-kpi" :style="{ background: t.preview.surface }">
                    <i :style="{ background: t.preview.accent, width: n === 1 ? '60%' : '40%' }"></i>
                  </span>
                </div>
                <div class="p-card" :style="{ background: t.preview.surface }">
                  <i class="line" :style="{ background: t.preview.line, opacity: 'var(--opacity-line-strong)' }"></i>
                  <i class="line short" :style="{ background: t.preview.line, opacity: 'var(--opacity-line)' }"></i>
                  <i class="line" :style="{ background: t.preview.line, opacity: 'var(--opacity-line-soft)' }"></i>
                </div>
              </div>
            </div>
          </div>
          <div class="meta">
            <div class="meta-top">
              <strong>{{ t.name }}</strong>
              <el-icon v-if="theme === t.id" class="check"><CircleCheckFilled /></el-icon>
            </div>
            <div class="tagline">{{ t.tagline }}</div>
            <p>{{ t.description }}</p>
            <div class="swatches">
              <i v-for="c in t.swatches" :key="c" :style="{ background: c }"></i>
            </div>
          </div>
        </button>
      </div>
    </section>

    <section class="block">
      <div class="block-head">
        <div>
          <h3>信息密度</h3>
          <p>影响表格行高、控件高度与页面间距，不改变字号层级。</p>
        </div>
      </div>
      <div class="density-row">
        <div class="segmented" role="radiogroup" aria-label="信息密度">
          <button
            v-for="opt in densityOptions"
            :key="opt.value"
            class="seg-item"
            :class="{ active: density === opt.value }"
            role="radio"
            :aria-checked="density === opt.value"
            @click="chooseDensity(opt.value)"
          >
            <span>{{ opt.label }}</span>
            <small>{{ opt.desc }}</small>
          </button>
        </div>
        <div class="density-preview">
          <div class="dp-row header">
            <span>设备编号</span><span>机型</span><span>状态</span>
          </div>
          <div v-for="n in 3" :key="n" class="dp-row">
            <span>EQ-2026-00{{ n }}</span><span>挖掘机</span><span class="ok">在租</span>
          </div>
        </div>
      </div>
    </section>

    <section class="block">
      <div class="block-head">
        <div>
          <h3>品牌与登录页</h3>
          <p>系统名称、登录页标题和背景对全部用户生效；修改需「系统参数维护」权限。留空时使用默认文案。</p>
        </div>
        <el-button type="primary" :loading="saving" :disabled="!canEdit" @click="saveBrand">保存品牌设置</el-button>
      </div>
      <el-form :model="brand" label-width="136px" :disabled="!canEdit" class="brand-form">
        <div class="form-grid">
          <el-form-item label="系统名称"><el-input v-model="brand['system.name']" maxlength="30" /></el-form-item>
          <el-form-item label="系统简称"><el-input v-model="brand['system.shortName']" maxlength="10" /></el-form-item>
          <el-form-item label="Logo 文字"><el-input v-model="brand['system.logoText']" maxlength="4" /></el-form-item>
          <el-form-item label="Logo 图片 URL"><el-input v-model="brand['system.logoUrl']" /></el-form-item>
          <el-form-item label="登录页标题"><el-input v-model="brand['login.title']" maxlength="40" /></el-form-item>
          <el-form-item label="登录页副标题"><el-input v-model="brand['login.subtitle']" maxlength="60" /></el-form-item>
          <el-form-item label="登录背景图 URL"><el-input v-model="brand['login.bgUrl']" /></el-form-item>
          <el-form-item label="登录公告"><el-input v-model="brand['login.notice']" maxlength="120" /></el-form-item>
          <el-form-item label="版权信息"><el-input v-model="brand['system.copyright']" maxlength="80" /></el-form-item>
          <el-form-item label="演示账号提示"><el-switch v-model="brand['login.showDemoAccounts']" active-value="true" inactive-value="false" /></el-form-item>
        </div>
      </el-form>
    </section>

    <section class="block">
      <div class="block-head">
        <div>
          <h3>菜单与标签名称</h3>
          <p>按企业习惯重命名业务模块，左侧菜单、面包屑与页面标题统一读取。留空恢复默认。</p>
        </div>
        <el-button type="primary" :loading="saving" :disabled="!canEdit" @click="saveBrand">保存标签设置</el-button>
      </div>
      <el-form :model="brand" label-width="136px" :disabled="!canEdit" class="brand-form">
        <div class="form-grid">
          <el-form-item v-for="l in LABELS" :key="l.key" :label="l.label">
            <el-input v-model="brand[l.key]" :placeholder="l.placeholder" maxlength="12" />
          </el-form-item>
        </div>
      </el-form>
    </section>

    <section class="block">
      <div class="block-head">
        <div><h3>令牌说明</h3><p>供后续页面与组件统一引用，禁止在组件内写死颜色值。</p></div>
      </div>
      <div class="token-list">
        <div v-for="tk in tokenRows" :key="tk.name" class="token-row">
          <code>{{ tk.name }}</code>
          <span class="sample" :style="tk.style"></span>
          <span class="token-desc">{{ tk.desc }}</span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { ElMessage } from 'element-plus';
import { api, store } from '../api';
import { THEMES, getDensity, getTheme, setDensity, setTheme, type Density, type ThemeId } from '../theme';

const theme = ref<ThemeId>(getTheme());
const density = ref<Density>(getDensity());
const saving = ref(false);
const canEdit = computed(() => store.can('system:config:update'));
const brand = reactive<Record<string, string>>({ 'login.showDemoAccounts': 'false' });
const LABELS = [
  { key: 'ui.label.customer', label: '客户模块', placeholder: '客户管理' },
  { key: 'ui.label.contract', label: '合同模块', placeholder: '合同管理' },
  { key: 'ui.label.order', label: '订单模块', placeholder: '租赁订单' },
  { key: 'ui.label.equipment', label: '设备模块', placeholder: '设备台账' },
  { key: 'ui.label.worklog', label: '工时模块', placeholder: '工时与方量' },
  { key: 'ui.label.settlement', label: '结算模块', placeholder: '结算复核' },
  { key: 'ui.label.finance', label: '财务模块', placeholder: '应收与核销' },
  { key: 'ui.label.report', label: '报表模块', placeholder: '经营报表' },
];
const BRAND_KEYS = ['system.name','system.shortName','system.logoText','system.logoUrl','system.copyright','login.title','login.subtitle','login.bgUrl','login.notice','login.showDemoAccounts', ...LABELS.map((l) => l.key)];

async function loadBrand() {
  const rows = (await api.get('/system/configs')) ?? [];
  for (const k of BRAND_KEYS) brand[k] = '';
  rows.filter((r: any) => BRAND_KEYS.includes(r.key)).forEach((r: any) => {
    brand[r.key] = typeof r.value === 'boolean' ? String(r.value) : (r.value ?? '');
  });
  if (!brand['login.showDemoAccounts']) brand['login.showDemoAccounts'] = 'false';
}
async function saveBrand() {
  if (!canEdit.value) return;
  saving.value = true;
  try {
    const items = BRAND_KEYS.map((key) => ({ key, value: brand[key] ?? '' }));
    await api.put('/system/configs', { items });
    ElMessage.success('品牌与标签设置已保存，刷新页面后全站生效');
  } finally { saving.value = false; }
}

const currentName = computed(() => THEMES.find((t) => t.id === theme.value)?.name ?? '');
const densityOptions = [
  { label: '舒适', value: 'comfortable', desc: '默认行高 48px' },
  { label: '紧凑', value: 'compact', desc: '默认行高 40px' },
];

const tokenRows = [
  { name: '--color-accent', desc: '主强调色：主按钮、选中态、关键数字', style: { background: 'var(--color-accent)' } },
  { name: '--color-sidebar', desc: '侧边导航底色', style: { background: 'var(--color-sidebar)' } },
  { name: '--color-bg', desc: '页面底色', style: { background: 'var(--color-bg)' } },
  { name: '--color-surface', desc: '卡片与表格表面', style: { background: 'var(--color-surface)' } },
  { name: '--color-text-primary', desc: '一级文字', style: { background: 'var(--color-text-primary)' } },
  { name: '--color-border', desc: '默认描边与分隔线', style: { background: 'var(--color-border)' } },
  { name: '--radius-lg', desc: '卡片圆角 16px', style: { background: 'var(--color-surface-muted)', border: 'var(--dimension-1) solid var(--color-border)' } },
  { name: '--shadow-xs', desc: '卡片默认阴影', style: { background: 'var(--color-surface)', boxShadow: 'var(--shadow-xs)' } },
];

function choose(id: ThemeId) {
  theme.value = id;
  setTheme(id);
  ElMessage.success(`已切换为「${THEMES.find((t) => t.id === id)?.name}」`);
}

function chooseDensity(d: Density) {
  density.value = d;
  setDensity(d);
}

function reset() {
  theme.value = 'industrial';
  density.value = 'comfortable';
  setTheme('industrial');
  setDensity('comfortable');
  ElMessage.success('已恢复默认主题与密度');
}
onMounted(loadBrand);
</script>

<style scoped>
.block {
  background: var(--color-surface);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-lg);
  padding: var(--space-5);
  margin-bottom: var(--space-5);
}
.block-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-4);
}
.block-head h3 {
  margin: 0;
  font-size: var(--font-size-lg);
  color: var(--color-text-primary);
  font-weight: 500;
}
.block-head p {
  margin: var(--space-1) 0 0;
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  line-height: 1.7;
}
.current {  font-size: var(--font-size-xs);
  color: var(--color-text-secondary);
  background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-pill);
  padding: var(--dimension-4) var(--dimension-10);
  white-space: nowrap;
}

.brand-form .form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 var(--space-5); }
.brand-form :deep(.el-form-item__label) { white-space: nowrap; overflow: visible; }
.brand-form :deep(.el-form-item) { margin-bottom: var(--space-3); }
@media (max-width: 1080px) { .brand-form .form-grid { grid-template-columns: 1fr; } }

.theme-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4);
}
.theme-card {
  text-align: left;
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  padding: var(--space-3);
  cursor: pointer;
  transition: border-color var(--motion-base), box-shadow var(--motion-base), transform var(--motion-base);
  font-family: inherit;
}
.theme-card:hover {
  border-color: var(--color-border-strong);
  box-shadow: var(--shadow-sm);
}
.theme-card.selected {
  border-color: var(--color-accent);
  box-shadow: var(--shadow-focus), var(--shadow-sm);
}
.preview {
  display: flex;
  height: var(--dimension-168);
  border-radius: var(--radius-md);
  overflow: hidden;
  border: var(--dimension-1) solid var(--color-border);
}
.p-side {
  width: 22%;
  padding: var(--dimension-8) var(--dimension-6);
  display: flex;
  flex-direction: column;
  gap: var(--dimension-5);
}
.p-logo {
  width: var(--dimension-16);
  height: var(--dimension-16);
  border-radius: var(--radius-xs);
  margin-bottom: var(--dimension-6);
}
.p-nav {
  height: var(--dimension-6);
  width: 78%;
  border-radius: var(--radius-pill);
  background: var(--color-preview-overlay);
}
.p-nav.on { width: 88%; }
.p-main { flex: 1; display: flex; flex-direction: column; }
.p-top { height: var(--dimension-18); border-bottom: var(--dimension-1) solid; }
.p-body { padding: var(--dimension-8); display: flex; flex-direction: column; gap: var(--dimension-7); }
.p-kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--dimension-6); }
.p-kpi { height: var(--dimension-38); border-radius: var(--radius-xs); display: flex; align-items: flex-end; padding: var(--dimension-5); box-shadow: var(--shadow-xs); }
.p-kpi i { display: block; height: var(--dimension-5); border-radius: var(--radius-pill); }
.p-card {
  flex: 1;
  border-radius: var(--radius-xs);
  padding: var(--dimension-7);
  display: flex;
  flex-direction: column;
  gap: var(--dimension-5);
  box-shadow: var(--shadow-xs);
}
.p-card .line { display: block; height: var(--dimension-5); border-radius: var(--radius-pill); }
.p-card .line.short { width: 62%; }

.meta { padding: var(--space-3) var(--space-2) var(--space-1); }
.meta-top { display: flex; align-items: center; justify-content: space-between; }
.meta strong { font-size: var(--font-size-base); color: var(--color-text-primary); }
.meta .check { color: var(--color-accent); font-size: var(--dimension-17); }
.tagline {
  font-size: var(--font-size-xs);
  color: var(--color-accent-strong);
  margin-top: var(--dimension-2);
  letter-spacing: var(--dimension-0-5);
}
.meta p { color: var(--color-text-tertiary); font-size: var(--font-size-xs); line-height: 1.7; margin: var(--space-2) 0; }
.swatches { display: flex; gap: var(--dimension-4); }
.swatches i { width: var(--dimension-20); height: var(--dimension-8); border-radius: var(--radius-pill); border: var(--dimension-1) solid var(--color-border); }

.density-row { display: grid; grid-template-columns: var(--dimension-320) 1fr; gap: var(--space-5); align-items: start; }
.segmented {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-md);
  padding: var(--space-2);
}
.seg-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--dimension-2);
  text-align: left;
  border: var(--dimension-1) solid transparent;
  background: transparent;
  border-radius: var(--radius-sm);
  padding: var(--space-3);
  cursor: pointer;
  font-family: inherit;
  color: var(--color-text-secondary);
  transition: background-color var(--motion-base), border-color var(--motion-base);
}
.seg-item:hover { background: var(--color-surface-hover); }
.seg-item.active {
  background: var(--color-surface);
  border-color: var(--color-accent);
  color: var(--color-text-primary);
  box-shadow: var(--shadow-xs);
}
.seg-item span { font-size: var(--font-size-sm); font-weight: 500; }
.seg-item small { font-size: var(--dimension-10); color: var(--color-text-tertiary); }
.density-item { display: flex; flex-direction: column; align-items: flex-start; line-height: 1.3; padding: var(--dimension-2) 0; }
.density-item span { font-size: var(--font-size-sm); }
.density-item small { font-size: var(--dimension-10); color: var(--color-text-tertiary); margin-top: var(--dimension-2); }
.density-preview {
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-md);
  overflow: hidden;
}
.dp-row {
  display: grid;
  grid-template-columns: 1.4fr 1fr 0.6fr;
  gap: var(--space-3);
  align-items: center;
  height: var(--row-height);
  padding: 0 var(--space-4);
  border-bottom: var(--dimension-1) solid var(--color-border);
  font-size: var(--font-size-sm);
  color: var(--color-text-secondary);
}
.dp-row:last-child { border-bottom: 0; }
.dp-row.header {
  height: var(--dimension-40);
  background: var(--color-surface-muted);
  color: var(--color-text-tertiary);
  font-size: var(--font-size-xs);
  font-weight: 500;
}
.dp-row .ok { color: var(--color-success); }

.token-list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3) var(--space-5); }
.token-row { display: flex; align-items: center; gap: var(--space-3); font-size: var(--font-size-xs); }
.token-row code {
  font-family: var(--font-mono);
  color: var(--color-text-primary);
  background: var(--color-surface-muted);
  border: var(--dimension-1) solid var(--color-border);
  border-radius: var(--radius-xs);
  padding: var(--dimension-2) var(--dimension-6);
  min-width: var(--dimension-168);
}
.sample { width: var(--dimension-22); height: var(--dimension-22); border-radius: var(--radius-xs); flex-shrink: 0; }
.token-desc { color: var(--color-text-tertiary); }

@media (max-width: 1080px) {
  .theme-grid, .density-row, .token-list { grid-template-columns: 1fr; }
}
</style>




