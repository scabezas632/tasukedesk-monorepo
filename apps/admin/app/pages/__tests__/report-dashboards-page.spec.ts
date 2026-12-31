// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { reactive, ref, watch } from 'vue';
import type { Ref } from 'vue';
import { group, reportCard, reportResult, value } from '../../test-support/reports';

/**
 * «Producto › Tableros» outside Nuxt (ADR-0192): the list of the dashboards the API gives the agent, and one of them with its cards read for the days in the address, the tickets behind a figure beside
 * them, and the words for the one that is not there.
 */
const PRODUCT = 'p1';
const DASHBOARD = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const LIST = `/api/products/${PRODUCT}/report-dashboards`;
const ONE = `${LIST}/${DASHBOARD}`;
const card = reportCard();
const other = reportCard({ id: '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05', title: 'Creados por empresa', width: 'FULL', groupings: [{ by: 'COMPANY' }] });
const stored = { id: DASHBOARD, productId: PRODUCT, name: 'Soporte', periodDays: 7, minimumRole: 'AGENT', version: 3, createdAt: '', updatedAt: '' };
const problem = (code: string) => Object.assign(new Error('refused'), { data: { data: { code } } });
const ticket = { id: 't-1', number: 'IBU-7', subject: 'No puedo entrar', excerpt: null, statusId: 's1', statusCategory: 'OPEN', createdAt: '2026-12-10T12:00:00.000Z' };

type Query = Record<string, unknown>;
let api: Mock<(url: string, options?: { query?: Query }) => Promise<unknown>>;
let role: 'PRODUCT_ADMIN' | 'SUPERVISOR' | 'AGENT';
let route: { params: { id: string }; query: Query };
let answers: Record<string, unknown>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 31, 15, 30));
  role = 'AGENT';
  route = reactive({ params: { id: DASHBOARD }, query: {} });
  const result = reportResult({ groupings: [{ by: 'TOPIC' }], groups: [group([value('t1', 'Facturación')], 5)] });
  answers = {
    [LIST]: { items: [{ ...stored, cardCount: 2 }] },
    [ONE]: { ...stored, cards: [card, other] },
    [`${ONE}/cards/${card.id}/result`]: result,
    [`${ONE}/cards/${other.id}/result`]: { ...result, groupings: [{ by: 'COMPANY' }] },
    [`${ONE}/cards/${card.id}/tickets`]: { items: [ticket], nextCursor: null, total: 1 },
  };
  api = vi.fn((url: string) => (answers[url] instanceof Error ? Promise.reject(answers[url]) : Promise.resolve(answers[url])));
  const agent = () => ({ memberships: [{ productId: PRODUCT, role }] });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ replace: ({ query }: { query: Query }) => Promise.resolve(void (route.query = query)) }),
    useApi: () => api,
    useWorkspace: () => ({ agent: ref(agent()) }),
    useConfigScreen: () => ({ productId: ref(PRODUCT), productName: ref('iBuilder'), directory: ref({ defaultNewStatusId: '', statuses: [{ id: 's1', name: 'En análisis', category: 'OPEN', archived: false }], topics: [], teams: [], agents: [], companies: [], tags: [] }), state: ref('ready'), code: ref(undefined), retry: () => Promise.resolve() }),
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const [data, error] = [ref<unknown>(null), ref<unknown>()];
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
        }
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const show = async (page: 'index' | '[id]') => {
  const component = page === 'index' ? await import('../product/dashboards/index.vue') : await import('../product/dashboards/[id].vue');
  const wrapper = mount(component.default, { attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });
  await flushPromises();
  return wrapper;
};
const asked = (url: string) => api.mock.calls.filter(([called]) => called === url).map(([, options]) => options?.query);

describe('the list of dashboards', () => {
  it('leads to each one, and tells who builds them whom it is for', async () => {
    const reader = await show('index');
    expect(reader.get('[data-part="dashboard"]').text()).toContain('Soporte');
    expect(reader.get('[data-part="dashboard"]').text()).toContain('2 tarjetas · Últimos 7 días');
    expect(reader.text()).not.toContain('Lo ven los agentes');
    expect(reader.findComponent(RouterLinkStub).props('to')).toBe(`/product/dashboards/${DASHBOARD}`);
    role = 'SUPERVISOR';
    expect((await show('index')).text()).toContain('Lo ven los agentes, supervisores y administradores');
  });

  it('says what to do when there is none: create one, or wait for a supervisor', async () => {
    answers[LIST] = { items: [] };
    expect((await show('index')).text()).toContain('Cuando un supervisor de iBuilder comparta uno con tu rol');
    role = 'PRODUCT_ADMIN';
    expect((await show('index')).text()).toContain('Crea uno para seguir los tickets de iBuilder');
  });
});

describe('a dashboard', () => {
  it('reads each card for its usual days, as days of the product', async () => {
    const page = await show('[id]');
    expect(page.get('h1').text()).toBe('Soporte');
    expect(page.findAll('[data-part="dashboard-card"] h2').map((title) => title.text())).toEqual(['Creados por tema', 'Creados por empresa']);
    expect(asked(`${ONE}/cards/${card.id}/result`)).toEqual([{ from: '2026-12-25', to: '2026-12-31' }]);
    expect(asked(`${ONE}/cards/${other.id}/result`)).toHaveLength(1);
  });

  it('takes the days of its address, and asks for a period it can read', async () => {
    route.query = { from: '2026-11-01', to: '2026-11-30' };
    const page = await show('[id]');
    expect(asked(`${ONE}/cards/${card.id}/result`)).toEqual([{ from: '2026-11-01', to: '2026-11-30' }]);
    route.query = { from: '2025-01-01', to: '2026-11-30' };
    await flushPromises();
    expect(page.text()).toContain('366 días como máximo');
    expect(asked(`${ONE}/cards/${card.id}/result`)).toHaveLength(1);
  });

  it('opens the tickets behind a figure beside the cards, and gives the focus back when they close', async () => {
    const page = await show('[id]');
    const bar = page.get('[data-part="report-mark"]');
    (bar.element as HTMLElement).focus();
    await bar.trigger('click');
    await flushPromises();
    expect(asked(`${ONE}/cards/${card.id}/tickets`)).toEqual([{ from: '2026-12-25', to: '2026-12-31', limit: 25, group: group([value('t1')], 5).id }]);
    const panel = page.get('[data-part="report-tickets"]');
    expect(panel.get('h2').text()).toBe('Facturación');
    expect(document.activeElement).toBe(panel.get('h2').element);
    expect(panel.get('[data-part="report-tickets-total"]').text()).toBe('1 ticket');
    expect(panel.get('[data-part="report-ticket"]').text()).toContain('IBU-7');
    expect(panel.get('[data-part="report-ticket"]').text()).toContain('En análisis');
    await panel.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(page.find('[data-part="report-tickets"]').exists()).toBe(false);
    expect(document.activeElement).toBe(page.get('[data-part="report-mark"]').element);
  });

  it('closes the tickets of the old days when the days change', async () => {
    const page = await show('[id]');
    await page.get('[data-part="report-mark"]').trigger('click');
    route.query = { from: '2026-11-01' };
    await flushPromises();
    expect(page.find('[data-part="report-tickets"]').exists()).toBe(false);
  });

  it('says the same of one that was deleted and of one for other roles, and that one without cards is empty', async () => {
    answers[ONE] = problem('REPORT_DASHBOARD_NOT_FOUND');
    expect((await show('[id]')).text()).toContain('Este tablero no está disponible');
    answers[ONE] = { ...stored, cards: [] };
    expect((await show('[id]')).text()).toContain('Este tablero está vacío');
  });
});
