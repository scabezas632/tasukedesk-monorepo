<script setup lang="ts">
import UiNotice from '../ui/UiNotice.vue';

/** The foot of a form of Dojo, in sight while a long one scrolls behind it: what is wrong with it, whether it is saved, and its buttons. `part` starts the name of its parts; `note` is what saving means, said beside its state. */
defineProps<{ part: string; error?: string | undefined; status: string; note?: string }>();
</script>

<template>
  <div
    class="bar"
    data-editor-bar
    :data-part="`${part}-bar`"
  >
    <UiNotice
      v-if="error"
      class="bar__error"
      tone="error"
      compact
      :data-part="`${part}-error`"
    >
      {{ error }}
    </UiNotice>
    <span
      class="bar__status"
      role="status"
      :data-part="`${part}-save-state`"
    >{{ status }}</span>
    <span
      v-if="note"
      class="bar__note"
      data-part="bar-note"
    >{{ note }}</span>
    <div class="bar__actions">
      <slot />
    </div>
  </div>
</template>

<style scoped>
/* What takes the focus stops above the bar, never behind it. A margin of the field itself would not do: a browser scrolls to the caret of a text field, not to the field. */
:global(:root:has([data-editor-bar])) {
  scroll-padding-block-end: 8rem;
}

/* The buttons of the bar are always in sight: the page does not move when they take the focus. */
.bar__actions :deep(button) {
  scroll-margin-block: 8rem -8rem;
}

/* It covers the padding of the card its form is in. */
.bar {
  position: sticky;
  inset-block-end: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
  margin: 0 calc(-1 * var(--space-5)) calc(-1 * var(--space-4));
  padding: var(--space-3) var(--space-5);
  background: var(--color-surface);
  border-block-start: 1px solid var(--color-line);
  border-end-start-radius: var(--radius-card);
  border-end-end-radius: var(--radius-card);
}

.bar__error {
  flex: 1 1 100%;
}

.bar__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  justify-content: flex-end;
  margin-inline-start: auto;
}

.bar__status,
.bar__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* Empty, it stays for a screen reader to hear what comes, and takes no room. */
.bar__status:empty {
  margin-inline-end: calc(-1 * var(--space-3));
}

@media (max-width: 47.99rem) {
  .bar {
    margin: 0 calc(-1 * var(--space-4)) calc(-1 * var(--space-3));
    padding: var(--space-3) var(--space-4);
  }

  /* The error says what matters first, and the bar stays low. */
  .bar__error ~ .bar__note {
    display: none;
  }
}
</style>
