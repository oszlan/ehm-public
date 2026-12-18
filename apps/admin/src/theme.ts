/**
 * 主题令牌与个性化设置。
 * 所有颜色、圆角、阴影、间距均通过 tokens.css 的 CSS 变量下发，
 * 组件内禁止硬编码色值。
 */
export type ThemeId = 'industrial' | 'tech';
export type Density = 'comfortable' | 'compact';

const THEME_KEY = 'equiphare_theme';
const DENSITY_KEY = 'equiphare_density';
export const THEME_EVENT = 'equiphare:theme';

export const THEMES: Array<{
  id: ThemeId;
  name: string;
  tagline: string;
  description: string;
  swatches: string[];
  preview: { bg: string; side: string; accent: string; surface: string; line: string };
}> = [
  {
    id: 'industrial',
    name: '工业深色黄黑',
    tagline: '矿山现场 · 夜间耐用',
    description: '黑灰骨架配工业黄，强光、粉尘和夜间环境仍保持清晰辨识，延续原有黄色品牌识别。',
    swatches: ['#1A1D22', '#D4A520', '#121417', '#20242B'],
    preview: { bg: '#121417', side: '#1A1D22', accent: '#D4A520', surface: '#20242B', line: '#CBD5E1' },
  },
  {
    id: 'tech',
    name: '科技浅色蓝绿',
    tagline: '数据后台 · 轻盈低疲劳',
    description: '白底蓝绿点缀，Soft UI 轻面板，适合办公室财务、经营分析与长时间审批。',
    swatches: ['#FFFFFF', '#407BFF', '#F5F7FC', '#36B37E'],
    preview: { bg: '#F5F7FC', side: '#FFFFFF', accent: '#407BFF', surface: '#FFFFFF', line: '#667085' },
  },
];

export function getTheme(): ThemeId {
  return localStorage.getItem(THEME_KEY) === 'tech' ? 'tech' : 'industrial';
}

export function getDensity(): Density {
  return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable';
}

export function applyTheme(theme: ThemeId = getTheme(), density: Density = getDensity()) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.density = density;
  localStorage.setItem(THEME_KEY, theme);
  localStorage.setItem(DENSITY_KEY, density);
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { theme, density } }));
}

export function setTheme(theme: ThemeId) {
  applyTheme(theme, getDensity());
}

export function setDensity(density: Density) {
  applyTheme(getTheme(), density);
}

export function toggleTheme(): ThemeId {
  const next: ThemeId = getTheme() === 'tech' ? 'industrial' : 'tech';
  setTheme(next);
  return next;
}

export function initTheme() {
  applyTheme();
}
