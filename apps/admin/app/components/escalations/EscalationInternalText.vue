<template>
  <div class="internal">
    <slot />
  </div>
</template>

<style scoped>
/* The internal note's material, pinned by its blank strip of tape: what is written here never leaves, and it never reads like a public message or a warning. */
.internal {
  position: relative;
  margin-block-start: var(--space-3);
  padding: var(--space-4) var(--space-3) var(--space-3);
  color: var(--note-ink);
  background: var(--note-bg);
  border: 1px solid var(--note-line);
  border-radius: var(--radius-sm);
}

.internal::before {
  position: absolute;
  inset-block-start: -0.5rem;
  inset-inline-start: var(--space-4);
  width: 4.5rem;
  height: 1rem;
  content: '';
  background: var(--note-tape);
  transform: rotate(-2deg);
}
</style>
