<script setup lang="ts">
import { computed, reactive, shallowRef, watch } from 'vue';
import type { EscalationQueue, EscalationSummary } from '@tasuke/sdk';
import HelpDeskEscalationList from '../components/escalations/HelpDeskEscalationList.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiSelect from '../components/ui/UiSelect.vue';
import UiState from '../components/ui/UiState.vue';
import { helpDeskTeams } from '../utils/escalations';
import type { QueueTicket } from '../utils/escalations';
import { problemCode } from '../utils/problem';
import { createTicketListStore } from '../utils/ticket-list-store';

/**
 * «Mis derivaciones» (ADR-0056 §5): the open escalations of the tickets the agent works as help desk, those assigned to them by default or every ticket of their help desk teams, in
 * the API's order (waiting for the help desk first, then the oldest). The filter is in the address, so the view comes back as it was. The API decides what it lists.
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const now = useNow();
const { agent, productId } = useWorkspace();
const { directory, lookup, ready } = useDirectory();
useHead({ title: () => t('escalations.mine.title') });

const isHelpDesk = computed(() => agent.value !== undefined && helpDeskTeams(agent.value, productId.value, directory.value.teams).length > 0);
const scope = computed(() => (route.query.scope === 'team' ? 'team' : 'assigned'));

const tickets = reactive<Record<string, QueueTicket | null>>({});
type Store = ReturnType<typeof createTicketListStore<EscalationSummary>>;
const store = shallowRef<Store>();
watch(
  () => JSON.stringify([isHelpDesk.value, scope.value]),
  () => {
    if (!isHelpDesk.value) {
      store.value = undefined;
      return;
    }
    const chosen = scope.value;
    store.value = createTicketListStore<EscalationSummary>(async (cursor) => {
      const page = await api<EscalationQueue & { tickets?: Record<string, QueueTicket | null> }>('/api/me/escalations', {
        query: { ...(chosen === 'team' ? { scope: chosen } : {}), ...(cursor === undefined ? {} : { cursor }) },
      });
      Object.assign(tickets, page.tickets ?? {});
      return page;
    });
    void store.value.load();
  },
  { immediate: true },
);
usePolling(() => void store.value?.refresh(), 30_000);

const scopeOptions = computed(() => (['assigned', 'team'] as const).map((value) => ({ value, label: t(`escalations.mine.scopes.${value}`) })));
const choose = (next: string): Promise<unknown> => router.replace({ path: route.path, query: next === 'team' ? { scope: 'team' } : {} });
const code = computed(() => (store.value?.state.status === 'error' ? problemCode(store.value.state.error) : undefined));
</script>

<template>
  <section class="my-escalations">
    <header class="my-escalations__head">
      <h1>{{ t('escalations.mine.title') }}</h1>
      <p class="my-escalations__description">
        {{ t('escalations.mine.description') }}
      </p>
    </header>
    <UiState
      v-if="!ready || agent === undefined"
      kind="loading"
      :title="t('common.loading')"
    />
    <UiState
      v-else-if="!isHelpDesk"
      kind="empty"
      pose="at-work"
      :title="t('escalations.mine.noHelpDesk.title')"
      :description="t('escalations.mine.noHelpDesk.text')"
    />
    <template v-else>
      <div
        class="my-escalations__filters"
        data-part="my-escalations-filters"
      >
        <UiSelect
          id="my-escalations-scope"
          :label="t('escalations.mine.scope')"
          :model-value="scope"
          :options="scopeOptions"
          compact
          @update:model-value="choose($event)"
        />
      </div>
      <UiState
        v-if="!store || store.state.status === 'idle' || store.state.status === 'loading'"
        kind="loading"
        :title="t('escalations.mine.loading')"
      />
      <UiState
        v-else-if="code !== undefined"
        kind="error"
        :code="code"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            @click="store.load()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <UiState
        v-else-if="store.state.items.length === 0"
        kind="empty"
        pose="inbox-zero"
        :title="t('escalations.mine.empty.title')"
        :description="t('escalations.mine.empty.text')"
      />
      <template v-else>
        <p
          v-if="store.state.refreshFailed"
          class="my-escalations__stale"
          role="status"
        >
          {{ t('inbox.stale') }}
        </p>
        <HelpDeskEscalationList
          :items="store.state.items"
          :tickets="tickets"
          :lookup="lookup"
          :now="now"
          :has-more="store.state.hasMore"
          :loading-more="store.state.loadingMore"
          @load-more="store.loadMore()"
        />
        <UiState
          v-if="store.state.loadMoreError"
          kind="error"
          :code="problemCode(store.state.loadMoreError)"
        />
      </template>
    </template>
  </section>
</template>

<style scoped>
.my-escalations {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  min-width: 0;
  padding-block: var(--space-3);
}

.my-escalations__head,
.my-escalations__filters,
.my-escalations__stale {
  margin-inline: var(--space-4);
}

.my-escalations__description {
  color: var(--color-ink-muted);
}

.my-escalations__stale {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--hatch), var(--blocked-bg);
  border: 1px dashed var(--color-line-strong);
  border-radius: var(--radius-md);
}

.my-escalations :deep(.state) {
  margin: var(--space-4);
}
</style>
