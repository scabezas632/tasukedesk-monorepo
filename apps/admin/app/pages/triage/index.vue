<script setup lang="ts">
import { computed } from 'vue';
import type { TriageTicketList, TriageTicketListItem } from '@tasuke/sdk';
import TriageQueueList from '../../components/triage-queue/TriageQueueList.vue';
import UiState from '../../components/ui/UiState.vue';
import { problemCode } from '../../utils/problem';
import { createTicketListStore } from '../../utils/ticket-list-store';

/** The triage queue (ADR-0018): the tickets that arrived without a product, for the members of the organization's triage team. The API decides who may read it. */
const { t } = useI18n();
const api = useApi();
const now = useNow();
const summary = useTriageSummary();
useHead({ title: () => t('triageQueue.title') });

const store = createTicketListStore<TriageTicketListItem>((cursor, rows) =>
  api<TriageTicketList>('/api/triage/tickets', { query: { ...(rows === undefined ? {} : { limit: rows }), ...(cursor === undefined ? {} : { cursor }) } }),
);
void store.load();
usePolling(() => {
  void store.refresh();
  void summary.refresh();
}, 30_000);

const code = computed(() => (store.state.status === 'error' ? problemCode(store.state.error) : undefined));
const pending = computed(() => summary.data.value?.pending ?? null);
</script>

<template>
  <section class="triage-page">
    <header class="triage-page__head">
      <h1>{{ t('triageQueue.title') }}</h1>
      <p
        v-if="pending !== null"
        class="triage-page__count"
        data-part="triage-count"
      >
        {{ t('triageQueue.count', { count: pending }) }}
      </p>
    </header>
    <p class="triage-page__description">
      {{ t('triageQueue.description') }}
    </p>
    <UiState
      v-if="store.state.status === 'loading' || store.state.status === 'idle'"
      kind="loading"
      :title="t('common.loading')"
    />
    <UiState
      v-else-if="code === 'TRIAGE_NOT_ALLOWED'"
      kind="empty"
      :title="t('triageQueue.forbidden.title')"
      :description="t('triageQueue.forbidden.text')"
    />
    <UiState
      v-else-if="code !== undefined"
      kind="error"
      :code="code"
    />
    <UiState
      v-else-if="store.state.items.length === 0"
      kind="empty"
      :title="t('triageQueue.empty.title')"
      :description="t('triageQueue.empty.text')"
    />
    <TriageQueueList
      v-else
      :items="store.state.items"
      :now="now"
      :paging="store.state"
      @load-more="store.loadMore()"
    />
  </section>
</template>

<style scoped>
.triage-page {
  display: grid;
  gap: var(--space-4);
  padding: var(--space-5);
}

.triage-page__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  align-items: baseline;
}

.triage-page__head h1 {
  margin: 0;
  font-family: var(--font-title);
}

.triage-page__count,
.triage-page__description {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
