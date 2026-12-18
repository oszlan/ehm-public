<template>
  <nav class="m-tabbar" aria-label="主导航">
    <button
      v-for="item in items"
      :key="item.key"
      class="m-tab"
      :class="{ 'is-active': activeKey === item.key, 'is-action': item.center }"
      @click="go(item)"
    >
      <span v-if="item.center" class="m-tab-action">
        <MIcon :name="item.icon" :size="24" :stroke-width="2" />
      </span>
      <span v-else class="m-tab-icon">
        <MIcon :name="item.icon" :size="21" />
        <i v-if="item.key === 'todo' && store.todoCount" class="m-tab-badge">{{ store.todoCount > 9 ? '9+' : store.todoCount }}</i>
      </span>
      <span class="m-tab-label">{{ item.label }}</span>
    </button>
  </nav>
</template>

<script setup lang="ts">
import { computed, nextTick, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import MIcon from './MIcon.vue';
import { store } from '../api';
import { pop } from '../motion';

const route = useRoute();
const router = useRouter();
const isStaff = computed(() => store.user?.type !== 'CUSTOMER');

const items = computed(() => {
  if (isStaff.value) {
    return [
      { key: 'home', label: '工作台', icon: 'home', path: '/home' },
      { key: 'orders', label: '订单', icon: 'orders', path: '/orders', perm: 'order:list' },
      center.value,
      { key: 'todo', label: '待办', icon: 'check', path: '/todo', perm: 'bill:handle' },
      { key: 'profile', label: '我的', icon: 'user', path: '/profile' },
    ].filter((x: any) => x.center || !x.perm || store.can(x.perm))
      .filter((x: any, i: number, arr: any[]) => arr.findIndex((y) => y.key === x.key) === i);
  }
  return [
    { key: 'home', label: '工作台', icon: 'home', path: '/home' },
    { key: 'orders', label: '订单', icon: 'orders', path: '/orders', perm: 'order:list' },
    center.value,
    { key: 'bills', label: '账单', icon: 'wallet', path: '/bills', perm: 'finance:receivable:list' },
    // 客户同样需要审批/签认入口（进场验收签认、单据确认），否则 H5 无法完成客户节点
    { key: 'todo', label: '待办', icon: 'check', path: '/todo', perm: 'bill:handle' },
    { key: 'profile', label: '我的', icon: 'user', path: '/profile' },
  ].filter((x: any) => x.center || !x.perm || store.can(x.perm))
    .filter((x: any, i: number, arr: any[]) => arr.findIndex((y) => y.key === x.key) === i);
});

const center = computed(() => {
  if (isStaff.value) {
    if (store.can('worklog:create')) return { key: 'worklog', label: '报工', icon: 'clock', path: '/worklog', center: true };
    if (store.can('bill:handle')) return { key: 'todo', label: '待办', icon: 'check', path: '/todo', center: true };
    return { key: 'orders', label: '订单', icon: 'orders', path: '/orders', center: true };
  }
  if (store.can('order:create')) return { key: 'submit', label: '提单', icon: 'plus', path: '/submit', center: true };
  return { key: 'orders', label: '订单', icon: 'orders', path: '/orders', center: true };
});

const activeKey = computed(() => {
  const p = route.path;
  if (p.startsWith('/orders')) return 'orders';
  if (p.startsWith('/worklog')) return 'worklog';
  if (p.startsWith('/submit')) return 'submit';
  if (p.startsWith('/todo')) return 'todo';
  if (p.startsWith('/bills') || p.startsWith('/invoices')) return 'bills';
  if (p.startsWith('/profile') || p.startsWith('/contracts') || p.startsWith('/equipments') || p.startsWith('/messages')) return 'profile';
  return 'home';
});

function go(item: any) {
  if (route.path !== item.path) router.push(item.path);
}

/** 切页时给当前项图标一次轻微回弹，让"我现在在哪一栏"更明确 */
watch(activeKey, () => {
  nextTick(() => {
    const el = document.querySelector('.m-tab.is-active .m-tab-action, .m-tab.is-active .m-tab-icon');
    pop(el, { scale: 0.86, duration: 280 });
  });
});
</script>
