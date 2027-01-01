<script setup lang="ts">
import { computed, ref } from 'vue';
import type { DisclosurePreview } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { ticketPath } from '../../utils/ticket-links';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiState from '../ui/UiState.vue';

/** ADR-0191 §3: what the file tells the person by itself: their tickets, as they see them, and where they wrote. What it leaves out is of `InternalTextsCard`. */
const props = defineProps<{ disclosure: DisclosurePreview | null | undefined; code?: string | undefined; readsTickets: boolean }>();
const emit = defineEmits<{ retry: [] }>();
const { t, locale } = useI18n();

const FIRST = 10;
const all = ref(false);
const nobody = computed(() => props.disclosure != null && props.disclosure.contacts.length + props.disclosure.copyAddresses.length === 0);
const tickets = computed(() => (all.value ? (props.disclosure?.tickets ?? []) : (props.disclosure?.tickets.slice(0, FIRST) ?? [])));
const takenPart = computed(() => props.disclosure?.takenPart.map(({ number }) => number) ?? []);
const listed = (names: readonly string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names);
</script>

<template>
  <ConfigCard
    :title="t('privacy.disclosure.title')"
    :purpose="t('privacy.disclosure.purpose')"
    data-part="disclosure"
  >
    <UiState
      v-if="!disclosure && code"
      kind="error"
      compact
      :code="code"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="emit('retry')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <UiState
      v-else-if="!disclosure"
      kind="loading"
      compact
      :title="t('config.loading')"
    />
    <p
      v-else-if="nobody"
      class="cfg-muted"
    >
      {{ t('privacy.disclosure.nobody') }}
    </p>
    <template v-else>
      <div class="words">
        <p
          class="cfg-strong"
          role="status"
          data-part="disclosure-count"
        >
          {{ t('privacy.disclosure.tickets', { count: disclosure.tickets.length }, disclosure.tickets.length) }}
        </p>
        <p v-if="takenPart.length > 0">
          {{ t('privacy.disclosure.takenPart', { count: takenPart.length, list: listed(takenPart) }, takenPart.length) }}
        </p>
        <p v-if="disclosure.contacts.length > 0">
          {{ t('privacy.disclosure.also') }}
        </p>
      </div>
      <table
        v-if="tickets.length > 0"
        class="cfg-table"
      >
        <thead>
          <tr>
            <th scope="col">
              {{ t('privacy.erasure.columns.ticket') }}
            </th>
            <th
              scope="col"
              class="cfg-table__narrow"
            >
              {{ t('privacy.erasure.columns.openedAt') }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="ticket in tickets"
            :key="ticket.id"
            data-part="disclosed-ticket"
          >
            <td class="ticket">
              <NuxtLink
                v-if="readsTickets"
                class="ticket__number"
                :to="ticketPath(ticket.id)"
              >
                {{ ticket.number }}
              </NuxtLink>
              <span
                v-else
                class="ticket__number"
              >{{ ticket.number }}</span>
              <p :class="{ 'cfg-muted': ticket.subject === null }">
                {{ ticket.subject ?? t('privacy.erasure.noSubject') }}
              </p>
            </td>
            <td :data-label="t('privacy.erasure.columns.openedAt')">
              {{ formatDate(ticket.openedAt, locale) }}
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="disclosure.tickets.length > tickets.length">
        <UiButton
          variant="quiet"
          data-part="all-tickets"
          @click="all = true"
        >
          {{ t('privacy.erasure.showAll', { count: disclosure.tickets.length }) }}
        </UiButton>
      </div>
    </template>
  </ConfigCard>
</template>

<style scoped>
.words {
  display: grid;
  gap: var(--space-1);
}

p {
  margin: 0;
}

.ticket {
  overflow-wrap: anywhere;
}

.ticket__number {
  font-family: var(--font-title);
  font-weight: 700;
}

a.ticket__number {
  color: var(--color-action-text);
}

/* A table inside a card is part of it: one raised surface, not two. */
.cfg-table {
  box-shadow: none;
}
</style>
