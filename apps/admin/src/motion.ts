import { animate, stagger } from 'animejs';

/**
 * 统一的界面动效层（Anime.js 4）。
 *
 * 设计约束：
 * 1. 动效只服务"看得懂发生了什么"——入场、错峰、数值变化，不做炫技式循环动画；
 * 2. 尊重系统「减少动态效果」设置，命中时全部降级为静态；
 * 3. 所有动画都带兜底复位，动画被打断（路由快速切换/组件卸载）也不会把元素留在透明态。
 */

export const EASE_OUT = 'outCubic';

/** 系统是否要求减少动态效果 */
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

/**
 * 页面入场（适配异步首屏）：先动当前已有的块，之后在 window 毫秒内出现的块也逐个补入场。
 *
 * 后台很多页面是「先骨架、后数据」，一次性 querySelector 只能动到骨架，
 * 真正的内容会硬切出来。这里用 MutationObserver 兜住后到的节点，窗口结束即断开，
 * 不会长期占着观察器，也不会让用户滚页面时每滚一下都在动。
 */
export function enterBlockOnAppear(root: Element | null | undefined, items: string, opts: { step?: number; duration?: number; window?: number } = {}) {
  if (!root || prefersReduced()) return;
  const step = opts.step ?? 40;
  const duration = opts.duration ?? 340;
  const seen = new WeakSet<Element>();
  const run = (els: Element[]) => {
    const fresh = els.filter((el) => !seen.has(el) && el.getClientRects().length > 0) as HTMLElement[];
    if (!fresh.length) return;
    fresh.forEach((el) => { seen.add(el); el.style.willChange = 'opacity, transform'; });
    const anim = animate(fresh, {
      opacity: [0, 1],
      translateY: [10, 0],
      duration,
      delay: stagger(step),
      ease: EASE_OUT,
    });
    anim.then(() => clearInline(fresh));
    window.setTimeout(() => clearInline(fresh), step * fresh.length + duration + 400);
  };
  const initial = Array.from(root.querySelectorAll(items));
  if (initial.length) run(initial);
  else animate(root, { opacity: [0.4, 1], translateY: [6, 0], duration, ease: EASE_OUT });

  const mo = new MutationObserver(() => run(Array.from(root.querySelectorAll(items))));
  mo.observe(root, { childList: true, subtree: true });
  window.setTimeout(() => mo.disconnect(), opts.window ?? 1200);
}

/** 单元素强调：用于"切换完成/数据刷新"这类需要一次呼吸感的时机 */
export function popOnce(el: Element | null | undefined, opts: { scale?: number; duration?: number } = {}) {
  if (!el || prefersReduced()) return;
  animate(el, {
    scale: [opts.scale ?? 0.94, 1],
    opacity: [0.6, 1],
    duration: opts.duration ?? 260,
    ease: EASE_OUT,
  });
}

/** 进度条 / 环形图的绘制感：宽度或自定义属性从 0 长到目标值 */
export function growWidth(el: Element | null | undefined, to: string, duration = 520) {
  if (!el || prefersReduced()) return;
  animate(el, { width: ['0%', to], duration, ease: EASE_OUT });
}
