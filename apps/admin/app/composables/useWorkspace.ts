import { computed, onMounted, watch } from 'vue';
import type { Ref } from 'vue';
import { isNavigationFailure } from 'vue-router';
import type { AgentMe, Me, Product } from '@tasuke/sdk';
import { administersProduct, buildsDashboards, buildsOrganizationReports, BUILT_ENTRIES, isView, memberOfProduct, navigationSections } from '../utils/navigation';
import type { ProductRef, ProductRole } from '../utils/navigation';
import { listForAnotherProduct, listOfOpenRecord, productInUse, requestedProduct, withoutRequestedProduct } from '../utils/product-address';
import type { PanelAddress } from '../utils/product-address';

/** Dozens of parts of a page use the workspace at the same time: they all wait for the read under way, where Nuxt would cancel it and ask again for each one. */
const ONCE = { dedupe: 'defer' } as const;

/**
 * Who the agent is, which products they work in and which one is in use. The product in use belongs to the tab; the one chosen last is remembered in a cookie (not a secret: an id),
 * where the next tab or visit starts. Nuxt shares the value of a cookie between tabs, so the tab keeps its own: a product chosen in one never changes what is open in another. A product
 * the agent no longer has is forgotten. An address that names a product the agent has (`?product=`, ADR-0074 §2) uses it from the first render, before the layout remembers it
 * (`selectProductFromAddress`). Every caller shares the same fetches through their keys, so the layout and the pages never ask twice.
 */
export function useWorkspace() {
  const api = useApi();
  const route = useRoute();
  const me = useFetch<Me>('/api/me', { key: 'me', $fetch: api });
  const products = useFetch<{ items: Product[] }>('/api/products', { key: 'products', $fetch: api });
  // S9: what the BFF says of this panel; a self-hosted installation (single mode) has its «Instalación» page (ADR-0052 §5). Shared with the pages that ask it, by its key.
  const organization = useFetch('/api/organization', { key: 'panel-organization', $fetch: api });
  const selfHosted = computed(() => (organization.data.value as { mode?: unknown } | null | undefined)?.mode === 'SINGLE');
  /** ADR-0103 §9: the organization's MCP address as the BFF knows the panel's origin (never the browser's address); `undefined` until it answered one. */
  const mcpUrl = computed(() => {
    const value = (organization.data.value as { mcpUrl?: unknown } | null | undefined)?.mcpUrl;
    return typeof value === 'string' ? value : undefined;
  });
  const chosenLast = useCookie<string | undefined>('tasuke_product', { maxAge: 60 * 60 * 24 * 180, sameSite: 'lax', default: () => undefined });
  /** `null`, and not `undefined`, when none was chosen yet: `useState` would read the cookie again on every call. */
  const chosen = useState<string | null>('product-in-use', () => chosenLast.value ?? null);

  const agent = computed<AgentMe | undefined>(() => (me.data.value?.kind === 'AGENT' ? me.data.value : undefined));
  const productList = computed<Product[]>(() => products.data.value?.items ?? []);
  const productId = computed(() => productInUse(productList.value, chosen.value ?? undefined, requestedProduct(route.query)));
  const reportMinimum = useAsyncData(
    () => `satisfaction-report-minimum-${productId.value ?? 'none'}-${agent.value?.id ?? 'none'}`,
    () => readReportMinimumRole(agent.value, productId.value, (url) => api<{ reportMinimumRole: ProductRole }>(url)),
    { watch: [productId, agent], ...ONCE },
  );
  const timeInStatusMinimum = useAsyncData(
    () => `time-in-status-minimum-${productId.value ?? 'none'}-${agent.value?.id ?? 'none'}`,
    () => readTimeInStatusMinimumRole(agent.value, productId.value, (url) => api<{ minimumRole: ProductRole }>(url)),
    { watch: [productId, agent], ...ONCE },
  );
  const dashboards = useAsyncData(
    () => `report-dashboards-any-${productId.value ?? 'none'}-${agent.value?.id ?? 'none'}`,
    () => readHasDashboards(agent.value, productId.value, (url) => api<{ items: unknown[] }>(url)),
    { watch: [productId, agent], ...ONCE },
  );
  const organizationReports = useAsyncData(
    () => `organization-reports-any-${agent.value?.id ?? 'none'}`,
    () => readHasOrganizationReports(agent.value, (url) => api<{ items: unknown[] }>(url)),
    { watch: [agent], ...ONCE },
  );
  const nav = computed(() =>
    agent.value === undefined
      ? { work: null, product: null, platform: null, directory: null }
      : navigationSections(agent.value, productId.value, BUILT_ENTRIES, { installation: selfHosted.value, satisfactionReportMinimumRole: reportMinimum.data.value ?? undefined, timeInStatusMinimumRole: timeInStatusMinimum.data.value ?? undefined, dashboards: dashboards.data.value ?? undefined, organizationReports: organizationReports.data.value ?? undefined }),
  );
  const view = computed(() => (isView(route.params.view) ? route.params.view : undefined));

  return {
    me,
    products,
    agent,
    productList,
    productId,
    /** The product the agent chose, or the one in use while they chose none: what another application starts from (ADR-0170 §8), which has its own list of products. */
    chosenProductId: computed(() => chosen.value ?? productId.value),
    navigation: nav,
    selfHosted,
    mcpUrl,
    /** Whether what the BFF says of the panel is still on its way: until then a self-hosted screen cannot tell it is one. */
    organizationPending: computed(() => organization.status.value === 'pending' || organization.status.value === 'idle'),
    view,
    selectProduct: (id: string): void => {
      chosen.value = id;
      chosenLast.value = id;
    },
  };
}

/**
 * The agent chose a product in the rail. A ticket or an escalation open then is of the product they leave, so it is closed first, back to its list: the people, teams, topics and statuses
 * on offer are those of the product in use, never the ones of that record. A list drops the filters of the product they leave, in place, so going back never returns to them. It is done
 * here and not whenever the product in use changes: the bell and a link that names its product change it to OPEN a record.
 */
export async function switchProduct<T>(
  chosen: string,
  inUse: string | undefined,
  address: PanelAddress<T>,
  act: { readonly select: (id: string) => void } & Readonly<Record<'navigate' | 'replace', (to: { path: string; query: Record<string, T> }) => Promise<unknown>>>,
): Promise<void> {
  if (chosen === inUse) return;
  const closed = listOfOpenRecord(address);
  const list = listForAnotherProduct(address);
  // The agent chose to stay with what they had not saved: the product stays too.
  if (closed !== undefined && isNavigationFailure(await act.navigate(closed))) return;
  if (closed === undefined && list !== undefined) await act.replace(list);
  act.select(chosen);
}

/**
 * ADR-0089 §3: the least role that sees the CSAT report is the product's choice, in its survey settings. Only a member below PRODUCT_ADMIN needs it (the administrator
 * always reaches it, who has no role sees nothing, and neither is read); a failed read leaves it unknown (`null`), which offers no entry.
 */
export async function readReportMinimumRole(
  agent: AgentMe | undefined,
  productId: string | undefined,
  read: (url: string) => Promise<{ readonly reportMinimumRole: ProductRole }>,
): Promise<ProductRole | null> {
  if (agent === undefined || productId === undefined || !memberOfProduct(agent, productId) || administersProduct(agent, productId)) return null;
  try {
    return (await read(`/api/products/${productId}/satisfaction-survey`)).reportMinimumRole;
  } catch {
    return null;
  }
}

/** ADR-0114: the least role that sees the time in status report is its own setting, read the same way as the CSAT one: only a member below PRODUCT_ADMIN needs it, and a failed read leaves it unknown. */
export async function readTimeInStatusMinimumRole(
  agent: AgentMe | undefined,
  productId: string | undefined,
  read: (url: string) => Promise<{ readonly minimumRole: ProductRole }>,
): Promise<ProductRole | null> {
  if (agent === undefined || productId === undefined || !memberOfProduct(agent, productId) || administersProduct(agent, productId)) return null;
  try {
    return (await read(`/api/products/${productId}/time-in-status-report`)).minimumRole;
  } catch {
    return null;
  }
}

/** ADR-0192 §4: whether the product has a report dashboard for this agent, so that the rail never leads to an empty screen. Who builds them has the entry anyway, and a failed read offers none. */
export async function readHasDashboards(agent: AgentMe | undefined, productId: string | undefined, read: (url: string) => Promise<{ readonly items: readonly unknown[] }>): Promise<boolean | null> {
  if (agent === undefined || productId === undefined || !memberOfProduct(agent, productId) || buildsDashboards(agent, productId)) return null;
  try {
    return (await read(`/api/products/${productId}/report-dashboards`)).items.length > 0;
  } catch {
    return null;
  }
}

/** ADR-0192 §8: whether there is a dashboard of several products for this agent. Only the API knows, as it asks a role in each of them; who creates them has the entry anyway. */
export async function readHasOrganizationReports(agent: AgentMe | undefined, read: (url: string) => Promise<{ readonly items: readonly unknown[] }>): Promise<boolean | null> {
  if (agent === undefined || agent.memberships.length === 0 || buildsOrganizationReports(agent)) return null;
  try {
    return (await read('/api/report-dashboards')).items.length > 0;
  } catch {
    return null;
  }
}

/**
 * ADR-0074 §2: a link that names a product (`?product=<id>`, the Slack Home's) selects it once the agent's products are read, when the agent has it; a product they
 * do not have is ignored. Either way the parameter is then dropped from the address (replaced, not added to the history), so the agent's later choice of product
 * is not overridden by a stale address. Nothing is decided while the products are unread (a failed read leaves the address as it is, harmlessly).
 */
export function selectProductFromAddress(
  query: Ref<Readonly<Record<string, unknown>>>,
  products: Ref<readonly ProductRef[] | undefined>,
  act: { readonly select: (id: string) => void; readonly replaceQuery: (query: Record<string, unknown>) => Promise<unknown> },
): void {
  watch(
    [query, products],
    ([current, list]) => {
      const requested = requestedProduct(current);
      if (requested === undefined || list === undefined) return;
      if (list.some((product) => product.id === requested)) act.select(requested);
      void act.replaceQuery(withoutRequestedProduct(current));
    },
    { immediate: true },
  );
}

/**
 * The layout's wiring of `selectProductFromAddress` (R3 review): never during setup or outside the browser, only once the layout is mounted on the client, so
 * selecting a product and replacing the address never happen while the page is still being set up or hydrated.
 */
export function selectProductFromAddressOnClient(
  query: Ref<Readonly<Record<string, unknown>>>,
  products: Ref<readonly ProductRef[] | undefined>,
  act: { readonly select: (id: string) => void; readonly replaceQuery: (query: Record<string, unknown>) => Promise<unknown> },
  env: { readonly client: boolean; readonly onMounted: (hook: () => void) => void } = { client: import.meta.client, onMounted },
): void {
  if (!env.client) return;
  env.onMounted(() => selectProductFromAddress(query, products, act));
}

/** Replaces the address's parameters, staying on the same path with the same hash (a link to `#escalations` keeps it). */
export function replaceQueryOf(
  router: { replace(to: { path: string; query: Record<string, unknown>; hash: string }): Promise<unknown> },
  route: { readonly path: string; readonly hash: string },
): (query: Record<string, unknown>) => Promise<unknown> {
  return (query) => router.replace({ path: route.path, query, hash: route.hash });
}
