import { computed } from 'vue';
import type { Ref } from 'vue';
import { problemCode } from '../utils/problem';
import type { ScreenState } from '../utils/product-config';
import type { StoredDashboard } from '../utils/report-draft';

/** The address of a page about one dashboard: another thing in the place of its id is no page. */
const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
export const namesDashboard = ({ params }: { readonly params: unknown }): boolean => {
  const { id } = params as { id?: unknown };
  return typeof id === 'string' && UUID.test(id);
};

interface ScreenOfDashboards {
  /** Where the dashboards of its kind are, of a product or of several (ADR-0192 §8); undefined until it is known. */
  readonly url: Ref<string | undefined>;
  readonly state: Ref<ScreenState['state']>;
  readonly code: Ref<string | undefined>;
}

/**
 * The dashboard that the address of a page names, read once the rest of the page is ready, and the state of the page with it. One above the agent's role answers as one that does not exist, and the page
 * says so in its place (`gone`). `fresh`: it is read again each time the page opens, so that it is never written over an old copy.
 */
export function useStoredDashboard<T extends StoredDashboard>(screen: ScreenOfDashboards, { fresh = false }: { readonly fresh?: boolean } = {}) {
  const route = useRoute();
  const api = useApi();
  const id = computed(() => String(route.params.id));
  const url = computed(() => `${screen.url.value}/${id.value}`);
  const ready = computed(() => screen.state.value === 'ready' && screen.url.value !== undefined);
  const { data, error, refresh } = useAsyncData(
    () => `report-dashboard-${fresh ? 'edited' : 'seen'}-${url.value}`,
    () => (ready.value ? api<T>(url.value) : Promise.resolve(null)),
    { watch: [url, ready], ...(fresh ? { getCachedData: () => undefined } : {}) },
  );
  const gone = computed(() => ['REPORT_DASHBOARD_NOT_FOUND', 'NOT_FOUND'].includes(problemCode(error.value)));
  const dashboard = computed<T | undefined>(() => (data.value as T | null | undefined) ?? undefined);
  return {
    id,
    url,
    dashboard,
    gone,
    state: computed<ScreenState['state']>(() => (screen.state.value !== 'ready' ? screen.state.value : error.value && !gone.value ? 'error' : dashboard.value || gone.value ? 'ready' : 'loading')),
    code: computed(() => screen.code.value ?? (error.value ? problemCode(error.value) : undefined)),
    refresh,
  };
}
