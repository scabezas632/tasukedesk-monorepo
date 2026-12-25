import { computed, watch } from 'vue';
import type { KnowledgeProduct, KnowledgeProductList } from '@tasuke/sdk';
import { productInUse } from '../utils/product-address';

/**
 * ADR-0170 §8, §9: the products the agent has in Dojo, with what they may do in each, and the one in use: the one chosen in the panel, whichever the application, when they have it here.
 * Read only while Dojo is open, and once: every caller shares the read through its key.
 */
export function useDojo() {
  const api = useApi();
  const { application } = usePanelApplication();
  const { chosenProductId } = useWorkspace();
  const catalog = useFetch<KnowledgeProductList>('/api/knowledge/products', { key: 'knowledge-products', $fetch: api, immediate: false });
  watch(
    [application, catalog.status],
    ([open, status]) => {
      if (open === 'dojo' && status === 'idle') void catalog.execute();
    },
    { immediate: true },
  );
  const products = computed<KnowledgeProduct[]>(() => catalog.data.value?.items ?? []);
  const productId = computed(() => productInUse(products.value, chosenProductId.value, undefined));
  return {
    catalog,
    products,
    productId,
    product: computed(() => products.value.find((product) => product.id === productId.value)),
    /** Whether this installation keeps videos for its articles (ADR-0170 §1). */
    videos: computed(() => catalog.data.value?.videos === true),
  };
}
