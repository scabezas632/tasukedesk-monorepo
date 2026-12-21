<script setup lang="ts">
import { computed } from 'vue';
import type { AgentMe, EscalationSummary } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { useEscalationItem } from '../../composables/useEscalationItem';
import type { Lookup } from '../../utils/directory';
import type { EscalationMoves } from '../../utils/escalation-moves';
import type { QueueTicket } from '../../utils/escalations';
import { formatDateTime } from '../../utils/format';
import { waitSince } from '../../utils/triage';
import QueueRow from '../queue/QueueRow.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import EscalationAbout from './EscalationAbout.vue';
import EscalationHolder from './EscalationHolder.vue';
import EscalationMenu from './EscalationMenu.vue';
import EscalationMore from './EscalationMore.vue';
import EscalationStateChip from './EscalationStateChip.vue';

/**
 * One escalation in a table, on the shell of a queue row (`QueueRow`), each fact in its own column (ADR-0161 §2): the tape of its first ticket (with how long it has waited at its level on a phone, where the row is
 * a block); that ticket, its subject over its number, «+N» for the others, the topic and the tags; the SLA of its level with the clock it is about; its state with how long ago it opened or closed; its team with
 * the level; who holds it, or «Tomar» (`EscalationHolder`); and the menu. The start of the message shows only in the place of a subject that is not there. Nothing of the customer (golden rule 7). A ticket the BFF
 * does not name is listed by words, without a tape. What gives way with less room is the table's to say (`EscalationTable`).
 */
const props = defineProps<{
  item: EscalationSummary;
  tickets: Readonly<Record<string, QueueTicket | null>>;
  lookup: Lookup;
  now: number;
  to: RouteLocationRaw;
  moves: EscalationMoves;
  /** The viewer, where they may take an escalation: a team's queue. */
  me?: AgentMe | undefined;
  /** The product, where the list mixes several. */
  product?: string | undefined;
}>();
const { t, locale } = useI18n();

const { first, number, others, team } = useEscalationItem(() => props);
/** When it closed or, while it is open, when it opened. */
const since = computed(() => props.item.closedAt ?? props.item.openedAt);
const age = computed(() => {
  const wait = waitSince(since.value, props.now);
  const ago = wait.unit === 'minute' && wait.count === 0 ? t('inbox.row.ago.now') : t(`inbox.row.ago.${wait.unit}`, { n: wait.count });
  return t(props.item.closedAt == null ? 'escalations.row.opened' : 'escalations.row.closed', { ago });
});
</script>

<template>
  <QueueRow
    :data-escalation-id="item.id"
    :data-state="item.state"
    :number="number"
    :to="to"
    :now="now"
    :selected="false"
    :priority="first?.priority"
    :waiting-since="item.legStartedAt"
    :subject="first?.subject"
    :excerpt="first?.excerpt"
  >
    <template #after-number>
      <EscalationMore :others="others" />
    </template>
    <template
      v-if="product !== undefined || first?.topicId || first?.tagIds?.length"
      #about
    >
      <EscalationAbout
        :ticket="first"
        :lookup="lookup"
        :product="product"
      />
    </template>
    <td class="row__clock" role="cell">
      <SlaBadge
        :sla="item.sla"
        :now="now"
        brief
        with-clock
      />
    </td>
    <td class="row__state" role="cell">
      <EscalationStateChip :state="item.state" />
      <time
        class="row__quiet row__under"
        data-part="age"
        :datetime="since"
        :title="formatDateTime(since, locale)"
      >{{ age }}</time>
    </td>
    <td class="row__team" role="cell">
      <span
        class="row__name"
        data-part="team"
        :title="team"
      >{{ team }}</span>
      <span
        class="row__quiet row__under"
        data-part="level"
      >{{ t('escalations.row.level', { level: item.level }) }}</span>
    </td>
    <td class="row__assignee" role="cell">
      <EscalationHolder
        :item="item"
        :number="number"
        :lookup="lookup"
        :me="me"
        :moves="moves"
      />
    </td>
    <td class="row__menu" role="cell">
      <EscalationMenu
        :item="item"
        :number="number"
        :to="to"
        :moves="moves"
      />
    </td>
  </QueueRow>
</template>

<style scoped>
.row__state {
  white-space: nowrap;
}

.row__name,
.row__quiet {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row__quiet {
  font-size: var(--text-xs);
  line-height: 1.25rem;
  color: var(--color-ink-muted);
}

/* The menu stays above the link that covers the row, so a press on it does not open the escalation. */
.row > td.row__menu {
  position: relative;
  z-index: 1;
}
</style>
