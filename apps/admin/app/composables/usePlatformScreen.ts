import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { ApplicationId } from '../utils/applications';
import { createPagedList } from '../utils/paged-list';
import { platformScreenState } from '../utils/platform-screen';
import type { ProductChoice } from '../utils/platform-admin';
import { problemCode } from '../utils/problem';

const PAGE = 50;

/**
 * What the platform screens with a long list (agents, API keys) share: whether the agent is a platform administrator, the products to name and to filter by, the list read page by page for
 * the product filter, the state the screen is in and `submit`, which sends one action and reads the first page again. Nothing is asked of the API for who is not entitled. The data is held
 * by the page, so it goes with it when the agent leaves; the products are a keyed fetch, which `forgetAgentData` clears.
 * `application` (ADR-0170 §9) says which roles the product filter looks at: with a product it lists who has one in it there; with none, everybody, whichever the application.
 */
export function usePlatformScreen<T extends { readonly id: string }>(url: string, application?: Ref<ApplicationId>) {
  const api = useApi();
  const { me, products: workspaceProducts, agent } = useWorkspace();
  const entitled = computed(() => agent.value?.platformAdmin === true);

  const catalog = useAsyncData(
    'platform-products',
    () => (entitled.value ? api<{ items: ProductChoice[] }>('/api/platform/products') : Promise.resolve(null)),
    { watch: [entitled] },
  );
  const list = createPagedList<T>({ api: api, url, limit: PAGE });
  const filter = ref('');
  const rolesIn = computed(() => (filter.value !== '' && application?.value === 'dojo' ? 'KNOWLEDGE' : undefined));
  watch(
    [entitled, filter, rolesIn],
    ([allowed, productId, inApplication]) => {
      if (allowed) void list.load({ productId, application: inApplication });
    },
    { immediate: true },
  );

  const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
  const workspaceFailure = computed<unknown>(() => me.error.value ?? workspaceProducts.error.value);
  const screen = computed(() =>
    platformScreenState({
      workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
      workspaceError: failure(workspaceFailure.value),
      entitled: entitled.value,
      dataError: failure(catalog.error.value) ?? failure(list.state.error),
      dataReady: list.state.status === 'ready' && catalog.data.value !== null && catalog.data.value !== undefined,
    }),
  );

  const listRead = (): Promise<void> | undefined => {
    if (list.state.status === 'error') return list.load();
    return list.state.stale || list.state.loadMoreError !== undefined ? list.reload() : undefined;
  };

  return {
    agent,
    list,
    filter,
    products: computed(() => catalog.data.value?.items ?? []),
    screen,
    submit: useConfigSubmit(() => list.reload()),
    // Retry asks again for who the agent is and for the products; the list is read again here only for an agent who is entitled and whose list is not to be trusted: its read failed (`status` is
    // `error`: read from scratch), a reload failed (`stale`: the rows may be old) or the next page could not be added (`loadMoreError`: the rows are incomplete), both read from the first page
    // with the rows on screen meanwhile. One read in every case. For an agent who becomes known through the retry, the watch above owns the read: it fires when `entitled` turns true, and a
    // second read here would double it.
    retry: (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), entitled.value ? listRead() : undefined]),
    /** The rows on screen are the last ones read: a reload after an action failed. */
    stale: computed(() => list.state.stale),
    loadMoreError: computed(() => failure(list.state.loadMoreError)),
  };
}
