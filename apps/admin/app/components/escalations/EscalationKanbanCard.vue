<script setup lang="ts">
import type { AgentMe, EscalationSummary } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { useEscalationItem } from '../../composables/useEscalationItem';
import type { Lookup } from '../../utils/directory';
import type { EscalationMoves } from '../../utils/escalation-moves';
import type { QueueTicket } from '../../utils/escalations';
import QueueCard from '../queue/QueueCard.vue';
import SlaBadge from '../sla/SlaBadge.vue';
import EscalationAbout from './EscalationAbout.vue';
import EscalationHolder from './EscalationHolder.vue';
import EscalationMenu from './EscalationMenu.vue';
import EscalationMore from './EscalationMore.vue';

/**
 * One escalation on the board (ADR-0129 §7, ADR-0161 §6): what its row says without the state, which the column already says, on the card of a queue (`QueueCard`). The tape leads (the priority of its first ticket and
 * the time the escalation has waited at its level) with the number and «+N» for the other tickets; then the subject, the team with its level, and the topic with the first tag, after the product where the board
 * mixes several; the foot has the SLA of its level, who holds it or «Tomar», and the menu. Never the e-mail or the phone of the customer (golden rule 7).
 * `moving` marks a card whose move waits for the API. Attributes such as `draggable` and drag listeners fall through to the root.
 */
const props = withDefaults(
  defineProps<{
    item: EscalationSummary;
    tickets: Readonly<Record<string, QueueTicket | null>>;
    lookup: Lookup;
    now: number;
    to: RouteLocationRaw;
    moves: EscalationMoves;
    me?: AgentMe | undefined;
    product?: string | undefined;
    moving?: boolean;
  }>(),
  { me: undefined, product: undefined, moving: false },
);
const { t } = useI18n();

const { first, number, others, team } = useEscalationItem(() => props);
</script>

<template>
  <QueueCard
    :data-escalation-id="item.id"
    :data-state="item.state"
    :number="number"
    :to="to"
    :now="now"
    :priority="first?.priority"
    :waiting-since="item.legStartedAt"
    :subject="first?.subject"
    :excerpt="first?.excerpt"
    :moving="moving"
  >
    <template #after-number>
      <EscalationMore :others="others" />
    </template>
    <p
      class="card__line"
      :title="team"
    >
      <span data-part="team">{{ team }}</span> · <span data-part="level">{{ t('escalations.row.level', { level: item.level }) }}</span>
    </p>
    <div
      v-if="product !== undefined || first?.topicId || first?.tagIds?.length"
      class="card__line card__about"
    >
      <EscalationAbout
        :ticket="first"
        :lookup="lookup"
        :product="product"
      />
    </div>
    <template #foot>
      <SlaBadge
        v-if="item.sla"
        class="card__sla"
        :sla="item.sla"
        :now="now"
        brief
      />
      <EscalationHolder
        class="card__assignee"
        :item="item"
        :number="number"
        :lookup="lookup"
        :me="me"
        :moves="moves"
      />
    </template>
    <template #actions>
      <EscalationMenu
        :item="item"
        :number="number"
        :to="to"
        :moves="moves"
      />
    </template>
  </QueueCard>
</template>

<style scoped>
.card__about {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

/* Nobody has it: the word in an empty pill, as tall as the marks. */
.card__assignee :deep(.assignee__take) {
  min-block-size: 1.75rem;
  margin: 0;
  padding: 0 0.625rem;
  border: 1px dashed var(--color-line-strong);
  border-radius: 999px;
}

.card__assignee :deep(.assignee__take .assignee__ring) {
  display: none;
}

.card__assignee :deep(.assignee__take .assignee__name) {
  position: static;
  width: auto;
  height: auto;
  clip-path: none;
}

.card__assignee :deep(.holder__nobody) {
  font-size: var(--text-xs);
}
</style>
