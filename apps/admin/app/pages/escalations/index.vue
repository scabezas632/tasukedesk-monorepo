<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import type { EscalationQueue, EscalationSummary } from '@tasuke/sdk';
import EscalationBoardView from '../../components/escalations/EscalationBoard.vue';
import EscalationTable from '../../components/escalations/EscalationTable.vue';
import LayoutToggle from '../../components/inbox/LayoutToggle.vue';
import QueueFrame from '../../components/queue/QueueFrame.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiSelect from '../../components/ui/UiSelect.vue';
import UiState from '../../components/ui/UiState.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import { createEscalationBoard, queueStateOf } from '../../utils/escalation-board';
import type { EscalationBoard } from '../../utils/escalation-board';
import { escalationLayoutOf, escalationLayoutToRoute, readEscalationLayout, storeEscalationLayout } from '../../utils/escalation-layout';
import { createEscalationMoves } from '../../utils/escalation-moves';
import type { EscalationMoves } from '../../utils/escalation-moves';
import { ESCALATION_STATES, queueTeams } from '../../utils/escalations';
import type { QueueTicket } from '../../utils/escalations';
import type { Layout } from '../../utils/inbox-layout';
import { problemCode } from '../../utils/problem';
import { createTicketListStore } from '../../utils/ticket-list-store';

/**
 * The escalations of the agent's teams (ADR-0129, which modifies ADR-0055 §1): by default every state of every queue the agent can read in the product («Todos los equipos», «Todos»), or one team, its open
 * escalations or those of one state, as a table (a page at a time) or as a kanban board by state (ADR-0129 §1, §3, §4), and only those the agent holds with «Asignada a: Mí» (ADR-0134 §1). The team, the state,
 * whom it is assigned to and the layout are in the address, without their defaults, so the queue can be
 * shared and comes back as it was; anything else in it falls back to them. The API decides who reads which queue and orders it (the open ones, the nearest due level clock first, then the closed ones, the most recently
 * closed first). A card of the board moves with the same use cases as the detail (§5). It is a work view (`QueueFrame`): the title and the filters in one row, the table on the width of the work area.
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const { agent, productId } = useWorkspace();
const { directory, lookup, ready } = useDirectory();
/** The time every SLA badge of the queue reads, so they all age together (ADR-0058 §6). */
const now = useNow();
useHead({ title: () => t('escalations.queue.title') });

const teams = computed(() => (agent.value === undefined ? [] : queueTeams(agent.value, productId.value, directory.value.teams)));
const queryText = (value: unknown): string => (typeof value === 'string' ? value : '');
/** The team asked for, or none: «Todos los equipos», every queue the agent can read, the default. */
const teamId = computed(() => {
  const asked = queryText(route.query.teamId);
  return teams.value.some((team) => team.id === asked) ? asked : '';
});
const state = computed(() => queueStateOf(route.query.state));
/** ADR-0134 §1: «Asignada a»: `me` («Mí»), only the escalations the agent holds; `''` («Cualquiera»), the default. */
const assignee = computed<'' | 'me'>(() => (route.query.assignee === 'me' ? 'me' : ''));

/** ADR-0129 §1: the address wins, then the layout the agent switched to here, then their last choice in this browser (shared with «Mis derivaciones»), then the table. */
const storedLayout = ref<Layout | undefined>(readEscalationLayout());
const layout = computed<Layout>(() => escalationLayoutOf(route.query, storedLayout.value));

/** What the list and the counts are asked: the team, or the product when it is every team (the API asks one of the two). */
const scope = computed<Record<string, string>>(() => {
  const asked: Record<string, string> = {};
  if (teamId.value !== '') asked.teamId = teamId.value;
  else if (productId.value !== undefined) asked.productId = productId.value;
  return asked;
});

/** The tickets of the rows, named by the BFF, page after page. */
const tickets = reactive<Record<string, QueueTicket | null>>({});
type Store = ReturnType<typeof createTicketListStore<EscalationSummary>>;
type Page = EscalationQueue & { tickets?: Record<string, QueueTicket | null> };
const store = shallowRef<Store>();
const board = shallowRef<EscalationBoard<EscalationSummary>>();
const moves = shallowRef<EscalationMoves>();
async function readPage(query: Record<string, string>): Promise<Page> {
  const page = await api<Page>('/api/escalations', { query });
  Object.assign(tickets, page.tickets ?? {});
  return page;
}
watch(
  () => JSON.stringify([teamId.value, state.value, assignee.value, layout.value, productId.value, teams.value.length === 0]),
  () => {
    store.value = undefined;
    board.value = undefined;
    moves.value = undefined;
    if (teams.value.length === 0 || Object.keys(scope.value).length === 0) return;
    const asked = assignee.value === '' ? scope.value : { ...scope.value, assignee: assignee.value };
    const chosen = state.value;
    if (layout.value === 'kanban') {
      const created = createEscalationBoard<EscalationSummary>({
        filter: () => chosen,
        fetchPage: (column, cursor) => readPage({ ...asked, state: column, ...(cursor === undefined ? {} : { cursor }) }),
        fetchCounts: async (states) => (await api<{ counts: Array<{ state: string; count: number; capped: boolean }> }>('/api/escalations/state-counts', { query: { ...asked, states: states.join(',') } })).counts,
      });
      board.value = created;
      moves.value = createEscalationMoves({ api: (url, options) => api(url, options as never), numberOf: (item) => tickets[item.ticketIds[0] ?? '']?.number ?? '', refresh: (states) => created.refreshColumns(states) });
      void created.start();
      return;
    }
    store.value = createTicketListStore<EscalationSummary>((cursor) => readPage({ ...asked, ...(chosen === '' ? {} : { state: chosen }), ...(cursor === undefined ? {} : { cursor }) }));
    void store.value.load();
  },
  { immediate: true },
);
usePolling(() => {
  void store.value?.refresh();
  void board.value?.refresh();
}, 30_000);

const teamOptions = computed(() => teams.value.map((team) => ({ value: team.id, label: team.name })));
const stateOptions = computed(() => [{ value: 'open', label: t('escalations.queue.open') }, ...ESCALATION_STATES.map((value) => ({ value, label: t(`escalations.state.${value}`) }))]);
const assigneeOptions = computed(() => [{ value: 'me', label: t('escalations.queue.assigneeMe') }]);
/** The address of a set of filters: only what is not a default, and the layout next to them when it is the board. */
const queryOf = (next: { teamId: string; state: string; assignee: string }, shown: Layout = layout.value): Record<string, string> => ({
  ...(next.teamId === '' ? {} : { teamId: next.teamId }),
  ...(next.state === '' ? {} : { state: next.state }),
  ...(next.assignee === '' ? {} : { assignee: next.assignee }),
  ...escalationLayoutToRoute(shown),
});
const choose = (next: { teamId?: string; state?: string; assignee?: string }): Promise<unknown> =>
  router.replace({ path: route.path, query: queryOf({ teamId: next.teamId ?? teamId.value, state: next.state ?? state.value, assignee: next.assignee ?? assignee.value }) });
/** Shows the other layout, writes it in the address next to the filters and keeps it as the agent's choice in this browser. */
function setLayout(next: Layout): Promise<unknown> {
  storedLayout.value = next;
  storeEscalationLayout(next);
  return router.replace({ path: route.path, query: queryOf({ teamId: teamId.value, state: state.value, assignee: assignee.value }, next) });
}
const code = computed(() => (store.value?.state.status === 'error' ? problemCode(store.value.state.error) : undefined));
</script>

<template>
  <QueueFrame :title="t('escalations.queue.title')">
    <template
      v-if="ready && agent !== undefined && teams.length > 0"
      #filters
    >
      <UiSelect
        id="queue-team"
        :label="t('escalations.queue.team')"
        :model-value="teamId"
        :options="teamOptions"
        :placeholder="t('escalations.queue.allTeams')"
        compact
        @update:model-value="choose({ teamId: $event })"
      />
      <UiSelect
        id="queue-state"
        :label="t('escalations.queue.state')"
        :model-value="state"
        :options="stateOptions"
        :placeholder="t('escalations.queue.all')"
        compact
        @update:model-value="choose({ state: $event })"
      />
      <UiSelect
        id="queue-assignee"
        :label="t('escalations.queue.assignee')"
        :model-value="assignee"
        :options="assigneeOptions"
        :placeholder="t('escalations.queue.anyAssignee')"
        compact
        @update:model-value="choose({ assignee: $event })"
      />
      <LayoutToggle
        :layout="layout"
        :label="t('escalations.layout.label')"
        @update:layout="setLayout"
      />
    </template>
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
    <EscalationBoardView
      v-else-if="board && moves"
      :board="board"
      :moves="moves"
      :tickets="tickets"
      :lookup="lookup"
      :now="now"
      variant="queue"
    />
    <UiState
      v-else-if="!store || store.state.status === 'idle' || store.state.status === 'loading'"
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
      <UiNotice
        v-if="store.state.refreshFailed"
        tone="warning"
      >
        {{ t('inbox.stale') }}
      </UiNotice>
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
  </QueueFrame>
</template>

<style scoped>
.escalation-queue__more {
  justify-self: center;
}
</style>
