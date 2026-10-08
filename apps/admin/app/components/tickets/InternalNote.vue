<script setup lang="ts">
import { formatDateTime } from '../../utils/format';

/**
 * An internal note: a warm-grey surface with a hatched edge and the words "does not reach the customer". It is the only place the panel draws private content,
 * so it can never be taken for a message the customer reads; it never wears a triage color.
 */
const props = defineProps<{ author: string; createdAt: string; body: string; timeZone?: string }>();
const { t, locale } = useI18n();
</script>

<template>
  <article
    class="note"
    :aria-label="t('tickets.note.ariaLabel', { author: props.author })"
  >
    <header class="note__head">
      <span
        class="note__label"
        data-part="label"
      >{{ t('tickets.note.label') }}</span>
      <span
        class="note__notice"
        data-part="notice"
      >{{ t('tickets.note.notice') }}</span>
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
  padding: var(--space-3) var(--space-4) var(--space-3) calc(var(--space-4) + 0.75rem);
  background: var(--note-bg);
  color: var(--note-ink);
  border: 1px dashed var(--note-line);
  border-radius: var(--radius-sm);
}

/* The hatched edge: a strip of diagonal lines along the leading side, so the surface differs by pattern as well as by tone. */
.note::before {
  content: '';
  position: absolute;
  inset-block: 0;
  inset-inline-start: 0;
  width: 0.75rem;
  background: repeating-linear-gradient(135deg, var(--note-line) 0 2px, transparent 2px 6px);
  border-start-start-radius: var(--radius-sm);
  border-end-start-radius: var(--radius-sm);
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

.note__notice {
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  font-size: var(--text-xs);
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
  color: #3f362c; /* 8.6:1 on the note surface */
}
</style>
