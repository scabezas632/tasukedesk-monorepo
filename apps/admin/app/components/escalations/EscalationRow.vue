<script setup lang="ts">
import { computed } from 'vue';
import type { EscalationSummary } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { cellText } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { QueueTicket } from '../../utils/escalations';
import { formatDateTime, formatShortDate } from '../../utils/format';
import QueueRow from '../queue/QueueRow.vue';
import EscalationStateChip from './EscalationStateChip.vue';

/**
 * One escalation in a team's queue (ADR-0055 §1), one line of the planner on the shell of a queue row (`QueueRow`): the tape (the priority of its first ticket and the time the escalation has waited at its
 * level, since `legStartedAt`), the summary (the number of the first ticket, the link that opens the escalation, «+N» for the other tickets, the SLA badge of its level clocks, ADR-0058 §6, the subject and the
 * start of the message), its state, its level, who took it and when it opened. Nothing of the customer (golden rule 7). A ticket the BFF does not name is listed by words, without a tape.
 */
const props = defineProps<{ item: EscalationSummary; tickets: Readonly<Record<string, QueueTicket | null>>; lookup: Lookup; now: number; to: RouteLocationRaw }>();
const { t, locale } = useI18n();

const first = computed(() => (props.item.ticketIds[0] === undefined ? null : (props.tickets[props.item.ticketIds[0]] ?? null)));
const others = computed(() => Math.max(props.item.ticketIds.length - 1, 0));
const takerText = computed(() => (props.item.takerId === null ? t('escalations.card.notTaken') : cellText(props.item.takerId, props.lookup.agentName(props.item.takerId))));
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
    :sla="item.sla"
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
    <td class="row__state" role="cell">
      <EscalationStateChip :state="item.state" />
    </td>
    <td class="row__level" role="cell">
      <span data-part="level">{{ t('escalations.card.level', { level: item.level }) }}</span>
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
  </QueueRow>
</template>

<style scoped>
.row__more {
  margin-inline-start: var(--space-1);
  font-weight: 700;
  color: var(--color-ink-muted);
}

.row__state {
  white-space: nowrap;
}

.row__level span,
.row__taker span,
.row__opened time {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__level,
.row__taker,
.row__opened {
  color: var(--color-ink-muted);
}
</style>
