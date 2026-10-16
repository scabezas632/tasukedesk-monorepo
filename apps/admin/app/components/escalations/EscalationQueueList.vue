<script setup lang="ts">
import type { EscalationSummary } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { formatDateTime } from '../../utils/format';
import type { QueueTicket } from '../../utils/escalations';
import SlaBadge from '../sla/SlaBadge.vue';
import UiButton from '../ui/UiButton.vue';

/**
 * The queue of a team (ADR-0055 §1), one line per escalation: the ticket it is about, which opens the escalation, its state, how it stands against its level target (ADR-0058 §6),
 * its level and who took it. The order is the API's (newest first). Presentational: the page fetches, filters and pages, and gives the time.
 */
defineProps<{ items: readonly EscalationSummary[]; tickets: Readonly<Record<string, QueueTicket | null>>; lookup: Lookup; now: number; hasMore: boolean; loadingMore: boolean }>();
defineEmits<{ 'load-more': [] }>();
const { t, locale } = useI18n();
</script>

<template>
  <div class="queue-list">
    <ul
      class="queue-list__items"
      data-part="escalation-queue"
    >
      <li
        v-for="item in items"
        :key="item.id"
        class="queue-list__row"
        :data-escalation-id="item.id"
        :data-state="item.state"
      >
        <div class="queue-list__summary">
          <NuxtLink
            class="queue-list__number"
            data-part="number"
            :to="`/escalations/${item.id}`"
          >
            {{ item.ticketIds.map((id) => tickets[id]?.number ?? t('escalations.queue.unknownTicket')).join(', ') }}
          </NuxtLink>
          <span
            v-for="id in item.ticketIds.filter((ticketId) => tickets[ticketId]?.subject)"
            :key="id"
            class="queue-list__subject"
          >{{ tickets[id]?.subject }}</span>
        </div>
        <div class="queue-list__meta">
          <span
            class="queue-list__state"
            data-part="escalation-state"
          >{{ t(`escalations.state.${item.state}`) }}</span>
          <SlaBadge
            v-if="item.sla"
            :sla="item.sla"
            :now="now"
          />
          <span>{{ t('escalations.card.level', { level: item.level }) }}</span>
          <span data-part="taker">{{ item.takerId === null ? t('escalations.card.notTaken') : t('escalations.card.takenBy', { agent: cellText(item.takerId, lookup.agentName(item.takerId)) }) }}</span>
          <span class="queue-list__muted">{{ t('escalations.queue.opened', { date: formatDateTime(item.openedAt, locale) }) }}</span>
        </div>
      </li>
    </ul>
    <UiButton
      v-if="hasMore"
      variant="secondary"
      data-part="load-more"
      :busy="loadingMore"
      @click="$emit('load-more')"
    >
      {{ t('escalations.queue.loadMore') }}
    </UiButton>
  </div>
</template>

<style scoped>
.queue-list {
  display: grid;
  justify-items: center;
  gap: var(--space-4);
  min-width: 0;
}

.queue-list__items {
  display: grid;
  justify-self: stretch;
  margin: 0;
  padding: 0;
  list-style: none;
  border-top: 1px solid var(--color-line);
}

.queue-list__row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-1) var(--space-4);
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-line);
}

.queue-list__summary {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.queue-list__number {
  font-weight: 600;
}

.queue-list__subject {
  overflow-wrap: anywhere;
}

.queue-list__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
}

.queue-list__state {
  padding: 0 var(--space-2);
  font-weight: 600;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.queue-list__row[data-state='RESOLVED'] .queue-list__state,
.queue-list__row[data-state='RETURNED'] .queue-list__state {
  border-style: dashed;
  color: var(--color-ink-muted);
}

.queue-list__muted {
  color: var(--color-ink-muted);
}
</style>
