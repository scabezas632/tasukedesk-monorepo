<script setup lang="ts">
import type { TicketListItem } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import { UNKNOWN } from '../../utils/directory';
import type { Lookup } from '../../utils/directory';
import type { Sort } from '../../utils/ticket-query';
import UiSortHeader from '../ui/UiSortHeader.vue';
import TicketRow from './TicketRow.vue';

/**
 * The inbox as a white table on the canvas: one dense line per ticket, the priority tape first. Explicit roles keep the table a table when the phone layout restyles its cells. Whoever shows it
 * says where a ticket opens (`ticketLink`). The pages of a company and of a contact show it too: tickets of every product of the viewer, each named from its product's directory (`lookups`, else `lookup`; `products` adds their column), in an order with no toggle
 * (no `sort`), and on the page of one customer without the client (`hideClient`). The columns give way by the width of the nearest `queue` container (`container: queue / inline-size`), which
 * the page sets.
 */
const props = withDefaults(
  defineProps<{
    items: readonly TicketListItem[];
    lookup: Lookup;
    lookups?: ReadonlyMap<string, Lookup>;
    now: number;
    selectedId: string | undefined;
    ticketLink: (item: TicketListItem) => RouteLocationRaw;
    sort?: Sort;
    label?: string;
    products?: ReadonlyArray<{ readonly id: string; readonly name: string }>;
    hideCompany?: boolean;
    hideClient?: boolean;
    statusFallback?: 'dash' | 'category';
  }>(),
  { lookups: undefined, sort: undefined, label: undefined, products: undefined, hideCompany: false, hideClient: false, statusFallback: 'dash' },
);
defineEmits<{ 'toggle-priority-sort': [] }>();
const { t } = useI18n();
/** The product of a row when the table names products: its name, or a dash for one the viewer cannot name. */
const productName = (id: string): string | undefined => (props.products === undefined ? undefined : (props.products.find((product) => product.id === id)?.name ?? UNKNOWN));
</script>

<template>
  <table
    class="inbox"
    role="table"
    :aria-label="label ?? t('inbox.table.label')"
  >
    <thead
      class="inbox__head"
      role="rowgroup"
    >
      <tr role="row">
        <UiSortHeader
          v-if="sort !== undefined"
          class="col-tape"
          :label="t('inbox.table.priority')"
          :direction="sort === 'priority' || sort === 'triage' ? 'descending' : 'none'"
          @sort="$emit('toggle-priority-sort')"
        />
        <th
          v-else
          class="col-tape"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.priority') }}
        </th>
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.summary') }}
        </th>
        <th
          v-if="!hideClient"
          class="col-client"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.client') }}
        </th>
        <th
          class="col-seal"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.status') }}
        </th>
        <th
          v-if="products !== undefined"
          class="col-product"
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.product') }}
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
        :lookup="lookups?.get(item.productId) ?? lookup"
        :now="now"
        :selected="item.id === selectedId"
        :hide-company="hideCompany"
        :hide-client="hideClient"
        :product-name="productName(item.productId)"
        :status-fallback="statusFallback"
        :to="ticketLink(item)"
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
  border-block: 1px solid var(--color-line); /* the list is its own block on the canvas: a line above its head and under its last row */
}

.inbox__head .col-tape {
  width: var(--band-width);
  padding-inline: var(--space-2) 0;
  text-align: start;
}

.col-client {
  width: 15rem; /* "Constructora Andes · Jane Customer" on one line when the list is wide */
}

.col-seal {
  width: 12rem; /* the seal and its word, or the stamp and "hasta 8 nov" */
}

.col-product {
  width: 9rem;
}

.col-assignee {
  width: 7rem;
}

.inbox__head th {
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  font-weight: 700;
  text-align: start;
  color: var(--color-ink-muted);
  background: var(--color-surface-sunken);
  border-bottom: 1px solid var(--color-line);
}

/* The list gives way to what is beside it (the detail takes a fixed share of the screen): the less room, the fewer parts, always in the same order. The contact (the quiet second line of the client cell) goes
   first, then the company (the client column), and the assignee last. (`.queue` of the page is the container.) */
@container queue (max-width: 62rem) {
  /* With the detail open the list is about 49 rem: the subject keeps 16 rem or more beside the number, the status takes what its longest word needs and the company is what gives way. */
  .col-client {
    width: 10rem;
  }

  .col-seal {
    width: 10.5rem;
  }

  .inbox :deep(.row__contact--muted) {
    display: none;
  }

  /* ADR-0058 §4: beside an open ticket the subject keeps its room; a clock on time waits for the wide list (or the header of the ticket), the ones that need action stay. */
  .inbox :deep(.row__sla[data-tone='onTime']) {
    display: none;
  }
}

/* The product gives way before the client: on the page of a company or a contact most rows share it. */
@container queue (max-width: 48rem) {
  .col-product,
  .inbox :deep(.row__product) {
    display: none;
  }
}

@container queue (max-width: 40rem) {
  .col-client,
  .inbox :deep(.row__client) {
    display: none;
  }
}

@container queue (max-width: 30rem) {
  .col-assignee,
  .inbox :deep(.row__assignee) {
    display: none;
  }
}

/* Phone: each ticket is a block of three lines (tape and seal; number and subject, two lines at most; the client and the assignee). The head is for assistive technology only. */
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
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas:
      'tape seal'
      'summary summary'
      'client assignee'
      'product product';
    align-items: center;
    height: auto;
    padding-block: var(--space-1);
  }

  .inbox :deep(.row > td) {
    display: block;
    min-width: 0;
    padding: var(--space-1) var(--space-3);
  }

  .inbox :deep(.row > td.row__tape) {
    grid-area: tape;
  }

  .inbox :deep(.row__tape .tape) {
    width: auto;
    min-width: var(--band-width);
  }

  .inbox :deep(.row > td.row__seal) {
    grid-area: seal;
    justify-self: end;
  }

  .inbox :deep(.row > td.row__summary) {
    grid-area: summary;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    white-space: normal;
    font-size: var(--text-base);
  }

  /* On a phone the summary has two lines: every SLA badge has room again. */
  .inbox :deep(.row__sla[data-tone='onTime']) {
    display: inline-flex;
  }

  /* The start of the message is for the ticket that has no subject. */
  .inbox :deep(.row__subject + .row__excerpt) {
    display: none;
  }

  /* The company and the contact share one line, as on a desktop; on a phone the contact stays (the container rules above would hide it). */
  .inbox :deep(.row > td.row__client) {
    display: block;
    grid-area: client;
    overflow: hidden;
  }

  .inbox :deep(.row__client .row__contact) {
    display: block;
  }

  /* The product, when the table names it, is a quiet last line. */
  .inbox :deep(.row > td.row__product) {
    display: block;
    grid-area: product;
    padding-block-start: 0;
    font-size: var(--text-xs);
  }

  .inbox :deep(.row > td.row__assignee) {
    display: block;
    grid-area: assignee;
    justify-self: end;
    max-width: 9rem;
    text-align: end;
  }
}
</style>
