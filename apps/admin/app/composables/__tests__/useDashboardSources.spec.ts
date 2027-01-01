import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';
import type { Mock } from 'vitest';
import { i18n } from '../../test-support/setup';
import { EMPTY_DIRECTORY } from '../../utils/directory';
import { useDashboardSources } from '../useDashboardSources';

const PRODUCT = 'p1';
const ALIASES = `/api/products/${PRODUCT}/aliases`;
const alias = { id: 'a1', label: 'Cobros', groupId: 'g1', groupName: 'Suite', available: true };
let api: Mock<(url: string) => Promise<unknown>>;
let answer: () => Promise<unknown>;

beforeEach(() => {
  answer = () => Promise.resolve({ items: [alias] });
  api = vi.fn((url: string) => (url === ALIASES ? answer() : Promise.resolve({ fields: [], items: [] })));
  Object.assign(globalThis, {
    useI18n: () => i18n.global,
    useApi: () => api,
    useWorkspace: () => ({ agent: ref({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), productList: ref([]) }),
    useConfigScreen: () => ({ productId: ref(PRODUCT), productName: ref('iBuilder'), directory: ref(EMPTY_DIRECTORY), meId: ref('me'), state: ref('ready'), code: ref(undefined), retry: () => Promise.resolve() }),
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>) => {
      const data = ref<unknown>(null);
      const refresh = async (): Promise<void> => void (data.value = await handler());
      void refresh();
      return { data, status: ref('success'), error: ref(undefined), refresh };
    },
  });
});

describe('the names the editor of a dashboard needs (ADR-0192 §4)', () => {
  const made = () => effectScope().run(() => useDashboardSources()) as ReturnType<typeof useDashboardSources>;

  it('waits for the aliases of the widget, and gives them with their groups', async () => {
    const sources = made();
    expect(sources.state.value).toBe('loading');
    await flushPromises();
    expect(sources.state.value).toBe('ready');
    expect(sources.sources.value.aliases).toEqual([alias]);
  });

  it('opens no editor without them, where a card that names one would say it is gone, until they can be read', async () => {
    answer = () => Promise.reject(new Error('no answer'));
    const sources = made();
    await flushPromises();
    expect(sources.state.value).toBe('error');

    answer = () => Promise.resolve({ items: [] });
    await sources.retry();
    expect(sources.state.value).toBe('ready');
  });
});
