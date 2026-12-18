import { createApp } from 'vue';
import ElementPlus, { ElDialog, ElDrawer, ElMessage } from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import './styles/tokens.css';
import './style.css';
import * as Icons from '@element-plus/icons-vue';
import App from './App.vue';
import { router } from './router';
import { initTheme } from './theme';

initTheme();

// 部分受限渲染环境（内置浏览器 / 离屏渲染器）下 requestAnimationFrame 的回调不会被触发，
// 而 Vue <Transition> 的 nextFrame 依赖双 rAF 推进离开阶段，rAF 不来就会让弹窗 / 抽屉
// 一直卡在 leave-active，afterLeave 不执行、组件不关闭。这里把 rAF 降级为 setTimeout 驱动，
// 保证过渡收尾回调在任何渲染环境下都能正常跑通。
(() => {
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let nextId = 0;
  window.requestAnimationFrame = (callback: FrameRequestCallback) => {
    const id = ++nextId;
    const handle = setTimeout(() => {
      timers.delete(id);
      callback(performance.now());
    }, 16);
    timers.set(id, handle);
    return id;
  };
  window.cancelAnimationFrame = (id: number) => {
    const handle = timers.get(id);
    if (handle) {
      clearTimeout(handle);
      timers.delete(id);
    }
  };
})();

// 给 Element Plus 弹窗 / 抽屉的过渡显式指定 JS 时长：即便渲染器把 CSS 过渡结束事件
// 抑制掉，Vue 也会改用定时器收尾，避免收尾回调悬空。
ElDialog.props.transition.default = { name: 'dialog-fade', duration: 120 };
// ElDrawer 未暴露 transition 属性，统一补一个显式时长配置（其内部 Transition 会读取同名配置）。
(ElDrawer.props as Record<string, unknown>).transition = {
  type: [String, Object],
  default: { name: 'drawer-fade', duration: 120 },
};

const app = createApp(App);
app.use(ElementPlus, { locale: zhCn });
for (const [name, comp] of Object.entries(Icons)) app.component(name, comp as any);
app.use(router);

// 兜底：任何未被页面 catch 的接口异常都要给出可见提示，
// 避免出现「按钮点了没反应」（实际是请求失败但没人提示）。
window.addEventListener('unhandledrejection', (event) => {
  const reason: any = (event as PromiseRejectionEvent).reason;
  if (reason === 'cancel' || reason === 'close') return;
  if (reason?.name === 'NavigationDuplicated') return;
  const msg = String(reason?.message ?? reason ?? '').trim();
  if (!msg) return;
  ElMessage.closeAll();
  ElMessage.error(msg.slice(0, 160));
});

app.mount('#app');
