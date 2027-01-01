// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { reactive, ref, watch } from 'vue';
import type { Component, Ref } from 'vue';
import type { AgentMe } from '@tasuke/sdk';
import { group, reportCard, reportResult, value } from '../../test-support/reports';

/**
 * «Organización › Informes» outside Nuxt (ADR-0192 §8): the dashboards of several products that the API gives the agent, one of them with its figures, and who may create and edit them. What a list, a
 * dashboard and the editor do is tested with the ones of a product.
 */
const DASHBOARD = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const LIST = '/api/report-dashboards';
const ONE = `${LIST}/${DASHBOARD}`;
const card = reportCard({ title: 'Por producto', groupings: [{ by: 'OWN_PRODUCT' }] });
const PRODUCTS = ['Norte', 'Sur', 'Oeste', 'Este', 'Centro'].map((name) => ({ id: name.toLowerCase(), name }));
const stored = { id: DASHBOARD, productIds: ['sur', 'norte'], name: 'Operación', periodDays: 7, minimumRole: 'AGENT', version: 3, createdAt: '', updatedAt: '' };
const ticket = { id: 't-1', number: 'SUR-7', productId: 'sur', subject: 'No puedo entrar', excerpt: null, statusId: 's1', statusCategory: 'OPEN', createdAt: '2026-12-10T12:00:00.000Z' };
type Role = AgentMe['memberships'][number]['role'];

let api: Mock<(url: string, options?: { query?: Record<string, unknown>; method?: string }) => Promise<unknown>>;
let roles: Record<string, Role>;
let route: { params: { id: string }; query: Record<string, unknown> };
let answers: Record<string, unknown>;
let push: Mock<(to: string) => Promise<void>>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 31, 15, 30));
  roles = { norte: 'AGENT', sur: 'AGENT' };
  route = reactive({ params: { id: DASHBOARD }, query: {} });
  answers = {
    [LIST]: { items: [{ ...stored, cardCount: 2 }] },
    [ONE]: { ...stored, cards: [card] },
    [`${LIST}/sources`]: { companies: [], teams: [], fields: [], aliases: [] },
    [`${LIST}/preview`]: reportResult(),
    [`${ONE}/cards/${card.id}/result`]: reportResult({ groupings: [{ by: 'OWN_PRODUCT' }], groups: [group([value('sur', 'Sur')], 5)] }),
    [`${ONE}/cards/${card.id}/tickets`]: { items: [ticket], nextCursor: null, total: 1 },
    '/api/internal-request-targets': { items: [] },
  };
  push = vi.fn(() => Promise.resolve());
  api = vi.fn((url: string) => (answers[url] instanceof Error ? Promise.reject(answers[url]) : Promise.resolve(answers[url])));
  const idle = () => ({ error: ref(null), status: ref('success'), refresh: () => Promise.resolve() });
  Object.assign(globalThis, {
    definePageMeta: () => undefined,
    useHead: () => undefined,
    useRoute: () => route,
    useRouter: () => ({ push, replace: push }),
    onBeforeRouteLeave: () => undefined,
    onBeforeRouteUpdate: () => undefined,
    useApi: () => api,
    useWorkspace: () => ({
      me: idle(),
      products: idle(),
      agent: ref({ id: 'a', platformAdmin: true, memberships: Object.entries(roles).map(([productId, role]) => ({ productId, role })) }),
      productList: ref(PRODUCTS.filter(({ id }) => id in roles)),
    }),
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
  shown?.unmount();
  shown = undefined;
  vi.useRealTimers();
  document.body.innerHTML = '';
});

let shown: { unmount: () => void } | undefined;
const PAGES = {
  list: () => import('../platform/reports/index.vue'),
  new: () => import('../platform/reports/new.vue'),
  one: () => import('../platform/reports/[id]/index.vue'),
  edit: () => import('../platform/reports/[id]/edit.vue'),
};
const show = async (page: keyof typeof PAGES) => {
  shown?.unmount();
  const { default: component } = (await PAGES[page]()) as { default: Component };
  const wrapper = mount(component, { attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });
  shown = wrapper;
  await flushPromises();
  await flushPromises();
  return wrapper;
};
const offered = (part: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-part="${part}"]`);

describe('the dashboards of several products', () => {
  it('are listed with their products, in the order of their list and not all of them when they are many', async () => {
    roles = Object.fromEntries(PRODUCTS.map(({ id }) => [id, 'VIEWER' as const]));
    answers[LIST] = { items: [{ ...stored, cardCount: 2 }, { ...stored, id: 'd2', productIds: PRODUCTS.map(({ id }) => id), cardCount: 0 }] };
    const [first, second] = (await show('list')).findAll('[data-part="dashboard"]');
    expect(first?.text()).toContain('Operación');
    expect(first?.text()).toContain('Sur y Norte');
    expect(second?.text()).toContain('Norte, Sur, Oeste y 2 más');
    expect(first?.text()).not.toContain('Lo ven');
  });

  it('are created by who supervises two products or more, whatever they administer of the organization', async () => {
    await show('list');
    expect(offered('new-dashboard')).toBeNull();
    roles = { norte: 'SUPERVISOR', sur: 'AGENT' };
    await show('list');
    expect(offered('new-dashboard')).toBeNull();
    roles = { norte: 'SUPERVISOR', sur: 'PRODUCT_ADMIN' };
    const page = await show('list');
    offered('new-dashboard')?.click();
    expect(push).toHaveBeenCalledWith('/platform/reports/new');
    expect(page.text()).toContain('Lo ven los agentes, supervisores y administradores de todos sus productos');
  });

  it('are of nobody without a role, and nothing is asked of the API', async () => {
    roles = {};
    for (const page of ['list', 'new', 'one', 'edit'] as const) expect((await show(page)).text()).toContain('Necesitas un rol en los productos');
    expect(api).not.toHaveBeenCalled();
  });
});

describe('a dashboard of several products', () => {
  it('shows its figures in the days of its first product, and the tickets behind one', async () => {
    const page = await show('one');
    expect(page.get('h1').text()).toBe('Operación');
    expect(page.text()).toContain('en la zona horaria de Sur');
    await page.get('[data-part="report-mark"]').trigger('click');
    await flushPromises();
    const panel = page.get('[data-part="report-tickets"]');
    expect(panel.get('[data-part="report-ticket"]').text()).toContain('SUR-7');
    expect(panel.get('[data-part="report-ticket"]').text()).toContain('Abierto');
  });

  it('is edited and deleted by who supervises every one of its products', async () => {
    roles = { norte: 'SUPERVISOR', sur: 'AGENT', oeste: 'SUPERVISOR' };
    await show('one');
    expect(offered('edit-dashboard')).toBeNull();
    expect((await show('edit')).text()).toContain('Estos tableros los crean los supervisores');
    roles = { norte: 'SUPERVISOR', sur: 'SUPERVISOR' };
    await show('one');
    offered('edit-dashboard')?.click();
    expect(push).toHaveBeenCalledWith(`/platform/reports/${DASHBOARD}/edit`);
    const editor = await show('edit');
    expect(editor.get('[data-part="editor-about"]').text()).toContain('Operación');
    expect(api).toHaveBeenCalledWith(`${LIST}/preview`, expect.objectContaining({ method: 'POST', body: expect.objectContaining({ productIds: ['sur', 'norte'] }) as unknown }));
  });

  it('is new only for who may choose two products, of the ones they supervise', async () => {
    roles = { norte: 'SUPERVISOR', sur: 'AGENT' };
    expect((await show('new')).text()).toContain('Estos tableros los crean los supervisores');
    roles = { norte: 'SUPERVISOR', sur: 'AGENT', oeste: 'PRODUCT_ADMIN' };
    const choices = (await show('new')).findAll('[data-part="checklist"] label').map((label) => label.text());
    expect(choices).toEqual(['Norte', 'Oeste']);
  });

  it('says the same of one that was deleted and of one for other roles', async () => {
    answers[ONE] = Object.assign(new Error('refused'), { data: { data: { code: 'REPORT_DASHBOARD_NOT_FOUND' } } });
    expect((await show('one')).text()).toContain('Este tablero no está disponible');
  });
});
