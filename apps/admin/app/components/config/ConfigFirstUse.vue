<script setup lang="ts">
import UiTasu from '../ui/UiTasu.vue';

/**
 * The first-use moment inside a configuration card that is off or not set up yet (DESIGN.md, Target layout): Tasu at work, a sentence when the card's purpose line does not already say it, and the action that sets it up. One per card, never in a
 * row. Every card in that state shows it the same way, Tasu included: two cards that are off on one screen both show Tasu, so the art says the state and never which card came first. The art is
 * decorative: the sentence says the moment.
 */
withDefaults(defineProps<{ text?: string }>(), { text: undefined });
</script>

<template>
  <div
    class="first-use"
    data-part="first-use"
  >
    <UiTasu
      class="first-use__tasu"
      pose="at-work"
      height="5.5rem"
    />
    <p
      v-if="text"
      class="first-use__text"
    >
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

.first-use__tasu {
  flex: none;
  width: auto;
}

.first-use__text {
  flex: 1 1 18rem;
  max-width: 60ch;
}
</style>
