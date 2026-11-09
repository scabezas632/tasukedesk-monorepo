<script setup lang="ts">
import { EDITOR_ICON_PATHS } from './icons';
import type { EditorIconName } from './icons';

/** A picture of `icons.ts`, always decorative: the button that wears one carries its name. */
defineProps<{ name: EditorIconName }>();
</script>

<template>
  <svg
    class="editor-icon"
    width="18"
    height="18"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <path :d="EDITOR_ICON_PATHS[name]" />
  </svg>
</template>

<style scoped>
.editor-icon {
  flex: none;
}
</style>
