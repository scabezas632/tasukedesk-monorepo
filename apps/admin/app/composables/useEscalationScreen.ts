import { computed, reactive, ref, shallowRef, watch } from 'vue';
import type { EscalationQueue, EscalationSummary } from '@tasuke/sdk';
import { headOf } from '../utils/column-order';
import type { OrderHead } from '../utils/column-order';
import { createEscalationBoard } from '../utils/escalation-board';
import type { EscalationBoard } from '../utils/escalation-board';
import { createEscalationCounts } from '../utils/escalation-counts';
import type { EscalationCounts, EscalationStateCount } from '../utils/escalation-counts';
import { escalationLayoutOf, escalationLayoutToRoute, readEscalationLayout, storeEscalationLayout } from '../utils/escalation-layout';
import { createEscalationMoves } from '../utils/escalation-moves';
import type { EscalationMoves } from '../utils/escalation-moves';
import { escalationApiOrder, escalationColumns, escalationHome, escalationSorts, isEscalationSort, shownEscalationSort } from '../utils/escalation-order';
import type { EscalationOrderContext } from '../utils/escalation-order';
import { escalationApiFilters, escalationFiltersOf, escalationFiltersToRoute, isFiltered, onlyState, withoutFilter } from '../utils/escalation-query';
import type { EscalationFilters, EscalationScreen } from '../utils/escalation-query';
import { helpDeskTeams, queueTeams } from '../utils/escalations';
import type { QueueTicket } from '../utils/escalations';
import type { Layout } from '../utils/inbox-layout';
import { createTicketListStore } from '../utils/ticket-list-store';

type Store = ReturnType<typeof createTicketListStore<EscalationSummary>>;
type Page = EscalationQueue & { tickets?: Record<string, QueueTicket | null> };
const ROUTES: Readonly<Record<EscalationScreen, string>> = { queue: '/api/escalations', mine: '/api/me/escalations' };

/**
 * What an escalation screen lists and how (ADR-0129, ADR-0161), the same for the queue of the agent's teams and «Mis derivaciones»: the filters, the order and the layout live in the address, without their
 * defaults, so the screen can be shared and comes back as it was; from them come the list of the table or the columns of the board, the counts beside the tabs and the filters, and the moves of a row or a card. The
 * API decides who reads what. Every list, board and count is made anew when what it is asked changes, and the old one is dropped with whatever it was still fetching.
 */
export function useEscalationScreen(screen: EscalationScreen) {
  const { t } = useI18n();
  const route = useRoute();
  const router = useRouter();
  const api = useApi();
  const { agent, productId } = useWorkspace();
  const { directory } = useDirectory();

  /** The teams whose queue the agent reads in the product. */
  const teams = computed(() => (screen === 'queue' && agent.value !== undefined ? queueTeams(agent.value, productId.value, directory.value.teams) : []));
  /** Whether the agent has anything to see here: a queue, or a help desk team of their own. */
  const allowed = computed(() => (screen === 'queue' ? teams.value.length > 0 : agent.value !== undefined && helpDeskTeams(agent.value, productId.value, directory.value.teams).length > 0));

  /** A team the agent does not read (a link from another product) is every team. */
  const filters = computed<EscalationFilters>(() => {
    const read = escalationFiltersOf(route.query, screen);
    return teams.value.some((team) => team.id === read.teamId) ? read : withoutFilter(read, 'teamId');
  });
  /** ADR-0129 §1: the address wins, then the layout the agent switched to here, then their last choice in this browser (shared by both screens), then the table. */
  const storedLayout = ref<Layout | undefined>(readEscalationLayout());
  const layout = computed<Layout>(() => escalationLayoutOf(route.query, storedLayout.value));
  const table = computed(() => layout.value === 'table');

  const queryOf = (next: EscalationFilters, shown: Layout = layout.value): Record<string, string> => ({ ...escalationFiltersToRoute(next), ...escalationLayoutToRoute(shown) });
  const setFilters = (next: EscalationFilters): Promise<unknown> => router.replace({ path: route.path, query: queryOf(next) });
  const clearFilters = (): Promise<unknown> => setFilters(onlyState(filters.value));
  function setLayout(next: Layout): Promise<unknown> {
    storedLayout.value = next;
    storeEscalationLayout(next);
    return router.replace({ path: route.path, query: queryOf(filters.value, next) });
  }

  const context = computed<EscalationOrderContext>(() => ({
    screen,
    state: filters.value.state,
    table: table.value,
    oneTeam: screen === 'queue' && (filters.value.teamId !== undefined || teams.value.length === 1),
    own: filters.value.assignee === 'me',
  }));
  const sort = computed(() => shownEscalationSort(filters.value.sort, context.value));
  const sorts = computed(() => escalationSorts(context.value, t));
  const heads = computed<Record<string, OrderHead>>(() => Object.fromEntries(escalationColumns(context.value, t).map((column) => [column.id, headOf(column, sort.value, escalationHome(context.value))])));
  function orderBy(next: string): Promise<unknown> {
    return setFilters(isEscalationSort(next) ? { ...filters.value, sort: next } : withoutFilter(filters.value, 'sort'));
  }

  /** What the API is asked of the filters: a team, or the product when it is every team (it asks for one of the two). «Mis derivaciones» spans the products of the agent. */
  const askedOf = (shown: EscalationFilters): Record<string, string> => ({
    ...(screen === 'queue' && shown.teamId === undefined && productId.value !== undefined ? { productId: productId.value } : {}),
    ...escalationApiFilters(shown),
  });

  /** The tickets of the rows, named by the BFF, page after page. */
  const tickets = reactive<Record<string, QueueTicket | null>>({});
  async function readPage(query: Record<string, string>, cursor: string | undefined, rows: number | undefined): Promise<Page> {
    const page = await api<Page>(ROUTES[screen], { query: { ...query, ...(rows === undefined ? {} : { limit: rows }), ...(cursor === undefined ? {} : { cursor }) } });
    Object.assign(tickets, page.tickets ?? {});
    return page;
  }
  const store = shallowRef<Store>();
  const board = shallowRef<EscalationBoard<EscalationSummary>>();
  const moves = shallowRef<EscalationMoves>();
  const counts = shallowRef<EscalationCounts>();
  const movesWith = (refresh: Parameters<typeof createEscalationMoves>[0]['refresh']): EscalationMoves =>
    createEscalationMoves({
      api: (url, options) => api(url, options as never),
      numberOf: (item) => tickets[item.ticketIds[0] ?? '']?.number ?? '',
      refresh: (states) => {
        void counts.value?.refresh();
        return refresh(states);
      },
    });
  watch(
    () => JSON.stringify([allowed.value, layout.value, askedOf(filters.value), table.value ? filters.value.state : undefined, sort.value]),
    () => {
      store.value = undefined;
      board.value = undefined;
      moves.value = undefined;
      if (!allowed.value) return;
      const asked = { ...askedOf(filters.value), ...escalationApiOrder(sort.value) };
      const { state } = filters.value;
      if (table.value) {
        const list = createTicketListStore<EscalationSummary>((cursor, rows) => readPage({ ...asked, state }, cursor, rows));
        store.value = list;
        moves.value = movesWith(() => list.refresh({ queue: true })); // after any read in flight, which may predate the move
        void list.load();
        return;
      }
      const columns = createEscalationBoard<EscalationSummary>({
        fetchPage: (column, cursor, rows) => readPage({ ...asked, state: column }, cursor, rows),
        fetchCounts: async (states) => readCounts(filters.value, states),
      });
      board.value = columns;
      moves.value = movesWith((states) => columns.refreshColumns(states));
      void columns.start();
    },
    { immediate: true },
  );

  async function readCounts(shown: EscalationFilters, states: readonly string[]): Promise<readonly EscalationStateCount[]> {
    return (await api<{ counts: EscalationStateCount[] }>(`${ROUTES[screen]}/state-counts`, { query: { ...askedOf(shown), states: states.join(',') } })).counts;
  }
  /** The numbers on screen stay until the new ones arrive, unless they are of another product. */
  const countsOf = computed(() => (allowed.value ? JSON.stringify([screen === 'queue' ? productId.value : null]) : undefined));
  /** An order changes no number, so it takes no part in what the counts are read for. */
  const countsKey = computed(() => JSON.stringify([countsOf.value, layout.value, withoutFilter(filters.value, 'sort')]));
  watch(countsOf, () => (counts.value = undefined));
  watch(
    countsKey,
    async (key) => {
      if (countsOf.value === undefined) return;
      const shown = filters.value;
      const next = createEscalationCounts({
        state: table.value ? shown.state : 'open',
        withTabs: table.value,
        fetchCounts: (list, states) => readCounts(list === 'tabs' ? shown : { ...shown, sla: list }, states),
      });
      await next.refresh();
      if (countsKey.value === key) counts.value = next;
    },
    { immediate: true },
  );

  usePolling(() => {
    void store.value?.refresh();
    void counts.value?.refresh();
    void board.value?.refresh();
  }, 30_000);

  /** The escalations on screen: the rows of the table, or the cards of the columns of the board. */
  const onScreen = computed<readonly EscalationSummary[]>(() => store.value?.state.items ?? (board.value?.columns.value ?? []).flatMap((column) => board.value?.list(column.status.id)?.state.items ?? []));
  /** Whether something other than the tab limits the list; the board has no tab. */
  const filtered = computed(() => isFiltered(table.value ? filters.value : { ...filters.value, state: 'open' }));

  return { teams, allowed, filters, setFilters, clearFilters, filtered, layout, table, setLayout, sort, sorts, heads, orderBy, tickets, store, board, moves, counts, onScreen };
}
