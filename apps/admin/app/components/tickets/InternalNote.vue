<script setup lang="ts">
import { formatDateTime } from '../../utils/format';

/**
 * An internal note: a pale amber card pinned by a strip of amber tape that says "does not reach the customer". It is the only place the panel draws private content,
 * so it can never be taken for a message the customer reads; the pin is a note's, never a priority.
 */
const props = defineProps<{ author: string; createdAt: string; body: string; timeZone?: string }>();
const { t, locale } = useI18n();
</script>

<template>
  <article
    class="note"
    :aria-label="t('tickets.note.ariaLabel', { author: props.author })"
  >
    <span
      class="note__pin"
      data-part="notice"
    >{{ t('tickets.note.notice') }}</span>
    <header class="note__head">
      <span
        class="note__label"
        data-part="label"
      >{{ t('tickets.note.label') }}</span>
    </header>
    <p
      class="note__body"
      data-part="body"
    >{{ props.body }}</p>
    <footer class="note__foot">
      <span data-part="author">{{ props.author }}</span>
      <time :datetime="props.createdAt">{{ formatDateTime(props.createdAt, locale, props.timeZone) }}</time>
    </footer>
  </article>
</template>

<style scoped>
.note {
  position: relative;
  margin-block-start: var(--space-3); /* room for the half of the tape that sticks out above the card */
  padding: var(--space-4) var(--space-4) var(--space-3);
  background: var(--note-bg);
  color: var(--note-ink);
  border: 1px solid var(--note-line);
  border-radius: var(--radius-sm);
}

/* The strip of amber tape that pins the card: it names what the card is. The ends are cut like the priority tape. */
.note__pin {
  position: absolute;
  inset-block-start: -0.75rem;
  inset-inline-start: var(--space-4);
  padding: 0.1875rem 0.9375rem;
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--note-ink);
  background: var(--note-tape);
  clip-path: polygon(0 0, 100% 0, calc(100% - 0.3125rem) 50%, 100% 100%, 0 100%, 0.3125rem 50%);
}

.note__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
}

.note__label {
  font-weight: 700;
}

.note__body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

.note__foot {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin-top: var(--space-2);
  font-size: var(--text-sm);
  color: var(--note-text);
}
</style>
