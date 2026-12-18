<template>
  <div class="eq-photo" :class="size" :title="title">
    <img v-if="src" :src="src" alt="" />
    <div v-else class="eq-photo-empty">
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <path d="M8 44h30l6-10h10v10h4v8H8z" fill="currentColor" opacity="0.18" />
        <circle cx="20" cy="48" r="6" fill="none" stroke="currentColor" stroke-width="2.5" opacity="0.5" />
        <circle cx="44" cy="48" r="6" fill="none" stroke="currentColor" stroke-width="2.5" opacity="0.5" />
        <path d="M12 40V30h14l6 10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" opacity="0.5" />
        <path d="M28 30l4-10h8" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity="0.5" />
      </svg>
      <span v-if="size !== 'sm'">{{ '未上传主照片'}}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { api } from '../api';

/** 同一文件的 blob 地址在会话内共享，避免列表逐行重复下载 */
const cache = new Map<string, string>();

const props = withDefaults(defineProps<{ fileId?: string | null; size?: 'sm' | 'md' | 'lg'; hint?: string }>(), {
  fileId: null,
  size: 'md',
  hint: '',
});
const src = ref('');
const title = ref('');

async function load() {
  title.value = props.hint || ('设备主照片');
  if (!props.fileId) { src.value = ''; return; }
  const key = String(props.fileId);
  if (cache.has(key)) { src.value = cache.get(key) as string; return; }
  const url = await api.fileObjectUrl(key).catch(() => '');
  if (url) { cache.set(key, url); src.value = url; }
  else src.value = '';
}

watch(() => props.fileId, load, { immediate: true });
onBeforeUnmount(() => { src.value = ''; });
</script>

<style scoped>
.eq-photo { border-radius: var(--radius-sm); background: var(--color-surface-muted); border: var(--dimension-1) solid var(--color-border); overflow: hidden; display: flex; align-items: center; justify-content: center; color: var(--color-text-tertiary); }
.eq-photo.sm { width: var(--dimension-40); height: var(--dimension-40); }
.eq-photo.md { width: var(--dimension-64); height: var(--dimension-64); }
.eq-photo.lg { width: var(--dimension-140); height: var(--dimension-100); }
.eq-photo img { width: 100%; height: 100%; object-fit: cover; display: block; }
.eq-photo-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; width: 100%; height: 100%; padding: 2px; }
.eq-photo-empty svg { width: 70%; height: 70%; max-width: var(--dimension-40); }
.eq-photo-empty span { font-size: var(--dimension-9); line-height: 1.1; text-align: center; color: var(--color-text-tertiary); }
</style>
