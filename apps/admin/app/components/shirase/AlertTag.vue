<script setup lang="ts">
import UiIcon from '../ui/UiIcon.vue';

/** Whether an alert is still active, a mark and the word that the screen gives it. It is not the state of a component: an alert does not say what a customer notices. */
defineProps<{ active: boolean }>();
</script>

<template>
  <span
    class="alert-tag"
    :class="{ 'alert-tag--recovered': !active }"
    data-part="alert-tag"
  >
    <UiIcon
      :name="active ? 'bell' : 'check'"
      :size="14"
    />
    <slot />
  </span>
</template>

<style scoped>
.alert-tag {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
  min-height: 1.75rem;
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 700;
  white-space: nowrap;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.alert-tag--recovered {
  color: var(--color-success-ink);
  background: var(--color-success-bg);
  border-color: var(--color-success-line);
}

.alert-tag--recovered :deep(svg) {
  color: var(--color-success-line);
}
</style>
