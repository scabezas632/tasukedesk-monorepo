// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import { createLookup } from '../../../utils/directory';
import type { Directory } from '../../../utils/directory';
import TicketDetail from '../../../components/tickets/TicketDetail.vue';
import QueuePage from '../[[id]].vue';

/**
 * The product in use follows the ticket on screen: a ticket of another product opened by a link («Movido a», a pasted address) is worked with the people, topics and statuses of its
 * own product. The page is mounted outside Nuxt: the auto-imported composables are globals the test arranges, and the detail is a stub that says what it opened.
 */
const directory: Directory = { defaultNewStatusId: 's-new', statuses: [{ id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] };
const PRODUCTS = [
  { id: 'p-ibu', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p-pay', name: 'Payments', prefix: 'PAY', active: true },
];

let productId: ReturnType<typeof ref<string>>;
let selectProduct: ReturnType<typeof vi.fn>;

beforeEach(() => {
  const route = reactive({ params: { view: 'inbox', id: 'tk-1' }, query: {}, path: '/inbox/tk-1', hash: '' });
  productId = ref('p-ibu');
  selectProduct = vi.fn((id: string) => void (productId.value = id));
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ replace: vi.fn(() => Promise.resolve()), push: vi.fn() }),
    useApi: () => vi.fn(() => Promise.resolve({ items: [], nextCursor: null })),
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useMediaQuery: () => ref(false),
    usePolling: () => undefined,
    useTicketCache: () => ({ prefetch: vi.fn() }),
    useWorkspace: () => ({
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
      productList: ref(PRODUCTS),
      productId,
      view: ref('inbox'),
      agent: ref({ kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: 'p-ibu', role: 'AGENT' }, { productId: 'p-pay', role: 'AGENT' }], teamIds: [], tenant: { id: 'x', slug: 'default', name: 'Default' } }),
      selectProduct,
    }),
    useAsyncData: () => ({ data: ref(null), status: ref('success'), error: ref(undefined), refresh: vi.fn() }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true), error: ref(undefined), refresh: vi.fn() }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const openTicketOf = async (product: string) => {
  const wrapper = mount(QueuePage, { attachTo: document.body, global: { stubs: { TicketDetail: true, NuxtLink: { template: '<a><slot /></a>' } } } });
  await flushPromises();
  (wrapper.getComponent(TicketDetail).vm as unknown as { $emit: (event: 'opened', productId: string) => void }).$emit('opened', product);
  await flushPromises();
  return wrapper;
};

describe('a ticket opened in the inbox page', () => {
  it('changes the product in use to its own when it belongs to another one', async () => {
    const wrapper = await openTicketOf('p-pay');
    expect(selectProduct).toHaveBeenCalledExactlyOnceWith('p-pay');
    wrapper.unmount();
  });

  it('changes nothing when it belongs to the product in use', async () => {
    const wrapper = await openTicketOf('p-ibu');
    expect(selectProduct).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('changes nothing for a product the agent does not have: choosing it would fall back to their first one', async () => {
    const wrapper = await openTicketOf('p-other');
    expect(selectProduct).not.toHaveBeenCalled();
    wrapper.unmount();
  });
});
