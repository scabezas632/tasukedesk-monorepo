// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { toasts } from '../../utils/toasts';
import QuickRepliesPage from '../product/quick-replies.vue';

/** «Producto › Respuestas rápidas» outside Nuxt (ADR-0080 §9): the product's replies, read with the archived ones, for its administrator only. */
const PRODUCT = 'p1';
const REPLY = {
  id: 'r1', productId: PRODUCT, scope: 'PRODUCT', teamId: null, usage: 'ANY', effectiveUsage: 'ANY', title: 'Reembolso', shortcut: null, topicIds: [], text: 'Hola',
  status: 'ACTIVE', attachmentCount: 0, attachments: [], createdAt: '2026-10-22T12:00:00.000Z', updatedAt: '2026-10-22T12:00:00.000Z',
};
let api: ReturnType<typeof vi.fn>;
let state: 'ready' | 'forbidden';

beforeEach(() => {
  state = 'ready';
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && url === '/api/canned-responses/r1/archive') return Promise.resolve(undefined);
    if (url.startsWith('/api/canned-responses/managed?')) return Promise.resolve({ items: [REPLY] });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useConfigScreen: () => ({
      productId: ref(PRODUCT),
      productName: ref('Product A'),
      directory: ref({ topics: [], agents: [], teams: [] }),
      state: ref(state),
      code: ref(undefined),
      retry: vi.fn(() => Promise.resolve()),
    }),
    useWorkspace: () => ({ agent: ref({ kind: 'AGENT', id: 'a', displayName: 'Ada', memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }), productId: ref(PRODUCT) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the quick replies of a product (ADR-0080 §9)', () => {
  it('reads the product\'s replies with the archived ones and lists them', async () => {
    const wrapper = mount(QuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/canned-responses/managed?productId=${PRODUCT}&scope=PRODUCT&includeArchived=true`);
    expect(wrapper.get('h1').text()).toBe(es.config.quickReplies.product.title);
    expect(wrapper.findAll('[data-part="quick-reply"]')).toHaveLength(1);
  });

  it('archives a reply through the BFF, says so and reads the list again', async () => {
    const wrapper = mount(QuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    await wrapper.get(`button[aria-label="${es.config.quickReplies.archiveOf.replace('{title}', 'Reembolso')}"]`).trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/canned-responses/r1/archive', { method: 'POST' });
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.quickReplies.toast.archived]);
    expect(api.mock.calls.filter(([url]) => (url as string).startsWith('/api/canned-responses/managed?'))).toHaveLength(2);
  });

  it('reads nothing for an agent who does not administer the product', async () => {
    state = 'forbidden';
    const wrapper = mount(QuickRepliesPage, { attachTo: document.body });
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="quick-reply-list"]').exists()).toBe(false);
  });
});
