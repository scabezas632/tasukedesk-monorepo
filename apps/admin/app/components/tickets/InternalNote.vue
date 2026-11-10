<script setup lang="ts">
import { formatDateTime } from '../../utils/format';
import LinkedText from './LinkedText.vue';

/**
 * An internal note: a pale amber card pinned by a blank strip of amber tape (no letters, straight ends: the zig-zag cut is the priority tape's alone) and headed by one sentence-case line that says it
 * does not reach the customer. It is the only place the panel draws private content, so it can never be taken for a message the customer reads.
 * A note written in the markdown subset (ADR-0087 §8) gives its drawn body in the default slot; a PLAIN one is its text, as before, with its bare web addresses as links (ADR-0108 §2).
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
      aria-hidden="true"
    />
    <header class="note__head">
      <span
        class="note__label"
        data-part="label"
      >{{ t('tickets.note.heading') }}</span>
    </header>
    <div
      v-if="$slots.default"
      class="note__body note__body--rich"
      data-part="body"
    >
      <slot />
    </div>
    <p
      v-else
      class="note__body"
      data-part="body"
    ><LinkedText :text="props.body" /></p>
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

/* The strip of amber tape that pins the card: blank, a little crooked, cut straight. */
.note__pin {
  position: absolute;
  inset-block-start: -0.5rem;
  inset-inline-start: var(--space-4);
  width: 4.5rem;
  height: 1rem;
  background: var(--note-tape);
  transform: rotate(-2deg);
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

/* A drawn markdown body keeps its own paragraphs and lists. */
.note__body--rich {
  white-space: normal;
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
