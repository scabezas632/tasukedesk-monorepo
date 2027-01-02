<script setup lang="ts">
import type { FrozenContactPage } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import UiButton from '../ui/UiButton.vue';

/** ADR-0191 §5: who has their data frozen, and since when. Only the privacy officer reads it. */
type FrozenContact = FrozenContactPage['items'][number];
defineProps<{ contacts: readonly FrozenContact[] }>();
const emit = defineEmits<{ unfreeze: [contact: FrozenContact] }>();
const { t, locale } = useI18n();
</script>

<template>
  <table class="cfg-table">
    <thead>
      <tr>
        <th scope="col">
          {{ t('privacy.columns.person') }}
        </th>
        <th scope="col">
          {{ t('privacy.frozen.company') }}
        </th>
        <th scope="col">
          {{ t('privacy.frozen.since') }}
        </th>
        <th
          scope="col"
          class="cfg-table__narrow"
        >
          {{ t('privacy.erasure.columns.actions') }}
        </th>
      </tr>
    </thead>
    <tbody>
      <tr
        v-for="contact in contacts"
        :key="contact.contactId"
        data-part="frozen-row"
      >
        <td class="person">
          <p class="cfg-strong">
            {{ contact.displayName }}
          </p>
          <p class="cfg-muted">
            {{ contact.email }}
          </p>
        </td>
        <td :data-label="t('privacy.frozen.company')">
          {{ contact.companyName ?? t('privacy.frozen.noCompany') }}
        </td>
        <td :data-label="t('privacy.frozen.since')">
          {{ formatDate(contact.frozenAt, locale) }}
        </td>
        <td>
          <UiButton
            variant="quiet"
            data-part="unfreeze"
            :aria-label="t('privacy.frozen.unfreezeOf', { name: contact.displayName })"
            @click="emit('unfreeze', contact)"
          >
            {{ t('privacy.frozen.unfreeze') }}
          </UiButton>
        </td>
      </tr>
    </tbody>
  </table>
</template>

<style scoped>
p {
  margin: 0;
}

.person {
  overflow-wrap: anywhere;
}
</style>
