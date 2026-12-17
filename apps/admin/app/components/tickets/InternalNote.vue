<script setup lang="ts">
import { computed } from 'vue';
import type { MessageLink } from '@tasuke/sdk';
import { inlineSegments } from '../../utils/email-message';
import { aiAssistantText } from '../../utils/ai-assistants';
import { formatDateTime } from '../../utils/format';
import LinkedText from './LinkedText.vue';
import MarkedLink from './MarkedLink.vue';

/**
 * An internal note: a pale amber card pinned by a blank strip of amber tape (no letters, straight ends: the zig-zag cut is the priority tape's alone) and headed by one sentence-case line that says it
 * does not reach the customer. It is the only place the panel draws private content, so it can never be taken for a message the customer reads.
 * A note written in the markdown subset (ADR-0087 §8) gives its drawn body in the default slot; a PLAIN one is its text, as before, with its bare web addresses as links (ADR-0108 §2)
 * and the links marked on it (an imported private comment, ADR-0108 §5) by their words. Its head says who wrote it first, then that line, then when (ADR-0158 §5).
 */
const props = defineProps<{ author: string; createdAt: string; body: string; links?: readonly MessageLink[]; timeZone?: string; /** ADR-0156 §11: the OAuth client of the AI assistant that wrote the note for the agent; absent for a note written in the panel. */ viaMcpClient?: string | undefined }>();
const segments = computed(() => inlineSegments(props.body, 0, [], [], props.links ?? []));
const { t, te, locale } = useI18n();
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
        class="note__author"
        data-part="author"
      >{{ props.author }}</span>
      <span
        class="note__label"
        data-part="label"
      >{{ t('tickets.note.heading') }}</span>
      <!-- ADR-0156 §11: as the reply, an AI assistant wrote this note for the agent; shown to agents only. -->
      <span
        v-if="props.viaMcpClient"
        class="note__via"
        data-part="via-mcp-client"
      >{{ t('tickets.message.viaClient', { client: aiAssistantText(t, te, props.viaMcpClient, 'name') }) }}</span>
      <time
        class="note__time"
        :datetime="props.createdAt"
      >{{ formatDateTime(props.createdAt, locale, props.timeZone) }}</time>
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
    ><template
      v-for="(segment, index) in segments"
      :key="index"
    ><MarkedLink
      v-if="segment.kind === 'link'"
      :text="segment.text"
      :href="segment.href"
    /><LinkedText
      v-else-if="segment.kind === 'text'"
      :text="segment.text"
    /></template></p>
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

.note__author {
  font-weight: 700;
}

.note__label {
  font-weight: 700;
  color: var(--note-text);
}

.note__via,
.note__time {
  color: var(--note-text);
}

.note__time {
  margin-inline-start: auto;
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
</style>
