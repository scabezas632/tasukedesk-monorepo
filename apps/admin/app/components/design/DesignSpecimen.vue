<script setup lang="ts">
/** A specimen on a white stage with its caption under it. The stage wraps, so a row of specimens never pushes a phone sideways. */
defineProps<{ caption: string }>();
</script>

<template>
  <figure class="spec">
    <div class="spec__stage">
      <slot />
    </div>
    <figcaption class="spec__caption">{{ caption }}</figcaption>
  </figure>
</template>

<style scoped>
.spec {
  min-width: 0;
  margin: 0;
}

.spec__stage {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.spec__caption {
  margin-top: var(--space-1);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
