<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { HistoryMessage } from '../../utils/email-history';
import { agentMark } from '../../utils/select-marks';
import UiAgentMark from '../ui/UiAgentMark.vue';
import UiButton from '../ui/UiButton.vue';
import EmailTable from './EmailTable.vue';
import EmailText from './EmailText.vue';

/**
 * «Historial del correo» (ADR-0167 §6): the messages a customer's e-mail quotes, oldest first, above the message that brought them. They are text of that e-mail,
 * not messages of the ticket: the dashed edge on the sunken ground, the word «citado» on each and the note under them say so, and no author wears a colour of
 * their own. Open on the message that opened the ticket, where the agent has not read them yet; closed on the next ones, whose history is usually in the ticket.
 */
const props = defineProps<{ ticketId: string; messages: readonly HistoryMessage[]; opening: boolean }>();
const { t } = useI18n();
const open = ref(props.opening);
const id = useId();
const count = computed(() => t(props.opening ? 'tickets.email.history.before' : 'tickets.email.history.quoted', { count: props.messages.length }, props.messages.length));
const markOf = (author: string | null): string => {
  const mark = agentMark(author);
  return mark.kind === 'initials' ? mark.initials : '';
};
</script>

<template>
  <li
    class="history"
    data-part="email-history"
  >
    <section :aria-labelledby="id">
      <header class="history__head">
        <div>
          <p
            :id="id"
            class="history__title"
            data-part="history-title"
          >
            {{ t('tickets.email.history.title') }}
          </p>
          <p
            class="history__count"
            data-part="history-count"
          >
            {{ count }}
          </p>
        </div>
        <UiButton
          variant="secondary"
          :aria-expanded="open ? 'true' : 'false'"
          :aria-describedby="id"
          @click="open = !open"
        >
          {{ t(open ? 'tickets.email.history.hide' : 'tickets.email.history.show') }}
        </UiButton>
      </header>
      <template v-if="open">
        <ol class="history__list">
          <li
            v-for="message in messages"
            :key="message.start"
            class="history__entry"
            data-part="quoted-message"
          >
            <UiAgentMark
              size="message"
              :initials="markOf(message.author)"
            />
            <div class="history__card">
              <p class="history__who">
                <span
                  class="history__author"
                  data-part="quoted-author"
                >{{ message.author ?? t('tickets.email.history.unknownAuthor') }}</span>
                <span data-part="quoted-mark">{{ t('tickets.email.history.mark') }}</span>
                <span
                  v-if="message.date !== null"
                  class="history__date"
                  data-part="quoted-date"
                >{{ message.date }}</span>
              </p>
              <div data-part="quoted-body">
                <template
                  v-for="(run, index) in message.runs"
                  :key="index"
                >
                  <p
                    v-if="run.kind === 'inline'"
                    class="history__words"
                  ><EmailText
                    :ticket-id="ticketId"
                    :segments="run.segments"
                  /></p>
                  <EmailTable
                    v-else
                    :text="run.text"
                  />
                </template>
              </div>
            </div>
          </li>
        </ol>
        <p class="history__note">
          {{ t('tickets.email.history.unverified') }}
        </p>
      </template>
    </section>
  </li>
</template>

<style scoped>
.history {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-card);
}

.history__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.history__title,
.history__count,
.history__who,
.history__words,
.history__note {
  margin: 0;
}

.history__title {
  font-weight: 700;
}

.history__count,
.history__who,
.history__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.history__list {
  display: grid;
  gap: var(--space-3);
  margin: var(--space-3) 0;
  padding: 0;
  list-style: none;
}

.history__entry {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

/* Flat, unlike a message of the ticket, which is raised (ADR-0158 §4). */
.history__card {
  flex: 1;
  min-inline-size: 0;
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-tint);
  border-radius: var(--radius-card);
  border-start-start-radius: var(--radius-sm);
}

.history__who {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  margin-block-end: var(--space-1);
}

.history__author {
  font-weight: 700;
  color: var(--color-ink);
  overflow-wrap: anywhere;
}

.history__date {
  margin-inline-start: auto;
}

.history__words {
  max-inline-size: 70ch;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
