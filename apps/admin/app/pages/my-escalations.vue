<script setup lang="ts">
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import type { EscalationQueue, EscalationSummary } from '@tasuke/sdk';
import EscalationBoardView from '../components/escalations/EscalationBoard.vue';
import EscalationTable from '../components/escalations/EscalationTable.vue';
import LayoutToggle from '../components/inbox/LayoutToggle.vue';
import QueueFrame from '../components/queue/QueueFrame.vue';
import UiButton from '../components/ui/UiButton.vue';
import UiSelect from '../components/ui/UiSelect.vue';
import UiState from '../components/ui/UiState.vue';
import UiNotice from '../components/ui/UiNotice.vue';
import { useProductDirectories } from '../composables/useProductDirectories';
import { createEscalationBoard } from '../utils/escalation-board';
import type { EscalationBoard } from '../utils/escalation-board';
import { escalationLayoutOf, escalationLayoutToRoute, readEscalationLayout, storeEscalationLayout } from '../utils/escalation-layout';
import { createEscalationMoves } from '../utils/escalation-moves';
import type { EscalationMoves } from '../utils/escalation-moves';
import { helpDeskTeams } from '../utils/escalations';
import type { QueueTicket } from '../utils/escalations';
import type { Layout } from '../utils/inbox-layout';
import { problemCode } from '../utils/problem';
import { createTicketListStore } from '../utils/ticket-list-store';

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062 §5, ADR-0129): the escalations of the tickets the agent works as help desk, in three views: every ticket of their help desk teams (the default), those assigned to them,
 * or those they opened, in every state by default, only the open ones or only the closed ones (the state filter is for the three views, ADR-0129 §2), as a table or as a kanban board by state (ADR-0129 §1, §3). The API
 * orders them (the open ones waiting for the help desk first, then by urgency, then the closed ones the most recently closed first). The view, the state and the layout are in the address without their defaults, so
 * the view comes back as it was; anything else in it falls back to the defaults. The escalations span the products of the agent, so each row names its team from its own product's directory
 * (`useProductDirectories`), and a card its product. It is a work view (`QueueFrame`): the title, a sentence that says they span every product and how the open ones are ordered, and the filters in one row, the
 * table or the board on the width of the work area.
 */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const now = useNow();
const { agent, productId, productList } = useWorkspace();
const { directory, lookup, ready } = useDirectory();
useHead({ title: () => t('escalations.mine.title') });

const isHelpDesk = computed(() => agent.value !== undefined && helpDeskTeams(agent.value, productId.value, directory.value.teams).length > 0);
const VIEWS = ['all', 'assigned', 'opened'] as const;
const STATES = ['open', 'closed'] as const;
type View = (typeof VIEWS)[number];
/** `''` is «Todos», the default: no state asked. */
type State = '' | (typeof STATES)[number];
const scope = computed<View>(() => VIEWS.find((view) => view === route.query.scope) ?? 'all');
const state = computed<State>(() => STATES.find((chosen) => chosen === route.query.state) ?? '');
/** ADR-0129 §1: the address wins, then the last choice in this browser (shared with «Derivaciones»), then the table. */
const storedLayout = ref<Layout | undefined>(readEscalationLayout());
const layout = computed<Layout>(() => escalationLayoutOf(route.query, storedLayout.value));
/** What the address and the API are asked: only what is not a default. */
const queryOf = (view: View, chosen: State): Record<string, string> => ({ ...(view === 'all' ? {} : { scope: view }), ...(chosen === '' ? {} : { state: chosen }) });

const tickets = reactive<Record<string, QueueTicket | null>>({});
type Store = ReturnType<typeof createTicketListStore<EscalationSummary>>;
type Page = EscalationQueue & { tickets?: Record<string, QueueTicket | null> };
const store = shallowRef<Store>();
const board = shallowRef<EscalationBoard<EscalationSummary>>();
const moves = shallowRef<EscalationMoves>();
async function readPage(query: Record<string, string>): Promise<Page> {
  const page = await api<Page>('/api/me/escalations', { query });
  Object.assign(tickets, page.tickets ?? {});
  return page;
}
watch(
  () => JSON.stringify([isHelpDesk.value, scope.value, state.value, layout.value]),
  () => {
    store.value = undefined;
    board.value = undefined;
    moves.value = undefined;
    if (!isHelpDesk.value) return;
    const chosen = state.value;
    const view = queryOf(scope.value, '');
    if (layout.value === 'kanban') {
      const created = createEscalationBoard<EscalationSummary>({
        filter: () => chosen,
        fetchPage: (column, cursor) => readPage({ ...view, state: column, ...(cursor === undefined ? {} : { cursor }) }),
        fetchCounts: async (states) => (await api<{ counts: Array<{ state: string; count: number; capped: boolean }> }>('/api/me/escalations/state-counts', { query: { ...view, states: states.join(',') } })).counts,
      });
      board.value = created;
      moves.value = createEscalationMoves({ api: (url, options) => api(url, options as never), numberOf: (item) => tickets[item.ticketIds[0] ?? '']?.number ?? '', refresh: (states) => created.refreshColumns(states) });
      void created.start();
      return;
    }
    store.value = createTicketListStore<EscalationSummary>((cursor) => readPage({ ...queryOf(scope.value, chosen), ...(cursor === undefined ? {} : { cursor }) }));
    void store.value.load();
  },
  { immediate: true },
);
usePolling(() => {
  void store.value?.refresh();
  void board.value?.refresh();
}, 30_000);
const productIds = computed(() => {
  const listed = store.value?.state.items ?? (board.value?.columns.value ?? []).flatMap((column) => board.value?.list(column.status.id)?.state.items ?? []);
  return listed.map((item) => item.productId);
});
const { lookups } = useProductDirectories(productIds);
const productName = (id: string): string | undefined => productList.value.find((product) => product.id === id)?.name;

const scopeOptions = computed(() => VIEWS.map((value) => ({ value, label: t(`escalations.mine.scopes.${value}`) })));
const stateOptions = computed(() => STATES.map((value) => ({ value, label: t(`escalations.mine.states.${value}`) })));
/** Only the closed ones are listed the most recently closed first, so the header of the last column says when they closed only then. */
const closed = computed(() => state.value === 'closed');
/** Under the condition of the filters. The closed ones go the most recently closed first, so the order is said over the open ones only. */
const note = computed(() => (ready.value && isHelpDesk.value ? [t('escalations.mine.context'), ...(closed.value ? [] : [t('escalations.mine.order')])].join(' · ') : undefined));
const go = (view: View, chosen: State, shown: Layout = layout.value): Promise<unknown> => router.replace({ path: route.path, query: { ...queryOf(view, chosen), ...escalationLayoutToRoute(shown) } });
const chooseView = (next: string): Promise<unknown> => go(VIEWS.find((view) => view === next) ?? 'all', state.value);
const chooseState = (next: string): Promise<unknown> => go(scope.value, STATES.find((chosen) => chosen === next) ?? '');
/** Shows the other layout, writes it in the address next to the filters and keeps it as the agent's choice in this browser. */
function setLayout(next: Layout): Promise<unknown> {
  storedLayout.value = next;
  storeEscalationLayout(next);
  return go(scope.value, state.value, next);
}
/** What an empty list says by the state asked: nothing open, nothing closed, nothing at all. */
const empty = computed(() =>
  state.value === 'closed'
    ? { title: t('escalations.mine.emptyClosed.title'), text: t('escalations.mine.emptyClosed.text') }
    : state.value === 'open'
      ? { title: t('escalations.mine.empty.title'), text: t('escalations.mine.empty.text') }
      : { title: t('escalations.mine.emptyAll.title'), text: t('escalations.mine.emptyAll.text') },
);
const code = computed(() => (store.value?.state.status === 'error' ? problemCode(store.value.state.error) : undefined));
</script>

<template>
  <QueueFrame
    :title="t('escalations.mine.title')"
    :note="note"
  >
    <template
      v-if="ready && isHelpDesk"
      #filters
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
        id="my-escalations-state"
        :label="t('escalations.mine.state')"
        :model-value="state"
        :options="stateOptions"
        :placeholder="t('escalations.mine.states.all')"
        compact
        @update:model-value="chooseState($event)"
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
      v-else-if="!isHelpDesk"
      kind="empty"
      pose="at-work"
      :title="t('escalations.mine.noHelpDesk.title')"
      :description="t('escalations.mine.noHelpDesk.text')"
    />
    <EscalationBoardView
      v-else-if="board && moves"
      :board="board"
      :moves="moves"
      :tickets="tickets"
      :lookup="lookup"
      :lookups="lookups"
      :now="now"
      variant="mine"
      :product-name="productName"
    />
    <UiState
      v-else-if="!store || store.state.status === 'idle' || store.state.status === 'loading'"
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
      :title="empty.title"
      :description="empty.text"
    />
    <template v-else>
      <UiNotice
        v-if="store.state.refreshFailed"
        tone="warning"
      >
        {{ t('inbox.stale') }}
      </UiNotice>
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
  </QueueFrame>
</template>

<style scoped>
.my-escalations__more {
  justify-self: center;
}
</style>
