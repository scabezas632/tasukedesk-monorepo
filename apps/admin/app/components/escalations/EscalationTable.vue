<script setup lang="ts">
import type { EscalationSummary } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import type { QueueTicket } from '../../utils/escalations';
import QueueTable from '../queue/QueueTable.vue';
import EscalationRow from './EscalationRow.vue';

/**
 * Escalations as the inbox shows tickets (`QueueTable`): one dense line per escalation, the priority tape first, then the ticket. A team's queue (ADR-0055 §1, `variant: 'queue'`) goes on with the state, the
 * level, who took it and when it opened, and a row opens the escalation; the order is the API's (the nearest due level clock first). «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5, `variant: 'mine'`) goes on
 * with the target team, the state with its SLA badge and the age (in the `closed` view, when each one closed), and a row opens its ticket with the escalations in view; it spans products, so each row is named
 * from its product's directory (`lookups`, else `lookup`). Presentational: the page fetches, filters and pages, and gives the time. The columns give way by the width of the nearest `queue` container, which the
 * page sets: in the queue when it opened goes first, then the level, then who took it; in «Mis derivaciones» the team, then the age. The ticket and the state never go.
 */
const props = withDefaults(
  defineProps<{
    items: readonly EscalationSummary[];
    tickets: Readonly<Record<string, QueueTicket | null>>;
    lookup: Lookup;
    lookups?: ReadonlyMap<string, Lookup>;
    now: number;
    label?: string;
    variant?: 'queue' | 'mine';
    closed?: boolean;
  }>(),
  { lookups: undefined, label: undefined, variant: 'queue', closed: false },
);
const { t } = useI18n();
/** Where a row goes: the escalation in a team's queue, its (first) ticket at its escalations in «Mis derivaciones». */
const linkOf = (item: EscalationSummary): string => (props.variant === 'queue' ? `/escalations/${item.id}` : `/inbox/${item.ticketIds[0] ?? ''}#escalations`);
</script>

<template>
  <QueueTable
    class="escalation-table"
    :class="`escalation-table--${variant}`"
    :label="label ?? t('escalations.queue.table.label')"
  >
    <template #head>
      <th
        class="col-tape"
        scope="col"
        role="columnheader"
      >
        {{ t('escalations.queue.table.priority') }}
      </th>
      <th
        scope="col"
        role="columnheader"
      >
        {{ t('escalations.queue.table.summary') }}
      </th>
      <template v-if="variant === 'queue'">
        <th
          class="col-state"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.state') }}
        </th>
        <th
          class="col-level"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.level') }}
        </th>
        <th
          class="col-taker"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.taker') }}
        </th>
        <th
          class="col-opened"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.queue.table.opened') }}
        </th>
      </template>
      <template v-else>
        <th
          class="col-team"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.mine.columns.team') }}
        </th>
        <th
          class="col-standing"
          scope="col"
          role="columnheader"
        >
          {{ t('escalations.mine.columns.state') }}
        </th>
        <th
          class="col-age"
          scope="col"
          role="columnheader"
        >
          {{ t(closed ? 'escalations.mine.columns.closed' : 'escalations.mine.columns.age') }}
        </th>
      </template>
    </template>
    <EscalationRow
      v-for="item in items"
      :key="item.id"
      :item="item"
      :tickets="tickets"
      :lookup="lookups?.get(item.productId) ?? lookup"
      :now="now"
      :variant="variant"
      :to="linkOf(item)"
    />
  </QueueTable>
</template>

<style scoped>
.col-state {
  width: 12.5rem; /* «Esperando información» in its box at 14px (167px) plus the cell padding (24px) fits 12rem by one pixel only */
}

.col-level {
  width: 5.5rem;
}

.col-taker {
  width: 9rem;
}

.col-opened {
  width: 6rem;
}

.col-team {
  width: 10rem;
}

.col-standing {
  width: 24rem; /* «Esperando información» (167px at 14px) and «En riesgo · vence en 40 min» (181px at 13px) on one line, with the gap and the cell padding: 380px */
}

.col-age {
  width: 11rem; /* «Cerrada el 30 sept 2026» (148px at 14px; «Closed on Sep 30, 2026» is 144px) and the cell padding */
}

/* The less room, the fewer parts, always in the same order (`.queue` of the page is the container). */
@container queue (max-width: 48rem) {
  .col-opened,
  .escalation-table :deep(.row__opened) {
    display: none;
  }
}

@container queue (max-width: 40rem) {
  .col-level,
  .escalation-table :deep(.row__level),
  .col-age,
  .escalation-table :deep(.row__age) {
    display: none;
  }
}

@container queue (max-width: 30rem) {
  .col-taker,
  .escalation-table :deep(.row__taker) {
    display: none;
  }
}

/* «Mis derivaciones» has a wide state column (the state and its badge): the team goes first, then the age. */
@container queue (max-width: 63rem) {
  .col-team,
  .escalation-table :deep(.row__team) {
    display: none;
  }
}

/* The wide state and age columns of «Mis derivaciones» take 7 rem more than the queue's: the age goes earlier, so the summary keeps the room it had beside them. */
@container queue (max-width: 47rem) {
  .escalation-table--mine .col-age,
  .escalation-table--mine :deep(.row__age) {
    display: none;
  }
}

/* Phone: each escalation is a block of lines, on the phone layout of `QueueTable`: tape and state; number and subject, two lines at most; then, in the queue, who took it and the level, and when it opened;
   in «Mis derivaciones», the team and the age. */
@media (max-width: 47.99rem) {
  .escalation-table--mine :deep(.row) {
    grid-template-areas:
      'tape state'
      'summary summary'
      'team age';
  }

  .escalation-table :deep(.row > td.row__team) {
    grid-area: team;
  }

  .escalation-table :deep(.row > td.row__age) {
    grid-area: age;
    justify-self: end;
    text-align: end;
  }

  .escalation-table--queue :deep(.row) {
    grid-template-areas:
      'tape state'
      'summary summary'
      'taker level'
      'opened opened';
  }

  .escalation-table :deep(.row > td.row__state) {
    grid-area: state;
    justify-self: end;
  }

  .escalation-table :deep(.row > td.row__taker) {
    grid-area: taker;
  }

  .escalation-table :deep(.row > td.row__level) {
    grid-area: level;
    justify-self: end;
    text-align: end;
  }

  .escalation-table :deep(.row > td.row__opened) {
    grid-area: opened;
    padding-block-start: 0;
    font-size: var(--text-xs);
  }
}
</style>
