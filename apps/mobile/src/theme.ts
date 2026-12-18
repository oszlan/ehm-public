/**
 * 移动端主题：与后台共用同一 localStorage 键，登录后/切换后保持一致。
 */
export type ThemeId = 'industrial' | 'tech';

const THEME_KEY = 'equiphare_theme';
const DENSITY_KEY = 'equiphare_density';
export const THEME_EVENT = 'equiphare:theme';

export function getTheme(): ThemeId {
  return localStorage.getItem(THEME_KEY) === 'tech' ? 'tech' : 'industrial';
}

export function applyTheme(theme: ThemeId = getTheme()) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.density = localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable';
  localStorage.setItem(THEME_KEY, theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    const surface = getComputedStyle(document.documentElement).getPropertyValue('--m-bg').trim();
    if (surface) meta.setAttribute('content', surface);
  }
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: { theme } }));
}

export function setTheme(theme: ThemeId) {
  applyTheme(theme);
}

export function toggleTheme(): ThemeId {
  const next: ThemeId = getTheme() === 'tech' ? 'industrial' : 'tech';
  setTheme(next);
  return next;
}
