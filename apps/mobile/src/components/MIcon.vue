<template>
  <svg
    class="m-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    :stroke-width="strokeWidth"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path v-for="(d, i) in paths" :key="i" :d="d" />
  </svg>
</template>

<script setup lang="ts">
import { computed } from 'vue';

const props = withDefaults(defineProps<{ name: string; size?: number; strokeWidth?: number }>(), {
  size: 22,
  strokeWidth: 1.8,
});

const icons: Record<string, string[]> = {
  home: ['M3.5 10.7 12 3.8l8.5 6.9V20a1 1 0 0 1-1 1h-5v-6.4h-5V21h-5a1 1 0 0 1-1-1z'],
  orders: ['M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z', 'M14 3.5V8h4', 'M9 12h6', 'M9 16h5'],
  plus: ['M12 5v14', 'M5 12h14'],
  check: ['M21 11.1V12a9 9 0 1 1-5.3-8.2', 'M21 5l-9.2 9.2-2.8-2.8'],
  user: ['M20 21a8 8 0 0 0-16 0', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'],
  bell: ['M18 8a6 6 0 1 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9', 'M10.3 21a2 2 0 0 0 3.4 0'],
  sun: ['M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M12 1.8v2.4M12 19.8v2.4M4.2 4.2l1.7 1.7M18.1 18.1l1.7 1.7M1.8 12h2.4M19.8 12h2.4M4.2 19.8l1.7-1.7M18.1 5.9l1.7-1.7'],
  moon: ['M21 12.8A8.5 8.5 0 1 1 11.2 3a6.5 6.5 0 0 0 9.8 9.8z'],
  truck: ['M3 6.5h10v9.5H3z', 'M13 10h4l3 3v3h-7z', 'M7 19.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z', 'M17 19.5a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z'],
  chart: ['M4 20V11', 'M10 20V4', 'M16 20v-6', 'M22 20H2'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5.2l3.4 2'],
  file: ['M7 3.5h7l4 4V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z', 'M14 3.5V8h4', 'M9.5 13h5M9.5 16.5h5'],
  wallet: ['M3 7.5A2.5 2.5 0 0 1 5.5 5H19v3', 'M3 7.5V19a1 1 0 0 0 1 1h16V8.5H5.5A2.5 2.5 0 0 1 3 7.5z', 'M16.5 14.5h2.5'],
  chat: ['M21 11.5a8.4 8.4 0 0 1-9.3 8.4 9.8 9.8 0 0 1-3.3-.6L3.5 21l1.7-4.6A8.4 8.4 0 1 1 21 11.5z', 'M8.5 11.5h.1M12 11.5h.1M15.5 11.5h.1'],
  alert: ['M12 3 2.8 20h18.4L12 3z', 'M12 9v5', 'M12 17.3v.1'],
  arrowRight: ['M9 6l6 6-6 6'],
  arrowLeft: ['M15 6l-6 6 6 6'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.7', 'M20 4v4.2h-4.2'],
  shield: ['M12 3 5 6v5c0 4.4 3 8.4 7 9.5 4-1.1 7-5.1 7-9.5V6z', 'M9 12l2 2 4-4'],
  globe: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M3.5 9h17M3.5 15h17', 'M12 3c2.4 2.4 3.7 5.4 3.7 9s-1.3 6.6-3.7 9c-2.4-2.4-3.7-5.4-3.7-9S9.6 5.4 12 3z'],
  settings: ['M4 6h7M15 6h5', 'M4 12h2M10 12h10', 'M4 18h9M17 18h3', 'M13 4v4M8 10v4M15 16v4'],
  receipt: ['M6 3h12v18l-3-2-3 2-3-2-3 2z', 'M9 8h6M9 12h5'],
  logout: ['M10 4H5v16h5', 'M15 8l4 4-4 4', 'M9 12h10'],
  lock: ['M5.5 11h13v9h-13z', 'M8 11V8a4 4 0 0 1 8 0v3'],
  bolt: ['M13 2 4 14h6l-1 8 9-12h-6z'],
  calendar: ['M4 5h16v16H4z', 'M8 3v4M16 3v4M4 9h16', 'M8 13h2M14 13h2M8 17h2'],
  pin: ['M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z', 'M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'],
  building: ['M4 21V4h10v17', 'M14 9h6v12', 'M7 8h4M7 12h4M7 16h4M17 13h1M17 17h1'],
  search: ['M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M21 21l-4.5-4.5'],
  filter: ['M3 5h18l-7 8v6l-4 2v-8z'],
  phone: ['M5 3h4l2 5-3 2a15 15 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2z'],
  sparkle: ['M12 3l1.6 5.4L19 10l-5.4 1.6L12 17l-1.6-5.4L5 10l5.4-1.6z', 'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z'],
  chevronDown: ['M6 9l6 6 6-6'],
  close: ['M6 6l12 12M18 6 6 18'],
  box: ['M12 3 3 8v8l9 5 9-5V8z', 'M3 8l9 5 9-5', 'M12 13v8'],
};

const paths = computed(() => icons[props.name] ?? icons.box);
</script>

<style scoped>
.m-icon { display: block; flex: none; }
</style>
