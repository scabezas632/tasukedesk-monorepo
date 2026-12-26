import { ref } from 'vue';
import type { CreateComponentGroupRequest, CreateServiceComponentRequest, ServiceCatalog, UpdateComponentGroupRequest, UpdateServiceComponentRequest } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';
import { withOrder } from '../utils/service-catalog';
import { pushToast } from '../utils/toasts';

/** Everything the page of components changes (ADR-0173 §3). */
export type CatalogAction =
  | { readonly kind: 'group.add'; readonly body: CreateComponentGroupRequest }
  | { readonly kind: 'group.change'; readonly id: string; readonly body: UpdateComponentGroupRequest }
  | { readonly kind: 'group.remove'; readonly id: string }
  | { readonly kind: 'group.order'; readonly groupIds: string[] }
  | { readonly kind: 'component.add'; readonly body: CreateServiceComponentRequest }
  | { readonly kind: 'component.change'; readonly id: string; readonly body: UpdateServiceComponentRequest }
  | { readonly kind: 'component.remove'; readonly id: string }
  | { readonly kind: 'component.order'; readonly groupId: string | null; readonly componentIds: string[] };

export type CatalogOutcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
export type SubmitCatalog = (action: CatalogAction) => Promise<CatalogOutcome>;

const path = (collection: 'component-groups' | 'service-components', id: string): string => `/api/${collection}/${encodeURIComponent(id)}`;

function requestOf(action: CatalogAction): { url: string; method: 'POST' | 'PUT' | 'DELETE'; body?: object; toast?: string } {
  switch (action.kind) {
    case 'group.add':
      return { url: '/api/component-groups', method: 'POST', body: action.body, toast: 'groupAdded' };
    case 'group.change':
      return { url: path('component-groups', action.id), method: 'PUT', body: action.body, toast: 'groupChanged' };
    case 'group.remove':
      return { url: path('component-groups', action.id), method: 'DELETE', toast: 'groupRemoved' };
    case 'group.order':
      return { url: '/api/component-groups/order', method: 'PUT', body: { groupIds: action.groupIds } };
    case 'component.add':
      return { url: '/api/service-components', method: 'POST', body: action.body, toast: 'componentAdded' };
    case 'component.change':
      return { url: path('service-components', action.id), method: 'PUT', body: action.body, toast: 'componentChanged' };
    case 'component.remove':
      return { url: path('service-components', action.id), method: 'DELETE', toast: 'componentRemoved' };
    case 'component.order':
      return { url: '/api/service-components/order', method: 'PUT', body: { groupId: action.groupId, componentIds: action.componentIds } };
  }
}

/** What someone else changed meanwhile, the widgets too: what is on screen is read again. */
const STALE = new Set(['CONCURRENT_MODIFICATION', 'COMPONENT_GROUP_NOT_FOUND', 'SERVICE_COMPONENT_NOT_FOUND', 'WIDGET_NOT_AVAILABLE', 'VISIBILITY_REQUIRED']);

/** The catalog of the organization and the one way to change it. A new order shows at once and is put back when the API refuses it. */
export function useServiceCatalog() {
  const api = useApi();
  const { t } = useI18n();
  const { data, error, refresh } = useAsyncData('service-catalog', () => api<ServiceCatalog>('/api/service-components'));
  const reread = async (): Promise<void> => {
    try {
      await refresh();
    } catch {
      // What is on screen catches up with the next reading.
    }
  };

  const submit: SubmitCatalog = async (action) => {
    const { url, method, body, toast } = requestOf(action);
    const before = data.value;
    const ordered = before ? withOrder(before, action) : before;
    if (ordered !== before) data.value = ordered;
    try {
      await api(url, body === undefined ? { method } : { method, body: body as Record<string, unknown> });
    } catch (failure) {
      if (ordered !== before) data.value = before;
      const code = problemCode(failure);
      if (STALE.has(code)) await reread();
      return { ok: false, code };
    }
    await reread();
    if (toast !== undefined) pushToast({ kind: 'success', message: t(`shirase.components.toast.${toast}`) });
    return { ok: true };
  };

  return { data, error, refresh, submit };
}

/** The state of one dialog: whether its request is on its way, and the code of the last refusal, so it stays open with what was typed. */
export function useCatalogDialog(submit: SubmitCatalog) {
  const busy = ref(false);
  const code = ref<string>();
  return {
    busy,
    code,
    reset(): void {
      busy.value = false;
      code.value = undefined;
    },
    async run(action: CatalogAction): Promise<boolean> {
      if (busy.value) return false;
      busy.value = true;
      code.value = undefined;
      const outcome = await submit(action);
      busy.value = false;
      if (!outcome.ok) code.value = outcome.code;
      return outcome.ok;
    },
  };
}
