<template>
  <span class="motion-number">{{ display }}</span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { animate } from 'animejs';
import { prefersReduced } from '../motion';

/**
 * 数值滚动：KPI 从 0（或上一次的值）滚到目标值。
 * 只负责数字本身，单位/后缀由调用方写在标签里，避免动画把单位也一起卷进去。
 */
const props = withDefaults(defineProps<{
  value: number | string | null | undefined;
  decimals?: number;
  duration?: number;
}>(), { decimals: 0, duration: 720 });

const fmt = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: props.decimals, maximumFractionDigits: props.decimals });
const toNumber = (v: number | string | null | undefined) => {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

const current = ref(0);
const display = computed(() => fmt.format(current.value));
let running: { pause: () => void } | null = null;

function run(from: number, to: number) {
  running?.pause();
  running = null;
  if (prefersReduced() || from === to) {
    current.value = to;
    return;
  }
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
watch(() => props.value, (next) => {
  const to = toNumber(next);
  run(current.value, to);
});

onBeforeUnmount(() => { running?.pause(); running = null; });
</script>

<style scoped>
.motion-number { font-variant-numeric: tabular-nums; }
</style>
