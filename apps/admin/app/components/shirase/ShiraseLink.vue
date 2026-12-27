<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router';

/** A way to another page of Shirase: a button beside other moves (`button`, or `action` for the main one), or plain words at the end of a line. */
withDefaults(defineProps<{ to: RouteLocationRaw; look?: 'link' | 'button' | 'action' }>(), { look: 'link' });
</script>

<template>
  <NuxtLink
    class="way"
    :class="`way--${look}`"
    :to="to"
  >
    <slot />
  </NuxtLink>
</template>

<style scoped>
.way {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--tap);
  font-weight: 600;
  text-decoration: none;
  color: var(--color-action-text);
  border-radius: var(--radius-md);
}

.way--link:hover {
  text-decoration: underline;
}

.way--button,
.way--action {
  padding: var(--space-2) var(--space-4);
  border: 1px solid var(--color-action-text);
}

.way--action {
  color: var(--color-action-ink);
  background: var(--color-action);
  border-color: transparent;
}

@media (max-width: 47.99rem) {
  .way--button,
  .way--action {
    flex: 1 1 100%;
  }
}
</style>
