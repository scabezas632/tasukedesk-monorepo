<script setup lang="ts">
import { computed, nextTick, onMounted, useTemplateRef, watch } from 'vue';
import type { Escalation } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { escalationTimeline } from '../../utils/escalations';
import type { EscalationTimelineItem } from '../../utils/escalations';
import { formatDateTime } from '../../utils/format';
import LinkedText from '../tickets/LinkedText.vue';

/**
 * The activity of an escalation as one conversation, oldest first (`escalationTimeline`), read like the ticket's: the team it is at speaks in the first column, the help desk in its own
 * indented one (its answers, its notes); a note is an internal-note card, a redirect and the closure are quiet lines of the history. The question waiting for the help desk sits in its
 * place in the thread, on the same internal-note card, saying in words that it stays inside (`pending-question`, golden rules 1 and 2). The default slot is the foot of the activity (the composer); with it the activity shows even
 * before anyone wrote. Each entry names its kind: `questions` (a question or its answer), `notes`, `legs` (a redirect), `closure`. Nothing of the customer is shown (golden rule 7).
 * What people wrote (questions, answers, notes, the reason of a redirect, the closing words) shows its bare web addresses as links through `/redirect` (ADR-0108 §2, `LinkedText`).
 */
const props = defineProps<{ escalation: Pick<Escalation, 'state' | 'ownerTeamId' | 'legs' | 'informationRequests' | 'notes' | 'closure'>; lookup: Lookup; headingLevel: number }>();
defineSlots<{ default?: () => unknown }>();
const { t, locale } = useI18n();

const PARTS: Record<EscalationTimelineItem['kind'], string> = { question: 'questions', answer: 'questions', note: 'notes', redirect: 'legs', closure: 'closure' };
const items = computed(() => escalationTimeline(props.escalation));
const team = (id: string | null | undefined): string => (id === undefined ? '—' : cellText(id, props.lookup.teamName(id)));
const agent = (id: string | null): string => cellText(id, props.lookup.agentName(id));
const date = (iso: string): string => formatDateTime(iso, locale.value);
const keyOf = (item: EscalationTimelineItem, index: number): string => `${item.kind}-${item.at}-${String(index)}`;
/** A note of a member of the help desk that owns the ticket is said in the help desk's column; anyone else's (the team it is at, a supervisor) in the first one. */
const deskMembers = computed(() => new Set(props.lookup.teams().find((candidate) => candidate.id === props.escalation.ownerTeamId)?.memberIds ?? []));
const byDesk = (item: EscalationTimelineItem): boolean => item.kind === 'answer' || (item.kind === 'note' && deskMembers.value.has(item.note.authorId));
/** The thread scrolls in its own area, as a chat: it opens on the latest message, right above the composer, and follows when a new one arrives. */
const thread = useTemplateRef<HTMLElement>('thread');
function toLatest(): void {
  const area = thread.value;
  if (area) area.scrollTop = area.scrollHeight;
}
onMounted(toLatest);
watch(
  () => items.value.length,
  () => void nextTick(toLatest),
);
</script>

<template>
  <section
    v-if="items.length > 0 || $slots.default"
    class="activity"
  >
    <component
      :is="`h${String(headingLevel)}`"
      class="activity__title"
    >
      {{ t('escalations.card.activity') }}
    </component>
    <div
      v-if="items.length > 0"
      ref="thread"
      class="activity__scroll"
      role="region"
      tabindex="0"
      data-part="activity-thread"
      :aria-label="t('escalations.card.activity')"
    >
      <ol class="activity__thread">
        <li
          v-for="(item, index) in items"
          :key="keyOf(item, index)"
          :class="['activity__item', `activity__item--${item.kind}`, { 'activity__item--desk': byDesk(item) }]"
          :data-part="PARTS[item.kind]"
        >
          <article
            v-if="item.kind === 'question' && item.pending"
            class="note"
            data-part="pending-question"
          >
            <header class="message__head">
              <span class="note__label">{{ t('escalations.card.pendingQuestion', { agent: agent(item.request.askedBy) }) }}</span>
              <span class="note__meta">{{ team(item.teamId) }}</span>
              <time
                class="note__meta"
                :datetime="item.at"
              >{{ date(item.at) }}</time>
            </header>
            <p class="message__body"><LinkedText :text="item.request.question" /></p>
            <p class="note__waiting">{{ t('escalations.card.awaitingAnswer') }}</p>
          </article>
          <article
            v-else-if="item.kind === 'question'"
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
            <p class="message__body"><LinkedText :text="item.request.question" /></p>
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
            ><LinkedText :text="item.request.answer ?? ''" /></p>
          </article>
          <article
            v-else-if="item.kind === 'note'"
            class="note"
          >
            <header class="message__head">
              <span class="note__label">{{ t('escalations.card.note') }}</span>
              <strong>{{ agent(item.note.authorId) }}</strong>
              <span
                v-if="byDesk(item)"
                class="message__desk"
              >{{ t('escalations.card.helpDesk') }}</span>
              <time
                class="note__meta"
                :datetime="item.at"
              >{{ date(item.at) }}</time>
            </header>
            <p class="message__body"><LinkedText :text="item.note.body" /></p>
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
              <LinkedText :text="t('escalations.card.redirectReason', { reason: item.leg.reason })" />
            </p>
          </div>
          <div
            v-else
            class="fact fact--closure"
          >
            <p class="fact__lead">{{ t(`escalations.card.closure.${item.closure.kind}`, { agent: agent(item.closure.by), date: date(item.closure.at) }) }}</p>
            <p class="fact__text fact__text--ink"><LinkedText :text="item.closure.text" /></p>
          </div>
        </li>
      </ol>
    </div>
    <slot />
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

/* The chat's own scrolling area: tall enough for a few messages, the composer always in sight under it. */
.activity__scroll {
  max-block-size: min(28rem, 50vh);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-inline-end: var(--space-1);
  border-radius: var(--radius-sm);
}

.activity__scroll:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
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

/* The help desk's voice (its answers, its notes): its own column, as a reply in the ticket's thread. */
.message--reply {
  background: var(--color-surface-sunken);
}

.activity__item--desk {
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

/* A note of either side, and the question waiting for the help desk: the panel's internal-note card, pinned by its strip of amber tape. */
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

.note__meta {
  color: var(--note-text);
}

.note__waiting {
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  font-style: italic;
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
