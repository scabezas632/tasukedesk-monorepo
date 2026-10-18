<script setup lang="ts">
import type { EscalationSummary } from '@tasuke/sdk';
import type { Lookup } from '../../utils/directory';
import type { QueueTicket } from '../../utils/escalations';
import QueueTable from '../queue/QueueTable.vue';
import EscalationRow from './EscalationRow.vue';

/**
 * A team's queue of escalations (ADR-0055 §1) as the inbox shows tickets (`QueueTable`): one dense line per escalation, the priority tape first, then the ticket, the state, the level, who took it and when it
 * opened; a row opens the escalation. The order is the API's (the nearest due level clock first). Presentational: the page fetches, filters and pages, and gives the time. The columns give way by the width of
 * the nearest `queue` container, which the page sets: when it opened goes first, then the level, then who took it; the ticket and the state never go.
 */
withDefaults(defineProps<{ items: readonly EscalationSummary[]; tickets: Readonly<Record<string, QueueTicket | null>>; lookup: Lookup; now: number; label?: string }>(), { label: undefined });
const { t } = useI18n();
</script>

<template>
  <QueueTable
    class="escalation-table"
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
    <EscalationRow
      v-for="item in items"
      :key="item.id"
      :item="item"
      :tickets="tickets"
      :lookup="lookup"
      :now="now"
      :to="`/escalations/${item.id}`"
    />
  </QueueTable>
</template>

<style scoped>
.col-state {
  width: 12rem; /* «Esperando información» in its box */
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

/* The less room, the fewer parts, always in the same order (`.queue` of the page is the container). */
@container queue (max-width: 48rem) {
  .col-opened,
  .escalation-table :deep(.row__opened) {
    display: none;
  }
}

@container queue (max-width: 40rem) {
  .col-level,
  .escalation-table :deep(.row__level) {
    display: none;
  }
}

@container queue (max-width: 30rem) {
  .col-taker,
  .escalation-table :deep(.row__taker) {
    display: none;
  }
}

/* Phone: each escalation is a block of lines (tape and state; number and subject, two lines at most; who took it and the level; when it opened), on the phone layout of `QueueTable`. */
@media (max-width: 47.99rem) {
  .escalation-table :deep(.row) {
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
