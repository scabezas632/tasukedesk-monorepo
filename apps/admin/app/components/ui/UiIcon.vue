<script setup lang="ts">
import { computed } from 'vue';

/** The icons of the panel: drawn here on a 24 px grid with one 1.75 px round stroke, so they all weigh the same. Decorative unless a `label` is given. */
const PATHS = {
  inbox: 'M3 13l2.6-7.2A1 1 0 0 1 6.5 5.2h11a1 1 0 0 1 .9.6L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M3 13h5.5l1 2.5h5l1-2.5H21',
  user: 'M12 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6',
  unassigned: 'M12 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z M5 20c0-3.5 3.1-6 7-6s7 2.5 7 6 M17.5 4l3 3 M20.5 4l-3 3',
  trash: 'M4 7h16 M9 7V4.5h6V7 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  search: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M20 20l-4.2-4.2',
  'chevron-down': 'M6 9l6 6 6-6',
  'chevron-up': 'M6 15l6-6 6 6',
  'arrow-left': 'M19 12H5 M11 6l-6 6 6 6',
  x: 'M6 6l12 12 M18 6L6 18',
  plus: 'M12 5v14 M5 12h14',
  minus: 'M5 12h14',
  menu: 'M4 7h16 M4 12h16 M4 17h16',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 5v6h-6',
  check: 'M5 12.5l4.5 4.5L19 7',
  box: 'M12 3l8 4v10l-8 4-8-4V7z M4 7l8 4 8-4 M12 11v10',
  sliders: 'M4 7h9 M17 7h3 M4 17h3 M11 17h9 M15 4.5v5 M9 14.5v5',
  shield: 'M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z',
  note: 'M5 4h14v12l-4 4H5z M15 20v-4h4',
  split: 'M12 20v-9 M12 11L6 5 M12 11l6-6 M6 5h4 M6 5v4 M18 5h-4 M18 5v4',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13 7l4 4',
  clock: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 8v4.5l3 1.5',
  logout: 'M10 4H5v16h5 M15 8l4 4-4 4 M19 12H9',
  info: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 11v5 M12 8h.01',
  swap: 'M7 4L3 8l4 4 M3 8h14 M17 20l4-4-4-4 M21 16H7',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l1.5 2.5h-15z M10 20.5a2 2 0 0 0 4 0',
  funnel: 'M4 5h16l-6.2 7.5V19l-3.6-2v-4.5z',
  'swap-user': 'M8 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M2.5 20.5c0-3 2.4-5 5.5-5s5.5 2 5.5 5 M14 6h7.5 M18.5 3l3 3-3 3 M21.5 15H15 M18 12l-3 3 3 3',
  'triangle-alert': 'M12 4L3 19.5h18z M12 10v4.5 M12 17h.01',
  'octagon-x': 'M8.7 4h6.6L20 8.7v6.6L15.3 20H8.7L4 15.3V8.7z M9.5 9.5l5 5 M14.5 9.5l-5 5',
} as const;

export type IconName = keyof typeof PATHS;

const props = defineProps<{ name: IconName; label?: string; size?: number }>();
const size = computed(() => props.size ?? 20);
</script>

<template>
  <svg
    class="icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    :role="label === undefined ? undefined : 'img'"
    :aria-label="label"
    :aria-hidden="label === undefined ? 'true' : undefined"
    focusable="false"
  >
    <path :d="PATHS[name]" />
  </svg>
</template>

<style scoped>
.icon {
  flex: none;
  vertical-align: middle;
}
</style>
