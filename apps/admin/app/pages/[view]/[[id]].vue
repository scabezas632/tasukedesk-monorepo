<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { AgentPreferences, TicketBulkActionResults, TicketList, TicketListItem, TicketSearchPage, TicketStatusCounts, WorkflowVersion } from '@tasuke/sdk';
import type { RouteLocationRaw } from 'vue-router';
import InboxFilters from '../../components/inbox/InboxFilters.vue';
import SortSelect from '../../components/inbox/SortSelect.vue';
import ViewMenu from '../../components/inbox/ViewMenu.vue';
import InboxTable from '../../components/inbox/InboxTable.vue';
import KanbanBoardView from '../../components/inbox/KanbanBoard.vue';
import LayoutToggle from '../../components/inbox/LayoutToggle.vue';
import UiResizeHandle from '../../components/ui/UiResizeHandle.vue';
import BulkActionDialog from '../../components/inbox/BulkActionDialog.vue';
import BulkActionResult from '../../components/inbox/BulkActionResult.vue';
import SelectionBar from '../../components/inbox/SelectionBar.vue';
import StatusTabs from '../../components/inbox/StatusTabs.vue';
import TicketDetail from '../../components/tickets/TicketDetail.vue';
import OpenDependenciesDialog from '../../components/internal-requests/OpenDependenciesDialog.vue';
import QueueHead from '../../components/queue/QueueHead.vue';
import UiButton from '../../components/ui/UiButton.vue';
import UiIcon from '../../components/ui/UiIcon.vue';
import UiState from '../../components/ui/UiState.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import { isView, worksInProduct } from '../../utils/navigation';
import { neighbour, queueKey, stepTarget } from '../../utils/queue';
import { createTicketListStore } from '../../utils/ticket-list-store';
import { countedFilters, createInboxCounts } from '../../utils/inbox-counts';
import type { InboxCounts } from '../../utils/inbox-counts';
import { DEFAULT_LAYOUT, layoutOf, layoutToRoute, offersKanban } from '../../utils/inbox-layout';
import { pushToast } from '../../utils/toasts';
import { useAgentPreferences } from '../../composables/useAgentPreferences';
import type { Layout } from '../../utils/inbox-layout';
import { fullViewOf, fullViewToRoute, readStoredFullView, storeFullView, withFullView } from '../../utils/ticket-full-view';
import { columnParams, countParams } from '../../utils/kanban';
import { createKanbanBoard } from '../../utils/kanban-board';
import type { KanbanBoard } from '../../utils/kanban-board';
import { createKanbanMoves } from '../../utils/kanban-moves';
import { kanbanCanStep, kanbanNeighbour, kanbanStepTarget, navigableColumns } from '../../utils/kanban-navigation';
import type { KanbanMoves } from '../../utils/kanban-moves';
import { createTicketAssignments } from '../../utils/ticket-assignments';
import type { TicketAssignments } from '../../utils/ticket-assignments';
import { actionOf, bulkActionsOf, bulkAnnouncementText, bulkChoices, createTicketBulkActions } from '../../utils/ticket-bulk-actions';
import type { BulkActionType } from '../../utils/ticket-bulk-actions';
import { createTicketSelection, selectedOf, selectionProducts } from '../../utils/ticket-selection';
import { createWorkflowVersions, workflowVersionUrl } from '../../utils/workflow-versions';
import { tabOf } from '../../utils/status-tabs';
import { headOf } from '../../utils/column-order';
import type { OrderHead } from '../../utils/column-order';
import { DEFAULT_SORT, INBOX_HOME, inboxColumns, inboxSorts, shownSort, sortOf } from '../../utils/inbox-order';
import { boardFilters, filtersFromRoute, filtersToRoute, hasFilters, listParams, listsOnlyDone, searchBody } from '../../utils/ticket-query';
import type { Filters } from '../../utils/ticket-query';
import { cleared, withColumns } from '../../utils/filter-changes';
import { columnFields, keptForCatalog } from '../../utils/inbox-custom-fields';
import { useCustomFieldCatalog } from '../../composables/useCustomFieldCatalog';
import { plannerDate } from '../../utils/format';
import { productToFollow } from '../../utils/product-address';
import { problemCode } from '../../utils/problem';

// The page is kept while only the ticket changes (j, k, a swipe): the list, its scroll and its selection stay where they are. A new view is a new page.
definePageMeta({ validate: (route) => isView(route.params.view), key: (route) => String(route.params.view) });

const { t, te, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const api = useApi();
const { products, productId, productList, view, agent, selectProduct } = useWorkspace();
/** ADR-0121 §5: a VIEWER reads the queue of the product with its views and filters, without row or bulk actions; the API refuses them all the same. */
const works = computed(() => agent.value !== undefined && worksInProduct(agent.value, productId.value));
useHead({ title: () => (view.value ? t(`shell.queue.${view.value}`) : undefined) });
const { lookup, directory, ready: directoryReady, error: directoryError, refresh: refreshDirectory } = useDirectory();
const now = useNow();
const cache = useTicketCache();
const phone = useMediaQuery('(max-width: 47.99rem)'); // the sort is in the head of the page, except on a phone, where it is the first row of the sheet of filters
const wide = useMediaQuery('(min-width: 80rem)'); // the detail sits beside the list from here on; below it replaces the list

/**
 * ADR-0118 §10: the custom field catalog of the product, for the filter by field value and the columns. The address may name fields this product lacks (a link from
 * another product, a field archived since): once the catalog is read they are left out (`keptForCatalog`) and the address is cleaned, so the API is never asked for them.
 * A list whose address names a custom field waits for the catalog (or its failure, which keeps the address as it is).
 */
const { catalog: fieldCatalog, status: fieldCatalogStatus } = useCustomFieldCatalog(productId);
const catalogFields = computed(() => fieldCatalog.value?.fields ?? []);
const catalogSettled = computed(() => fieldCatalog.value !== undefined || fieldCatalogStatus.value === 'error');
const askedFilters = computed(() => filtersFromRoute(route.query, view.value));
const namesFields = computed(() => (askedFilters.value.customFields?.length ?? 0) > 0 || (askedFilters.value.columns?.length ?? 0) > 0);
const filters = computed(() => (fieldCatalog.value === undefined ? askedFilters.value : keptForCatalog(askedFilters.value, catalogFields.value)));
/** The fields «Vista» offers as columns, and the ones shown, in the order chosen. */
const columnChoices = computed(() => columnFields(catalogFields.value).map((field) => ({ value: field.id, label: field.label })));
const fieldColumns = computed(() => (filters.value.columns ?? []).flatMap((id) => catalogFields.value.filter((field) => field.id === id)));
/**
 * ADR-0161 §5: what orders the list on screen: the order of the address, or the inbox's own while the address names one this list does not offer (the SLA of the closed tabs, the status of the board, a
 * field whose column is not shown). The heads of the table and the «Orden» select ask for the same orders; while a text is searched the relevance orders, so no head does (ADR-0082).
 */
const orderContext = computed(() => ({ fields: fieldColumns.value, closed: view.value === 'discarded' || listsOnlyDone(filters.value), table: layout.value === 'table' }));
const listed = computed<Filters>(() => ({ ...filters.value, sort: shownSort(filters.value.sort, orderContext.value) }));
const sorts = computed(() => inboxSorts(orderContext.value, t));
const heads = computed<Record<string, OrderHead>>(() =>
  searching.value ? {} : Object.fromEntries(inboxColumns(orderContext.value, t).map((column) => [column.id, headOf(column, listed.value.sort, INBOX_HOME)])),
);
const orderBy = (sort: string): Promise<unknown> => setFilters({ ...filters.value, sort: sortOf(sort) ?? DEFAULT_SORT });
/**
 * ADR-0082 §5: the text search on, if any. It lives here only: never in the address, the history, the browser's storage or a log, so it is gone after a reload. It lists
 * through `POST /api/tickets/search` with the filters of the address.
 */
const searchText = ref<string>();
const searching = computed(() => searchText.value !== undefined);
/** What the last first page of the search said: the basic engine answered (`degraded`), or only the first matches are shown (`truncated`). */
const searchNotice = ref<{ degraded: boolean; truncated: boolean }>();
/**
 * ADR-0064 §1, ADR-0102 §5: «Tabla / Kanban». The address wins (`layout=kanban`), then the layout the agent switched to on this page, then their preference (this browser's
 * copy until the API answers), then the table; the discarded list is always a table. The switch on this page stands even when the API refuses to keep it as the preference:
 * the address (which leaves the table out) and what the agent sees agree.
 */
const { preferences, save: savePreferences } = useAgentPreferences();
const switchedLayout = ref<Layout>();
const chosenLayout = computed<Layout>(() => (view.value === undefined ? DEFAULT_LAYOUT : layoutOf(route.query, view.value, switchedLayout.value ?? preferences.value.inboxLayout)));
/** ADR-0082: a text search is a table (its matches are one list by relevance, not columns); the chosen layout stays in the address and comes back when it ends. */
const layout = computed<Layout>(() => (searching.value ? 'table' : chosenLayout.value));
/** ADR-0068 §1: «Ampliar». The address wins (`full=1`), then the agent's last choice in this browser, then the side panel; it only shows on a wide screen with a ticket open. */
const storedFull = ref<boolean>();
watch(
  () => agent.value?.id,
  (agentId) => (storedFull.value = agentId === undefined ? undefined : readStoredFullView(agentId)),
  { immediate: true },
);
const full = computed(() => fullViewOf(route.query, storedFull.value));
const expanded = computed(() => wide.value && full.value && selectedId.value !== undefined);
/** Widens the open ticket or returns it to the side panel, writes it in the address and keeps it as the agent's choice in this browser. */
function setFull(next: boolean): Promise<unknown> {
  if (agent.value !== undefined) storeFullView(agent.value.id, next);
  storedFull.value = next;
  return router.replace({ path: route.path, query: withFullView(route.query, next) as Record<string, string | string[]> });
}
/** The address of a set of filters: the filters, the layout next to them when it is the board, and the wide view when it is on. */
const queryOf = (next: Filters, shown: Layout = chosenLayout.value): Record<string, string | string[]> => ({
  ...filtersToRoute(next, view.value),
  ...(view.value === undefined ? {} : layoutToRoute(shown, view.value)),
  ...fullViewToRoute(full.value),
});
/** ADR-0058 §4, ADR-0159 §1: the discarded list has no «Vencidos» and no «En riesgo»; an address that still carries it (a link, a bookmark) is cleaned, the other filters kept. */
watch(
  () => [view.value, route.query.breached ?? route.query.atRisk] as const,
  ([current, sla]) => {
    if (current === 'discarded' && sla !== undefined) void router.replace({ path: route.path, query: queryOf(filters.value) });
  },
  { immediate: true },
);
watch(
  [askedFilters, filters],
  ([asked, kept]) => {
    if (fieldCatalog.value !== undefined && JSON.stringify(asked) !== JSON.stringify(kept)) void router.replace({ path: route.path, query: queryOf(kept) });
  },
  { immediate: true },
);
/** ADR-0042: the active topics in the order of their tree, each named by its whole path, for the filter (which can bring the subtopics of one that has some). */
const topicChoices = computed(() => lookup.value.topicChoices().map((choice) => ({ id: choice.id, name: choice.path.join(t('common.pathSeparator')), hasChildren: choice.hasChildren })));
const selectedId = computed(() => (typeof route.params.id === 'string' ? route.params.id : undefined));
const focusedId = ref<string>();
const activeId = computed(() => selectedId.value ?? focusedId.value);

type Store = ReturnType<typeof createTicketListStore<TicketListItem>>;
const store = shallowRef<Store>();

const board = shallowRef<KanbanBoard<TicketListItem>>();
const moves = shallowRef<KanbanMoves>();
const assignments = shallowRef<TicketAssignments>();
/** The workflow versions of the page: the board's cards and the open detail share them; a published version never changes, so the page reads each once. */
const workflows = createWorkflowVersions((product, number) => api<WorkflowVersion>(workflowVersionUrl(product, number)));

/**
 * ADR-0064 §4: a move (from the board or from the menu of a ticket in the table) is the detail's transition (`POST /api/tickets/:id/transitions`, golden rule 9). `confirm` repeats one
 * refused for open requests to other products once the agent ticked «Resolver de todas formas» (ADR-0110 §3).
 */
const transition = (ticketId: string, statusId: string, confirm = false): Promise<unknown> =>
  api(`/api/tickets/${encodeURIComponent(ticketId)}/transitions`, { method: 'POST', body: confirm ? { statusId, confirmOpenDependencies: true } : { statusId } });
/** ADR-0063 §3: «Asignar a» (from the menu or the assignee of a row or a card) is the detail's assignment (`PUT /api/tickets/:id/assignee`); the API decides who may. */
const assignTicket = (ticketId: string, agentId: string | null): Promise<unknown> => api(`/api/tickets/${encodeURIComponent(ticketId)}/assignee`, { method: 'PUT', body: { agentId } });

/**
 * A text search belongs to the product and the view it was typed in: switching either ends it (the text is cleared, the list and the chosen layout come back).
 * Declared before the watch of the list, so the new product or view is read once, without the text.
 */
watch([productId, view], () => (searchText.value = undefined));

/**
 * A new list (or board) whenever the product, the view, any filter or the layout changes; the old one is dropped with whatever it was still fetching. The board waits for the
 * directory, whose statuses are its columns.
 */
const fieldsWaiting = computed(() => namesFields.value && !catalogSettled.value);
const requestKey = computed(() => JSON.stringify([productId.value, view.value, listed.value, layout.value, layout.value === 'kanban' && directoryReady.value, searchText.value ?? null, fieldsWaiting.value]));
watch(
  requestKey,
  () => {
    const product = productId.value;
    const current = view.value;
    const selected = listed.value;
    const text = searchText.value;
    store.value = undefined;
    board.value = undefined;
    moves.value = undefined;
    searchNotice.value = undefined;
    assignments.value = undefined;
    if (product === undefined || current === undefined || fieldsWaiting.value) return;
    if (layout.value === 'kanban') {
      if (!directoryReady.value) return;
      const shown = boardFilters(selected);
      board.value = createKanbanBoard<TicketListItem>({
        statuses: () => directory.value.statuses,
        categories: shown.statuses,
        fetchPage: (statusId, cursor) => api<TicketList>('/api/tickets', { query: columnParams(current, shown, product, statusId, cursor) }),
        fetchCounts: async (statusIds) => (await api<TicketStatusCounts>('/api/tickets/status-counts', { query: countParams(current, shown, product, statusIds) })).counts,
      });
      const created = board.value;
      const readAgain = async (statusIds: readonly string[]): Promise<void> => {
        void counts.value?.refresh();
        await created.refreshColumns(statusIds);
      };
      // After a move the two columns and the counts are read again.
      moves.value = createKanbanMoves({ workflows, lookup: () => lookup.value, transition, refresh: readAgain });
      // After an assignment the card's column is read again (the card stays where it is).
      assignments.value = createTicketAssignments({ me: () => agent.value, lookup: () => lookup.value, assign: assignTicket, refresh: (item) => readAgain([item.statusId]) });
      void created.start();
      return;
    }
    const list = createTicketListStore<TicketListItem>(
      text === undefined
        ? (cursor) => api<TicketList>('/api/tickets', { query: listParams(current, selected, product, cursor) })
        : async (cursor) => {
            // ADR-0082 §5: the text goes in the body of a POST, never in a URL.
            const page = await api<TicketSearchPage>('/api/tickets/search', { method: 'POST', body: searchBody(current, selected, product, text, cursor) });
            if (cursor === undefined && store.value === list) searchNotice.value = { degraded: page.degraded, truncated: page.truncated };
            return { items: page.items, nextCursor: page.nextCursor ?? null };
          },
    );
    store.value = list;
    const readAgain = async (): Promise<void> => {
      void counts.value?.refresh();
      await list.refresh({ queue: true });
    };
    // After a move from the menu of a row the list is read again, after any read in flight (which may predate the move).
    moves.value = createKanbanMoves({ workflows, lookup: () => lookup.value, transition, refresh: readAgain });
    assignments.value = createTicketAssignments({ me: () => agent.value, lookup: () => lookup.value, assign: assignTicket, refresh: readAgain });
    void list.load();
  },
  { immediate: true },
);

/**
 * ADR-0159 §1, §2: how many tickets each tab, «Vencidos» and «En riesgo» would list, read again with the list. None on the discarded list, which has neither, nor while a text is searched, since a search
 * gives no totals. The numbers on screen stay until the new ones arrive, unless they are of another product or view.
 */
const counts = shallowRef<InboxCounts>();
const hasTabs = computed(() => view.value !== undefined && view.value !== 'discarded');
const countsOf = computed(() => (searching.value || !hasTabs.value || !directoryReady.value || fieldsWaiting.value ? undefined : JSON.stringify([productId.value, view.value])));
const countsKey = computed(() => JSON.stringify([countsOf.value, layout.value, { ...filters.value, sort: undefined, columns: undefined }]));
watch(countsOf, () => (counts.value = undefined));
watch(
  countsKey,
  async (key) => {
    const [product, current, shown] = [productId.value, view.value, layout.value === 'kanban' ? boardFilters(filters.value) : filters.value];
    if (countsOf.value === undefined || product === undefined || current === undefined) return;
    const next = createInboxCounts({
      statuses: () => directory.value.statuses,
      categories: shown.statuses,
      withTabs: layout.value === 'table',
      fetchCounts: async (list, statusIds) =>
        (await api<TicketStatusCounts>('/api/tickets/status-counts', { query: countParams(current, countedFilters(shown, list), product, statusIds) })).counts,
    });
    await next.refresh();
    if (countsKey.value === key) counts.value = next;
  },
  { immediate: true },
);

/**
 * ADR-0084 §2, §7: the tickets marked for a bulk action, by id. A refresh or the poll keeps them; a ticket that is no longer on screen (it left the list, its column was collapsed, the
 * filters or the layout changed) leaves the selection.
 */
const selection = createTicketSelection();
/** The tickets on screen: the rows of the table, or the cards of the open columns of the board in the order they are shown. */
const onScreen = computed<readonly TicketListItem[]>(() => {
  const shownBoard = board.value;
  if (shownBoard === undefined) return store.value?.state.items ?? [];
  return shownBoard.columns.value.filter((column) => !column.collapsed).flatMap((column) => shownBoard.list(column.status.id)?.state.items ?? []);
});
watch(onScreen, (items) => selection.retain(items.map((item) => item.id)));
const selected = computed(() => selectedOf(onScreen.value, selection.state.ids));
const severalProducts = computed(() => selectionProducts(selected.value).length > 1);

/**
 * ADR-0084 §1, §6, §7: the bulk actions of the bar. A press opens the confirmation of that action (its value, the summary, the typed word); Apply sends the selected tickets, in the
 * order shown, to `POST /api/ticket-bulk-actions`, and nothing changes on screen before the API answers. Then the list (or the board) is read again, the result is said in the polite
 * region of the list and summed up in the bar, and only the refused tickets stay selected.
 */
const bulk = createTicketBulkActions({
  apply: (body) => api<TicketBulkActionResults>('/api/ticket-bulk-actions', { method: 'POST', body }),
  refresh: async () => {
    await Promise.all([store.value?.refresh({ queue: true }), board.value?.refresh(), counts.value?.refresh()]);
  },
});
const bulkActions = computed(() => (view.value === undefined ? [] : bulkActionsOf(view.value)));
const bulkType = ref<BulkActionType>();
const bulkTickets = computed(() => selected.value.map((item) => ({ id: item.id, number: item.number, subject: item.subject ?? null })));
const bulkValues = computed(() =>
  bulkType.value === undefined ? [] : bulkChoices(bulkType.value, { me: agent.value, lookup: lookup.value, tickets: bulkTickets.value, t, separator: t('common.pathSeparator') }),
);
async function applyBulk(value: string, label: string): Promise<void> {
  const type = bulkType.value;
  bulkType.value = undefined;
  if (type === undefined) return;
  // The selection is locked while the action applies: its outcome keeps only the refused tickets, so a mark made meanwhile would be lost.
  selection.lock(true);
  try {
    const outcome = await bulk.run(bulkTickets.value, actionOf(type, value), label);
    if (outcome?.kind === 'applied') selection.keep(outcome.refused.map((refusal) => refusal.ticketId));
  } finally {
    selection.lock(false);
  }
}
/** What the bar of the marked tickets shows, over the board or in the place of the tabs. */
const selectionBar = computed(() => ({
  count: selected.value.length,
  loaded: onScreen.value.length,
  severalProducts: severalProducts.value,
  capped: selection.state.capped,
  locked: selection.state.locked,
  actions: bulkActions.value,
  applying: bulk.state.applying !== undefined,
}));
const onSelectionBar = {
  act: (type: BulkActionType) => (bulkType.value = type),
  'select-all': () => selection.selectAll(onScreen.value.map((item) => item.id)),
  clear: () => selection.clear(),
};
const marking = computed(() => selection.state.ids.length > 0);
const bulkSaid = computed(() => bulk.state.applying !== undefined || bulk.state.outcome !== undefined);
const bulkAnnouncement = computed(() => {
  const outcome = bulk.state.outcome;
  return outcome === undefined ? undefined : { key: String(outcome.id), text: bulkAnnouncementText(outcome, t, (key) => te(key)) };
});
/** After «Relacionar», the main ticket opens in this view, as a row does, to send the common reply from it. */
const mainLink = computed<RouteLocationRaw | undefined>(() => {
  const outcome = bulk.state.outcome;
  return outcome?.kind === 'applied' && outcome.main !== undefined ? { path: `/${view.value ?? 'inbox'}/${outcome.main.id}`, query: route.query } : undefined;
});

/** The refresh keeps its place from the first moment, but it has nothing to read again until the list has loaded (a list that failed has its own retry) or the board exists. */
/** The list is on its way for the first time, or again after a failure or a change of filters. */
const listLoading = computed(() => store.value === undefined || store.value.state.status === 'idle' || store.value.state.status === 'loading');
const queue = useTemplateRef<HTMLElement>('queue');
/** The table is what shows, with placeholders or rows, and not a state that says the list is empty or could not be read. */
const tableShown = computed(() => listLoading.value || (store.value?.state.status === 'ready' && onScreen.value.length > 0));
/** A state replaces the table and what had the focus in it is gone: the focus goes to the action of that state, or to the refresh when it has none. Focus anywhere else stays. */
watch(tableShown, async (shown) => {
  if (shown || queue.value?.querySelector('.queue-table')?.contains(document.activeElement) !== true) return;
  await nextTick();
  (queue.value?.querySelector<HTMLElement>('.state button:not(:disabled)') ?? queue.value?.querySelector<HTMLElement>('[data-part="refresh"]:not(:disabled)'))?.focus();
});
const refreshable = computed(() => store.value?.state.status === 'ready' || board.value !== undefined);
/** The table, or the pages and counts of the board, with the counts of the tabs and the filters, every 30 seconds and after an action. */
function refreshQueue(): void {
  void store.value?.refresh();
  void counts.value?.refresh();
  void board.value?.refresh();
}
usePolling(refreshQueue, 30_000);

const setFilters = (next: Filters): Promise<unknown> => router.replace({ path: route.path, query: queryOf(next) });
/** Shows the other layout, writes it in the address next to the filters, and keeps it as the agent's preference (this browser's copy follows it). A refused save is said; the layout stays. */
function setLayout(next: Layout): Promise<unknown> {
  switchedLayout.value = next;
  savePreferences({ inboxLayout: next }).catch(() => pushToast({ kind: 'error', message: t('shell.preferenceNotSaved') }));
  return router.replace({ path: route.path, query: queryOf(filters.value, next) });
}
/** ADR-0159 §1: the density of the table is the preference of the profile (ADR-0102 §5): it changes at once, and goes back when the API refuses it. */
function setDensity(next: AgentPreferences['inboxDensity']): void {
  savePreferences({ inboxDensity: next }).catch(() => pushToast({ kind: 'error', message: t('shell.preferenceNotSaved') }));
}
const clearFilters = (): Promise<unknown> => {
  searchText.value = undefined;
  return view.value === undefined ? Promise.resolve() : setFilters(cleared(filters.value, view.value));
};

const ids = computed(() => store.value?.state.items.map((item) => item.id) ?? []);
const position = computed(() => (selectedId.value === undefined ? -1 : ids.value.indexOf(selectedId.value)));
/** ADR-0064 §7: on the board the keyboard and the detail's previous/next walk the columns, in the order the cards are shown. */
const columnsShown = computed(() => {
  const shown = board.value;
  return shown === undefined ? [] : navigableColumns(shown.columns.value, (statusId) => shown.list(statusId));
});
const canGoPrevious = computed(() => (board.value === undefined ? position.value > 0 : kanbanCanStep(columnsShown.value, selectedId.value, 'previous')));
const canGoNext = computed(() =>
  board.value === undefined ? position.value !== -1 && (position.value < ids.value.length - 1 || store.value?.state.hasMore === true) : kanbanCanStep(columnsShown.value, selectedId.value, 'next'),
);

/** The next and the previous ticket (of the column, on the board) are fetched ahead, so that j, k and a swipe show them at once. */
watch([selectedId, ids, columnsShown], () => {
  for (const delta of [1, -1] as const) {
    const next = selectedId.value === undefined ? undefined : board.value === undefined ? (position.value === -1 ? undefined : neighbour(ids.value, selectedId.value, delta)) : boardNeighbour(delta);
    if (next !== undefined && next !== selectedId.value) cache.prefetch(next);
  }
});

/** The card above or below the open one in its column, or none when it is at that end of the column (or not on the board). */
function boardNeighbour(delta: 1 | -1): string | undefined {
  const direction = delta === 1 ? 'next' : 'previous';
  return kanbanCanStep(columnsShown.value, selectedId.value, direction) ? kanbanNeighbour(columnsShown.value, selectedId.value, direction) : undefined;
}

async function go(direction: 'next' | 'previous'): Promise<void> {
  if (view.value === undefined) return;
  const target =
    board.value === undefined
      ? await stepTarget(direction, () => ids.value, selectedId.value, () => store.value?.loadMore() ?? Promise.resolve())
      : await kanbanStepTarget(direction, () => columnsShown.value, selectedId.value, (statusId) => board.value?.loadMore(statusId) ?? Promise.resolve());
  if (target === undefined) return;
  focusedId.value = target;
  await router.replace({ path: `/${view.value}/${target}`, query: route.query });
}

/** A row opens its ticket in the same view and keeps the filters of the address. One function for every render: the table reads the view and the address when it draws. */
const rowLink = (item: TicketListItem): RouteLocationRaw => ({ path: `/${view.value ?? 'inbox'}/${item.id}`, query: route.query });
const closeTicket = (): Promise<unknown> => router.push({ path: `/${view.value ?? 'inbox'}`, query: route.query });
/** The product in use follows the ticket on screen (`productToFollow`): a link to a ticket («Movido a», an internal request, a pasted address) names no product. */
function followProductOf(ticketProductId: string): void {
  const next = productToFollow(productList.value, productId.value, ticketProductId);
  if (next !== undefined) selectProduct(next);
}
/** ADR-0110 §5: the conversation tab of the open ticket lives in the hash, replaced in place so a tab is no step of the way back. */
const setConversationHash = (hash: string): Promise<unknown> => router.replace({ path: route.path, query: route.query, hash });

function focusRow(id: string): void {
  void nextTick(() => {
    const link = document.querySelector<HTMLElement>(`[data-ticket-id="${CSS.escape(id)}"] a`);
    link?.focus();
    link?.scrollIntoView({ block: 'nearest' });
  });
}

function onKey(event: KeyboardEvent): void {
  if (event.defaultPrevented || (event.target instanceof Element && event.target.closest('[role="menu"], [role="dialog"], dialog') !== null)) return; // the keys of an open menu or dialog are its own
  const action = queueKey(event);
  const list = store.value;
  const shown = board.value;
  if (action === undefined || (list === undefined && shown === undefined) || view.value === undefined) return;
  if (action === 'select') {
    if (!works.value) return; // ADR-0121 §5: a VIEWER marks nothing, there is no bulk action to take
    // The ticket whose row or card has the focus (Tab reaches its number), else the one j/k moved to.
    const focused = event.target instanceof Element ? (event.target.closest('[data-ticket-id]')?.getAttribute('data-ticket-id') ?? undefined) : undefined;
    const id = focused ?? activeId.value;
    if (id === undefined || !onScreen.value.some((item) => item.id === id)) return;
    event.preventDefault();
    selection.toggle(id);
    return;
  }
  if (action === 'close') {
    if (selectedId.value === undefined) return;
    event.preventDefault();
    void router.push({ path: `/${view.value}`, query: route.query });
    return;
  }
  let next: string | undefined;
  if (shown === undefined) {
    if (list === undefined || action === 'left' || action === 'right') return; // sideways is the board's
    const arrow = event.key === 'ArrowDown' || event.key === 'ArrowUp';
    if (arrow && !(event.target instanceof Element && event.target.closest('.inbox'))) return; // the arrows scroll the page unless the focus is in the list
    next = neighbour(list.state.items.map((item) => item.id), activeId.value, action === 'next' ? 1 : -1);
  } else {
    const arrow = event.key.startsWith('Arrow');
    if (arrow && !(event.target instanceof Element && event.target.closest('.kanban'))) return; // as in the table: the arrows scroll the page unless the focus is on the board
    next = kanbanNeighbour(columnsShown.value, activeId.value, action);
  }
  if (next === undefined) return;
  event.preventDefault();
  focusedId.value = next;
  if (selectedId.value !== undefined) void router.replace({ path: `/${view.value}/${next}`, query: route.query });
  focusRow(next);
}

onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

const today = computed(() => plannerDate(now.value, locale.value));
const productPrefix = computed(() => productList.value.find((product) => product.id === productId.value)?.prefix ?? '')
const filtered = computed(() => hasFilters(filters.value, { tabs: layout.value === 'table' }) || searching.value);
/** The words of a list with filters and no tickets: over «Activos» they speak of the active ones only, since the solved and closed ones may match and have no count. */
const noMatch = (activeOnly: boolean): { title: string; description: string } => (activeOnly ? { title: t('inbox.noResults.activeTitle'), description: t('inbox.noResults.activeText') } : { title: t('inbox.noResults.title'), description: t('inbox.noResults.text') });
/** The tab of one category, by name: its empty list says so, and not that the inbox is at zero. */
const oneStatus = computed(() => {
  const tab = tabOf(filters.value.statuses);
  return tab === undefined || tab === 'ACTIVE' ? undefined : t(`tickets.category.${tab}`);
});
/** The customer of the history is named by the name the rows show: the first row has it (they all are their tickets). */
const customerName = computed(() => (filters.value.contactId === undefined ? undefined : store.value?.state.items[0]?.contact.displayName));
</script>

<template>
  <div
    class="workspace"
    :class="{ 'workspace--open': selectedId !== undefined, 'workspace--full': expanded }"
  >
  <div
    ref="queue"
    class="queue"
  >
    <QueueHead :title="view ? t(`shell.queue.${view}`) : ''">
      <template #after-title>
        <p
          class="queue__date"
          data-part="date"
        >
          {{ today }}
        </p>
      </template>
        <LayoutToggle
          v-if="view !== undefined && offersKanban(view) && productId !== undefined"
          :layout="layout"
          :kanban-disabled="searching"
          @update:layout="setLayout"
        />
        <SortSelect
          v-if="!phone && productId !== undefined"
          class="queue__sort"
          :sort="listed.sort"
          :options="sorts"
          @update:sort="orderBy"
        />
        <ViewMenu
          v-if="!phone && productId !== undefined && layout === 'table'"
          class="queue__view"
          :density="preferences.inboxDensity"
          :columns="columnChoices"
          :chosen="filters.columns ?? []"
          @update:density="setDensity"
          @update:columns="(columns) => setFilters(withColumns(filters, columns))"
        />
        <UiButton
          v-if="productId !== undefined"
          class="queue__refresh"
          variant="quiet"
          data-part="refresh"
          :disabled="!refreshable"
          :busy="store?.state.refreshing ?? false"
          @click="refreshQueue()"
        >
          <UiIcon
            name="refresh"
            :size="18"
          />
          <span class="queue__refresh-label">{{ t('inbox.refresh') }}</span>
        </UiButton>
      <template
        v-if="view === 'discarded'"
        #below
      >
        <p class="queue__sub">
          {{ t('inbox.discardedNote') }}
        </p>
      </template>
    </QueueHead>

    <UiState
      v-if="products.status.value === 'pending' && productList.length === 0"
      kind="loading"
      :title="t('common.loading')"
    />
    <UiState
      v-else-if="products.error.value"
      kind="error"
      pose="fixing"
      :code="problemCode(products.error.value)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="products.refresh()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <UiState
      v-else-if="productId === undefined"
      kind="empty"
      pose="at-work"
      :title="t('inbox.noProduct.title')"
      :description="t('inbox.noProduct.text')"
    />
    <template v-else>
      <InboxFilters
        v-if="view"
        :filters="filters"
        :view="view"
        :tabs="hasTabs && layout === 'table'"
        :sla-counts="{ breached: counts?.breached.value, atRisk: counts?.atRisk.value }"
        :product-prefix="productPrefix"
        :topics="topicChoices"
        :teams="lookup.teams()"
        :tags="lookup.tags()"
        :agents="directory.agents.filter((agent) => agent.active)"
        :me-id="agent?.id"
        :customer-name="customerName"
        :order="phone ? { sort: listed.sort, options: sorts } : undefined"
        :search-text="searchText"
        :custom-fields="catalogFields"
        @update:filters="setFilters"
        @search="(text) => (searchText = text)"
      />
      <UiState
        v-if="directoryError"
        kind="error"
        :code="problemCode(directoryError)"
      >
        <template #actions>
          <UiButton
            variant="secondary"
            @click="refreshDirectory()"
          >
            {{ t('common.retry') }}
          </UiButton>
        </template>
      </UiState>
      <BulkActionDialog
        :open="bulkType !== undefined"
        :type="bulkType ?? 'RESTORE'"
        :choices="bulkValues"
        :count="selected.length"
        @apply="applyBulk"
        @close="bulkType = undefined"
      />
      <template v-if="layout === 'kanban' && view">
        <SelectionBar
          v-if="marking || bulkSaid"
          v-bind="selectionBar"
          v-on="onSelectionBar"
        >
          <template #status>
            <BulkActionResult
              :applying="bulk.state.applying"
              :outcome="bulk.state.outcome"
              :main-link="mainLink"
              @dismiss="bulk.dismiss()"
            />
          </template>
        </SelectionBar>
        <KanbanBoardView
          v-if="board && moves"
          :board="board"
          :moves="moves"
          :assignments="assignments"
          :selection="works ? selection : undefined"
          :read-only="!works"
          :announcement="bulkAnnouncement"
          :lookup="lookup"
          :now="now"
          :view="view"
          :query="route.query"
          :selected-id="activeId"
          :breached-of="counts?.breachedOf"
        >
          <template #empty="{ uncounted }">
            <UiState
              v-if="filtered"
              kind="empty"
              pose="searching"
              v-bind="noMatch(uncounted)"
            >
              <template #actions>
                <UiButton
                  variant="secondary"
                  @click="clearFilters"
                >
                  {{ t('inbox.filters.clear') }}
                </UiButton>
              </template>
            </UiState>
            <UiState
              v-else
              kind="empty"
              pose="inbox-zero"
              :title="t(`inbox.empty.${view}.title`)"
              :description="t(`inbox.empty.${view}.text`)"
            />
          </template>
        </KanbanBoardView>
        <UiState
          v-else-if="!directoryError"
          kind="loading"
          :title="t('inbox.loading')"
        />
      </template>
      <template v-else>
        <UiNotice
          v-if="searching && view !== undefined && offersKanban(view)"
          tone="fact"
          class="queue__notice"
          data-part="search-table-only"
        >
          {{ t('inbox.search.tableOnly') }}
        </UiNotice>
        <UiNotice
          v-if="searchNotice?.degraded"
          tone="fact"
          class="queue__notice"
          data-part="search-degraded"
        >
          {{ t('inbox.search.degraded') }}
        </UiNotice>
        <UiNotice
          v-if="searchNotice?.truncated"
          tone="fact"
          class="queue__notice"
          data-part="search-truncated"
        >
          {{ t('inbox.search.truncated') }}
        </UiNotice>
        <UiNotice
          v-if="store?.state.refreshFailed"
          tone="warning"
          class="queue__stale"
        >
          {{ t('inbox.stale') }}
        </UiNotice>
        <!-- The words stay for screen readers; what shows is the frame of the list, so nothing moves when the rows arrive. -->
        <div
          v-if="listLoading"
          class="sr-only"
        >
          <UiState
            kind="loading"
            :title="t('inbox.loading')"
          />
        </div>
        <!-- One table from the placeholders to the rows: what has the focus in its header stays there when the list arrives. The tabs stay over a list with nothing to show. -->
        <InboxTable
          v-if="view"
          :items="onScreen"
          :lookup="lookup"
          :now="now"
          :selected-id="activeId"
          :ticket-link="rowLink"
          :heads="heads"
          :menu="works"
          :loading="listLoading"
          :moves="works ? moves : undefined"
          :assignments="works ? assignments : undefined"
          :selection="works ? selection : undefined"
          :announcement="bulkAnnouncement"
          :density="preferences.inboxDensity"
          :field-columns="fieldColumns"
          :hide-sla="view === 'discarded'"
          @order="orderBy"
        >
          <template #top>
            <SelectionBar
              v-if="marking"
              v-bind="selectionBar"
              in-sheet
              v-on="onSelectionBar"
            />
            <StatusTabs
              v-else-if="hasTabs"
              :statuses="filters.statuses"
              :count-of="(tab) => (searching ? undefined : counts?.tab(tab))"
              @update:statuses="(statuses) => setFilters({ ...filters, statuses })"
            />
            <BulkActionResult
              v-if="bulkSaid"
              class="queue__bulk"
              :applying="bulk.state.applying"
              :outcome="bulk.state.outcome"
              :main-link="mainLink"
              @dismiss="bulk.dismiss()"
            />
          </template>
          <template
            v-if="!tableShown"
            #instead
          >
            <UiState
              v-if="store?.state.status === 'error'"
              kind="error"
              pose="fixing"
              :code="problemCode(store.state.error)"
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
              v-else-if="filtered"
              kind="empty"
              pose="searching"
              v-bind="noMatch(hasTabs && tabOf(filters.statuses) === 'ACTIVE')"
            >
              <template #actions>
                <UiButton
                  variant="secondary"
                  @click="clearFilters"
                >
                  {{ t('inbox.filters.clear') }}
                </UiButton>
              </template>
            </UiState>
            <UiState
              v-else-if="oneStatus !== undefined"
              kind="empty"
              pose="searching"
              :title="t('inbox.emptyTab.title', { status: oneStatus })"
              :description="t('inbox.emptyTab.text')"
            />
            <UiState
              v-else
              kind="empty"
              :pose="view === 'discarded' ? undefined : 'inbox-zero'"
              :title="t(`inbox.empty.${view}.title`)"
              :description="t(`inbox.empty.${view}.text`)"
            />
          </template>
        </InboxTable>
        <template v-if="tableShown">
          <div
            v-if="store && !listLoading"
            class="queue__more"
          >
            <UiState
              v-if="store.state.loadMoreError"
              kind="error"
              :code="problemCode(store.state.loadMoreError)"
            />
            <UiButton
              v-if="store.state.hasMore"
              variant="secondary"
              :busy="store.state.loadingMore"
              @click="store.loadMore()"
            >
              {{ t('inbox.loadMore') }}
            </UiButton>
            <p
              v-else
              class="queue__end"
            >
              {{ t('inbox.end') }}
            </p>
          </div>
        </template>
      </template>
    </template>
  </div>
  <UiResizeHandle
    v-if="wide && !expanded && selectedId !== undefined"
    class="workspace__resize"
    name="ticket"
    controls="ticket-pane"
    :min="24"
  />
  <aside
    v-if="selectedId !== undefined"
    id="ticket-pane"
    class="workspace__detail"
  >
    <TicketDetail
      v-if="agent && directoryReady"
      :ticket-id="selectedId"
      :me="agent"
      :lookup="lookup"
      :now="now"
      :can-go-previous="canGoPrevious"
      :can-go-next="canGoNext"
      :show-back="!wide"
      :can-expand="wide"
      :expanded="expanded"
      :focus-escalations="route.hash === '#escalations'"
      :conversation-hash="route.hash"
      :workflows="workflows"
      :refresh-directory="refreshDirectory"
      @changed="refreshQueue()"
      @opened="followProductOf"
      @navigate="go"
      @back="closeTicket"
      @expand="setFull"
      @update:conversation-hash="setConversationHash"
    />
    <UiState
      v-else
      kind="loading"
      :title="t('tickets.detail.loading')"
    />
  </aside>
  <!-- ADR-0110 §3: a move of the board or the table refused for open requests to other products asks here before it is repeated with the confirmation. -->
  <OpenDependenciesDialog
    v-if="moves?.state.confirming"
    :key="`resolve-${moves.state.confirming.item.id}`"
    open
    :number="moves.state.confirming.item.number"
    :status="moves.state.confirming.status"
    :dependencies="moves.state.confirming.openDependencies"
    @confirm="moves.confirm()"
    @close="moves.cancel()"
  />
  </div>
</template>

<style scoped>
.workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}

/* Beside the list on a wide screen; in its place on a narrower one, with a way back. */
@media (min-width: 80rem) {
  .workspace--open {
    grid-template-columns: minmax(0, 1fr) var(--panel-width, var(--detail-width));
  }

  .workspace--open .queue {
    grid-row: 1;
    grid-column: 1;
  }

  .workspace--open .workspace__detail {
    grid-row: 1;
    grid-column: 2;
  }

  /* ADR-0146: in the gutter between the sheet of the list and the pane, as tall as the pane and in sight with it. */
  .workspace__resize {
    --resize-offset: calc(var(--space-2) / -2);
    grid-row: 1;
    grid-column: 2;
    position: sticky;
    top: var(--space-3);
    height: calc(100vh - 2 * var(--space-3));
    margin-block: var(--space-3);
  }

  /* Beside the pane the list's sheet keeps a narrow gutter: the room goes to the subject, which the column widths are measured for. */
  .workspace--open .queue :deep(.queue-sheet) {
    margin-inline-end: var(--space-2);
  }

  /* With the list at its narrowest the sort gives way, never the words of «Tabla / Kanban». */
  .workspace--open .queue :deep(.layout-toggle) {
    flex: none;
  }

  /* The open ticket is the highest layer of the page: a pane on its own shadow beside the list (DESIGN.md, the Three Heights Rule). */
  .workspace__detail {
    position: sticky;
    top: var(--space-3);
    height: calc(100vh - 2 * var(--space-3));
    margin: var(--space-3) var(--space-3) var(--space-3) 0;
    overflow-y: auto;
    --color-surface: var(--color-surface-pane); /* what lies on this layer takes its surface too */
    background: var(--color-surface);
    border: 1px solid var(--color-line-tint);
    border-radius: var(--radius-card);
    box-shadow: var(--shadow-pane);
  }

  /* The ticket's bar stays at the top of its pane while the ticket scrolls under it: «Derivar», «Más acciones», «Ampliar», the arrows and the close are always in reach. */
  .workspace__detail :deep(.detail__bar) {
    position: sticky;
    top: 0;
    z-index: 2; /* over the foot, and what «Más acciones» opens over the ticket */
  }

  /* ADR-0068: «Ampliar». The ticket takes the whole workspace; the list stays loaded, hidden, for the previous and next ticket. */
  .workspace--full {
    grid-template-columns: minmax(0, 1fr);
  }

  .workspace--full .queue {
    display: none;
  }

  /* Widened, the ticket is the work area itself: no pane, its side column is raised instead (TicketDetail). */
  .workspace--full .workspace__detail {
    grid-column: 1;
    top: var(--work-inset);
    height: calc(100vh - var(--work-inset));
    margin: 0;
    background: transparent;
    border: 0;
    border-radius: 0;
    border-start-start-radius: var(--radius-work); /* the rounded corner of the pinned bar clips what scrolls under it */
    box-shadow: none;
  }
}

@media (max-width: 79.99rem) {
  .workspace--open .queue {
    display: none;
  }
}

/* In place of the list, or widened, the ticket is the work area itself: its surface and its bar follow the work area's rounded corner under the rail (layouts/default.vue, .shell__main). */
@media (min-width: 64rem) and (max-width: 79.99rem) {
  .workspace__detail :deep(.detail),
  .workspace__detail :deep(.detail__bar) {
    border-start-start-radius: var(--radius-work);
  }
}

@media (min-width: 80rem) {
  .workspace--full .workspace__detail :deep(.detail),
  .workspace--full .workspace__detail :deep(.detail__bar) {
    border-start-start-radius: var(--radius-work);
  }
}

.queue {
  container: queue / inline-size;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  min-width: 0;
}

.queue__date {
  font-family: var(--font-planner);
  font-weight: 600;
  font-size: var(--text-md);
}

.queue__date::first-letter {
  text-transform: uppercase;
}

.queue__sub {
  flex: 1 1 100%;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

/* On a phone the refresh is an icon button: its word stays for assistive technology. */
@media (max-width: 47.99rem) {
  /* The sort leaves the head as soon as the screen is a phone, before the media query of the script removes it: the head never pushes the page wider for a frame. */
  .queue__sort {
    display: none;
  }

  .queue__refresh-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .queue__refresh {
    min-inline-size: var(--tap);
    padding-inline: var(--space-1);
  }
}

/* Beside an open ticket the head has no room for every word: the date goes and the refresh is its icon. */
@container queue (max-width: 62rem) {
  .queue__date {
    display: none;
  }

  .queue__refresh-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .queue__refresh {
    padding-inline: var(--space-2);
  }
}

/* ADR-0082 §3: the searcher must see what the search did (the table only, the basic engine, only the first matches). */
.queue__notice {
  margin: var(--space-2) var(--space-4);
}

/* What a bulk action is doing or did, on the sheet of the list under the tabs. */
.queue__bulk {
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--color-line);
}

.queue__stale {
  margin: var(--space-3) var(--space-4);
}

.queue__more {
  display: grid;
  justify-items: center;
  padding: var(--space-4);
}

.queue__end {
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.queue :deep(.state) {
  margin: var(--space-4);
}

/* On the sheet of the list an empty state is part of it, not a card in a card. */
.queue :deep(.queue-sheet .state--card) {
  margin: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
}
</style>
