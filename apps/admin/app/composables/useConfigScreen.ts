import { computed } from 'vue';
import { runConfigAction } from '../utils/config-actions';
import type { ConfigAction } from '../utils/config-actions';
import { administersProduct } from '../utils/navigation';
import { problemCode } from '../utils/problem';
import { screenState } from '../utils/product-config';

/**
 * What every configuration screen (teams, statuses, topics, customer identity) shares: the product in use, whether the agent administers it, the configuration of that product (the same
 * directory the rest of the panel reads, so a change is seen everywhere at once), the state the screen is in, and `submit`, which sends one action through the BFF, says it worked and reads
 * the configuration again. The screen reads and shows nothing for who is not the product's administrator.
 */
export function useConfigScreen(options: { readonly alsoRefresh?: () => Promise<unknown> } = {}) {
  const { t } = useI18n();
  const api = useApi();
  const { me, products, agent, productId, productList } = useWorkspace();
  const { directory, ready, error, refresh } = useDirectory();

  const entitled = computed(() => agent.value !== undefined && administersProduct(agent.value, productId.value));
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
    directory,
    state: computed(() => screen.value.state),
    code: computed(() => (screen.value.state === 'error' ? screen.value.code : undefined)),
    retry: (): Promise<unknown> => Promise.all([me.refresh(), products.refresh(), refresh()]),
    submit: (action: ConfigAction) =>
      runConfigAction(action, {
        api: (url, request) => api(url, request as never),
        refresh: async () => {
          await refresh();
          await options.alsoRefresh?.();
        },
        notify: (key) => pushToast({ kind: 'success', message: t(key) }),
      }),
  };
}
