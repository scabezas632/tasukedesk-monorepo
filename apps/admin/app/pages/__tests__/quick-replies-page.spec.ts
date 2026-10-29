// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import es from '../../../i18n/locales/es.json';
import { toasts } from '../../utils/toasts';
import QuickRepliesPage from '../product/quick-replies.vue';

/**
 * «Respuestas rápidas» outside Nuxt (ADR-0080 §2, §9): one page with a scope filter, Producto / Equipo / Mías, in the address. The product's replies are its administrator's;
 * any member keeps those of their teams and their own. The configuration screens answer `forbidden` to who does not administer the product; the team and personal scopes open
 * to any member once the product's directory is read.
 */
const PRODUCT = 'p1';
const REPLY = {
  id: 'r1', productId: PRODUCT, scope: 'PRODUCT', teamId: null, usage: 'ANY', effectiveUsage: 'ANY', title: 'Reembolso', shortcut: null, topicIds: [], text: 'Hola',
  status: 'ACTIVE', attachmentCount: 0, attachments: [], createdAt: '2026-10-22T12:00:00.000Z', updatedAt: '2026-10-22T12:00:00.000Z',
};
const team = (id: string, name: string, level: number) => ({ id, name, level, helpDesk: level === 1, memberIds: [], productId: PRODUCT });
const TEAMS = [team('desk', 'Mesa de ayuda', 1), team('tech', 'Tecnología', 2), team('ops', 'Operaciones', 2)];
let api: ReturnType<typeof vi.fn>;
let role: 'PRODUCT_ADMIN' | 'AGENT' | 'NONE';
let teamIds: string[];
let route: { query: Record<string, unknown> };
let replace: ReturnType<typeof vi.fn>;

beforeEach(() => {
  role = 'PRODUCT_ADMIN';
  teamIds = ['tech'];
  toasts.value = [];
  route = reactive({ query: {} });
  replace = vi.fn((to: { query: Record<string, unknown> }) => {
    route.query = to.query;
    return Promise.resolve();
  });
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && url === '/api/canned-responses/r1/archive') return Promise.resolve(undefined);
    if (url.startsWith('/api/canned-responses/managed?')) return Promise.resolve({ items: url.includes('scope=PRODUCT') ? [REPLY] : [] });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ replace }),
    useConfigScreen: () => ({
      productId: ref(PRODUCT),
      productName: ref('Product A'),
      directory: ref({ topics: [], agents: [], teams: TEAMS }),
      state: ref(role === 'PRODUCT_ADMIN' ? 'ready' : 'forbidden'),
      code: ref(undefined),
      retry: vi.fn(() => Promise.resolve()),
    }),
    useDirectory: () => ({ ready: ref(true), error: ref(undefined) }),
    useWorkspace: () => ({ agent: ref({ kind: 'AGENT', id: 'a', displayName: 'Ada', memberships: role === 'NONE' ? [] : [{ productId: PRODUCT, role }], teamIds }), productId: ref(PRODUCT) }),
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const managedCalls = (): string[] => api.mock.calls.map(([url]) => url as string).filter((url) => url.startsWith('/api/canned-responses/managed?'));
const scopeTabs = (wrapper: ReturnType<typeof mount>) => wrapper.findAll('[data-part="quick-replies-scope"] [role="tab"]');
const open = async (query: Record<string, unknown> = {}) => {
  route.query = query;
  const wrapper = mount(QuickRepliesPage, { attachTo: document.body });
  await flushPromises();
  return wrapper;
};

describe('the scope filter of «Respuestas rápidas»', () => {
  it('offers the product administrator the three scopes, on the product\'s replies when the address names none', async () => {
    const wrapper = await open();
    expect(wrapper.get('h1').text()).toBe(es.config.quickReplies.page.title);
    expect(scopeTabs(wrapper).map((tab) => [tab.text(), tab.attributes('aria-selected')])).toEqual([
      [es.config.quickReplies.page.scopes.product, 'true'],
      [es.config.quickReplies.page.scopes.team, 'false'],
      [es.config.quickReplies.page.scopes.mine, 'false'],
    ]);
    expect(wrapper.get('[data-part="description"]').text()).toBe(es.config.quickReplies.product.description);
  });

  it('offers any other member their team\'s and their own, on the team when the address names none or a scope they may not have', async () => {
    role = 'AGENT';
    for (const query of [{}, { scope: 'product' }]) {
      const wrapper = await open(query);
      expect(scopeTabs(wrapper).map((tab) => [tab.text(), tab.attributes('aria-selected')])).toEqual([
        [es.config.quickReplies.page.scopes.team, 'true'],
        [es.config.quickReplies.page.scopes.mine, 'false'],
      ]);
      expect(managedCalls().every((url) => !url.includes('scope=PRODUCT'))).toBe(true);
      wrapper.unmount();
    }
  });

  it('puts the scope picked in the address, keeping its other parameters, so the page can be linked', async () => {
    const wrapper = await open({ product: PRODUCT });
    await scopeTabs(wrapper)[2]!.trigger('click');
    await flushPromises();
    expect(replace).toHaveBeenCalledWith({ path: '/product/quick-replies', query: { product: PRODUCT, scope: 'mine' } });
    expect(managedCalls().at(-1)).toBe(`/api/canned-responses/managed?productId=${PRODUCT}&scope=PERSONAL&includeArchived=true`);
    expect(wrapper.get('[data-part="description"]').text()).toBe(es.config.quickReplies.personal.description);
  });
});

describe('the product\'s quick replies (ADR-0080 §9)', () => {
  it('reads the product\'s replies with the archived ones and lists them', async () => {
    const wrapper = await open({ scope: 'product' });
    expect(api).toHaveBeenCalledWith(`/api/canned-responses/managed?productId=${PRODUCT}&scope=PRODUCT&includeArchived=true`);
    expect(wrapper.findAll('[data-part="quick-reply"]')).toHaveLength(1);
  });

  it('archives a reply through the BFF, says so and reads the list again', async () => {
    const wrapper = await open();
    await wrapper.get(`button[aria-label="${es.config.quickReplies.archiveOf.replace('{title}', 'Reembolso')}"]`).trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith('/api/canned-responses/r1/archive', { method: 'POST' });
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.quickReplies.toast.archived]);
    expect(managedCalls().filter((url) => url.includes('scope=PRODUCT'))).toHaveLength(2);
  });
});

describe('the quick replies of a team (ADR-0080 §2)', () => {
  it('opens to a member on the replies of their own team, a specialist one kept for internal notes', async () => {
    role = 'AGENT';
    const wrapper = await open({ scope: 'team' });
    expect(managedCalls()).toEqual([`/api/canned-responses/managed?productId=${PRODUCT}&scope=TEAM&teamId=tech&includeArchived=true`]);
    expect(wrapper.findAll('[data-part="quick-replies-team"] option').map((option) => option.text())).toEqual(['Tecnología']);
    await wrapper.get('[data-part="quick-reply-add"]').trigger('click');
    expect(wrapper.text()).toContain(es.config.quickReplies.usageForced);
  });

  it('lets the product administrator pick any team of the product, the help desk first', async () => {
    teamIds = [];
    const wrapper = await open({ scope: 'team' });
    expect(wrapper.findAll('[data-part="quick-replies-team"] option').map((option) => option.text())).toEqual(['Mesa de ayuda', 'Operaciones', 'Tecnología']);
    await wrapper.get('[data-part="quick-replies-team"] select').setValue('ops');
    await flushPromises();
    expect(managedCalls().at(-1)).toBe(`/api/canned-responses/managed?productId=${PRODUCT}&scope=TEAM&teamId=ops&includeArchived=true`);
  });

  it('tells a member without a team of the product that there is nothing of theirs here, and reads nothing', async () => {
    role = 'AGENT';
    teamIds = ['team-of-another-product'];
    const wrapper = await open({ scope: 'team' });
    expect(wrapper.text()).toContain(es.config.quickReplies.team.noTeams);
    expect(managedCalls()).toEqual([]);
  });
});

describe('«Mías» (ADR-0080 §2)', () => {
  it('opens to any member on their own replies, with nothing to say they have none yet', async () => {
    role = 'AGENT';
    const wrapper = await open({ scope: 'mine' });
    expect(managedCalls()).toEqual([`/api/canned-responses/managed?productId=${PRODUCT}&scope=PERSONAL&includeArchived=true`]);
    expect(wrapper.text()).toContain(es.config.quickReplies.empty.PERSONAL);
  });
});

describe('who has no role in the product', () => {
  it.each([{ scope: 'team' }, { scope: 'mine' }, {}])('finds the page closed on %o, and reads nothing', async (query) => {
    role = 'NONE';
    const wrapper = await open(query);
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    expect(managedCalls()).toEqual([]);
    expect(wrapper.find('[data-part="quick-reply-list"]').exists()).toBe(false);
  });
});
