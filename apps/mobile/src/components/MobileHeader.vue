<template>
  <header class="m-header">
    <div class="m-header-inner">
      <button v-if="isBack" class="m-icon-btn" aria-label="返回" @click="goBack">
        <MIcon name="arrowLeft" :size="20" />
      </button>
      <div v-else class="m-brand" aria-hidden="true">
        <span class="m-brand-core">E</span>
        <span class="m-brand-ring"></span>
      </div>

      <div class="m-header-title">
        <span class="m-header-eyebrow">EHM</span>
        <h1>{{ title }}</h1>
      </div>

      <div class="m-header-actions">
        <span v-if="isOffline" class="m-net-chip"><i></i>离线</span>
        <button class="m-icon-btn" aria-label="切换主题" @click="switchTheme">
          <MIcon :name="theme === 'tech' ? 'moon' : 'sun'" :size="19" />
        </button>
        <button class="m-icon-btn" aria-label="消息中心" @click="router.push('/messages')">
          <MIcon name="bell" :size="19" />
        </button>
      </div>
    </div>
  </header>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import MIcon from './MIcon.vue';
import { getTheme, THEME_EVENT, toggleTheme, type ThemeId } from '../theme';

const route = useRoute();
const router = useRouter();
const theme = ref<ThemeId>(getTheme());
const isOffline = ref(typeof navigator !== 'undefined' ? !navigator.onLine : false);

const title = computed(() => String(route.meta.title ?? '随身工作台'));
const isBack = computed(() => route.meta.back === true);

function goBack() {
  if (window.history.length > 1) router.back();
  else router.replace('/home');
}

function switchTheme() {
  theme.value = toggleTheme();
}

function syncTheme(e: Event) {
  theme.value = (e as CustomEvent).detail?.theme ?? getTheme();
}
function online() { isOffline.value = false; }
function offline() { isOffline.value = true; }

onMounted(() => {
  window.addEventListener(THEME_EVENT, syncTheme);
  window.addEventListener('online', online);
  window.addEventListener('offline', offline);
});
onBeforeUnmount(() => {
  window.removeEventListener(THEME_EVENT, syncTheme);
  window.removeEventListener('online', online);
  window.removeEventListener('offline', offline);
});
</script>
