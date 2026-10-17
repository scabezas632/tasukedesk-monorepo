<script setup lang="ts">
import type { EscalationSummary } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import { cellText } from '../../utils/directory';
import { formatDate } from '../../utils/format';
import type { QueueTicket } from '../../utils/escalations';
import { waitSince } from '../../utils/triage';
import SlaBadge from '../sla/SlaBadge.vue';
import UiButton from '../ui/UiButton.vue';

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5), one row per escalation: the ticket (which opens the ticket with its escalations in view), its subject, the target team, the state
 * and how long it has been open, or, in the closed ones, when it closed; next to the state, how it stands against its level target (ADR-0058 §6). The order is the API's.
 * Presentational: the page fetches, filters and pages.
 */
withDefaults(
  defineProps<{ items: readonly EscalationSummary[]; tickets: Readonly<Record<string, QueueTicket | null>>; lookup: Lookup; now: number; hasMore: boolean; loadingMore: boolean; closed?: boolean }>(),
  { closed: false },
);
defineEmits<{ 'load-more': [] }>();
const { t, locale } = useI18n();
const lastColumn = (closed: boolean): string => t(closed ? 'escalations.mine.columns.closed' : 'escalations.mine.columns.age');
/** When it closed, or how long it has been open. */
const timeOf = (item: EscalationSummary, now: number): string =>
  item.closedAt === null || item.closedAt === undefined ? ageOf(item.openedAt, now) : t('escalations.mine.closedOn', { date: formatDate(item.closedAt, locale.value) });
const ageOf = (openedAt: string, now: number): string => {
  const wait = waitSince(openedAt, now);
  return t(`escalations.mine.age.${wait.unit}`, { n: wait.count });
};
</script>

<template>
  <div class="mine-list">
    <table
      class="mine-list__table"
      data-part="my-escalations"
    >
      <thead>
        <tr>
          <th scope="col">
            {{ t('escalations.mine.columns.ticket') }}
          </th>
          <th scope="col">
            {{ t('escalations.mine.columns.subject') }}
          </th>
          <th scope="col">
            {{ t('escalations.mine.columns.team') }}
          </th>
          <th scope="col">
            {{ t('escalations.mine.columns.state') }}
          </th>
          <th scope="col">
            {{ lastColumn(closed) }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="item in items"
          :key="item.id"
          :data-escalation-id="item.id"
          :data-state="item.state"
        >
          <td :data-label="t('escalations.mine.columns.ticket')">
            <NuxtLink
              class="mine-list__number"
              data-part="number"
              :to="`/inbox/${item.ticketIds[0] ?? ''}#escalations`"
            >
              {{ item.ticketIds.map((id) => tickets[id]?.number ?? t('escalations.queue.unknownTicket')).join(', ') }}
            </NuxtLink>
          </td>
          <td
            data-part="subject"
            :data-label="t('escalations.mine.columns.subject')"
          >
            {{ item.ticketIds.map((id) => tickets[id]?.subject).find((subject) => subject) ?? t('escalations.mine.noSubject') }}
          </td>
          <td
            data-part="team"
            :data-label="t('escalations.mine.columns.team')"
          >
            {{ cellText(item.teamId, lookup.teamName(item.teamId)) }}
          </td>
          <td :data-label="t('escalations.mine.columns.state')">
            <span class="mine-list__standing">
              <span
                class="mine-list__state"
                data-part="escalation-state"
              >{{ t(`escalations.state.${item.state}`) }}</span>
              <SlaBadge
                v-if="item.sla"
                :sla="item.sla"
                :now="now"
              />
            </span>
          </td>
          <td
            data-part="age"
            :data-label="lastColumn(closed)"
          >
            {{ timeOf(item, now) }}
          </td>
        </tr>
      </tbody>
    </table>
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
.mine-list {
  display: grid;
  justify-items: center;
  gap: var(--space-4);
  min-width: 0;
}

.mine-list__table {
  justify-self: stretch;
  width: 100%;
  border-collapse: collapse;
}

.mine-list__table th,
.mine-list__table td {
  padding: var(--space-2) var(--space-4);
  text-align: start;
  border-bottom: 1px solid var(--color-line);
  overflow-wrap: anywhere;
}

.mine-list__table th {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.mine-list__number {
  font-weight: 600;
}

.mine-list__standing {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
}

.mine-list__state {
  padding: 0 var(--space-2);
  font-weight: 600;
  white-space: nowrap;
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

tr[data-state='AWAITING_INFORMATION'] .mine-list__state {
  background: var(--blocked-bg);
}

@media (width < 40rem) {
  .mine-list__table thead {
    display: none;
  }

  .mine-list__table tr {
    display: grid;
    gap: var(--space-1);
    padding: var(--space-3) var(--space-4);
    border-bottom: 1px solid var(--color-line);
  }

  .mine-list__table td {
    padding: 0;
    border: 0;
  }
}
</style>
