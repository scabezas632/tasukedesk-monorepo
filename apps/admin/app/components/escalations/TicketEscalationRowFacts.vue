<script setup lang="ts">
import { computed, useId } from 'vue';
import type { AgentMe, Escalation } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { REDIRECT_LIMIT, escalationCapabilities, escalationTimeline, isAssignedEscalation, withWordsInPlace } from '../../utils/escalations';
import type { DialogActionKind } from '../../utils/escalations';
import { formatDateTime } from '../../utils/format';
import LinkedText from '../tickets/LinkedText.vue';
import UiButton from '../ui/UiButton.vue';
import FrozenNotice from '../privacy/FrozenNotice.vue';
import EscalationInternalText from './EscalationInternalText.vue';

/**
 * What an open row of the ticket's escalations says and offers: who holds it, the reason, the latest entry of its activity and the moves `escalationCapabilities` allows. Its own component so the row
 * can place it before or after one composer that never moves: this holds no draft and may be rebuilt, the composer may not. Several roots, so each is a part of the row's grid.
 */
const props = withDefaults(defineProps<{ escalation: Escalation; me: AgentMe; lookup: Lookup; primary?: boolean; busy?: boolean }>(), { primary: false, busy: false });
const emit = defineEmits<{ take: []; act: [kind: DialogActionKind] }>();
const { t, locale } = useI18n();
const limitId = useId();

const capabilities = computed(() => escalationCapabilities(props.me, props.escalation));
const team = (id: string | null): string => cellText(id, props.lookup.teamName(id));
const agent = (id: string | null): string => cellText(id, props.lookup.agentName(id));
const date = (iso: string): string => formatDateTime(iso, locale.value);
const mainVariant = computed(() => (props.primary ? 'action' : 'secondary'));

/** The latest entry of its activity, in words of the timeline; a note or the waiting question keeps the note material. Unset when nothing was written, or when it is the question the row opens with. */
const latest = computed<{ lead: string; text: string | null; internal: boolean } | undefined>(() => {
  const item = escalationTimeline(withWordsInPlace(props.escalation, t('tickets.frozen.message'))).at(-1);
  if (item === undefined) return undefined;
  switch (item.kind) {
    case 'question':
      if (item.pending && capabilities.value.provideInformation) return undefined;
      return { lead: `${item.pending ? t('escalations.card.pendingQuestion', { agent: agent(item.request.askedBy) }) : agent(item.request.askedBy)} · ${date(item.at)}`, text: item.request.question, internal: item.pending };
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

/** ADR-0130 §6: «Asignada a …» while it is only assigned, «Tomada por …» once taken. */
const holderText = computed(() => {
  const { takerId } = props.escalation;
  if (takerId === null) return t('escalations.card.notTaken');
  return isAssignedEscalation(props.escalation) ? t('escalations.card.assignedTo', { agent: agent(takerId) }) : `${t('escalations.card.takerLabel')} ${agent(takerId)}`;
});

const workflow = computed(() => capabilities.value.redirect || capabilities.value.redirectLimitReached || capabilities.value.return);
const anyAction = computed(() => capabilities.value.take || capabilities.value.resolve || workflow.value);
</script>

<template>
  <p
    class="row__line"
    data-part="ownership"
  >
    <span>{{ holderText }}</span>
    <span>{{ t('escalations.card.level', { level: escalation.level }) }}</span>
    <span>{{ t('escalations.card.opened', { date: date(escalation.openedAt), agent: agent(escalation.openedBy) }) }}</span>
    <span
      v-if="escalation.redirectCount > 0"
      data-part="redirects"
    >{{ t('escalations.card.redirectsLabel') }} {{ t('escalations.card.redirectsValue', { count: escalation.redirectCount, max: REDIRECT_LIMIT }) }}</span>
  </p>

  <FrozenNotice
    :mark="escalation"
    of="escalation"
  />
  <dl class="row__facts">
    <div
      v-if="!escalation.contentWithheld"
      class="row__fact"
    >
      <dt class="row__label">{{ t('escalations.card.reason') }}</dt>
      <dd
        class="row__text"
        data-part="reason"
      ><LinkedText :text="escalation.reason" /></dd>
    </div>
    <div
      v-if="latest !== undefined"
      class="row__fact"
      data-part="last-activity"
    >
      <dt class="row__label">{{ t('escalations.card.lastActivity') }}</dt>
      <dd>
        <component
          :is="latest.internal ? EscalationInternalText : 'div'"
          class="latest"
        >
          <p class="latest__lead">{{ latest.lead }}</p>
          <p
            v-if="latest.text !== null"
            class="row__text row__text--clamped"
          ><LinkedText :text="latest.text" /></p>
        </component>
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
</template>

<style scoped>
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

.latest__lead {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
  overflow-wrap: anywhere;
}

.latest.internal .latest__lead {
  font-weight: 700;
  color: inherit;
}
</style>
