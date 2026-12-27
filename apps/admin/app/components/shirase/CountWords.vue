<script setup lang="ts">
import { computed } from 'vue';

/** A sentence of the catalog with its number apart: `text` was translated with «§» in the place of the count. */
const props = defineProps<{ text: string; count: number; big?: boolean }>();
const parts = computed(() => props.text.split('§'));
</script>

<template>
  <span>{{ parts[0] }}<strong :class="{ figure: big }">{{ count }}</strong>{{ parts[1] }}</span>
</template>

<style scoped>
.figure {
  margin-inline-end: var(--space-1);
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
}
</style>
