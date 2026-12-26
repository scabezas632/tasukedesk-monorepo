import { computed, watch } from 'vue';
import type { Ref } from 'vue';
import type { KnowledgeProduct, KnowledgeProductList } from '@tasuke/sdk';
import { productDetour } from '../utils/applications';
import { dojoSections } from '../utils/navigation';
import type { SectionNavigation } from '../utils/navigation';
import { productInUse, requestedProduct } from '../utils/product-address';

/**
 * ADR-0170 §8, §9: the products the agent has in Dojo, with what they may do in each, and the one in use: the one chosen in the panel, whichever the application, when they have it here.
 * Read only while Dojo is open, and once: every caller shares the read through its key.
 */
export function useDojo() {
  const api = useApi();
  const route = useRoute();
  const { application } = usePanelApplication();
  const { agent, chosenProductId, productId: deskProductId } = useWorkspace();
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
    /** What its menu shares with the one of Desk, for the product in use here. */
    navigation: computed<SectionNavigation>(() => (agent.value === undefined ? { work: null, product: null, platform: null, directory: null } : dojoSections(agent.value, productId.value))),
    /** Where to take an agent whose page is about another product than the one in use here. An address that names its product is not judged until the layout has chosen it. */
    detour: computed(() =>
      requestedProduct(route.query) === undefined ? productDetour({ application: application.value, path: route.path, productId: productId.value, deskProductId: deskProductId.value }) : undefined,
    ),
    /** Whether this installation keeps videos for its articles (ADR-0170 §1). */
    videos: computed(() => catalog.data.value?.videos === true),
  };
}

/** The layout's: a product created, renamed or deactivated in the panel is so in Dojo too, which keeps its own list; one it never read it will read when it opens. */
export function followProducts(products: Ref<unknown>, catalog: { readonly status: Ref<string>; readonly refresh: () => Promise<unknown> }): void {
  watch(products, (list, before) => {
    if (list && before && catalog.status.value !== 'idle') void catalog.refresh();
  });
}
