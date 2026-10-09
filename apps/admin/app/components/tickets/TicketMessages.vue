<script setup lang="ts">
import type { AgentTicketView } from '@tasuke/sdk';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { formatDateTime } from '../../utils/format';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import InternalNote from './InternalNote.vue';

/**
 * The conversation. What the customer can read (a public message) and what only the team reads (an internal note) are drawn so that they cannot be mistaken for each other: a note
 * is a pale amber card pinned by an amber tape that says it does not reach the customer; a public message is a plain white one that says it is public.
 */
defineProps<{ messages: AgentTicketView['messages']; contactName: string; lookup: Lookup; canSplit: boolean; splitting?: string }>();
defineEmits<{ split: [messageId: string] }>();
const { t, locale } = useI18n();

type Message = AgentTicketView['messages'][number];
const author = (message: Message, contactName: string, lookup: Lookup): string => (message.author.type === 'CONTACT' ? contactName : cellText(message.author.id, lookup.agentName(message.author.id)));
</script>

<template>
  <ol
    class="thread"
    :aria-label="t('tickets.message.conversation')"
  >
    <li
      v-for="message in messages"
      :key="message.id"
      class="thread__item"
    >
      <InternalNote
        v-if="message.visibility === 'INTERNAL'"
        :author="author(message, contactName, lookup)"
        :created-at="message.createdAt"
        :body="message.body"
      />
      <article
        v-else
        class="message"
        :class="message.author.type === 'CONTACT' ? 'message--customer' : 'message--reply'"
        :aria-label="t(message.author.type === 'CONTACT' ? 'tickets.message.customerOf' : 'tickets.message.replyOf', { author: author(message, contactName, lookup) })"
      >
        <header class="message__head">
          <span
            class="message__label"
            data-part="label"
          >{{ t(message.author.type === 'CONTACT' ? 'tickets.message.customer' : 'tickets.message.reply') }}</span>
          <span
            class="message__visibility"
            data-part="visibility"
          >{{ t('tickets.message.public') }}</span>
        </header>
        <p
          class="message__body"
          data-part="body"
        >{{ message.body }}</p>
        <footer class="message__foot">
          <span data-part="author">{{ author(message, contactName, lookup) }}</span>
          <time :datetime="message.createdAt">{{ formatDateTime(message.createdAt, locale) }}</time>
          <UiButton
            v-if="canSplit && message.author.type === 'CONTACT'"
            class="message__split"
            variant="quiet"
            data-part="split"
            :busy="splitting === message.id"
            @click="$emit('split', message.id)"
          >
            <UiIcon
              name="split"
              :size="16"
            />
            {{ t('tickets.message.split') }}
          </UiButton>
        </footer>
      </article>
    </li>
  </ol>
</template>

<style scoped>
.thread {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.message {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

/* What the help desk said to the customer is set a little in, so the two voices have their own column. */
.message--reply {
  margin-inline-start: var(--space-5);
}

.message__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
}

.message__label {
  font-weight: 700;
}

.message__visibility {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  border: 1px solid var(--color-ink);
  border-radius: var(--radius-sm);
}

.message__body {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

.message__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
  margin-top: var(--space-2);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.message__split {
  margin-inline-start: auto;
  min-height: 2.25rem;
}
</style>
