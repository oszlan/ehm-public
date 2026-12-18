<template>
  <span class="m-motion-number">{{ display }}</span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { animate } from 'animejs';
import { prefersReduced } from '../motion';

/**
 * 移动端数值滚动：只滚数字，单位仍由父级 <small> 显示，
 * 避免数字滚动时单位跟着抖动。
 */
const props = withDefaults(defineProps<{ value: number | string | null | undefined; duration?: number }>(), { duration: 620 });

const toNumber = (v: number | string | null | undefined) => {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const fmt = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 0 });

const current = ref(0);
const display = computed(() => fmt.format(current.value));
let running: { pause: () => void } | null = null;

function run(from: number, to: number) {
  running?.pause();
  running = null;
  if (prefersReduced() || from === to) { current.value = to; return; }
  const state = { v: from };
  running = animate(state, {
    v: to,
    duration: props.duration,
    ease: 'outCubic',
    onUpdate: () => { current.value = state.v; },
    onComplete: () => { current.value = to; running = null; },
  });
}

run(0, toNumber(props.value));
watch(() => props.value, (next) => run(current.value, toNumber(next)));
onBeforeUnmount(() => { running?.pause(); running = null; });
</script>

<style scoped>
.m-motion-number { font-variant-numeric: tabular-nums; }
</style>
