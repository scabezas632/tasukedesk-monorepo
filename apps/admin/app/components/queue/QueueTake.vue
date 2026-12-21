<script setup lang="ts">
import type { IconName } from '../ui/icons';
import UiIcon from '../ui/UiIcon.vue';

/** One press takes what nobody has, for the viewer: the empty ring of nobody with the icon of what the press does, and its word. While it waits for the API (`busy`) it keeps the focus and takes no other press. */
defineProps<{ word: string; icon: IconName; busy?: boolean }>();
defineEmits<{ take: [] }>();
</script>

<template>
  <button
    type="button"
    class="assignee__take"
    data-part="take"
    :aria-disabled="busy ? 'true' : undefined"
    @click="!busy && $emit('take')"
  >
    <span class="assignee__ring"><UiIcon
      :name="icon"
      :size="14"
    /></span>
    <span class="assignee__name">{{ word }}</span>
  </button>
</template>

<style scoped>
/* Above the link that covers the row or the card, so a press takes it and does not open it. The padding hangs out of the cell, so the ring lines up with the marks. */
.assignee__take {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  max-width: 100%;
  min-height: 2rem;
  margin-inline: calc(-1 * var(--space-1));
  padding: 0 var(--space-2) 0 var(--space-1);
  font: inherit;
  font-weight: 700;
  color: var(--color-action-text);
  background: transparent;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.assignee__take:hover {
  background: var(--color-surface-sunken);
}

.assignee__take:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 0;
}

.assignee__take[aria-disabled='true'] {
  color: var(--color-ink-muted);
  cursor: progress;
}

.assignee__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.assignee__ring {
  display: grid;
  flex: none;
  place-items: center;
  width: 1.625rem;
  height: 1.625rem;
  border: 1px dashed var(--color-line-strong);
  border-radius: 50%;
}
</style>
