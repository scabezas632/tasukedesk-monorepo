<script setup lang="ts">
import type { TicketListItem } from '@tasuke/sdk';
import { formatDateTime } from '../../utils/format';

/**
 * The ticket history of a contact or of a company, shared by both pages: the tickets the agent may read (ADR-0057 §4), across the products they work in: the number (to the ticket), the subject, the category of its status (statuses are named per
 * product, the category means the same everywhere), the product and the last activity. On a contact's page nothing of the customer (the page is about them); on a company's page,
 * `showCustomer` adds who each ticket is from, by name only.
 */
const props = withDefaults(
  defineProps<{ items: readonly TicketListItem[]; products: ReadonlyArray<{ readonly id: string; readonly name: string }>; timeZone?: string; showCustomer?: boolean; label?: string }>(),
  { timeZone: undefined, showCustomer: false, label: undefined },
);
const { t, locale } = useI18n();
const productName = (id: string): string => props.products.find((product) => product.id === id)?.name ?? t('common.none');
</script>

<template>
  <table
    class="cfg-table history"
    role="table"
    :aria-label="label ?? t('contacts.history.table')"
  >
    <thead role="rowgroup">
      <tr role="row">
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.ticket') }}
        </th>
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.subject') }}
        </th>
        <th
          v-if="showCustomer"
          scope="col"
          role="columnheader"
        >
          {{ t('inbox.table.client') }}
        </th>
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.status') }}
        </th>
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.product') }}
        </th>
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.history.columns.updated') }}
        </th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      <tr
        v-for="ticket in items"
        :key="ticket.id"
        role="row"
      >
        <td
          role="cell"
          :data-label="t('contacts.history.columns.ticket')"
        >
          <NuxtLink
            class="cfg-strong history__number"
            data-part="ticket"
            :to="`/inbox/${ticket.id}`"
          >
            {{ ticket.number }}
          </NuxtLink>
        </td>
        <td
          role="cell"
          class="history__subject"
          :data-label="t('contacts.history.columns.subject')"
        >
          {{ ticket.subject ?? ticket.excerpt }}
        </td>
        <td
          v-if="showCustomer"
          role="cell"
          data-part="customer"
          :data-label="t('inbox.table.client')"
        >
          {{ ticket.contact.displayName }}
        </td>
        <td
          role="cell"
          :data-label="t('contacts.history.columns.status')"
        >
          {{ t(`tickets.category.${ticket.statusCategory}`) }}
        </td>
        <td
          role="cell"
          data-part="product"
          :data-label="t('contacts.history.columns.product')"
        >
          {{ productName(ticket.productId) }}
        </td>
        <td
          role="cell"
          :data-label="t('contacts.history.columns.updated')"
        >
          {{ formatDateTime(ticket.lastMessageAt, locale, timeZone) }}
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.history__number {
  white-space: nowrap;
}

.history__subject {
  overflow-wrap: anywhere;
}
</style>
