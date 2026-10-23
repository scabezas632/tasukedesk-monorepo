<script setup lang="ts">
import { computed } from 'vue';
import type { Escalation } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { escalationTimeline } from '../../utils/escalations';
import { formatDateTime } from '../../utils/format';

/**
 * The activity of an escalation as one conversation, oldest first (`escalationTimeline`): a question of the team it is at is a message, the help desk's answer sits under it in its own
 * column, a note is an internal-note card, a redirect and the closure are quiet lines of the history. Presentational; nothing of the customer is shown (golden rule 7).
 * The `questions`, `notes` and `legs` parts wrap the whole thread when the escalation carries any of them, so each still names where its entries are.
 */
const props = defineProps<{ escalation: Pick<Escalation, 'legs' | 'informationRequests' | 'notes' | 'closure'>; lookup: Lookup; headingLevel: number }>();
const { t, locale } = useI18n();

const items = computed(() => escalationTimeline(props.escalation));
const team = (id: string | null | undefined): string => (id === undefined ? '—' : cellText(id, props.lookup.teamName(id)));
const agent = (id: string | null): string => cellText(id, props.lookup.agentName(id));
const date = (iso: string): string => formatDateTime(iso, locale.value);
const keyOf = (item: (typeof items.value)[number], index: number): string => `${item.kind}-${item.at}-${String(index)}`;
</script>

<template>
  <section
    v-if="items.length > 0"
    class="activity"
  >
    <component
      :is="`h${String(headingLevel)}`"
      class="activity__title"
    >
      {{ t('escalations.card.activity') }}
    </component>
    <div
      class="activity__scope"
      :data-part="escalation.informationRequests.length > 0 ? 'questions' : undefined"
    >
      <div
        class="activity__scope"
        :data-part="escalation.notes.length > 0 ? 'notes' : undefined"
      >
        <div
          class="activity__scope"
          :data-part="escalation.legs.length > 1 ? 'legs' : undefined"
        >
          <ol class="activity__thread">
            <li
              v-for="(item, index) in items"
              :key="keyOf(item, index)"
              :class="['activity__item', `activity__item--${item.kind}`]"
              :data-part="item.kind === 'closure' ? 'closure' : undefined"
            >
              <article
                v-if="item.kind === 'question'"
                class="message"
              >
                <header class="message__head">
                  <strong>{{ agent(item.request.askedBy) }}</strong>
                  <span class="message__team">{{ team(item.teamId) }}</span>
                  <time
                    class="message__time"
                    :datetime="item.at"
                  >{{ date(item.at) }}</time>
                </header>
                <p class="message__body">{{ item.request.question }}</p>
                <p
                  v-if="item.request.answer === null"
                  class="message__waiting"
                >
                  {{ t('escalations.card.unanswered') }}
                </p>
              </article>
              <article
                v-else-if="item.kind === 'answer'"
                class="message message--reply"
              >
                <header class="message__head">
                  <strong>{{ agent(item.request.answeredBy) }}</strong>
                  <span class="message__desk">{{ t('escalations.card.helpDesk') }}</span>
                  <time
                    v-if="item.request.answeredAt !== null"
                    class="message__time"
                    :datetime="item.request.answeredAt"
                  >{{ date(item.request.answeredAt) }}</time>
                </header>
                <p
                  class="message__body"
                  data-part="answer"
                >{{ item.request.answer }}</p>
              </article>
              <article
                v-else-if="item.kind === 'note'"
                class="note"
              >
                <header class="message__head">
                  <span class="note__label">{{ t('escalations.card.note') }}</span>
                  <strong>{{ agent(item.note.authorId) }}</strong>
                  <time
                    class="note__time"
                    :datetime="item.at"
                  >{{ date(item.at) }}</time>
                </header>
                <p class="message__body">{{ item.note.body }}</p>
              </article>
              <div
                v-else-if="item.kind === 'redirect'"
                class="fact"
              >
                <p>
                  {{ t('escalations.card.redirected', { from: team(item.fromTeamId), team: team(item.leg.teamId), level: item.leg.level }) }}
                  · <time :datetime="item.at">{{ date(item.at) }}</time>
                </p>
                <p
                  v-if="item.leg.reason"
                  class="fact__text"
                >
                  {{ t('escalations.card.redirectReason', { reason: item.leg.reason }) }}
                </p>
              </div>
              <div
                v-else
                class="fact fact--closure"
              >
                <p class="fact__lead">{{ t(`escalations.card.closure.${item.closure.kind}`, { agent: agent(item.closure.by), date: date(item.closure.at) }) }}</p>
                <p class="fact__text fact__text--ink">{{ item.closure.text }}</p>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.activity {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.activity__title {
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

.activity__scope {
  display: contents;
}

.activity__thread {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.activity__item {
  min-width: 0;
}

/* A voice of the conversation: the bordered message of the ticket's thread. */
.message {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

/* The help desk's answer: its own column, as a reply in the ticket's thread. */
.message--reply {
  margin-inline-start: var(--space-5);
  background: var(--color-surface-sunken);
}

.message__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  margin-bottom: var(--space-2);
  font-size: var(--text-sm);
}

.message__team,
.message__time {
  color: var(--color-ink-muted);
}

.message__desk {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  border: 1px solid var(--color-ink);
  border-radius: var(--radius-sm);
}

.message__body {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

.message__waiting {
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  font-style: italic;
  color: var(--color-ink-muted);
}

/* A note of either side: the panel's internal-note card, pinned by its strip of amber tape. */
.note {
  position: relative;
  margin-block-start: var(--space-2);
  padding: var(--space-4) var(--space-4) var(--space-3);
  background: var(--note-bg);
  color: var(--note-ink);
  border: 1px solid var(--note-line);
  border-radius: var(--radius-sm);
}

.note::before {
  content: '';
  position: absolute;
  inset-block-start: -0.5rem;
  inset-inline-start: var(--space-4);
  width: 4.5rem;
  height: 1rem;
  background: var(--note-tape);
  transform: rotate(-2deg);
}

.note__label {
  font-weight: 700;
}

.note__time {
  color: var(--note-text);
}

/* A fact of the history among the messages: a quiet line, not a card. */
.fact {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  border-inline-start: 2px solid var(--color-line-strong);
}

.fact p {
  margin: 0;
  overflow-wrap: anywhere;
}

.fact__lead {
  font-weight: 700;
  color: var(--color-ink);
}

.fact__text {
  white-space: pre-wrap;
}

.fact__text--ink {
  font-size: var(--text-base);
  color: var(--color-ink);
}
</style>
