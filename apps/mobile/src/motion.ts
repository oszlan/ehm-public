import { animate, stagger } from 'animejs';

/**
 * 移动端动效层（Anime.js 4）。
 *
 * 触屏场景的动效要更短、更轻：入场 240~320ms，位移不超过 12px，
 * 所有动画都遵循系统「减少动态效果」，并在结束后清理内联样式。
 */

export const EASE_OUT = 'outCubic';

export function prefersReduced(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function clearInline(els: Element[]) {
  els.forEach((el) => {
    const node = el as HTMLElement;
    node.style.opacity = '';
    node.style.transform = '';
    node.style.willChange = '';
  });
}

/** 页面入场：卡片/列表行按顺序错峰浮现 */
export function enterCards(root: Element | null | undefined, selector: string, opts: { step?: number; duration?: number } = {}) {
  if (!root || prefersReduced()) return;
  const els = Array.from(root.querySelectorAll<HTMLElement>(selector)).filter((el) => el.getClientRects().length > 0);
  if (!els.length) return;
  els.forEach((el) => { el.style.willChange = 'opacity, transform'; });
  const step = opts.step ?? 45;
  const duration = opts.duration ?? 320;
  const anim = animate(els, { opacity: [0, 1], translateY: [12, 0], duration, delay: stagger(step), ease: EASE_OUT });
  anim.then(() => clearInline(els));
  window.setTimeout(() => clearInline(els), step * els.length + duration + 400);
}

/** 单元素强调：切页时给底部导航图标一个轻微回弹 */
export function pop(el: Element | null | undefined, opts: { scale?: number; duration?: number } = {}) {
  if (!el || prefersReduced()) return;
  animate(el, { scale: [opts.scale ?? 0.86, 1], duration: opts.duration ?? 300, ease: EASE_OUT });
}

/** 横向进度/环形：让"占比"类图形有一点点生长感 */
export function growWidth(el: Element | null | undefined, to: string, duration = 460) {
  if (!el || prefersReduced()) return;
  animate(el, { width: ['0%', to], duration, ease: EASE_OUT });
}
