import { computed } from 'vue';
import type { AgentMe, Product } from '@tasuke/sdk';
import { isView, navigation, pickProduct } from '../utils/navigation';

/**
 * Who the agent is, which products they work in and which one is in use. The product in use is remembered in a cookie (not a secret: an id); a product the agent no longer has is
 * forgotten. Every caller shares the same fetches through their keys, so the layout and the pages never ask twice.
 */
export function useWorkspace() {
  const api = useApi();
  const route = useRoute();
  const me = useFetch('/api/me', { key: 'me', $fetch: api });
  const products = useFetch('/api/products', { key: 'products', $fetch: api });
  const preferred = useCookie<string | undefined>('tasuke_product', { maxAge: 60 * 60 * 24 * 180, sameSite: 'lax', default: () => undefined });

  const agent = computed<AgentMe | undefined>(() => (me.data.value?.kind === 'AGENT' ? me.data.value : undefined));
  const productList = computed<Product[]>(() => products.data.value?.items ?? []);
  const productId = computed(() => pickProduct(productList.value, preferred.value));
  const nav = computed(() => (agent.value === undefined ? { product: null, platform: null, directory: null } : navigation(agent.value, productId.value)));
  const view = computed(() => (isView(route.params.view) ? route.params.view : undefined));

  return {
    me,
    products,
    agent,
    productList,
    productId,
    navigation: nav,
    view,
    selectProduct: (id: string): void => {
      preferred.value = id;
    },
  };
}
