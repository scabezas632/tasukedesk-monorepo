<script setup lang="ts">
import { computed, useId } from 'vue';
import type { AgentMe, Escalation } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { REDIRECT_LIMIT, composerModes, escalationCapabilities, escalationTimeline, isOpenEscalation, pendingQuestion } from '../../utils/escalations';
import type { DialogActionKind, EscalationAction } from '../../utils/escalations';
import { formatDateTime } from '../../utils/format';
import SlaBadge from '../sla/SlaBadge.vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import EscalationComposer from './EscalationComposer.vue';
import EscalationStateChip from './EscalationStateChip.vue';
import RelatedLinkSkips from './RelatedLinkSkips.vue';

/**
 * One escalation in the ticket pane: a row that opens (a real disclosure), since the pane is where the customer's conversation is read and the whole timeline has a page of its own
 * («Abrir la derivación»). The row says the team, the state, the SLA and who took it; open, it says how it stands and offers the moves `escalationCapabilities` allows. The question
 * waiting for the help desk comes first, with the composer, on the internal note material (golden rule 2).
 * `open` and `primary` are the panel's: `primary` says this row holds the one `action` button of the pane. A closed row stays mounted and hidden, so a draft outlives it.
 */
const props = withDefaults(defineProps<{
  escalation: Escalation;
  me: AgentMe;
  lookup: Lookup;
  now: number;
  send: (action: EscalationAction) => Promise<boolean>;
  open: boolean;
  primary?: boolean;
  busy?: boolean;
}>(), { primary: false, busy: false });
const emit = defineEmits<{ toggle: []; take: []; act: [kind: DialogActionKind] }>();
const { t, locale } = useI18n();
const bodyId = useId();
const limitId = useId();

const capabilities = computed(() => escalationCapabilities(props.me, props.escalation));
const modes = computed(() => composerModes(capabilities.value));
const team = (id: string | null): string => cellText(id, props.lookup.teamName(id));
const agent = (id: string | null): string => cellText(id, props.lookup.agentName(id));
const date = (iso: string): string => formatDateTime(iso, locale.value);
const mainVariant = computed(() => (props.primary ? 'action' : 'secondary'));

/** The question the composer answers. For the help desk it opens the row; everyone else reads it as the latest entry. */
const awaiting = computed(() => (props.escalation.state === 'AWAITING_INFORMATION' ? pendingQuestion(props.escalation) : undefined));
const asked = computed(() => (capabilities.value.provideInformation ? awaiting.value : undefined));
const questionLabel = (agentId: string | null): string => t('escalations.card.pendingQuestion', { agent: agent(agentId) });

/** Who holds it, for the row; a closed one nobody took has nobody to name. */
const holder = computed(() => {
  if (props.escalation.takerId !== null) return agent(props.escalation.takerId);
  return isOpenEscalation(props.escalation.state) ? t('escalations.card.notTaken') : undefined;
});

/** The latest entry of its activity, in words of the timeline; a note or the waiting question keeps the note material. Unset when nothing was written, or when it is the question above. */
const latest = computed<{ lead: string; text: string | null; internal: boolean } | undefined>(() => {
  const item = escalationTimeline(props.escalation).at(-1);
  if (item === undefined) return undefined;
  switch (item.kind) {
    case 'question':
      if (item.pending && asked.value !== undefined) return undefined;
      return { lead: `${item.pending ? questionLabel(item.request.askedBy) : agent(item.request.askedBy)} · ${date(item.at)}`, text: item.request.question, internal: item.pending };
    case 'answer':
      return { lead: `${agent(item.request.answeredBy)} · ${date(item.at)}`, text: item.request.answer, internal: false };
    case 'note':
      return { lead: `${t('tickets.note.heading')} · ${agent(item.note.authorId)} · ${date(item.at)}`, text: item.note.body, internal: true };
    case 'redirect':
      return {
        lead: `${t('escalations.card.redirected', { from: team(item.fromTeamId), team: team(item.leg.teamId), level: item.leg.level })} · ${date(item.at)}`,
        text: item.leg.reason === null ? null : t('escalations.card.redirectReason', { reason: item.leg.reason }),
        internal: false,
      };
    case 'closure':
      return { lead: t(`escalations.card.closure.${item.closure.kind}`, { agent: agent(item.closure.by), date: date(item.closure.at) }), text: item.closure.text, internal: false };
  }
});

const workflow = computed(() => capabilities.value.redirect || capabilities.value.redirectLimitReached || capabilities.value.return);
const anyAction = computed(() => capabilities.value.take || capabilities.value.resolve || workflow.value);
/** The answer is the row's main move while it is offered; a note or a question never is. */
const composer = computed(() => ({
  modes: modes.value,
  escalationId: props.escalation.id,
  question: awaiting.value?.question,
  busy: props.busy,
  send: props.send,
  sendVariant: capabilities.value.provideInformation && props.primary ? ('action' as const) : ('secondary' as const),
}));
</script>

<template>
  <article
    class="row"
    :data-escalation-id="escalation.id"
    :data-state="escalation.state"
    :aria-label="t('escalations.card.label', { team: team(escalation.teamId) })"
  >
    <h4 class="row__heading">
      <button
        type="button"
        class="row__toggle"
        data-part="escalation-toggle"
        :aria-expanded="open ? 'true' : 'false'"
        :aria-controls="bodyId"
        @click="emit('toggle')"
      >
        <UiIcon
          class="row__chevron"
          :class="{ 'row__chevron--open': open }"
          name="chevron-down"
          :size="16"
        />
        <span class="row__summary">
          <span
            class="row__team"
            data-part="team"
          >{{ team(escalation.teamId) }}</span>
          <EscalationStateChip :state="escalation.state" />
          <SlaBadge
            v-if="escalation.sla"
            :sla="escalation.sla"
            :now="now"
            with-met
          />
          <!-- Open, the line under the row says who took it. -->
          <span
            v-if="!open && holder !== undefined"
            class="row__taker"
            data-part="taker"
          >{{ holder }}</span>
        </span>
      </button>
    </h4>
    <div
      v-show="open"
      :id="bodyId"
      class="row__body"
      data-part="escalation-body"
    >
      <div
        v-if="asked !== undefined"
        class="internal"
        data-part="pending-question"
      >
        <p class="internal__lead">{{ questionLabel(asked.askedBy) }}</p>
        <time
          class="internal__time"
          :datetime="asked.askedAt"
        >{{ date(asked.askedAt) }}</time>
        <p class="internal__text">{{ asked.question }}</p>
      </div>
      <EscalationComposer
        v-if="capabilities.provideInformation && modes.length > 0"
        :key="`answer-${escalation.id}`"
        v-bind="composer"
      />

      <p
        class="row__line"
        data-part="ownership"
      >
        <span>{{ escalation.takerId === null ? t('escalations.card.notTaken') : `${t('escalations.card.takerLabel')} ${agent(escalation.takerId)}` }}</span>
        <span>{{ t('escalations.card.level', { level: escalation.level }) }}</span>
        <span>{{ t('escalations.card.opened', { date: date(escalation.openedAt), agent: agent(escalation.openedBy) }) }}</span>
        <span
          v-if="escalation.redirectCount > 0"
          data-part="redirects"
        >{{ t('escalations.card.redirectsLabel') }} {{ t('escalations.card.redirectsValue', { count: escalation.redirectCount, max: REDIRECT_LIMIT }) }}</span>
      </p>

      <dl class="row__facts">
        <div class="row__fact">
          <dt class="row__label">{{ t('escalations.card.reason') }}</dt>
          <dd
            class="row__text"
            data-part="reason"
          >{{ escalation.reason }}</dd>
        </div>
        <div
          v-if="latest !== undefined"
          class="row__fact"
          data-part="last-activity"
        >
          <dt class="row__label">{{ t('escalations.card.lastActivity') }}</dt>
          <dd :class="{ internal: latest.internal }">
            <p class="internal__lead">{{ latest.lead }}</p>
            <p
              v-if="latest.text !== null"
              class="row__text row__text--clamped"
            >{{ latest.text }}</p>
          </dd>
        </div>
      </dl>

      <div
        v-if="anyAction"
        class="row__actions"
        role="group"
        :aria-label="t('escalations.card.actions')"
      >
        <UiButton
          v-if="capabilities.take"
          :variant="mainVariant"
          data-part="take"
          :busy="busy"
          @click="emit('take')"
        >
          {{ t('escalations.actions.take') }}
        </UiButton>
        <UiButton
          v-if="capabilities.resolve"
          :variant="mainVariant"
          data-part="resolve"
          :busy="busy"
          @click="emit('act', 'resolve')"
        >
          {{ t('escalations.actions.resolve') }}
        </UiButton>
        <UiButton
          v-if="capabilities.redirect || capabilities.redirectLimitReached"
          variant="secondary"
          data-part="redirect"
          :busy="busy"
          :disabled="capabilities.redirectLimitReached"
          :aria-describedby="capabilities.redirectLimitReached ? limitId : undefined"
          @click="emit('act', 'redirect')"
        >
          {{ t('escalations.actions.redirect') }}
        </UiButton>
        <UiButton
          v-if="capabilities.return"
          variant="secondary"
          data-part="return"
          :busy="busy"
          @click="emit('act', 'return')"
        >
          {{ t('escalations.actions.return') }}
        </UiButton>
        <p
          v-if="capabilities.redirectLimitReached"
          :id="limitId"
          class="row__limit"
          data-part="redirect-limit"
        >
          {{ t('escalations.actions.redirectLimit') }}
        </p>
      </div>

      <!-- A note and the team's question are written here too, as they always were: only the answer goes first. -->
      <EscalationComposer
        v-if="!capabilities.provideInformation && modes.length > 0"
        :key="`write-${escalation.id}`"
        v-bind="composer"
      />

      <!-- ADR-0076 §2: the related tickets left out when the ticket was escalated, sent to the help desk only. -->
      <RelatedLinkSkips
        v-if="escalation.relatedLinkSkips && escalation.relatedLinkSkips.length > 0"
        :origin-ticket-id="escalation.originTicketId"
        :skips="escalation.relatedLinkSkips"
      />

      <NuxtLink
        class="row__open"
        data-part="open-escalation"
        :to="`/escalations/${escalation.id}`"
      >
        {{ t('escalations.card.open') }}
      </NuxtLink>
    </div>
  </article>
</template>

<style scoped>
/* Flat, like every row: the edge says where it ends, and no shadow lifts it. */
.row {
  min-width: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.row__heading {
  margin: 0;
  font: inherit;
}

.row__toggle {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  width: 100%;
  min-height: var(--tap);
  padding: var(--space-1) var(--space-2);
  font: inherit;
  color: var(--color-ink);
  text-align: start;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: inherit;
}

.row__toggle:hover {
  background: var(--color-surface-sunken);
}

.row__toggle:focus-visible {
  outline: var(--focus-ring);
  outline-offset: 2px;
}

.row__chevron {
  flex: none;
  color: var(--color-ink-muted);
  transform: rotate(-90deg);
}

.row__chevron--open {
  transform: none;
}

.row__summary {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;
}

.row__team {
  font-weight: 800;
  overflow-wrap: anywhere;
}

.row__taker {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}

.row__body {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding: var(--space-1) var(--space-3) var(--space-3);
}

.row__line {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.row__line > span + span::before {
  content: ' · ';
}

.row__facts {
  display: grid;
  gap: var(--space-3);
  margin: 0;
}

.row__fact {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.row__fact dd {
  min-width: 0;
  margin: 0;
}

.row__label {
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

.row__text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

/* The latest entry is a glimpse: the whole of it is on the escalation's page. */
.row__text--clamped {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
}

.row__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.row__limit {
  flex: 1 1 100%;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.row__open {
  justify-self: start;
  font-size: var(--text-sm);
}

/* The internal note's material, pinned by its blank strip of tape: what is written here never leaves, and it never reads like a public message or a warning. */
.internal {
  position: relative;
  margin-block-start: var(--space-3);
  padding: var(--space-4) var(--space-3) var(--space-3);
  color: var(--note-ink);
  background: var(--note-bg);
  border: 1px solid var(--note-line);
  border-radius: var(--radius-sm);
}

.internal::before {
  position: absolute;
  inset-block-start: -0.5rem;
  inset-inline-start: var(--space-4);
  width: 4.5rem;
  height: 1rem;
  content: '';
  background: var(--note-tape);
  transform: rotate(-2deg);
}

.internal__lead {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 700;
  overflow-wrap: anywhere;
}

.internal__time {
  font-size: var(--text-sm);
  color: var(--note-text);
}

.internal__text {
  margin: var(--space-1) 0 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

.row__fact dd:not(.internal) .internal__lead {
  font-weight: 400;
  color: var(--color-ink-muted);
}

.row__fact dd.internal {
  margin-block-start: var(--space-2);
}
</style>
