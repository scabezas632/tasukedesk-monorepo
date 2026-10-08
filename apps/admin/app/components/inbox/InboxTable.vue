<script setup lang="ts">
import type { TicketListItem } from '@tasuke/sdk';
import type { LocationQueryRaw } from 'vue-router';
import type { Lookup } from '../../utils/directory';
import type { View } from '../../utils/navigation';
import type { Sort } from '../../utils/ticket-query';
import UiSortHeader from '../ui/UiSortHeader.vue';
import TicketRow from './TicketRow.vue';

/** The inbox as a table: one row per ticket, the band first. Explicit roles keep the table a table when the phone layout restyles its cells. */
defineProps<{ items: readonly TicketListItem[]; lookup: Lookup; now: number; selectedId: string | undefined; view: View; sort: Sort; query: LocationQueryRaw }>();
defineEmits<{ 'toggle-priority-sort': [] }>();
const { t } = useI18n();
</script>

<template>
  <table
    class="inbox"
    role="table"
    :aria-label="t('inbox.table.label')"
  >
    <thead
      class="inbox__head"
      role="rowgroup"
    >
      <tr role="row">
        <UiSortHeader
          class="col-band"
          :label="t('inbox.table.priority')"
          :direction="sort === 'priority' ? 'descending' : 'none'"
          @sort="$emit('toggle-priority-sort')"
        />
        <th
          class="col-ticket"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.ticket') }}
        </th>
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.summary') }}
        </th>
        <th
          class="col-people"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.people') }}
        </th>
        <th
          class="col-assignee"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.assignee') }}
        </th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      <TicketRow
        v-for="item in items"
        :key="item.id"
        :item="item"
        :lookup="lookup"
        :now="now"
        :selected="item.id === selectedId"
        :to="{ path: `/${view}/${item.id}`, query }"
      />
    </tbody>
  </table>
</template>

<style scoped>
.inbox {
  width: 100%;
  table-layout: fixed; /* the subject is the column that gives way, with an ellipsis */
  border-collapse: collapse;
  background: var(--color-surface);
}

.inbox__head .col-band {
  width: var(--band-width);
  padding-inline: 0;
  text-align: center;
}

.col-ticket {
  width: 8rem;
}

.col-people {
  width: 11rem;
}

.col-assignee {
  width: 7.5rem;
}

.inbox__head th {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 700;
  text-align: start;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border-bottom: 1px solid var(--color-line);
}

/* Phone: each ticket is a block, the band at its leading edge. The head is for assistive technology only. */
@media (max-width: 47.99rem) {
  .inbox,
  .inbox tbody {
    display: block;
  }

  .inbox__head {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .inbox :deep(.row) {
    display: grid;
    grid-template-columns: var(--band-width) minmax(0, 1fr);
    grid-template-areas:
      'band ticket'
      'band summary'
      'band people'
      'band assignee';
  }

  .inbox :deep(.row > td) {
    display: block;
  }

  .inbox :deep(.row__band) {
    grid-area: band;
  }

  .inbox :deep(.row__ticket) {
    grid-area: ticket;
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    align-items: baseline;
  }

  .inbox :deep(.row__summary) {
    grid-area: summary;
  }

  .inbox :deep(.row__people) {
    grid-area: people;
  }

  .inbox :deep(.row__assignee) {
    grid-area: assignee;
    padding-top: 0;
  }

  .inbox :deep(.row > td) {
    padding-block: var(--space-1);
  }

  .inbox :deep(.row > td:first-of-type + td) {
    padding-top: var(--space-3);
  }

  .inbox :deep(.row__category)::before {
    content: '· ';
  }
}
</style>
