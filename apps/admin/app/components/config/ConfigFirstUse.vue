<script setup lang="ts">
/**
 * The first-use moment inside a configuration card that is off or not set up yet (DESIGN.md, Target layout): a sentence and the action that sets it up. One per card, never in a row.
 */
defineProps<{ text: string }>();
</script>

<template>
  <div
    class="first-use"
    data-part="first-use"
  >
    <p class="first-use__text">
      {{ text }}
    </p>
    <div class="first-use__action">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.first-use {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-3) var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.first-use__text {
  flex: 1 1 18rem;
  max-width: 60ch;
}
</style>
