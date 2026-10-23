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
import EscalationTimeline from './EscalationTimeline.vue';
import RelatedLinkSkips from './RelatedLinkSkips.vue';

/**
 * One escalation in full (ADR-0055): its state, who is in charge of it (the team, the level, who took it, how many times it was redirected), the question waiting for the help desk,
 * the reason and the summary, and its activity as one conversation (questions and answers, notes, redirects, how it closed), and how it stands against its level target (ADR-0058 §6)
 * at the `now` of its parent. The buttons are the actions the agent may take (`escalationCapabilities`), by weight: the main one first, the workflow next, staffing and notes last;
 * the API decides. Presentational: it asks its parent through events. Nothing of the customer is shown here (golden rule 7).
 * It lays itself out by its own width (a container query): one column in the ticket's side panel, the activity beside the tickets on the escalation page.
 */
/**
 * `staffing`: the screen also offers «Asignar» and «Soltar» (ADR-0071 §8, §9), the escalation page; the ticket's panel does not.
 * `raised`: the card floats on the canvas with the panel's raised shadow (the escalation page); inside the ticket pane it keeps a plain edge.
 */
const props = withDefaults(defineProps<{ escalation: Escalation; me: AgentMe; lookup: Lookup; now: number; busy?: boolean; headingLevel?: 2 | 3 | 4; staffing?: boolean; raised?: boolean }>(), {
  busy: false,
  headingLevel: 3,
  staffing: false,
  raised: false,
});
/** The headings inside the card are one level under its title. */
const subheading = computed(() => props.headingLevel + 1);
const emit = defineEmits<{ take: []; act: [kind: TextActionKind]; assign: []; release: [] }>();
const { t, locale } = useI18n();
const limitId = useId();

const capabilities = computed(() => escalationCapabilities(props.me, props.escalation));
const question = computed(() => pendingQuestion(props.escalation));
const team = (id: string | null): string => cellText(id, props.lookup.teamName(id));
const agent = (id: string | null): string => cellText(id, props.lookup.agentName(id));
const date = (iso: string): string => formatDateTime(iso, locale.value);
/** The title says the card's label with the team set apart, wherever the language puts it. */
const TEAM_MARK = '\u0000';
const title = computed(() => {
  const [before = '', after = ''] = t('escalations.card.label', { team: TEAM_MARK }).split(TEAM_MARK);
  return { before, team: team(props.escalation.teamId), after };
});
/** A clock to take it that breached before someone took it: said in the detail only, with when it breached as the title (lists show what is urgent). */
const takenLate = computed(() => {
  const at = takenLateAt(props.escalation.sla);
  return at === undefined ? undefined : slaBadgeTitle({ tone: 'breached', clock: 'take', at }, (key, params) => (params === undefined ? t(key) : t(key, params)), date, LEVEL_SLA_TITLES);
});
const staffing = computed<EscalationStaffing>(() => (props.staffing ? escalationStaffing(props.me, props.escalation) : { assign: false, release: false }));
const awaiting = computed(() => (props.escalation.state === 'AWAITING_INFORMATION' ? question.value : undefined));
const workflow = computed(() => capabilities.value.requestInformation || capabilities.value.redirect || capabilities.value.redirectLimitReached || capabilities.value.return);
const housekeeping = computed(() => staffing.value.assign || staffing.value.release || capabilities.value.note);
/** «Dar información» lives in the pending question; without one to show, it stays in the toolbar so the help desk can still answer. */
const answerInToolbar = computed(() => capabilities.value.provideInformation && awaiting.value === undefined);
const anyAction = computed(() => answerInToolbar.value || capabilities.value.take || capabilities.value.resolve || workflow.value || housekeeping.value);
const hasTickets = (slots: Record<string, unknown>): boolean => slots.ticket !== undefined || (props.escalation.relatedLinkSkips?.length ?? 0) > 0;
</script>

<template>
  <article
    :class="['escalation', { 'escalation--raised': raised }]"
    :data-escalation-id="escalation.id"
    :data-state="escalation.state"
    :aria-label="t('escalations.card.label', { team: team(escalation.teamId) })"
  >
    <div class="escalation__layout">
      <header class="escalation__head">
        <component
          :is="`h${headingLevel}`"
          class="escalation__title"
        >
          <span class="escalation__kind">{{ title.before }}</span><span class="escalation__team">{{ title.team }}</span><span
            v-if="title.after"
            class="escalation__kind"
          >{{ title.after }}</span>
        </component>
        <div class="escalation__standing">
          <span class="escalation__status">
            <EscalationStateChip :state="escalation.state" />
            <SlaBadge
              v-if="escalation.sla"
              :sla="escalation.sla"
              :now="now"
              with-met
            />
          </span>
          <span
            v-if="escalation.sla || takenLate"
            class="escalation__sla-note"
          >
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
        </div>
      </header>

      <section
        class="escalation__owner"
        :aria-label="t('escalations.card.ownership')"
      >
        <dl class="owner">
          <div class="owner__field">
            <dt class="label-caps">{{ t('escalations.card.team') }}</dt>
            <dd
              class="owner__value"
              data-part="team"
            >{{ team(escalation.teamId) }}</dd>
          </div>
          <div class="owner__field">
            <dt class="label-caps">{{ t('escalations.card.levelLabel') }}</dt>
            <dd
              class="owner__value"
              data-part="level"
            >{{ escalation.level }}</dd>
          </div>
          <div class="owner__field">
            <dt class="label-caps">{{ t('escalations.card.takerLabel') }}</dt>
            <dd class="owner__value">
              <span
                :class="escalation.takerId === null ? 'owner__untaken' : 'owner__taker'"
                data-part="taker"
              >{{ escalation.takerId === null ? t('escalations.card.notTaken') : agent(escalation.takerId) }}</span>
            </dd>
          </div>
          <div class="owner__field">
            <dt class="label-caps">{{ t('escalations.card.redirectsLabel') }}</dt>
            <dd
              class="owner__value"
              data-part="redirects"
            >
              {{ t('escalations.card.redirectsValue', { count: escalation.redirectCount, max: REDIRECT_LIMIT }) }}
            </dd>
          </div>
        </dl>
        <p class="escalation__footnote">
          {{ t('escalations.card.opened', { date: date(escalation.openedAt), agent: agent(escalation.openedBy) }) }}
        </p>
      </section>

      <section
        v-if="awaiting"
        class="escalation__question"
        data-part="pending-question"
      >
        <component
          :is="`h${subheading}`"
          class="label-caps escalation__question-title"
        >
          {{ t('escalations.card.pending') }}
        </component>
        <p class="escalation__question-meta">
          {{ t('escalations.card.asked', { agent: agent(awaiting.askedBy), date: date(awaiting.askedAt) }) }}
        </p>
        <p class="escalation__text escalation__question-text">{{ awaiting.question }}</p>
        <div
          v-if="capabilities.provideInformation"
          class="escalation__question-action"
        >
          <UiButton
            data-part="provide-information"
            :busy="busy"
            @click="emit('act', 'provide-information')"
          >
            {{ t('escalations.actions.provideInformation') }}
          </UiButton>
        </div>
        <p
          v-else
          class="escalation__question-meta"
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
        <span
          v-if="answerInToolbar || capabilities.take || capabilities.resolve || workflow"
          class="escalation__action-set"
        >
          <UiButton
            v-if="answerInToolbar"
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
        </span>
        <span
          v-if="housekeeping"
          class="escalation__action-set escalation__action-set--quiet"
        >
          <UiButton
            v-if="staffing.assign"
            variant="quiet"
            data-part="assign"
            :busy="busy"
            @click="emit('assign')"
          >
            {{ t('escalations.actions.assign') }}
          </UiButton>
          <UiButton
            v-if="staffing.release"
            variant="quiet"
            data-part="release"
            :busy="busy"
            @click="emit('release')"
          >
            {{ t('escalations.actions.release') }}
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
        </span>
        <p
          v-if="capabilities.redirectLimitReached"
          :id="limitId"
          class="escalation__limit"
          data-part="redirect-limit"
        >
          {{ t('escalations.actions.redirectLimit') }}
        </p>
      </div>

      <dl class="escalation__facts">
        <div class="escalation__fact">
          <dt class="label-caps">{{ t('escalations.card.reason') }}</dt>
          <dd
            class="escalation__text"
            data-part="reason"
          >{{ escalation.reason }}</dd>
        </div>
        <div class="escalation__fact">
          <dt class="label-caps">{{ t('escalations.card.summary') }}</dt>
          <dd
            class="escalation__text"
            data-part="summary"
          >{{ escalation.summary }}</dd>
        </div>
      </dl>

      <div
        v-if="hasTickets($slots)"
        class="escalation__tickets"
      >
        <slot
          name="ticket"
          :subheading="subheading"
        />
        <!-- ADR-0076 §2: the related tickets left out when the ticket was escalated, sent to the help desk only. -->
        <RelatedLinkSkips
          v-if="escalation.relatedLinkSkips && escalation.relatedLinkSkips.length > 0"
          :origin-ticket-id="escalation.originTicketId"
          :skips="escalation.relatedLinkSkips"
        />
      </div>

      <EscalationTimeline
        class="escalation__activity"
        :escalation="escalation"
        :lookup="lookup"
        :heading-level="subheading"
      />
    </div>
  </article>
</template>

<style scoped>
.escalation {
  container: escalation / inline-size;
  min-width: 0;
  padding: var(--space-4);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-card);
}

/* On the canvas (the escalation page): the raised surface of the configuration cards. */
.escalation--raised {
  padding: var(--space-5);
  border-color: var(--color-line-tint);
  box-shadow: var(--shadow-raised);
}

.escalation__layout {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.label-caps {
  font-family: var(--font-title);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--color-ink-muted);
}

/* Head: what it is and where it is, and how it stands on the right (under it when narrow). */
.escalation__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}

.escalation__title {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0 0.3em;
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
  text-wrap: balance;
}

.escalation__kind {
  font-family: var(--font-ui);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--color-ink-muted);
}

.escalation__team {
  font-family: var(--font-title);
  font-size: var(--text-lg);
  font-weight: 800;
  line-height: var(--leading-tight);
  color: var(--color-ink);
}

.escalation__standing {
  display: grid;
  justify-items: end;
  gap: var(--space-1);
  min-width: 0;
}

.escalation__status,
.escalation__sla-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-1) var(--space-2);
}

.escalation__sla-note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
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

/* «A cargo»: who holds it, the first thing read after the title. A sunken band of label/value pairs, as the ticket's fields. */
.escalation__owner {
  display: grid;
  gap: var(--space-2);
}

.owner {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 7rem), 1fr));
  gap: var(--space-3) var(--space-4);
  margin: 0;
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.owner__field {
  display: grid;
  align-content: start;
  gap: var(--space-1);
  min-width: 0;
}

.owner__value {
  margin: 0;
  font-weight: 600;
  overflow-wrap: anywhere;
  font-variant-numeric: tabular-nums;
}

.owner__taker {
  color: var(--color-ink);
}

/* Nobody took it yet: an attention state in words and a dashed edge, never color alone. */
.owner__untaken {
  display: inline-block;
  padding: 0 var(--space-2);
  background: var(--color-warning-bg);
  border: 1px dashed var(--color-warning-line);
  border-radius: var(--radius-sm);
}

.escalation__footnote {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* The question waiting for the help desk: the call to action of the card while it waits. */
.escalation__question {
  display: grid;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-md);
}

.escalation__question-title {
  margin: 0;
  color: var(--color-ink);
}

.escalation__question-meta {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink);
}

.escalation__question-text {
  font-size: var(--text-md);
  max-inline-size: 70ch;
}

.escalation__question-action {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

/* The toolbar by weight: the main action and the workflow first, staffing and notes apart at the end. Buttons keep their own width and wrap. */
.escalation__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-4);
}

.escalation__action-set {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.escalation__action-set + .escalation__action-set--quiet {
  padding-inline-start: var(--space-3);
  border-inline-start: 1px solid var(--color-line);
}

.escalation__limit {
  flex: 1 1 100%;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.escalation__facts {
  display: grid;
  gap: var(--space-3);
  margin: 0;
}

.escalation__fact {
  display: grid;
  gap: var(--space-1);
}

.escalation__text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  max-inline-size: 70ch;
}

.escalation__tickets {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  min-width: 0;
}

.escalation__activity {
  padding-top: var(--space-4);
  border-top: 1px solid var(--color-line);
}

/* Narrow (the ticket's side panel, a phone): the staffing and notes set starts its own line rather than hanging at the end of a wrapped row. */
@container escalation (max-width: 30rem) {
  .escalation__action-set +.escalation__action-set--quiet {
    padding-inline-start: 0;
    border-inline-start: 0;
  }

  .escalation__standing {
    justify-items: start;
  }

  .escalation__status,
  .escalation__sla-note {
    justify-content: flex-start;
  }
}

/* Wide (the escalation page): the head, who holds it and the actions across; then what it is about and its activity beside its tickets. */
@container escalation (min-width: 52rem) {
  .escalation__layout {
    grid-template-columns: minmax(0, 1fr) minmax(16rem, 22rem);
    grid-template-rows: auto;
    column-gap: var(--space-6);
  }

  .escalation__head,
  .escalation__owner,
  .escalation__question,
  .escalation__actions {
    grid-column: 1 / -1;
  }

  .escalation__team {
    font-size: var(--text-xl);
  }

  .owner {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  .escalation__facts {
    grid-column: 1;
  }

  .escalation__tickets {
    grid-column: 2;
    grid-row: span 2;
    align-self: start;
    padding-inline-start: var(--space-5);
    border-inline-start: 1px solid var(--color-line);
  }

  .escalation__activity {
    grid-column: 1;
  }
}
</style>
