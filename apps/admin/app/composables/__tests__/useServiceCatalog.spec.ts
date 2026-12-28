import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { ServiceCatalog } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { toasts } from '../../utils/toasts';
import { useServiceCatalog } from '../useServiceCatalog';

const stored: ServiceCatalog = {
  widgets: [],
  groups: [
    { id: 'g1', name: 'iBuilder', visibility: { kind: 'ALL' }, onStatusPage: false, state: 'OPERATIONAL', components: [{ id: 'c1', name: 'Ingreso', state: 'OPERATIONAL' }, { id: 'c2', name: 'Asistencia', state: 'OPERATIONAL' }] },
    { id: 'g2', name: 'Agilice', visibility: { kind: 'ALL' }, onStatusPage: false, state: 'OPERATIONAL', components: [] },
  ],
  components: [],
  ungroupedOnStatusPage: false,
};
let api: ReturnType<typeof vi.fn>;
let reads: number;

beforeEach(() => {
  reads = 0;
  toasts.value = [];
  api = vi.fn(() => Promise.resolve(undefined));
  Object.assign(globalThis, {
    useApi: () => api,
    useAsyncData: () => ({ data: ref(structuredClone(stored)), error: ref(undefined), refresh: vi.fn(() => Promise.resolve(void (reads += 1))) }),
  });
});
afterEach(() => {
  toasts.value = [];
});

const failure = (code: string): Error => Object.assign(new Error('refused'), { data: { data: { code } } });
const names = (catalog: ServiceCatalog | null | undefined) => catalog!.groups.map((group) => group.name);

describe('the components of Shirase', () => {
  it('sends a change, reads again and says it worked', async () => {
    const catalog = useServiceCatalog();
    expect(await catalog.submit({ kind: 'group.add', body: { name: 'IConstruye' } })).toEqual({ ok: true });
    expect(api).toHaveBeenCalledWith('/api/component-groups', { method: 'POST', body: { name: 'IConstruye' } });
    expect(reads).toBe(1);
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.shirase.components.toast.groupAdded]);
  });

  it('shows a new order at once and puts it back when the API refuses it', async () => {
    let refuse: () => void = () => undefined;
    const answer = new Promise<never>((_resolve, reject) => (refuse = () => reject(failure('INVALID_SERVICE_CATALOG_DATA'))));
    api.mockReturnValueOnce(answer);
    const catalog = useServiceCatalog();
    const sent = catalog.submit({ kind: 'group.order', groupIds: ['g2', 'g1'] });
    expect(names(catalog.data.value)).toEqual(['Agilice', 'iBuilder']);
    refuse();
    expect(await sent).toEqual({ ok: false, code: 'INVALID_SERVICE_CATALOG_DATA' });
    expect(names(catalog.data.value)).toEqual(['iBuilder', 'Agilice']);
    expect(api).toHaveBeenCalledWith('/api/component-groups/order', { method: 'PUT', body: { groupIds: ['g2', 'g1'] } });
  });

  it('reorders the components of a group the same way', async () => {
    const catalog = useServiceCatalog();
    await catalog.submit({ kind: 'component.order', groupId: 'g1', componentIds: ['c2', 'c1'] });
    expect(catalog.data.value!.groups[0]!.components.map((component) => component.id)).toEqual(['c2', 'c1']);
    expect(toasts.value).toEqual([]); // the new place is said by the screen
  });

  it.each(['CONCURRENT_MODIFICATION', 'COMPONENT_GROUP_NOT_FOUND', 'SERVICE_COMPONENT_NOT_FOUND', 'WIDGET_NOT_AVAILABLE', 'VISIBILITY_REQUIRED'])('reads again after %s', async (code) => {
    api.mockRejectedValueOnce(failure(code));
    expect(await useServiceCatalog().submit({ kind: 'component.remove', id: 'c1' })).toEqual({ ok: false, code });
    expect(api).toHaveBeenCalledWith('/api/service-components/c1', { method: 'DELETE' });
    expect(reads).toBe(1);
  });
});
