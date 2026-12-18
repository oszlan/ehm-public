import { createApp } from 'vue';
import { createRouter, createWebHashHistory } from 'vue-router';
import Vant, { Locale } from 'vant';
import 'vant/lib/index.css';
import zhCN from 'vant/es/locale/lang/zh-CN';
import App from './App.vue';
import './style.css';
import { store } from './api';
import { applyTheme } from './theme';

applyTheme();

// Vant 内置文案（选择器确认/取消、加载提示等）统一走中文
Locale.use('zh-CN', zhCN);

// 部分受限渲染环境下 requestAnimationFrame 回调不触发，Vue <Transition> 的 nextFrame
// 依赖双 rAF 推进，弹层会卡在 leave-active 无法关闭。这里把 rAF 降级为 setTimeout 驱动。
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

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', component: () => import('./views/Login.vue'), meta: { title: '登录' } },
    { path: '/', redirect: '/home' },
    { path: '/home', component: () => import('./views/Home.vue'), meta: { title: '随身工作台' } },
    { path: '/orders', component: () => import('./views/Orders.vue'), meta: { title: '我的订单' } },
    { path: '/orders/:id', component: () => import('./views/OrderDetail.vue'), meta: { title: '订单详情', back: true } },
    { path: '/submit', component: () => import('./views/Submit.vue'), meta: { title: '需求提单' } },
    { path: '/worklog', component: () => import('./views/Worklog.vue'), meta: { title: '工时填报' } },
    { path: '/todo', component: () => import('./views/Todo.vue'), meta: { title: '待办审批' } },
    { path: '/contracts', component: () => import('./views/Contracts.vue'), meta: { title: '我的合同', back: true } },
    { path: '/equipments', component: () => import('./views/Equipments.vue'), meta: { title: '我的设备', back: true } },
    { path: '/bills', component: () => import('./views/Bills.vue'), meta: { title: '账单与收款' } },
    { path: '/invoices', component: () => import('./views/Invoices.vue'), meta: { title: '发票', back: true } },
    { path: '/messages', component: () => import('./views/Messages.vue'), meta: { title: '消息中心', back: true } },
    { path: '/profile', component: () => import('./views/Profile.vue'), meta: { title: '我的' } },
    { path: '/change-password', component: () => import('./views/ChangePassword.vue'), meta: { title: '修改口令', back: true } },
  ],
});

router.beforeEach((to) => {
  if (to.path === '/login') return true;
  if (!store.token) return { path: '/login' };
  return true;
});

const app = createApp(App);
app.use(Vant);
app.use(router);
app.mount('#app');
