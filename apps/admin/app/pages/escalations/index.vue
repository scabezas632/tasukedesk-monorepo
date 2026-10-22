<script setup lang="ts">
import { computed, reactive, shallowRef, watch } from 'vue';
import type { EscalationQueue, EscalationSummary } from '@tasuke/sdk';
import ConfigPage from '../../components/config/ConfigPage.vue';
import EscalationTable from '../../components/escalations/EscalationTable.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiState from '../../components/ui/UiState.vue';
import { ESCALATION_STATES, queueTeams } from '../../utils/escalations';
import type { QueueTicket } from '../../utils/escalations';
import { problemCode } from '../../utils/problem';
import { createTicketListStore } from '../../utils/ticket-list-store';

/**
 * The escalations of the agent's teams (ADR-0055 §1): one team at a time (the API reads one queue per request), its open escalations by default or those of one state, a page at a time.
 * The team and the state are in the address, so the queue can be shared and comes back as it was. The API decides who reads which queue and orders it (the nearest due level clock first). It sits in the
 * frame of the configuration screens (`ConfigPage`: the context line, the title, the same width); its content is the `queue` container its table's columns give way to.
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const { agent, productId, productList } = useWorkspace();
/** The queue is of the teams of the product in use: its name says where the screen is, above the title, as on the configuration screens. */
const contextName = computed(() => productList.value.find((product) => product.id === productId.value)?.name ?? '');
const { directory, lookup, ready } = useDirectory();
/** The time every SLA badge of the queue reads, so they all age together (ADR-0058 §6). */
const now = useNow();
useHead({ title: () => t('escalations.queue.title') });

const teams = computed(() => (agent.value === undefined ? [] : queueTeams(agent.value, productId.value, directory.value.teams)));
const queryText = (value: unknown): string => (typeof value === 'string' ? value : '');
const teamId = computed(() => {
  const asked = queryText(route.query.teamId);
  return teams.value.some((team) => team.id === asked) ? asked : (teams.value[0]?.id ?? '');
});
const state = computed(() => {
  const asked = queryText(route.query.state);
  return (ESCALATION_STATES as readonly string[]).includes(asked) ? asked : '';
});

/** The tickets of the rows, named by the BFF, page after page. */
const tickets = reactive<Record<string, QueueTicket | null>>({});
type Store = ReturnType<typeof createTicketListStore<EscalationSummary>>;
const store = shallowRef<Store>();
watch(
  () => JSON.stringify([teamId.value, state.value]),
  () => {
    const team = teamId.value;
    const chosen = state.value;
    if (team === '') {
      store.value = undefined;
      return;
    }
    store.value = createTicketListStore<EscalationSummary>(async (cursor) => {
      const page = await api<EscalationQueue & { tickets?: Record<string, QueueTicket | null> }>('/api/escalations', {
        query: { teamId: team, ...(chosen === '' ? {} : { state: chosen }), ...(cursor === undefined ? {} : { cursor }) },
      });
      Object.assign(tickets, page.tickets ?? {});
      return page;
    });
    void store.value.load();
  },
  { immediate: true },
);
usePolling(() => void store.value?.refresh(), 30_000);

const teamOptions = computed(() => teams.value.map((team) => ({ value: team.id, label: team.name })));
const stateOptions = computed(() => ESCALATION_STATES.map((value) => ({ value, label: t(`escalations.state.${value}`) })));
const choose = (next: { teamId?: string; state?: string }): Promise<unknown> => {
  const query = { teamId: next.teamId ?? teamId.value, state: next.state ?? state.value };
  return router.replace({ path: route.path, query: query.state === '' ? { teamId: query.teamId } : query });
};
const code = computed(() => (store.value?.state.status === 'error' ? problemCode(store.value.state.error) : undefined));
</script>

<template>
  <ConfigPage
    :title="t('escalations.queue.title')"
    :description="t('escalations.queue.description')"
    :product-name="contextName"
    state="ready"
  >
    <div class="escalation-queue">
      <UiState
        v-if="!ready || agent === undefined"
        kind="loading"
        :title="t('common.loading')"
      />
      <UiState
        v-else-if="teams.length === 0"
        kind="empty"
        pose="at-work"
        :title="t('escalations.queue.noTeams.title')"
        :description="t('escalations.queue.noTeams.text')"
      />
      <template v-else>
        <div
          class="escalation-queue__filters"
          data-part="queue-filters"
        >
          <UiSelect
            id="queue-team"
            :label="t('escalations.queue.team')"
            :model-value="teamId"
            :options="teamOptions"
            compact
            @update:model-value="choose({ teamId: $event })"
          />
          <UiSelect
            id="queue-state"
            :label="t('escalations.queue.state')"
            :model-value="state"
            :options="stateOptions"
            :placeholder="t('escalations.queue.open')"
            compact
            @update:model-value="choose({ state: $event })"
          />
        </div>
        <UiState
          v-if="!store || store.state.status === 'idle' || store.state.status === 'loading'"
          kind="loading"
          :title="t('escalations.queue.loading')"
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
          :title="t('escalations.queue.empty.title')"
          :description="t('escalations.queue.empty.text')"
        />
        <template v-else>
          <p
            v-if="store.state.refreshFailed"
            class="escalation-queue__stale"
            role="status"
          >
            {{ t('inbox.stale') }}
          </p>
          <EscalationTable
            data-part="escalation-queue"
            :items="store.state.items"
            :tickets="tickets"
            :lookup="lookup"
            :now="now"
          />
          <UiButton
            v-if="store.state.hasMore"
            class="escalation-queue__more"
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
.escalation-queue {
  display: grid;
  align-content: start;
  gap: var(--space-3);
  min-width: 0;
  container: queue / inline-size;
}

.escalation-queue__more {
  justify-self: center;
}

.escalation-queue__filters {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.escalation-queue__stale {
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-md);
}
</style>
