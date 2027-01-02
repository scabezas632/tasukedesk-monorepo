<script setup lang="ts">
import type { Contact } from '@tasuke/sdk';
import { contactName } from '../../utils/frozen-data';

/**
 * A page of the contacts directory (ADR-0057): who the contact is and their company, nothing else personal. The e-mail sits under the name when the API gave it; for an agent who may not
 * see it the API leaves it out of the answer, and the row then has nothing where it would be (no dash, no "hidden"), so nothing hints that there is one. On the page of a company the company is
 * the page itself: `hideCompany` leaves its column out, and `label` names the table.
 */
withDefaults(defineProps<{ contacts: readonly Contact[]; hideCompany?: boolean; label?: string }>(), { hideCompany: false, label: undefined });
const { t } = useI18n();
</script>

<template>
  <table
    class="cfg-table contacts"
    role="table"
    :aria-label="label ?? t('contacts.table')"
  >
    <thead role="rowgroup">
      <tr role="row">
        <th
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.columns.contact') }}
        </th>
        <th
          v-if="!hideCompany"
          scope="col"
          role="columnheader"
        >
          {{ t('contacts.columns.company') }}
        </th>
      </tr>
    </thead>
    <tbody role="rowgroup">
      <tr
        v-for="contact in contacts"
        :key="contact.id"
        role="row"
        :data-contact="contact.id"
      >
        <td
          role="cell"
          :data-label="t('contacts.columns.contact')"
        >
          <NuxtLink
            class="cfg-strong contacts__name"
            data-part="name"
            :to="`/contacts/${contact.id}`"
          >
            {{ contactName(contact.displayName, contact, t) }}
          </NuxtLink>
          <span
            v-if="contact.email !== undefined"
            class="contacts__email"
            data-part="email"
          >{{ contact.email }}</span>
        </td>
        <td
          v-if="!hideCompany"
          role="cell"
          :data-label="t('contacts.columns.company')"
        >
          <NuxtLink
            v-if="contact.companyId !== null && contact.companyName !== null"
            class="contacts__company"
            data-part="company"
            :to="`/companies/${contact.companyId}`"
          >
            {{ contact.companyName }}
          </NuxtLink>
          <span
            v-else
            class="cfg-muted"
            data-part="no-company"
          >{{ t('contacts.noCompany') }}</span>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
.contacts__name {
  display: block;
  overflow-wrap: anywhere;
}

.contacts__email {
  display: block;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;
}

.contacts__company {
  color: var(--color-action-text);
  overflow-wrap: anywhere;
}
</style>
