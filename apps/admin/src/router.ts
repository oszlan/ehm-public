import { createRouter, createWebHashHistory } from 'vue-router';
import { ElMessage } from 'element-plus';
import { store } from './api';
import Layout from './layout/Layout.vue';

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', component: () => import('./views/Login.vue') },
    {
      path: '/',
      component: Layout,
      redirect: '/dashboard',
      children: [
        { path: 'dashboard', name: 'dashboard', component: () => import('./views/Dashboard.vue'), meta: { title: '工作台', group: '概览', perm: 'dashboard:view' } },
        { path: 'customers', name: 'customers', component: () => import('./views/Customers.vue'), meta: { title: '客户管理', group: '业务运营', perm: 'customer:read' } },
        { path: 'customers/:id', name: 'customer-detail', component: () => import('./views/CustomerDetail.vue'), meta: { title: '客户档案', group: '客户管理', perm: 'customer:read' } },
        { path: 'equipments', name: 'equipments', component: () => import('./views/Equipments.vue'), meta: { title: '设备台账', group: '业务运营', perm: 'equipment:read' } },
        { path: 'equipments/:id', name: 'equipment-detail', component: () => import('./views/Equipments.vue'), meta: { title: '设备详情', group: '设备台账', perm: 'equipment:read' } },
        { path: 'contracts', name: 'contracts', component: () => import('./views/Contracts.vue'), meta: { title: '合同管理', group: '业务运营', perm: 'contract:read' } },
        { path: 'contracts/settings', name: 'contract-settings', component: () => import('./views/ContractSettings.vue'), meta: { title: '合同基础配置', group: '合同管理', perm: 'contract:read' } },
        { path: 'contracts/:id', name: 'contract-detail', component: () => import('./views/ContractDetail.vue'), meta: { title: '合同详情', group: '合同管理', perm: 'contract:read' } },
        { path: 'orders', name: 'orders', component: () => import('./views/Orders.vue'), meta: { title: '租赁订单', group: '业务运营', perm: 'order:read' } },
        { path: 'orders/:id', name: 'order-detail', component: () => import('./views/OrderDetail.vue'), meta: { title: '订单详情', group: '租赁订单', perm: 'order:read' } },
        { path: 'worklogs', name: 'worklogs', component: () => import('./views/Worklogs.vue'), meta: { title: '工时与方量', group: '业务运营', perm: 'worklog:read' } },
        { path: 'settlements', name: 'settlements', component: () => import('./views/Settlements.vue'), meta: { title: '结算复核', group: '财务结算', perm: 'settlement:read' } },
        { path: 'finance', name: 'finance', component: () => import('./views/Finance.vue'), meta: { title: '应收与核销', group: '财务结算', perm: 'finance:read' } },
        { path: 'bills', name: 'bills', component: () => import('./views/Bills.vue'), meta: { title: '单据与待办', group: '流程中心', perm: 'flow:read' } },
        { path: 'designer', name: 'designer', component: () => import('./views/Designer.vue'), meta: { title: '流程设计器', group: '流程中心', perm: 'flow:design' } },
        { path: 'reports', name: 'reports', component: () => import('./views/Reports.vue'), meta: { title: '经营报表', group: '经营分析', perm: 'report:sales' } },
        { path: 'system', name: 'system', component: () => import('./views/System.vue'), meta: { title: '系统设置', group: '系统管理', perm: 'system:user' } },
        { path: 'settings/personal', name: 'personal', component: () => import('./views/Personalization.vue'), meta: { title: '个性化设置', group: '系统管理' } },
      ],
    },
    { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
  ],
});

router.beforeEach((to) => {
  if (to.path === '/login') return true;
  if (!store.token || !store.user) return { path: '/login' };
  const perm = to.meta?.perm as string | undefined;
  if (perm && !store.can(perm)) {
    ElMessage.warning('当前角色暂无该菜单权限，请联系管理员分配');
    return { path: '/dashboard' };
  }
  return true;
});

// 路由切换时清理残留 toast，避免上一页的错误/成功提示跨页面堆叠
router.afterEach(() => {
  ElMessage.closeAll();
});
