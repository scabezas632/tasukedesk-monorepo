import { ref } from 'vue';
import type { ChangeMonitoringConnectionRequest, MonitoredServiceList, MonitoringConnection, MonitoringKeyRotated } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';
import { pushToast } from '../utils/toasts';
import { useBulletinCatalog, useKept } from './useBulletins';

/** Everything the page of a connection changes (ADR-0173 §6). Each one rejects with the refusal of the API. */
export interface ConnectionActions {
  change(body: ChangeMonitoringConnectionRequest): Promise<void>;
  /** `keyPrefix`, here and below, is the one of the current key as the person saw it when asking. */
  rotate(keyPrefix: string): Promise<MonitoringKeyRotated>;
  endPrevious(keyPrefix: string): Promise<void>;
  revoke(): Promise<void>;
}

/**
 * One connection and the ways to change it; after each, and after a refusal that says it changed meanwhile, it is read again. A failed reading keeps what is on screen: the page holds the
 * dialog of a new key, which is shown only once.
 */
export function useMonitoringConnection(id: string) {
  const api = useApi();
  const { t } = useI18n();
  const url = `/api/monitoring/connections/${encodeURIComponent(id)}`;
  const { data, error, refresh } = useKept(() => api<MonitoringConnection>(url));
  async function send<T>(path: string, method: 'POST' | 'PUT' | 'DELETE', body?: object): Promise<T> {
    try {
      const answer: unknown = await api(`${url}${path}`, body === undefined ? { method } : { method, body: body as Record<string, unknown> });
      return answer as T;
    } catch (failure) {
      if (['CONCURRENT_MODIFICATION', 'MONITORING_CONNECTION_REVOKED', 'MONITORING_CONNECTION_NOT_FOUND'].includes(problemCode(failure))) await refresh();
      throw failure;
    }
  }
  async function done(toast: string, sent: Promise<unknown>): Promise<void> {
    await sent;
    await refresh();
    pushToast({ kind: 'success', message: t(`shirase.monitoring.toast.${toast}`) });
  }
  const actions: ConnectionActions = {
    change: (body) => done('changed', send('', 'PUT', body)),
    async rotate(keyPrefix) {
      const rotated = await send<MonitoringKeyRotated>('/key-rotation', 'POST', { keyPrefix });
      void refresh(); // the new key is shown only now: it does not wait for another reading
      return rotated;
    },
    endPrevious: (keyPrefix) => done('cut', send(`/previous-key?keyPrefix=${encodeURIComponent(keyPrefix)}`, 'DELETE')),
    revoke: () => done('revoked', send('/revocation', 'POST')),
  };
  return { data, error, refresh, actions };
}

/** What changes the services of the monitoring (ADR-0173 §7). Each one rejects with the refusal of the API. */
export interface ServiceActions {
  add(names: string[], componentIds: string[]): Promise<void>;
  assign(serviceId: string, componentIds: string[]): Promise<void>;
  remove(serviceId: string): Promise<void>;
}

/** The services and the components they may affect. After a change, and after a refusal, both are read again: what was refused may be gone from either. */
export function useMonitoredServices() {
  const api = useApi();
  const { t } = useI18n();
  const url = '/api/monitoring/services';
  const services = useKept(() => api<MonitoredServiceList>(url));
  const catalog = useBulletinCatalog();
  const refresh = (): Promise<unknown> => Promise.all([services.refresh(), catalog.refresh()]);
  async function send(toast: string, path: string, method: 'POST' | 'PUT' | 'DELETE', body?: Record<string, unknown>, count = 1): Promise<void> {
    try {
      await api(`${url}${path}`, body === undefined ? { method } : { method, body });
    } finally {
      await refresh();
    }
    pushToast({ kind: 'success', message: t(`shirase.monitoring.toast.${toast}`, { count }, count) });
  }
  const one = (serviceId: string): string => `/${encodeURIComponent(serviceId)}`;
  const actions: ServiceActions = {
    add: (names, componentIds) => send('servicesAdded', '', 'POST', { names, componentIds }, names.length),
    assign: (serviceId, componentIds) => send('serviceSaved', `${one(serviceId)}/components`, 'PUT', { componentIds }),
    remove: (serviceId) => send('serviceRemoved', one(serviceId), 'DELETE'),
  };
  return { services, catalog, refresh, actions };
}

/** One request at a time of a form or a dialog, and the code of its last refusal. It imports nothing from Nuxt. */
export function useMonitoringAction() {
  const busy = ref(false);
  const code = ref<string>();
  return {
    busy,
    code,
    reset(): void {
      code.value = undefined;
    },
    async run(action: () => Promise<unknown>): Promise<boolean> {
      if (busy.value) return false;
      busy.value = true;
      code.value = undefined;
      try {
        await action();
        return true;
      } catch (failure) {
        code.value = problemCode(failure);
        return false;
      } finally {
        busy.value = false;
      }
    },
  };
}
