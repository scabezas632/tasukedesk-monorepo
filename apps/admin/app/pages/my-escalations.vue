<script setup lang="ts">
import { computed, reactive, shallowRef, watch } from 'vue';
import type { EscalationQueue, EscalationSummary } from '@tasuke/sdk';
import ConfigPage from '../components/config/ConfigPage.vue';
import EscalationTable from '../components/escalations/EscalationTable.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiSelect from '../components/ui/UiSelect.vue';
import UiState from '../components/ui/UiState.vue';
import { useProductDirectories } from '../composables/useProductDirectories';
import { helpDeskTeams } from '../utils/escalations';
import type { QueueTicket } from '../utils/escalations';
import { problemCode } from '../utils/problem';
import { createTicketListStore } from '../utils/ticket-list-store';

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5): the escalations of the tickets the agent works as help desk, in three views: every ticket of their help desk teams (the default),
 * those assigned to them, or those they opened, open or closed. The API orders them (open ones waiting for the help desk first, then by urgency; closed ones the most recently
 * closed first). The view and the state are in the address without their defaults, so the view comes back as it was; anything else in it falls back to the defaults. The escalations span the products of
 * the agent, so each row names its team from its own product's directory (`useProductDirectories`). It sits in the frame of the configuration screens (`ConfigPage`: the context line, the title,
 * the same width); its content is the `queue` container its table's columns give way to.
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const now = useNow();
const { agent, productId } = useWorkspace();
/** The escalations span every product of the agent: the context line above the title says so, where a configuration screen names its product. */
const contextName = computed(() => t('escalations.mine.context'));
const { directory, lookup, ready } = useDirectory();
useHead({ title: () => t('escalations.mine.title') });

const isHelpDesk = computed(() => agent.value !== undefined && helpDeskTeams(agent.value, productId.value, directory.value.teams).length > 0);
const VIEWS = ['all', 'assigned', 'opened'] as const;
const STATES = ['open', 'closed'] as const;
type View = (typeof VIEWS)[number];
type State = (typeof STATES)[number];
const scope = computed<View>(() => VIEWS.find((view) => view === route.query.scope) ?? 'all');
const state = computed<State>(() => (scope.value === 'opened' && route.query.state === 'closed' ? 'closed' : 'open'));
/** What the address and the API are asked: only what is not a default. */
const queryOf = (view: View, chosen: State): Record<string, string> => ({ ...(view === 'all' ? {} : { scope: view }), ...(view === 'opened' && chosen === 'closed' ? { state: chosen } : {}) });

const tickets = reactive<Record<string, QueueTicket | null>>({});
type Store = ReturnType<typeof createTicketListStore<EscalationSummary>>;
const store = shallowRef<Store>();
watch(
  () => JSON.stringify([isHelpDesk.value, scope.value, state.value]),
  () => {
    if (!isHelpDesk.value) {
      store.value = undefined;
      return;
    }
    const asked = queryOf(scope.value, state.value);
    store.value = createTicketListStore<EscalationSummary>(async (cursor) => {
      const page = await api<EscalationQueue & { tickets?: Record<string, QueueTicket | null> }>('/api/me/escalations', {
        query: { ...asked, ...(cursor === undefined ? {} : { cursor }) },
      });
      Object.assign(tickets, page.tickets ?? {});
      return page;
    });
    void store.value.load();
  },
  { immediate: true },
);
usePolling(() => void store.value?.refresh(), 30_000);
const productIds = computed(() => (store.value?.state.items ?? []).map((item) => item.productId));
const { lookups } = useProductDirectories(productIds);

const scopeOptions = computed(() => VIEWS.map((value) => ({ value, label: t(`escalations.mine.scopes.${value}`) })));
const stateOptions = computed(() => STATES.map((value) => ({ value, label: t(`escalations.mine.states.${value}`) })));
const closed = computed(() => state.value === 'closed');
const go = (view: View, chosen: State): Promise<unknown> => router.replace({ path: route.path, query: queryOf(view, chosen) });
const chooseView = (next: string): Promise<unknown> => go(VIEWS.find((view) => view === next) ?? 'all', 'open');
const chooseState = (next: string): Promise<unknown> => go(scope.value, next === 'closed' ? 'closed' : 'open');
const code = computed(() => (store.value?.state.status === 'error' ? problemCode(store.value.state.error) : undefined));
</script>

<template>
  <ConfigPage
    :title="t('escalations.mine.title')"
    :description="t('escalations.mine.description')"
    :product-name="contextName"
    state="ready"
  >
    <div class="my-escalations">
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
            @update:model-value="chooseView($event)"
          />
          <UiSelect
            v-if="scope === 'opened'"
            id="my-escalations-state"
            :label="t('escalations.mine.state')"
            :model-value="state"
            :options="stateOptions"
            compact
            @update:model-value="chooseState($event)"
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
          :title="t(closed ? 'escalations.mine.emptyClosed.title' : 'escalations.mine.empty.title')"
          :description="t(closed ? 'escalations.mine.emptyClosed.text' : 'escalations.mine.empty.text')"
        />
        <template v-else>
          <p
            v-if="store.state.refreshFailed"
            class="my-escalations__stale"
            role="status"
          >
            {{ t('inbox.stale') }}
          </p>
          <EscalationTable
            data-part="my-escalations"
            variant="mine"
            :label="t('escalations.mine.title')"
            :items="store.state.items"
            :tickets="tickets"
            :lookup="lookup"
            :lookups="lookups"
            :now="now"
            :closed="closed"
          />
          <UiButton
            v-if="store.state.hasMore"
            class="my-escalations__more"
            variant="secondary"
            data-part="load-more"
            :busy="store.state.loadingMore"
            @click="store.loadMore()"
          >
            {{ t('escalations.queue.loadMore') }}
          </UiButton>
          <UiState
            v-if="store.state.loadMoreError"
            kind="error"
            :code="problemCode(store.state.loadMoreError)"
          />
        </template>
      </template>
    </div>
  </ConfigPage>
</template>

<style scoped>
.my-escalations {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  min-width: 0;
  container: queue / inline-size;
}

.my-escalations__more {
  justify-self: center;
}

.my-escalations__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: var(--space-3);
}

.my-escalations__stale {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-md);
}
</style>
