// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reactive, ref } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import type { Directory } from '../../../utils/directory';
import QueuePage from '../[[id]].vue';
import { forgetAgentPreferences } from '../../../composables/useAgentPreferences';
import { LAYOUT_STORAGE_KEY } from '../../../utils/inbox-layout';
import { toasts } from '../../../utils/toasts';

/**
 * The layout of the inbox page (ADR-0064 §1, ADR-0102 §5): «Tabla / Kanban» sticks, the address and what the agent sees agree, before `GET /v1/me` answers and after a refused
 * save of the preference. The page is mounted outside Nuxt: the auto-imported composables are globals the test arranges.
 */
const item = (id: string, number: string, overrides: Record<string, unknown> = {}) => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team1',
  priority: 'NORMAL',
  statusId: 's-new',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: `Asunto ${number}`,
  excerpt: '',
  contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
  ...overrides,
});
const directory: Directory = { defaultNewStatusId: 's-new', statuses: [{ id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] };

let route: { params: Record<string, string>; query: Record<string, string>; path: string };
let agent: ReturnType<typeof ref<unknown>>;
/** How the read of `GET /v1/me` went: `useAgentPreferences` refuses the early changes when it fails. */
let meStatus: ReturnType<typeof ref<'pending' | 'success' | 'error'>>;
let api: ReturnType<typeof vi.fn>;
let savePreferences: (body: unknown) => Promise<unknown>;

const preferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'kanban', initialView: null, notifications: {} };

beforeEach(() => {
  forgetAgentPreferences();
  toasts.value = [];
  window.localStorage.clear();
  window.localStorage.setItem('tasuke.preferences.migrated.a1', '1');
  route = reactive({ params: { view: 'inbox' }, query: {}, path: '/inbox' });
  agent = ref(undefined);
  meStatus = ref<'pending' | 'success' | 'error'>('pending');
  savePreferences = (body) => Promise.resolve({ ...preferences, ...(body as object) });
  api = vi.fn((url: string, options?: { body?: unknown }) => {
    if (url === '/api/me/preferences') return savePreferences(options?.body);
    if (url.includes('/workflow-versions/')) return Promise.resolve({ id: 'w1', number: 1, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] });
    return Promise.resolve({ items: [item('t1', 'UNO-1')], nextCursor: null });
  });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    // the address follows what the page writes, as the router does
    useRouter: () => ({ replace: vi.fn((to: { query: Record<string, string> }) => Promise.resolve(void (route.query = to.query))), push: vi.fn() }),
    useApi: () => api,
    useNow: () => ref(Date.parse('2026-10-08T12:00:00.000Z')),
    useMediaQuery: () => ref(false),
    usePolling: () => undefined,
    useTicketCache: () => ({ prefetch: vi.fn() }),
    useWorkspace: () => ({
      products: { status: ref('success'), error: ref(undefined), refresh: vi.fn() },
      productList: ref([{ id: 'p', name: 'Producto Uno', prefix: 'UNO', active: true }]),
      productId: ref('p'),
      view: ref('inbox'),
      agent,
      me: { status: meStatus },
    }),
    // ADR-0118 §10: the custom field catalog of the product (none here), read through `useCustomFieldCatalog`.
    useAsyncData: () => ({ data: ref(null), status: ref('success'), error: ref(undefined), refresh: vi.fn() }),
    useDirectory: () => ({ directory: ref(directory), lookup: ref(createLookup(directory)), ready: ref(true), error: ref(undefined), refresh: vi.fn() }),
  });
});
afterEach(async () => {
  forgetAgentPreferences(); // the saves still waiting for GET /v1/me end here, `forgotten` (never refused) with this browser's copy put back, not in the next test
  await flushPromises();
  document.body.innerHTML = '';
  window.localStorage.clear();
});

const mountPage = () => mount(QueuePage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' } } } });
const pressed = (wrapper: ReturnType<typeof mountPage>) => wrapper.get('.layout-toggle [aria-pressed="true"]').attributes('data-layout');
const choose = async (wrapper: ReturnType<typeof mountPage>, layout: string) => {
  await wrapper.get(`.layout-toggle [data-layout="${layout}"]`).trigger('click');
  await flushPromises();
};

describe('the layout of the inbox', () => {
  it('sticks when it is switched before GET /v1/me answers, and the address agrees', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(pressed(wrapper)).toBe('table');
    await choose(wrapper, 'kanban');
    expect(pressed(wrapper)).toBe('kanban');
    expect(route.query.layout).toBe('kanban');
    await choose(wrapper, 'table');
    expect(pressed(wrapper)).toBe('table');
    expect(route.query.layout).toBeUndefined();
    expect(api).not.toHaveBeenCalledWith('/api/me/preferences', expect.anything());
    wrapper.unmount();
  });

  it('leaves this browser’s copy to the save when it is switched before GET /v1/me answers, so a failed read puts the layout it replaced back', async () => {
    window.localStorage.setItem(LAYOUT_STORAGE_KEY, 'table');
    const wrapper = mountPage();
    await flushPromises();
    await choose(wrapper, 'kanban');
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('kanban'); // the save keeps it at once, for the next first paint
    meStatus.value = 'error';
    await flushPromises();
    // A page that wrote the layout before saving would have made the save take 'kanban' as the copy it replaced, and put that back instead.
    expect(window.localStorage.getItem(LAYOUT_STORAGE_KEY)).toBe('table');
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.shell.preferenceNotSaved]);
    expect(pressed(wrapper)).toBe('kanban'); // a refused save is said; the layout the agent sees stays
    wrapper.unmount();
  });

  it('keeps the layout the agent chose when the API refuses to save it, and says the preference was not saved', async () => {
    agent.value = { kind: 'AGENT', id: 'a1', displayName: 'Ana', platformAdmin: false, memberships: [], teamIds: [], preferences };
    savePreferences = () => Promise.reject(new Error('refused'));
    const wrapper = mountPage();
    await flushPromises();
    expect(pressed(wrapper)).toBe('kanban');
    await choose(wrapper, 'table');
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { inboxLayout: 'table' } });
    expect(pressed(wrapper)).toBe('table');
    expect(route.query.layout).toBeUndefined();
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.shell.preferenceNotSaved]);
    wrapper.unmount();
  });
});

// ADR-0159 §1: «Vista» holds the density of the table, the same preference as the profile's; the board has none.
describe('the «Vista» menu of the inbox', () => {
  const density = async (wrapper: ReturnType<typeof mountPage>, value: string) => {
    if (!wrapper.find('[data-part="view-menu"] ~ [data-part="menu-panel"]').exists()) await wrapper.get('[data-part="view-menu"]').trigger('click');
    await flushPromises();
    await wrapper.get(`input[type="radio"][value="${value}"]`).setValue(true);
    await flushPromises();
  };

  it('saves the density chosen, and is not there on the board', async () => {
    agent.value = { kind: 'AGENT', id: 'a1', displayName: 'Ana', platformAdmin: false, memberships: [], teamIds: [], preferences: { ...preferences, inboxLayout: 'table' } };
    const wrapper = mountPage();
    await flushPromises();
    const next = preferences.inboxDensity === 'compact' ? 'comfortable' : 'compact';
    await density(wrapper, next);
    expect(api).toHaveBeenCalledWith('/api/me/preferences', { method: 'PATCH', body: { inboxDensity: next } });
    expect(toasts.value).toEqual([]);
    await choose(wrapper, 'kanban');
    expect(wrapper.find('[data-part="view-menu"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says it when the API refuses the density', async () => {
    agent.value = { kind: 'AGENT', id: 'a1', displayName: 'Ana', platformAdmin: false, memberships: [], teamIds: [], preferences: { ...preferences, inboxLayout: 'table' } };
    savePreferences = () => Promise.reject(new Error('refused'));
    const wrapper = mountPage();
    await flushPromises();
    await density(wrapper, preferences.inboxDensity === 'compact' ? 'comfortable' : 'compact');
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.shell.preferenceNotSaved]);
    wrapper.unmount();
  });
});
