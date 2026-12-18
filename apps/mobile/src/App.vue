<template>
  <div class="m-app">
    <MobileHeader v-if="showHeader" />
    <router-view v-slot="{ Component }">
      <transition :name="transitionName" mode="out-in">
        <component :is="Component" :key="route.fullPath" />
      </transition>
    </router-view>
    <BottomNav v-if="showTab" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import MobileHeader from './components/MobileHeader.vue';
import BottomNav from './components/BottomNav.vue';
import { store } from './api';

const route = useRoute();
const showHeader = computed(() => route.path !== '/login');
const showTab = computed(() => {
  if (!store.token) return false;
  return !['/login', '/change-password'].includes(route.path);
});

/** 进入二级页用前进动效，回到一级页用后退动效，让层级关系看得出来 */
const transitionName = computed(() => (route.meta?.back ? 'm-page-forward' : 'm-page-back'));
</script>

<style>
/* 触屏页面切换：位移控制在 12px 内，避免"整屏飞入"的浮夸感 */
.m-page-back-enter-active,
.m-page-back-leave-active,
.m-page-forward-enter-active,
.m-page-forward-leave-active { transition: opacity 0.2s ease, transform 0.2s ease; }
.m-page-back-enter-from { opacity: 0; transform: translateX(-12px); }
.m-page-back-leave-to { opacity: 0; transform: translateX(8px); }
.m-page-forward-enter-from { opacity: 0; transform: translateX(12px); }
.m-page-forward-leave-to { opacity: 0; transform: translateX(-6px); }
@media (prefers-reduced-motion: reduce) {
  .m-page-back-enter-active, .m-page-back-leave-active,
  .m-page-forward-enter-active, .m-page-forward-leave-active { transition: none; }
}
</style>
