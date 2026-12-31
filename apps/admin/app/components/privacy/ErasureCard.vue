<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ErasurePreview } from '@tasuke/sdk';
import { formatDate } from '../../utils/format';
import { countsWords } from '../../utils/privacy-requests';
import type { SubmitPrivacy } from '../../utils/privacy-requests';
import { ticketPath } from '../../utils/ticket-links';
import ConfigCard from '../config/ConfigCard.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiState from '../ui/UiState.vue';

/** ADR-0191 §4: what an erasure would take, ticket by ticket, and the open ones that stop it. `locked`: it is confirmed, and what was chosen is only read. */
type ErasedTicket = ErasurePreview['tickets'][number];
const props = defineProps<{ preview: ErasurePreview | null | undefined; code?: string | undefined; locked: boolean; readsTickets: boolean; act: SubmitPrivacy }>();
const emit = defineEmits<{ keep: [ticket: ErasedTicket]; retry: [] }>();
const { t, locale } = useI18n();

const FIRST = 10;
const all = ref(false);
const nobody = computed(() => props.preview != null && props.preview.contacts.length + props.preview.copyAddresses.length === 0);
const open = computed(() => props.preview?.tickets.filter((ticket) => ticket.open) ?? []);
const tickets = computed(() => (all.value ? (props.preview?.tickets ?? []) : (props.preview?.tickets.slice(0, FIRST) ?? [])));
const listed = (names: readonly string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names);
const inCopy = computed(() => props.preview?.inCopy.map(({ number }) => number) ?? []);
const COLUMNS = ['ticket', 'openedAt', 'state', 'actions'] as const;
const columns = computed(() => COLUMNS.filter((column) => column !== 'actions' || !props.locked));
/** What is on its way, so that it is not asked for twice. */
const including = ref<string>();
async function include(ticketId: string): Promise<void> {
  if (including.value !== undefined) return;
  including.value = ticketId;
  await props.act({ kind: 'include', ticketId });
  including.value = undefined;
}
</script>

<template>
  <ConfigCard
    :title="t('privacy.erasure.title')"
    :purpose="t('privacy.erasure.purpose')"
    data-part="erasure"
  >
    <UiState
      v-if="!preview && code"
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
      v-else-if="!preview"
      kind="loading"
      compact
      :title="t('config.loading')"
    />
    <p
      v-else-if="nobody"
      class="cfg-muted"
    >
      {{ t('privacy.erasure.nobody') }}
    </p>
    <template v-else>
      <UiNotice
        v-if="open.length > 0"
        tone="warning"
        :title="t('privacy.erasure.blockedTitle', { count: open.length }, open.length)"
        data-part="erasure-blocked"
      >
        {{ t('privacy.erasure.blocked') }} {{ listed(open.map(({ number }) => number)) }}.
      </UiNotice>
      <div class="words">
        <p
          class="cfg-strong"
          role="status"
          data-part="erasure-counts"
        >
          {{ countsWords(preview.counts, t) }}
        </p>
        <p v-if="preview.contacts.length > 0">
          {{ t('privacy.erasure.contacts') }}
        </p>
        <p v-if="inCopy.length > 0">
          {{ t('privacy.erasure.inCopy', { count: inCopy.length, list: listed(inCopy) }, inCopy.length) }}
        </p>
      </div>
      <table
        v-if="tickets.length > 0"
        class="cfg-table"
      >
        <thead>
          <tr>
            <th
              v-for="column in columns"
              :key="column"
              scope="col"
              :class="{ 'cfg-table__narrow': column === 'openedAt' || column === 'actions' }"
            >
              {{ t(`privacy.erasure.columns.${column}`) }}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="ticket in tickets"
            :key="ticket.id"
            data-part="erasure-ticket"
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
            <td :data-label="t('privacy.erasure.columns.state')">
              <p :class="{ 'cfg-strong': ticket.kept }">
                {{ ticket.kept ? t('privacy.erasure.kept', { reason: t(`privacy.keepReasons.${ticket.kept}`) }) : t('privacy.erasure.erased') }}
              </p>
              <p
                v-if="ticket.open"
                class="ticket__open"
              >
                {{ t('privacy.erasure.open') }}
              </p>
            </td>
            <td v-if="!locked">
              <UiButton
                v-if="ticket.kept"
                variant="quiet"
                data-part="include-ticket"
                :busy="including === ticket.id"
                :aria-label="t('privacy.erasure.includeOf', { number: ticket.number })"
                @click="include(ticket.id)"
              >
                {{ t('privacy.erasure.include') }}
              </UiButton>
              <UiButton
                v-else
                variant="quiet"
                data-part="keep-ticket"
                :aria-label="t('privacy.erasure.keepOf', { number: ticket.number })"
                @click="emit('keep', ticket)"
              >
                {{ t('privacy.erasure.keep') }}
              </UiButton>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="preview.tickets.length > tickets.length">
        <UiButton
          variant="quiet"
          data-part="all-tickets"
          @click="all = true"
        >
          {{ t('privacy.erasure.showAll', { count: preview.tickets.length }) }}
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

.ticket__open {
  font-weight: 600;
  color: var(--color-error-line);
}

/* A table inside a card is part of it: one raised surface, not two. */
.cfg-table {
  box-shadow: none;
}
</style>
