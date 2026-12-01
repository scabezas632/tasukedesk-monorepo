<script setup lang="ts">
import { computed, useId } from 'vue';
import type { AgentMe, Escalation } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { composerModes, escalationCapabilities, isAssignedEscalation, isOpenEscalation, pendingQuestion } from '../../utils/escalations';
import type { DialogActionKind, EscalationAction } from '../../utils/escalations';
import { formatDateTime } from '../../utils/format';
import SlaBadge from '../sla/SlaBadge.vue';
import LinkedText from '../tickets/LinkedText.vue';
import UiIcon from '../ui/UiIcon.vue';
import EscalationComposer from './EscalationComposer.vue';
import EscalationInternalText from './EscalationInternalText.vue';
import EscalationStateChip from './EscalationStateChip.vue';
import RelatedLinkSkips from './RelatedLinkSkips.vue';
import TicketEscalationRowFacts from './TicketEscalationRowFacts.vue';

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

const capabilities = computed(() => escalationCapabilities(props.me, props.escalation));
const modes = computed(() => composerModes(capabilities.value));
const team = (id: string | null): string => cellText(id, props.lookup.teamName(id));
const agent = (id: string | null): string => cellText(id, props.lookup.agentName(id));
const date = (iso: string): string => formatDateTime(iso, locale.value);

/** The question the composer answers. For the help desk it opens the row; everyone else reads it as the latest entry. */
const awaiting = computed(() => (props.escalation.state === 'AWAITING_INFORMATION' ? pendingQuestion(props.escalation) : undefined));
const asked = computed(() => (capabilities.value.provideInformation ? awaiting.value : undefined));
/** Who holds it, for the row; a closed one nobody took has nobody to name. */
const holder = computed(() => {
  if (props.escalation.takerId !== null) return isAssignedEscalation(props.escalation) ? t('escalations.card.assignedTo', { agent: agent(props.escalation.takerId) }) : agent(props.escalation.takerId); // ADR-0130 §6
  return isOpenEscalation(props.escalation.state) ? t('escalations.card.notTaken') : undefined;
});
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
      <EscalationInternalText
        v-if="asked !== undefined"
        data-part="pending-question"
      >
        <p class="internal__lead">{{ t('escalations.card.pendingQuestion', { agent: agent(asked.askedBy) }) }}</p>
        <time
          class="internal__time"
          :datetime="asked.askedAt"
        >{{ date(asked.askedAt) }}</time>
        <p class="internal__text"><LinkedText :text="asked.question" /></p>
      </EscalationInternalText>
      <TicketEscalationRowFacts
        v-if="!capabilities.provideInformation"
        :escalation="escalation"
        :me="me"
        :lookup="lookup"
        :primary="primary"
        :busy="busy"
        @take="emit('take')"
        @act="(kind) => emit('act', kind)"
      />

      <!-- One composer that never moves, so a draft and the focus outlive a change of state: what goes before or after it is what changes. Only the answer comes before the facts. -->
      <EscalationComposer
        v-if="modes.length > 0"
        :key="escalation.id"
        :modes="modes"
        :escalation-id="escalation.id"
        :question="awaiting?.question"
        :busy="busy"
        :send="send"
        :send-variant="capabilities.provideInformation && primary ? 'action' : 'secondary'"
      />

      <TicketEscalationRowFacts
        v-if="capabilities.provideInformation"
        :escalation="escalation"
        :me="me"
        :lookup="lookup"
        :primary="primary"
        :busy="busy"
        @take="emit('take')"
        @act="(kind) => emit('act', kind)"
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
  padding: calc(var(--space-1) / 2) var(--space-2);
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
  gap: 0 var(--space-2);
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

.row__open {
  justify-self: start;
  font-size: var(--text-sm);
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
</style>
