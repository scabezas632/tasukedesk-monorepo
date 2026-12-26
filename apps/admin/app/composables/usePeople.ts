import { computed, onScopeDispose, ref, watch } from 'vue';
import type { Agent } from '@tasuke/sdk';
import { APPLICATION_API_CODES } from '../utils/applications';
import type { ApplicationId } from '../utils/applications';
import { SEARCH_DEBOUNCE_MS, cleanSearch, createDebounce } from '../utils/contacts';
import { createPagedList } from '../utils/paged-list';
import type { ProductChoice } from '../utils/platform-admin';
import { platformScreenState } from '../utils/platform-screen';
import { problemCode } from '../utils/problem';

const PAGE = 50;
const SEARCH = '/api/agents/search';

/**
 * «Personas»: the people of the organization, found by name and narrowed by any application and any product, always through the search (a POST), so the text of a
 * search never travels in an address: it lives in this page only. Nothing is asked of the API for who is not a platform administrator. Once a first page was read the screen
 * stays, and another search loads or fails in place of the list (`loading`, `error`). `submit` sends one action and reads the first page again.
 */
export function usePeople() {
  const api = useApi();
  const { me, products: workspaceProducts, agent } = useWorkspace();
  const entitled = computed(() => agent.value?.platformAdmin === true);
  const catalog = useAsyncData(
    'platform-products',
    () => (entitled.value ? api<{ items: ProductChoice[] }>('/api/platform/products') : Promise.resolve(null)),
    { watch: [entitled] },
  );

  const search = ref('');
  const application = ref<ApplicationId | ''>('');
  const productId = ref('');
  const searched = ref('');
  const debounce = createDebounce((text: string) => (searched.value = text), SEARCH_DEBOUNCE_MS);
  watch(search, (text) => debounce.call(text));
  onScopeDispose(debounce.cancel);

  const filters = computed(() => {
    const q = cleanSearch(searched.value);
    return {
      ...(q === undefined ? {} : { q }),
      ...(application.value === '' ? {} : { application: APPLICATION_API_CODES[application.value] }),
      // ADR-0173 §9: the role of Shirase has no product.
      ...(productId.value === '' || application.value === 'shirase' ? {} : { productId: productId.value }),
    };
  });
  let asked: typeof filters.value = {};
  // The paged list keeps only the answer to the last thing asked; it pages with an address, of which only the page and the cursor are read back into the body.
  const list = createPagedList<Agent>({
    url: SEARCH,
    limit: PAGE,
    api: <T>(url: string) => {
      const paging = new URLSearchParams(url.slice(url.indexOf('?')));
      const cursor = paging.get('cursor');
      return api<T>(SEARCH, { method: 'POST', body: { ...asked, limit: PAGE, ...(cursor === null ? {} : { cursor }) } }) as Promise<T>;
    },
  });
  watch(
    [entitled, () => JSON.stringify(filters.value)],
    () => {
      if (!entitled.value) return;
      asked = filters.value;
      void list.load({});
    },
    { immediate: true },
  );

  const read = ref(false);
  watch(
    () => list.state.status,
    (status) => {
      if (status === 'ready') read.value = true;
    },
    { immediate: true },
  );

  const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
  const screen = computed(() =>
    platformScreenState({
      workspaceLoading: me.status.value === 'pending' && agent.value === undefined,
      workspaceError: failure(me.error.value ?? workspaceProducts.error.value),
      entitled: entitled.value,
      dataError: failure(catalog.error.value) ?? (read.value ? undefined : failure(list.state.error)),
      dataReady: (read.value || list.state.status === 'ready') && catalog.data.value !== null && catalog.data.value !== undefined,
    }),
  );
  const listRead = (): Promise<void> | undefined => {
    if (list.state.status === 'error') return list.load();
    return list.state.stale || list.state.loadMoreError !== undefined ? list.reload() : undefined;
  };

  return {
    agent,
    agents: computed(() => list.state.items),
    search,
    application,
    productId,
    products: computed(() => catalog.data.value?.items ?? []),
    screen,
    loading: computed(() => read.value && list.state.status === 'loading'),
    error: computed(() => (read.value && list.state.status === 'error' ? failure(list.state.error) : undefined)),
    hasMore: computed(() => list.state.nextCursor !== null),
    loadingMore: computed(() => list.state.loadingMore),
    loadMoreError: computed(() => failure(list.state.loadMoreError)),
    /** The rows on screen are the last ones read: a reload after an action failed. */
    stale: computed(() => list.state.stale),
    submit: useConfigSubmit(() => list.reload()),
    retry: (): Promise<unknown> => Promise.all([me.refresh(), catalog.refresh(), entitled.value ? listRead() : undefined]),
    loadMore: (): Promise<void> => list.loadMore(),
    reload: (): Promise<void> => list.reload(),
  };
}
