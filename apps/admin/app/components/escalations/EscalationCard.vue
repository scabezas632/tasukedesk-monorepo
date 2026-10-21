<script setup lang="ts">
import { computed, useId } from 'vue';
import type { AgentMe, Escalation } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { REDIRECT_LIMIT, escalationCapabilities, escalationStaffing, pendingQuestion } from '../../utils/escalations';
import type { EscalationStaffing, TextActionKind } from '../../utils/escalations';
import { formatDateTime } from '../../utils/format';
import { LEVEL_SLA_TITLES, slaBadgeTitle, takenLateAt } from '../../utils/sla-badge';
import SlaBadge from '../sla/SlaBadge.vue';
import SlaPolicy from '../sla/SlaPolicy.vue';
import UiButton from '../ui/UiButton.vue';
import EscalationStateChip from './EscalationStateChip.vue';
import RelatedLinkSkips from './RelatedLinkSkips.vue';

/**
 * One escalation in full (ADR-0055): its state, the team and level it is at, who took it, the reason and the summary, the question waiting for the help desk, its route through
 * the teams, its information requests, its notes and how it closed, and how it stands against its level target (ADR-0058 §6) at the `now` of its parent. The buttons are the actions the agent may take (`escalationCapabilities`); the API decides. Presentational:
 * it asks its parent through events. Nothing of the customer is shown here (golden rule 7).
 */
/** `staffing`: the screen also offers «Asignar» and «Soltar» (ADR-0071 §8, §9), the escalation page; the ticket's panel does not. */
const props = withDefaults(defineProps<{ escalation: Escalation; me: AgentMe; lookup: Lookup; now: number; busy?: boolean; headingLevel?: 2 | 3 | 4; staffing?: boolean }>(), {
  busy: false,
  headingLevel: 3,
  staffing: false,
});
/** The headings inside the card are one level under its title. */
const subheading = computed(() => `h${String(props.headingLevel + 1)}`);
const emit = defineEmits<{ take: []; act: [kind: TextActionKind]; assign: []; release: [] }>();
const { t, locale } = useI18n();
const limitId = useId();

const capabilities = computed(() => escalationCapabilities(props.me, props.escalation));
const question = computed(() => pendingQuestion(props.escalation));
const team = (id: string | null): string => cellText(id, props.lookup.teamName(id));
const agent = (id: string | null): string => cellText(id, props.lookup.agentName(id));
const date = (iso: string): string => formatDateTime(iso, locale.value);
/** A clock to take it that breached before someone took it: said in the detail only, with when it breached as the title (lists show what is urgent). */
const takenLate = computed(() => {
  const at = takenLateAt(props.escalation.sla);
  return at === undefined ? undefined : slaBadgeTitle({ tone: 'breached', clock: 'take', at }, (key, params) => (params === undefined ? t(key) : t(key, params)), date, LEVEL_SLA_TITLES);
});
const staffing = computed<EscalationStaffing>(() => (props.staffing ? escalationStaffing(props.me, props.escalation) : { assign: false, release: false }));
const anyAction = computed(() => Object.values(capabilities.value).some(Boolean) || staffing.value.assign || staffing.value.release);
</script>

<template>
  <article
    class="escalation"
    :data-escalation-id="escalation.id"
    :data-state="escalation.state"
    :aria-label="t('escalations.card.label', { team: team(escalation.teamId) })"
  >
    <header class="escalation__head">
      <component
        :is="`h${headingLevel}`"
        class="escalation__title"
      >
        {{ t('escalations.card.label', { team: team(escalation.teamId) }) }}
      </component>
      <span class="escalation__standing">
        <EscalationStateChip :state="escalation.state" />
        <SlaBadge
          v-if="escalation.sla"
          :sla="escalation.sla"
          :now="now"
          with-met
        />
        <SlaPolicy
          v-if="escalation.sla"
          :sla="escalation.sla"
        />
        <span
          v-if="takenLate"
          class="escalation__late"
          data-part="taken-late"
          :title="takenLate"
        >{{ t('escalations.sla.takenLate') }}</span>
      </span>
    </header>
    <p class="escalation__meta">
      <span>{{ t('escalations.card.level', { level: escalation.level }) }}</span>
      <span data-part="taker">{{ escalation.takerId === null ? t('escalations.card.notTaken') : t('escalations.card.takenBy', { agent: agent(escalation.takerId) }) }}</span>
      <span>{{ t('escalations.card.redirects', { count: escalation.redirectCount, max: REDIRECT_LIMIT }) }}</span>
    </p>
    <p class="escalation__muted">
      {{ t('escalations.card.opened', { date: date(escalation.openedAt), agent: agent(escalation.openedBy) }) }}
    </p>
    <slot name="ticket" />
    <!-- ADR-0076 §2: the related tickets left out when the ticket was escalated, sent to the help desk only. -->
    <RelatedLinkSkips
      v-if="escalation.relatedLinkSkips && escalation.relatedLinkSkips.length > 0"
      :origin-ticket-id="escalation.originTicketId"
      :skips="escalation.relatedLinkSkips"
    />

    <dl class="escalation__facts">
      <dt>{{ t('escalations.card.reason') }}</dt>
      <dd data-part="reason">{{ escalation.reason }}</dd>
      <dt>{{ t('escalations.card.summary') }}</dt>
      <dd data-part="summary">{{ escalation.summary }}</dd>
    </dl>

    <section
      v-if="question && escalation.state === 'AWAITING_INFORMATION'"
      class="escalation__question"
      data-part="pending-question"
    >
      <p class="escalation__muted">
        {{ t('escalations.card.asked', { agent: agent(question.askedBy), date: date(question.askedAt) }) }}
      </p>
      <p class="escalation__text">{{ question.question }}</p>
      <p
        v-if="!capabilities.provideInformation"
        class="escalation__muted"
      >
        {{ t('escalations.card.waiting') }}
      </p>
    </section>

    <div
      v-if="anyAction"
      class="escalation__actions"
      role="group"
      :aria-label="t('escalations.card.actions')"
    >
      <UiButton
        v-if="capabilities.provideInformation"
        data-part="provide-information"
        :busy="busy"
        @click="emit('act', 'provide-information')"
      >
        {{ t('escalations.actions.provideInformation') }}
      </UiButton>
      <UiButton
        v-if="capabilities.take"
        data-part="take"
        :busy="busy"
        @click="emit('take')"
      >
        {{ t('escalations.actions.take') }}
      </UiButton>
      <UiButton
        v-if="staffing.assign"
        variant="secondary"
        data-part="assign"
        :busy="busy"
        @click="emit('assign')"
      >
        {{ t('escalations.actions.assign') }}
      </UiButton>
      <UiButton
        v-if="staffing.release"
        variant="secondary"
        data-part="release"
        :busy="busy"
        @click="emit('release')"
      >
        {{ t('escalations.actions.release') }}
      </UiButton>
      <UiButton
        v-if="capabilities.resolve"
        data-part="resolve"
        :busy="busy"
        @click="emit('act', 'resolve')"
      >
        {{ t('escalations.actions.resolve') }}
      </UiButton>
      <UiButton
        v-if="capabilities.requestInformation"
        variant="secondary"
        data-part="request-information"
        :busy="busy"
        @click="emit('act', 'request-information')"
      >
        {{ t('escalations.actions.requestInformation') }}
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
      <UiButton
        v-if="capabilities.note"
        variant="quiet"
        data-part="add-note"
        :busy="busy"
        @click="emit('act', 'note')"
      >
        {{ t('escalations.actions.note') }}
      </UiButton>
      <p
        v-if="capabilities.redirectLimitReached"
        :id="limitId"
        class="escalation__limit"
        data-part="redirect-limit"
      >
        {{ t('escalations.actions.redirectLimit') }}
      </p>
    </div>

    <p
      v-if="escalation.closure"
      class="escalation__closure"
      data-part="closure"
    >
      <strong>{{ t(`escalations.card.closure.${escalation.closure.kind}`, { agent: agent(escalation.closure.by), date: date(escalation.closure.at) }) }}</strong>
      <span class="escalation__text">{{ escalation.closure.text }}</span>
    </p>

    <details
      v-if="escalation.legs.length > 1"
      class="escalation__more"
    >
      <summary>{{ t('escalations.card.legs') }}</summary>
      <ol
        class="escalation__list"
        data-part="legs"
      >
        <li
          v-for="(leg, index) in escalation.legs"
          :key="`${leg.teamId}-${leg.startedAt}-${index}`"
        >
          <span>{{ t('escalations.card.leg', { team: team(leg.teamId), level: leg.level, date: date(leg.startedAt) }) }}</span>
          <span
            v-if="leg.reason"
            class="escalation__muted"
          >{{ t('escalations.card.legReason', { reason: leg.reason }) }}</span>
        </li>
      </ol>
    </details>

    <section
      v-if="escalation.informationRequests.length > 0"
      class="escalation__more"
    >
      <component
        :is="subheading"
        class="escalation__subhead"
      >
        {{ t('escalations.card.questions') }}
      </component>
      <ul
        class="escalation__list"
        data-part="questions"
      >
        <li
          v-for="request in escalation.informationRequests"
          :key="request.id"
        >
          <p class="escalation__muted">
            {{ t('escalations.card.asked', { agent: agent(request.askedBy), date: date(request.askedAt) }) }}
          </p>
          <p class="escalation__text">{{ request.question }}</p>
          <template v-if="request.answer !== null">
            <p class="escalation__muted">
              {{ t('escalations.card.answered', { agent: agent(request.answeredBy), date: request.answeredAt === null ? '—' : date(request.answeredAt) }) }}
            </p>
            <p
              class="escalation__text escalation__answer"
              data-part="answer"
            >{{ request.answer }}</p>
          </template>
        </li>
      </ul>
    </section>

    <section
      v-if="escalation.notes.length > 0"
      class="escalation__more"
    >
      <component
        :is="subheading"
        class="escalation__subhead"
      >
        {{ t('escalations.card.notes') }}
      </component>
      <ul
        class="escalation__list"
        data-part="notes"
      >
        <li
          v-for="note in escalation.notes"
          :key="note.id"
        >
          <p class="escalation__muted">
            {{ t('escalations.card.noteBy', { agent: agent(note.authorId), date: date(note.createdAt) }) }}
          </p>
          <p class="escalation__text">{{ note.body }}</p>
        </li>
      </ul>
    </section>
  </article>
</template>

<style scoped>
.escalation {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.escalation__head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
}

.escalation__standing {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  min-width: 0;
}

.escalation__late {
  padding: 0 var(--space-2);
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 1.25rem;
  white-space: nowrap;
  color: var(--color-ink-muted);
  border: 1px dashed var(--triage-urgent);
  border-radius: var(--radius-sm);
}

.escalation__title {
  font-size: var(--text-md);
  overflow-wrap: anywhere;
}

.escalation__meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
}

.escalation__muted {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.escalation__facts {
  display: grid;
  gap: var(--space-1);
  margin: 0;
}

.escalation__facts dt {
  font-size: var(--text-sm);
  font-weight: 600;
}

.escalation__facts dd,
.escalation__text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.escalation__question {
  display: grid;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.escalation__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.escalation__limit {
  flex: 1 1 100%;
  font-size: var(--text-sm);
}

.escalation__closure {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-top: var(--space-2);
  border-top: 1px dashed var(--color-line);
}

.escalation__more summary,
.escalation__subhead {
  font-size: var(--text-sm);
  font-weight: 600;
}

.escalation__more summary {
  cursor: pointer;
}

.escalation__list {
  display: grid;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
  padding-inline-start: var(--space-4);
}

.escalation__answer {
  padding-inline-start: var(--space-2);
  border-inline-start: 2px solid var(--color-line-strong);
}
</style>
