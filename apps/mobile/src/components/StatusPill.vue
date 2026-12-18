<template>
  <span class="m-pill" :class="`tone-${tone}`">
    <i v-if="dot" class="m-pill-dot"></i>
    <slot>{{ text }}</slot>
  </span>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ text?: string; tone?: 'success' | 'warning' | 'danger' | 'info' | 'accent' | 'muted'; dot?: boolean }>(), {
  text: '',
  tone: 'muted',
  dot: true,
});
</script>
