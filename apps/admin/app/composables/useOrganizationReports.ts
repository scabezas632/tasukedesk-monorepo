import { computed } from 'vue';
import { problemCode } from '../utils/problem';
import { platformScreenState } from '../utils/platform-screen';
import type { ScreenState } from '../utils/product-config';
import { useInternalRequestProducts } from '../utils/internal-request-products';
import { administersProduct, buildsDashboards } from '../utils/navigation';
import type { DraftSources, OrganizationReportSources, ReportableProduct } from '../utils/report-draft';
import { EMPTY_DIRECTORY } from '../utils/directory';

/** Where the dashboards of several products are in the panel, and in its server (ADR-0192 §8). */
export const ORGANIZATION_REPORTS = '/platform/reports';
export const ORGANIZATION_REPORTS_URL = '/api/report-dashboards';

/**
 * What the pages of the dashboards of several products share (ADR-0192 §8): the state of the screen, the names of the products and the words for who has no role in any. Which ones an agent sees is for
 * the API to say, as it takes a role in each of their products; administering the organization gives none.
 */
export function useOrganizationReports() {
  const { t, locale } = useI18n();
  const { me, products, agent, productList } = useWorkspace();
  const failure = computed<unknown>(() => me.error.value ?? products.error.value);
  const screen = computed<ScreenState>(() =>
    platformScreenState({
      workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || (products.status.value === 'pending' && productList.value.length === 0),
      workspaceError: failure.value === undefined || failure.value === null ? undefined : problemCode(failure.value),
      entitled: agent.value !== undefined && agent.value.memberships.length > 0,
      dataError: undefined,
      dataReady: true,
    }),
  );
  const nameOf = (productId: string | undefined): string => productList.value.find(({ id }) => id === productId)?.name ?? t('analytics.dashboards.key.gone');
  const SHOWN = 3;
  return {
    agent,
    url: computed(() => ORGANIZATION_REPORTS_URL),
    state: computed(() => screen.value.state),
    code: computed(() => (screen.value.state === 'error' ? screen.value.code : undefined)),
    forbidden: computed(() => ({ title: t('analytics.organizationDashboards.notMember.title'), text: t('analytics.organizationDashboards.notMember.text') })),
    nameOf,
    /** The products of a dashboard in a line: the first ones by their name, and how many more there are. */
    namesOf: (productIds: readonly string[]): string => {
      const listed = (names: readonly string[], type: 'conjunction' | 'unit'): string => new Intl.ListFormat(locale.value, { type, style: type === 'unit' ? 'short' : 'long' }).format(names);
      if (productIds.length <= SHOWN + 1) return listed(productIds.map(nameOf), 'conjunction');
      return t('analytics.organizationDashboards.more', { names: listed(productIds.slice(0, SHOWN).map(nameOf), 'unit'), count: productIds.length - SHOWN });
    },
    retry: (): Promise<unknown> => Promise.all([me.refresh(), products.refresh()]),
  };
}

/** What both pages of the editor need besides: the products the agent may put in a dashboard, where they are a supervisor or above, and the names behind what a card is grouped and filtered by. */
export function useOrganizationReportSources() {
  const { t } = useI18n();
  const api = useApi();
  const { productList } = useWorkspace();
  const screen = useOrganizationReports();
  const { agent } = screen;
  const ready = computed(() => screen.state.value === 'ready');

  const reportable = computed<ReportableProduct[]>(() =>
    productList.value.flatMap(({ id, name }) => (agent.value !== undefined && buildsDashboards(agent.value, id) ? [{ id, name, administers: administersProduct(agent.value, id) }] : [])),
  );
  const builds = computed(() => reportable.value.length > 0);
  const { data, error, refresh } = useAsyncData(
    () => `organization-report-sources-${agent.value?.id ?? 'none'}`,
    () => (ready.value && builds.value ? api<OrganizationReportSources>(`${ORGANIZATION_REPORTS_URL}/sources`) : Promise.resolve(null)),
    { watch: [ready, builds] },
  );
  const targets = useInternalRequestProducts(computed(() => ''), computed(() => ready.value && builds.value));
  const state = computed<ScreenState['state']>(() => {
    if (!ready.value) return screen.state.value;
    if (!builds.value) return 'forbidden';
    return error.value ? 'error' : data.value ? 'ready' : 'loading';
  });
  return {
    agent,
    url: screen.url,
    products: reportable,
    sources: computed((): DraftSources => {
      const { companies = [], teams = [], fields = [], aliases = [] } = data.value ?? {};
      const products = new Map([...productList.value, ...(targets.value ?? [])].map(({ id, name }) => [id, { id, name }]));
      return { directory: { ...EMPTY_DIRECTORY, companies, teams }, fields, aliases, products: [...products.values()] };
    }),
    state,
    code: computed(() => screen.code.value ?? (error.value ? problemCode(error.value) : undefined)),
    forbidden: computed(() => (screen.state.value === 'forbidden' ? screen.forbidden.value : { title: t('analytics.organizationDashboards.editor.notBuilder.title'), text: t('analytics.organizationDashboards.editor.notBuilder.text') })),
    retry: (): Promise<unknown> => Promise.all([screen.retry(), refresh()]),
  };
}
