<script setup lang="ts">
import { computed } from 'vue';
import type { EscalationSummary } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import { holderText } from '../../utils/escalations';
import type { QueueTicket } from '../../utils/escalations';
import { formatDate, formatDateTime, formatShortDate } from '../../utils/format';
import { waitSince } from '../../utils/triage';
import SlaBadge from '../sla/SlaBadge.vue';
import QueueRow from '../queue/QueueRow.vue';
import EscalationStateChip from './EscalationStateChip.vue';
import EscalationTicketMarks from './EscalationTicketMarks.vue';

/**
 * One escalation, one line of the planner on the shell of a queue row (`QueueRow`): the tape (the priority of its first ticket and the time the escalation has waited at its level, since `legStartedAt`) and the
 * summary (the number of the first ticket, the link that opens the row, «+N» for the other tickets, the subject and the start of the message, and under them the topic and the tags of that ticket, ADR-0155). In a team's queue (ADR-0055 §1, `variant: 'queue'`) come its state
 * with the SLA badge of its level clocks (ADR-0058 §6) beside it, its level, who took it and when it opened. In «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5, `variant: 'mine'`) come the target team,
 * the state with the same badge, and how long it has been open or, once closed, when it closed. Nothing but the number comes before the subject, so the subjects of a list line up. Nothing of the customer (golden rule 7). A ticket the BFF does not name is listed by words, without a tape.
 */
const props = withDefaults(
  defineProps<{ item: EscalationSummary; tickets: Readonly<Record<string, QueueTicket | null>>; lookup: Lookup; now: number; to: RouteLocationRaw; variant?: 'queue' | 'mine' }>(),
  { variant: 'queue' },
);
const { t, locale } = useI18n();

const first = computed(() => (props.item.ticketIds[0] === undefined ? null : (props.tickets[props.item.ticketIds[0]] ?? null)));
const others = computed(() => Math.max(props.item.ticketIds.length - 1, 0));
const teamText = computed(() => cellText(props.item.teamId, props.lookup.teamName(props.item.teamId)));
/** When it closed, or how long it has been open. */
const ageText = computed(() => {
  const closedAt = props.item.closedAt;
  if (closedAt !== null && closedAt !== undefined) return t('escalations.mine.closedOn', { date: formatDate(closedAt, locale.value) });
  const wait = waitSince(props.item.openedAt, props.now);
  return t(`escalations.mine.age.${wait.unit}`, { n: wait.count });
});
/** ADR-0130 §6: a PENDING one with a holder is assigned, not taken. */
const takerText = computed(() => holderText(props.item, props.lookup, t));
</script>

<template>
  <QueueRow
    :data-escalation-id="item.id"
    :data-state="item.state"
    :number="first?.number ?? t('escalations.queue.unknownTicket')"
    :to="to"
    :now="now"
    :selected="false"
    :priority="first?.priority"
    :waiting-since="item.legStartedAt"
    :subject="first?.subject"
    :excerpt="first?.excerpt"
  >
    <template
      v-if="others > 0"
      #after-number
    >
      <span
        class="row__more"
        data-part="more"
      ><span aria-hidden="true">+{{ others }}</span><span class="sr-only">{{ t('escalations.queue.table.more', { n: others }, others) }}</span></span>
    </template>
    <template #summary-end>
      <EscalationTicketMarks
        class="row__marks"
        :ticket="first"
        :lookup="lookup"
      />
    </template>
    <template v-if="variant === 'queue'">
      <td class="row__state" role="cell">
        <span class="row__standing">
          <EscalationStateChip :state="item.state" />
          <SlaBadge
            v-if="item.sla"
            :sla="item.sla"
            :now="now"
          />
        </span>
      </td>
      <td class="row__level" role="cell">
        <span
          data-part="level"
          :data-label="t('escalations.queue.table.level')"
        >{{ item.level }}</span>
      </td>
      <td class="row__taker" role="cell">
        <span
          data-part="taker"
          :title="takerText"
        >{{ takerText }}</span>
      </td>
      <td class="row__opened" role="cell">
        <time
          data-part="opened"
          :datetime="item.openedAt"
          :title="formatDateTime(item.openedAt, locale)"
        >{{ formatShortDate(item.openedAt, locale) }}</time>
      </td>
    </template>
    <template v-else>
      <td class="row__team" role="cell">
        <span
          data-part="team"
          :title="teamText"
        >{{ teamText }}</span>
      </td>
      <td class="row__state" role="cell">
        <span class="row__standing">
          <EscalationStateChip :state="item.state" />
          <SlaBadge
            v-if="item.sla"
            :sla="item.sla"
            :now="now"
          />
        </span>
      </td>
      <td class="row__age" role="cell">
        <span data-part="age">{{ ageText }}</span>
      </td>
    </template>
  </QueueRow>
</template>

<style scoped>
.row__marks {
  margin-block-start: var(--space-1);
}

.row__more {
  margin-inline-start: var(--space-1);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.row__state {
  white-space: nowrap;
}

/* The state and the badge beside it; on a narrow line the badge goes under the state. */
.row__standing {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  vertical-align: middle;
}

.row__level span,
.row__taker span,
.row__opened time,
.row__team span,
.row__age span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__level,
.row__taker,
.row__opened,
.row__team,
.row__age {
  color: var(--color-ink-muted);
}

/* A phone has no column head to say what the number is. */
@media (max-width: 47.99rem) {
  .row__level span::before {
    content: attr(data-label) ' ';
  }
}
</style>
