// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, ref } from 'vue';
import { createMemoryHistory, createRouter, RouterView, useRoute, useRouter } from 'vue-router';
import type { Router } from 'vue-router';
import es from '../../../i18n/locales/es.json';
import { EMPTY_DIRECTORY } from '../../utils/directory';
import AutomationsPanel from '../../components/config/AutomationsPanel.vue';
import AutomationsPage from '../product/automations.vue';

const PRODUCT = 'p1';
const RULE = {
  id: 'r1',
  productId: PRODUCT,
  name: 'Urgentes',
  enabled: true,
  position: 0,
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
  stopProcessing: false,
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
};

const SECOND = { ...RULE, id: 'r2', name: 'Bienvenida', position: 1 };

const mounted: VueWrapper[] = [];
let api: ReturnType<typeof vi.fn>;
/** Replaces the answer to the list read when set (a read held open by the test). */
let listAnswer: (() => Promise<unknown>) | undefined;
const screenState = ref<'ready' | 'forbidden' | 'loading'>('ready');
const screenProduct = ref<string | undefined>(PRODUCT);

beforeEach(() => {
  screenState.value = 'ready';
  screenProduct.value = PRODUCT;
  listAnswer = undefined;
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'POST' && url === `/api/products/${PRODUCT}/automation-rules/r1/disable`) return Promise.resolve(undefined);
    if (url === `/api/products/${PRODUCT}/automation-rules`) return listAnswer?.() ?? Promise.resolve({ items: [RULE], version: 1 });
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  vi.stubGlobal('useApi', () => api);
  Object.assign(globalThis, {
    useRoute,
    useRouter,
    useHead: () => undefined,
    useConfigScreen: () => ({
      productId: screenProduct,
      productName: ref('Product A'),
      meId: ref('a1'),
      directory: ref(EMPTY_DIRECTORY),
      state: screenState,
      code: ref(undefined),
      retry: vi.fn(() => Promise.resolve()),
    }),
  });
});
afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

const LIST = '/product/automations';
/** The page under a real router, which the address of a rule and the question before leaving are about. */
async function mountPage(address = LIST): Promise<{ wrapper: VueWrapper; router: Router }> {
  const elsewhere = defineComponent({ template: '<p>elsewhere</p>' });
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: LIST, component: AutomationsPage }, { path: '/inbox', component: elsewhere }, { path: '/login', component: elsewhere }] });
  await router.push('/inbox');
  await router.push(address);
  const wrapper = mount(defineComponent({ components: { RouterView }, template: '<RouterView />' }), { attachTo: document.body, global: { plugins: [router] } });
  mounted.push(wrapper);
  return { wrapper, router };
}

describe('the automations of a product (ADR-0085 §10)', () => {
  it('lists the rules and turns one off', async () => {
    const { wrapper } = await mountPage();
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/automation-rules`);
    expect(wrapper.get('h1').text()).toBe(es.config.automations.title);
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
    await wrapper.get('[role="switch"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/automation-rules/r1/disable`, { method: 'POST' });
    expect(api.mock.calls.filter(([url]) => (url as string).endsWith('/automation-rules')).length).toBeGreaterThanOrEqual(2);
  });

  it('hands the logged-in agent to the rules, who goes first in their agent choices (ADR-0134 §3)', async () => {
    const { wrapper } = await mountPage();
    await flushPromises();
    expect(wrapper.getComponent(AutomationsPanel).props('meId')).toBe('a1');
  });

  it('says the screen belongs to the Tickets section of the rail', async () => {
    const { wrapper } = await mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="context"]').text()).toContain(es.shell.product.sections.tickets);
    expect(wrapper.get('[data-part="context"]').text()).not.toContain(es.shell.product.sections.channels);
  });

  it('reads the rules once the workspace finishes loading after a hard load', async () => {
    screenState.value = 'loading';
    screenProduct.value = undefined;
    const { wrapper } = await mountPage();
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    screenProduct.value = PRODUCT;
    await flushPromises();
    screenState.value = 'ready';
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/automation-rules`);
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
  });

  it('reads nothing for an agent who does not administer the product', async () => {
    screenState.value = 'forbidden';
    const { wrapper } = await mountPage();
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="automation-rule-list"]').exists()).toBe(false);
  });

  it('keeps the list on screen while it reads it again after a change', async () => {
    const { wrapper } = await mountPage();
    await flushPromises();
    let release: (value: unknown) => void = () => undefined;
    listAnswer = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    await wrapper.get('[role="switch"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="automation-rule-list"]').exists()).toBe(true);
    release({ items: [{ ...RULE, enabled: false }], version: 1 });
    await flushPromises();
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
  });
});

describe('the address of a rule', () => {
  const editor = (wrapper: VueWrapper) => wrapper.find('[data-part="automation-rule-editor"]');
  /** The title of the screen, and whether the line about the list is under it. */
  const heading = (wrapper: VueWrapper): [string, boolean] => [wrapper.get('h1').text(), wrapper.find('[data-part="description"]').exists()];
  const nameIn = (wrapper: VueWrapper): string => (wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value;
  const listOf = (...items: unknown[]): void => {
    listAnswer = () => Promise.resolve({ items, version: 1 });
  };

  it('opens the rule it names, also on a hard load', async () => {
    listOf(RULE, SECOND);
    const { wrapper } = await mountPage(`${LIST}?rule=r2`);
    await flushPromises();
    expect(nameIn(wrapper)).toBe('Bienvenida');
    expect(wrapper.find('[data-part="automation-rule"]').exists()).toBe(false);
  });

  it('opens the history of a rule too, titled with its name', async () => {
    listOf(RULE, SECOND);
    const { wrapper } = await mountPage(`${LIST}?rule=history-r2`);
    await flushPromises();
    expect(heading(wrapper)).toEqual(['Historial de «Bienvenida»', false]);
    expect(wrapper.find('[data-part="automation-run-history"]').exists()).toBe(true);
    expect(editor(wrapper).exists()).toBe(false);
  });

  it('shows the other rule when it changes from one to another', async () => {
    listOf(RULE, SECOND);
    const { wrapper, router } = await mountPage(`${LIST}?rule=r1`);
    await flushPromises();
    await router.push(`${LIST}?rule=r2`);
    await flushPromises();
    expect(nameIn(wrapper)).toBe('Bienvenida');
  });

  it('is the one of the rule being edited, so going back returns to the list instead of leaving the screen', async () => {
    const { wrapper, router } = await mountPage();
    await flushPromises();
    await wrapper.get('[data-part="automation-menu"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-part="automation-edit"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(`${LIST}?rule=r1`);
    expect(editor(wrapper).exists()).toBe(true);
    expect(heading(wrapper)).toEqual([es.config.automations.editTitle, false]);
    router.back();
    await flushPromises();
    expect(heading(wrapper)).toEqual([es.config.automations.title, true]);
    expect(router.currentRoute.value.fullPath).toBe(LIST);
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
  });

  it('is «new» for a new rule, and the list again when it is cancelled', async () => {
    const { wrapper, router } = await mountPage();
    await flushPromises();
    await wrapper.get('[data-part="automation-add"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ rule: 'new' });
    expect(heading(wrapper)).toEqual([es.config.automations.add, false]);
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(LIST);
    expect(editor(wrapper).exists()).toBe(false);
  });

  it('names what a new rule starts from, so going back chooses again', async () => {
    const { wrapper, router } = await mountPage(`${LIST}?rule=new`);
    await flushPromises();
    expect(wrapper.find('[data-part="rule-template"]').exists()).toBe(true);
    await router.push(`${LIST}?rule=new-topicPriority`);
    await flushPromises();
    expect(heading(wrapper)).toEqual([es.config.automations.add, false]);
    expect(editor(wrapper).exists()).toBe(true);
    router.back();
    await flushPromises();
    expect(router.currentRoute.value.query).toEqual({ rule: 'new' });
    expect(editor(wrapper).exists()).toBe(false);
    expect(wrapper.find('[data-part="rule-template"]').exists()).toBe(true);
  });

  it('closes by going back when the list is the entry before, so the history holds it once', async () => {
    const { wrapper, router } = await mountPage();
    await flushPromises();
    await router.push(`${LIST}?rule=new`);
    await flushPromises();
    Object.defineProperty(router.options.history, 'state', { value: { back: LIST } });
    const back = vi.spyOn(router, 'back');
    const replace = vi.spyOn(router, 'replace');
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    await flushPromises();
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect(router.currentRoute.value.fullPath).toBe(LIST);
  });

  it('says so when it names a rule the product does not have, over the list', async () => {
    const { wrapper } = await mountPage(`${LIST}?rule=gone`);
    await flushPromises();
    expect(wrapper.get('[data-part="automation-missing"]').text()).toBe(es.config.automations.missing);
    expect(heading(wrapper)).toEqual([es.config.automations.title, true]);
    expect(wrapper.findAll('[data-part="automation-rule"]')).toHaveLength(1);
    expect(wrapper.find('[data-part="automation-add"]').exists()).toBe(true);
  });

  it('forgets the rule when another product is chosen', async () => {
    const { wrapper, router } = await mountPage(`${LIST}?rule=r1`);
    await flushPromises();
    api.mockResolvedValue({ items: [{ ...SECOND, productId: 'p2' }], version: 1 });
    screenProduct.value = 'p2';
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(LIST);
    expect(wrapper.find('[data-part="automation-missing"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="automation-rule"]').text()).toContain('Bienvenida');
  });
});

describe('changes that were not saved', () => {
  const asks = (wrapper: VueWrapper): boolean => wrapper.find('dialog[open] [data-part="unsaved-changes"]').exists();
  const answer = async (wrapper: VueWrapper, part: 'keep-editing' | 'discard-changes'): Promise<void> => {
    await wrapper.get(`[data-part="${part}"]`).trigger('click');
    await flushPromises();
  };
  const editing = async (change = true): Promise<{ wrapper: VueWrapper; router: Router }> => {
    const page = await mountPage();
    await flushPromises();
    await page.router.push(`${LIST}?rule=r1`);
    await flushPromises();
    if (change) await page.wrapper.get('[data-part="automation-rule-name"] input').setValue('Urgentes de hoy');
    return page;
  };
  const nameIn = (wrapper: VueWrapper): string => (wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value;
  const cancel = async (wrapper: VueWrapper): Promise<void> => {
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    await flushPromises();
  };

  it('are asked about before «Cancelar» throws them away, and stay with «Seguir editando»', async () => {
    const { wrapper, router } = await editing();
    await cancel(wrapper);
    expect(asks(wrapper)).toBe(true);
    await answer(wrapper, 'keep-editing');
    expect(asks(wrapper)).toBe(false);
    expect(nameIn(wrapper)).toBe('Urgentes de hoy');
    expect(router.currentRoute.value.query).toEqual({ rule: 'r1' });
  });

  it('are thrown away with «Descartar cambios», which goes on to the list', async () => {
    const { wrapper, router } = await editing();
    await cancel(wrapper);
    await answer(wrapper, 'discard-changes');
    expect(asks(wrapper)).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe(LIST);
    expect(wrapper.get('[data-part="automation-rule"]').text()).toContain('Urgentes');
  });

  it.each([
    ['going back', (router: Router) => router.back()],
    ['another page of the panel', (router: Router) => void router.push('/inbox')],
    ['another rule', (router: Router) => void router.push(`${LIST}?rule=new`)],
  ])('are asked about on the way to %s', async (_name, go) => {
    const { wrapper, router } = await editing();
    go(router);
    await flushPromises();
    expect(asks(wrapper)).toBe(true);
    await answer(wrapper, 'keep-editing');
    expect(router.currentRoute.value.fullPath).toBe(`${LIST}?rule=r1`);
    expect(nameIn(wrapper)).toBe('Urgentes de hoy');
  });

  it('ask nothing when there are none, also after a change was undone', async () => {
    const { wrapper, router } = await editing();
    await wrapper.get('[data-part="automation-rule-name"] input').setValue(RULE.name);
    await cancel(wrapper);
    expect(asks(wrapper)).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe(LIST);
  });

  it('ask nothing once they are saved', async () => {
    api.mockResolvedValue({ items: [RULE], version: 1 }); // the list, and the PUT whose answer nobody reads
    const { wrapper, router } = await editing();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(asks(wrapper)).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe(LIST);
  });

  it('do not hold a session that ended on its way to the sign-in, nor a change of the address that keeps the rule', async () => {
    const { wrapper, router } = await editing();
    await router.replace(`${LIST}?rule=r1&product=p1`);
    await flushPromises();
    expect(asks(wrapper)).toBe(false);
    expect(nameIn(wrapper)).toBe('Urgentes de hoy');
    await router.push('/login');
    await flushPromises();
    expect(asks(wrapper)).toBe(false);
    expect(router.currentRoute.value.path).toBe('/login');
  });

  it('make the browser ask before the tab is closed or reloaded, only while there are some', async () => {
    const unload = (): boolean => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const { wrapper } = await editing(false);
    expect(unload()).toBe(false);
    await wrapper.get('[data-part="automation-rule-name"] input').setValue('Urgentes de hoy');
    expect(unload()).toBe(true);
    await cancel(wrapper);
    await answer(wrapper, 'discard-changes');
    expect(unload()).toBe(false);
  });
});
