import { computed } from 'vue';
import { administersProduct, memberOfProduct } from '../utils/navigation';
import { problemCode } from '../utils/problem';
import { screenState } from '../utils/product-config';

/**
 * What every configuration screen (teams, statuses, topics, customer identity) shares: the product in use, whether the agent administers it, the configuration of that product (the same
 * directory the rest of the panel reads, so a change is seen everywhere at once), the state the screen is in, and `submit`, which sends one action through the BFF, says it worked and reads
 * the configuration again. The screen reads and shows nothing for who is not the product's administrator, or, with `entitled: 'member'`, for who has no role in the product
 * (a screen whose API read decides the rest, as the CSAT report does, ADR-0089 §3).
 */
export function useConfigScreen(options: { readonly alsoRefresh?: () => Promise<unknown>; readonly entitled?: 'admin' | 'member' } = {}) {
  const { me, products, agent, productId, productList } = useWorkspace();
  const { directory, ready, error, refresh } = useDirectory();

  const administers = computed(() => agent.value !== undefined && administersProduct(agent.value, productId.value));
  const entitled = computed(() => (options.entitled === 'member' ? agent.value !== undefined && memberOfProduct(agent.value, productId.value) : administers.value));
  const productName = computed(() => productList.value.find((product) => product.id === productId.value)?.name ?? '');
  const workspaceFailure = computed<unknown>(() => me.error.value ?? products.error.value);
  const workspaceLoading = computed(() => (me.status.value === 'pending' && agent.value === undefined) || (products.status.value === 'pending' && productList.value.length === 0));

  const screen = computed(() =>
    screenState({
      workspaceLoading: workspaceLoading.value,
      workspaceError: workspaceFailure.value === undefined || workspaceFailure.value === null ? undefined : problemCode(workspaceFailure.value),
      hasProduct: productId.value !== undefined,
      entitled: entitled.value,
      directoryError: error.value === undefined || error.value === null ? undefined : problemCode(error.value),
      directoryReady: ready.value,
    }),
  );

  return {
    productId,
    productName,
    /** ADR-0134 §3: the logged-in agent, who goes first in the screen's agent choices. */
    meId: computed(() => agent.value?.id),
    administers,
    directory,
    state: computed(() => screen.value.state),
    code: computed(() => (screen.value.state === 'error' ? screen.value.code : undefined)),
    retry: (): Promise<unknown> => Promise.all([me.refresh(), products.refresh(), refresh()]),
    submit: useConfigSubmit(async () => {
      await refresh();
      await options.alsoRefresh?.();
    }),
  };
}
