<script setup lang="ts">
import { computed } from 'vue';
import { ICON_PATHS } from './icons';
import type { IconName as Name } from './icons';

/** One icon of `icons.ts`, decorative unless a `label` is given. */
export type IconName = Name;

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
    <path :d="ICON_PATHS[name]" />
  </svg>
</template>

<style scoped>
.icon {
  flex: none;
  vertical-align: middle;
}
</style>
