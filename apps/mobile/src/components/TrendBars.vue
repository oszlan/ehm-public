<template>
  <div class="m-trend">
    <div class="m-trend-plot">
      <span class="m-trend-grid g1"></span>
      <span class="m-trend-grid g2"></span>
      <span class="m-trend-grid g3"></span>
      <div
        v-for="(d, i) in rows"
        :key="d.label"
        class="m-trend-col"
        :class="{ 'is-active': i === rows.length - 1, 'is-empty': !d.value }"
        :title="`${d.label}：${format(d.value)}${unit}`"
      >
        <span v-if="i === rows.length - 1" class="m-trend-value">{{ format(d.value) }}</span>
        <span class="m-trend-bar" :style="{ height: `${barHeight(d.value)}%` }"></span>
      </div>
    </div>
    <div class="m-trend-labels">
      <span v-for="(d, i) in rows" :key="d.label" :class="{ 'is-active': i === rows.length - 1 }">{{ d.label }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  data: Array<{ label: string; value: number }>;
  unit?: string;
}>(), { unit: '' });

const rows = computed(() => props.data.slice(-6));
const max = computed(() => Math.max(...rows.value.map((d) => Number(d.value || 0)), 1));

function barHeight(v: number) {
  const n = Number(v || 0);
  if (!n) return 3;
  return Math.max((n / max.value) * 100, 8);
}
function format(v: number) {
  const n = Number(v || 0);
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
</script>
