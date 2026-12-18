<template>
  <div class="m-ring">
    <svg :viewBox="`0 0 ${size} ${size}`" width="100%" height="100%">
      <circle
        :cx="size / 2"
        :cy="size / 2"
        :r="radius"
        fill="none"
        class="m-ring-track"
        :stroke-width="thickness"
      />
      <circle
        v-for="(s, i) in arcs"
        :key="i"
        :cx="size / 2"
        :cy="size / 2"
        :r="radius"
        fill="none"
        :stroke="s.color"
        :stroke-width="thickness"
        stroke-linecap="round"
        :stroke-dasharray="`${s.dash} ${circumference - s.dash}`"
        :stroke-dashoffset="-s.offset"
        :transform="`rotate(-90 ${size / 2} ${size / 2})`"
        class="m-ring-seg"
      />
    </svg>
    <div class="m-ring-center">
      <strong>{{ displayTotal }}</strong>
      <span>{{ centerLabel }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{
  segments: Array<{ value: number; color: string }>;
  size?: number;
  thickness?: number;
  centerLabel?: string;
  total?: number;
}>(), {
  size: 136,
  thickness: 12,
  centerLabel: '合计',
});

const radius = computed(() => props.size / 2 - props.thickness);
const circumference = computed(() => 2 * Math.PI * radius.value);
const sum = computed(() => props.segments.reduce((n, s) => n + Number(s.value || 0), 0));
const displayTotal = computed(() => props.total ?? sum.value);

const arcs = computed(() => {
  const total = sum.value || 1;
  let acc = 0;
  return props.segments
    .filter((s) => Number(s.value) > 0)
    .map((s) => {
      const dash = (Number(s.value) / total) * circumference.value;
      const item = { ...s, dash: Math.max(dash - 2, 0), offset: acc };
      acc += dash;
      return item;
    });
});
</script>
