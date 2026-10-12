import { computed } from 'vue';
import type { AgentMe, Product } from '@tasuke/sdk';
import { BUILT_ENTRIES, isView, navigation, pickProduct } from '../utils/navigation';

/**
 * Who the agent is, which products they work in and which one is in use. The product in use is remembered in a cookie (not a secret: an id); a product the agent no longer has is
 * forgotten. Every caller shares the same fetches through their keys, so the layout and the pages never ask twice.
 */
export function useWorkspace() {
  const api = useApi();
  const route = useRoute();
  const me = useFetch('/api/me', { key: 'me', $fetch: api });
  const products = useFetch('/api/products', { key: 'products', $fetch: api });
  // S9: what the BFF says of this panel; a self-hosted installation (single mode) has its «Instalación» page (ADR-0052 §5). Shared with the pages that ask it, by its key.
  const organization = useFetch('/api/organization', { key: 'panel-organization', $fetch: api });
  const selfHosted = computed(() => (organization.data.value as { mode?: unknown } | null | undefined)?.mode === 'SINGLE');
  const preferred = useCookie<string | undefined>('tasuke_product', { maxAge: 60 * 60 * 24 * 180, sameSite: 'lax', default: () => undefined });

  const agent = computed<AgentMe | undefined>(() => (me.data.value?.kind === 'AGENT' ? me.data.value : undefined));
  const productList = computed<Product[]>(() => products.data.value?.items ?? []);
  const productId = computed(() => pickProduct(productList.value, preferred.value));
  const nav = computed(() => (agent.value === undefined ? { product: null, platform: null, directory: null } : navigation(agent.value, productId.value, BUILT_ENTRIES, { installation: selfHosted.value })));
  const view = computed(() => (isView(route.params.view) ? route.params.view : undefined));

  return {
    me,
    products,
    agent,
    productList,
    productId,
    navigation: nav,
    selfHosted,
    /** Whether what the BFF says of the panel is still on its way: until then a self-hosted screen cannot tell it is one. */
    organizationPending: computed(() => organization.status.value === 'pending' || organization.status.value === 'idle'),
    view,
    selectProduct: (id: string): void => {
      preferred.value = id;
    },
  };
}
