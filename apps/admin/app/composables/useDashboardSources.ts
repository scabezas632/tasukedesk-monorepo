import { computed } from 'vue';
import { administersProduct, buildsDashboards } from '../utils/navigation';
import { useInternalRequestProducts } from '../utils/internal-request-products';
import { problemCode } from '../utils/problem';
import type { DraftSources } from '../utils/report-draft';
import { useCustomFieldCatalog } from './useCustomFieldCatalog';
import { useProductAliases } from './useProductAliases';

/**
 * What both pages of the editor of a dashboard need (ADR-0192 §4): the product in use, whether the agent builds its dashboards, and the names behind what a card is grouped and filtered by. The other
 * products are the ones an internal request may go to and the ones the agent works in: without the first list, the second one is still there.
 */
export function useDashboardSources() {
  const { t } = useI18n();
  const { agent, productList } = useWorkspace();
  const screen = useConfigScreen({ entitled: 'member' });
  const { productId, productName, directory, meId } = screen;
  const fields = useCustomFieldCatalog(productId);
  const aliases = useProductAliases(computed(() => (screen.state.value === 'ready' ? productId.value : undefined)));
  const targets = useInternalRequestProducts(computed(() => productId.value ?? ''), computed(() => screen.state.value === 'ready'));

  const builds = computed(() => agent.value !== undefined && buildsDashboards(agent.value, productId.value));
  const failure = computed(() => fields.error.value ?? undefined);
  const state = computed(() => {
    if (screen.state.value !== 'ready') return screen.state.value;
    if (!builds.value) return 'forbidden';
    // Without the aliases, one that a card names would be said to be gone.
    if (failure.value !== undefined || aliases.status.value === 'error') return 'error';
    return fields.ready.value && aliases.status.value === 'ready' ? 'ready' : 'loading';
  });
  const sources = computed((): DraftSources => {
    const products = new Map([...productList.value, ...(targets.value ?? [])].filter(({ id }) => id !== productId.value).map(({ id, name }) => [id, { id, name }]));
    return { directory: directory.value, fields: fields.catalog.value?.fields ?? [], aliases: aliases.aliases.value, products: [...products.values()], meId: meId.value };
  });
  return {
    /** Where the dashboards of the product are. */
    list: computed(() => (productId.value === undefined ? undefined : `/api/products/${productId.value}/report-dashboards`)),
    productName,
    state,
    code: computed(() => screen.code.value ?? (failure.value === undefined ? undefined : problemCode(failure.value))),
    forbidden: computed(() => ({ title: t('analytics.dashboards.editor.notBuilder.title'), text: t('analytics.dashboards.editor.notBuilder.text', { product: productName.value }) })),
    administers: computed(() => agent.value !== undefined && administersProduct(agent.value, productId.value)),
    sources,
    retry: (): Promise<unknown> => Promise.all([screen.retry(), fields.refresh(), aliases.read()]),
  };
}
