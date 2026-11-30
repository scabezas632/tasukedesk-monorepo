// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computed, ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { LinearProductLink, LinearProductLinkState } from '@tasuke/sdk';
import { toasts } from '../../utils/toasts';
import LinearProductPage from '../product/linear.vue';

/** The product's «Linear» page outside Nuxt (ADR-0124 §1, §3, §4, §6): the tabs «Sincronización» and «Estados», each saving through the same PUT, and unlinking. */
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const INF = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f01';
const PLT = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f02';
const STATUSES = [
  { id: OPEN, name: 'Abierto', category: 'OPEN', archived: false, syncRole: null },
  { id: SOLVED, name: 'Resuelto', category: 'SOLVED', archived: false, syncRole: null },
  { id: 'old', name: 'Viejo', category: 'OPEN', archived: true, syncRole: null },
];
const saved: LinearProductLink = {
  workspaceId: 'w1',
  workspaceMismatch: false,
  team: { id: INF, name: 'Infraestructura', key: 'INF' },
  project: null,
  commentMode: 'INTERNAL_NOTE',
  content: { publicMessages: false, internalNotes: false },
  statusesFromLinear: [{ linearStateId: 's-done', statusId: SOLVED }],
  statusesToLinear: [],
  linkedAt: '2026-11-26T12:00:00.000Z',
  linkedBy: null,
  updatedAt: '2026-11-26T12:00:00.000Z',
  updatedBy: null,
};

let api: ReturnType<typeof vi.fn>;
let state: LinearProductLinkState;
let teamsRefusal: string | undefined;
let administers: boolean;
/** Requests that fail with a code, by `METHOD url` (GET without the method). */
let failing: Map<string, string>;
/** A PUT held until the test releases it. */
let heldPut: { release: () => void } | undefined;
let holdPuts: boolean;

const refusal = (code: string) => Promise.reject(Object.assign(new Error('refused'), { data: { data: { code } } }));

beforeEach(() => {
  state = { linked: true, link: saved };
  teamsRefusal = undefined;
  administers = true;
  failing = new Map();
  heldPut = undefined;
  holdPuts = false;
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const failure = failing.get(options?.method === undefined ? url : `${options.method} ${url}`);
    if (failure !== undefined) return refusal(failure);
    if (url === `/api/products/${PRODUCT}/linear` && options?.method === 'PUT') {
      // The API answers the link it saved: the body as the new saved link.
      const body = options.body as Pick<LinearProductLink, 'commentMode' | 'content' | 'statusesFromLinear' | 'statusesToLinear'> & { teamId: string; projectId: string | null };
      const team = body.teamId === PLT ? { id: PLT, name: 'Plataforma', key: 'PLT' } : { id: INF, name: 'Infraestructura', key: 'INF' };
      state = { linked: true, link: { ...saved, team, project: body.projectId === null ? null : { id: body.projectId, name: 'Soporte interno' }, commentMode: body.commentMode, content: body.content, statusesFromLinear: body.statusesFromLinear, statusesToLinear: body.statusesToLinear } };
      if (!holdPuts) return Promise.resolve(state);
      return new Promise((resolve) => (heldPut = { release: () => resolve(state) }));
    }
    if (url === `/api/products/${PRODUCT}/linear` && options?.method === 'DELETE') {
      state = { linked: false, link: null };
      return Promise.resolve(null);
    }
    if (url === `/api/products/${PRODUCT}/linear`) return Promise.resolve(state);
    if (url === '/api/integrations/linear/teams') return teamsRefusal === undefined ? Promise.resolve({ teams: [{ id: INF, name: 'Infraestructura', key: 'INF' }, { id: PLT, name: 'Plataforma', key: 'PLT' }] }) : refusal(teamsRefusal);
    if (url === `/api/integrations/linear/teams/${INF}/projects`) return Promise.resolve({ projects: [{ id: 'p1', name: 'Soporte interno' }] });
    if (url === `/api/integrations/linear/teams/${PLT}/projects`) return Promise.resolve({ projects: [] });
    if (url === `/api/integrations/linear/teams/${INF}/states`) {
      return Promise.resolve({ states: [{ id: 's-started', name: 'In Progress', type: 'started', position: 2 }, { id: 's-done', name: 'Done', type: 'completed', position: 3 }] });
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useConfigScreen: () => ({
      productId: ref(PRODUCT),
      productName: ref('TI'),
      administers: computed(() => administers),
      directory: computed(() => ({ statuses: STATUSES, teams: [] })),
      state: ref(administers ? 'ready' : 'forbidden'),
      code: ref(undefined),
      retry: vi.fn(() => Promise.resolve()),
    }),
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
          data.value = null;
        }
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = () => mount(LinearProductPage, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });
const puts = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT').map(([, options]) => (options as { body: unknown }).body);
const openTab = async (wrapper: ReturnType<typeof mountPage>, label: string): Promise<void> => {
  const tab = wrapper.findAll('[role="tab"]').find((candidate) => candidate.text() === label);
  await tab?.trigger('click');
  await flushPromises();
};

describe('the product\'s «Linear» page', () => {
  it('shows the two tabs, the linked team, the comment mode radios in a fieldset and both switches off by default', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.findAll('[role="tab"]').map((tab) => tab.text())).toEqual(['Sincronización', 'Estados']);
    expect(wrapper.get<HTMLSelectElement>('[data-part="linear-team"] select').element.value).toBe(INF);
    const legend = wrapper.get('[data-part="linear-comment-mode"] legend');
    expect(legend.text()).toBe('Un comentario nuevo en el issue entra al ticket como:');
    expect(wrapper.findAll('[data-part="linear-comment-mode"] input[type="radio"]').map((radio) => (radio.element as HTMLInputElement).checked)).toEqual([true, false]);
    expect(wrapper.text()).toContain('Solo vale si quien comenta es de la mesa de ayuda de TI; si no, entra como nota interna.');
    expect(wrapper.findAll('[data-part="linear-content"] [role="switch"]').map((item) => item.attributes('aria-checked'))).toEqual(['false', 'false']);
    expect(wrapper.text()).toContain('Los adjuntos nunca se suben a Linear: el comentario muestra sus nombres, con un enlace al ticket.');
    wrapper.unmount();
  });

  it('saves the synchronization with the status tables as they were saved', async () => {
    const wrapper = mountPage();
    await flushPromises();

    await wrapper.get('[data-part="linear-comment-mode"] input[value="PUBLIC_REPLY"]').setValue(true);
    await wrapper.findAll('[data-part="linear-content"] [role="switch"]')[1]?.trigger('click');
    await wrapper.get('[data-part="linear-save-sync"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([
      { teamId: INF, projectId: null, commentMode: 'PUBLIC_REPLY', content: { publicMessages: false, internalNotes: true }, statusesFromLinear: [{ linearStateId: 's-done', statusId: SOLVED }], statusesToLinear: [] },
    ]);
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    wrapper.unmount();
  });

  it('maps the states both ways in «Estados», each row a select with «No sincronizar», and saves them with the saved synchronization', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await openTab(wrapper, 'Estados');

    const fromRows = wrapper.findAll('[data-part="linear-from-linear"] tbody tr');
    expect(fromRows.map((row) => row.get('th').text())).toEqual(['In Progress', 'Done']);
    expect(fromRows[0]?.get('select').attributes('aria-label') ?? fromRows[0]?.get('label').text()).toContain('Estado de Tasuke para In Progress');
    expect(fromRows[0]?.findAll('option').map((option) => option.text())).toEqual(['No sincronizar', 'Abierto', 'Resuelto']);
    const toRows = wrapper.findAll('[data-part="linear-to-linear"] tbody tr');
    expect(toRows.map((row) => row.get('th').text())).toEqual(['Abierto', 'Resuelto']);
    expect(toRows[0]?.text()).toContain('Abierto');

    await fromRows[0]?.get('select').setValue(OPEN);
    await toRows[1]?.get('select').setValue('s-done');
    await wrapper.get('[data-part="linear-save-states"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([
      {
        teamId: INF,
        projectId: null,
        commentMode: 'INTERNAL_NOTE',
        content: { publicMessages: false, internalNotes: false },
        statusesFromLinear: [{ linearStateId: 's-done', statusId: SOLVED }, { linearStateId: 's-started', statusId: OPEN }],
        statusesToLinear: [{ statusId: SOLVED, linearStateId: 's-done' }],
      },
    ]);
    wrapper.unmount();
  });

  it('asks to save the synchronization first in «Estados» for a product not linked yet', async () => {
    state = { linked: false, link: null };
    const wrapper = mountPage();
    await flushPromises();
    await openTab(wrapper, 'Estados');

    expect(wrapper.get('[data-part="linear-states-link-first"]').text()).toContain('Guarda primero la sincronización');
    expect(wrapper.find('[data-part="linear-save-states"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="linear-unlink"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['LINEAR_NOT_CONNECTED', 'La organización no tiene Linear conectado.'],
    ['LINEAR_CONNECTION_REVOKED', 'Linear retiró el acceso de Tasuke Desk'],
    ['LINEAR_LOOKUP_TOO_LARGE', 'más equipos, proyectos o estados de los que Tasuke Desk puede listar aquí'],
  ])('says %s in words instead of the form', async (code, words) => {
    teamsRefusal = code;
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="linear-unavailable"]').text()).toContain(words);
    expect(wrapper.find('[data-part="linear-save-sync"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says a link of another workspace does not sync until it is saved again', async () => {
    state = { linked: true, link: { ...saved, workspaceMismatch: true } };
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="linear-mismatch"]').text()).toContain('otro workspace de Linear');
    wrapper.unmount();
  });

  it('unlinks the product only after a confirmation, outside the tabs', async () => {
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.get('[data-part="linear-unlink-section"]').element.closest('[role="tabpanel"]')).toBeNull();
    await wrapper.get('[data-part="linear-unlink"]').trigger('click');
    await flushPromises();
    expect(api).not.toHaveBeenCalledWith(`/api/products/${PRODUCT}/linear`, { method: 'DELETE' });
    document.body.querySelector<HTMLButtonElement>('[data-part="linear-unlink-dialog"] button[type="submit"]')?.click();
    await flushPromises();

    expect(api).toHaveBeenCalledWith(`/api/products/${PRODUCT}/linear`, { method: 'DELETE' });
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    wrapper.unmount();
  });

  it('asks nothing of the API for an agent who does not administer the product', async () => {
    administers = false;
    const wrapper = mountPage();
    await flushPromises();

    expect(api).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  // Review t9f: rows of an archived status or of a state the team no longer has are not shown, so they are not saved again unseen.
  it('saves «Estados» without the rows of archived statuses or of states the team no longer has', async () => {
    state = {
      linked: true,
      link: { ...saved, statusesFromLinear: [{ linearStateId: 's-done', statusId: SOLVED }, { linearStateId: 's-gone', statusId: OPEN }, { linearStateId: 's-started', statusId: 'old' }], statusesToLinear: [{ statusId: 'old', linearStateId: 's-done' }] },
    };
    const wrapper = mountPage();
    await flushPromises();
    await openTab(wrapper, 'Estados');

    await wrapper.get('[data-part="linear-save-states"]').trigger('click');
    await flushPromises();

    expect(puts()).toMatchObject([{ statusesFromLinear: [{ linearStateId: 's-done', statusId: SOLVED }], statusesToLinear: [] }]);
    wrapper.unmount();
  });

  // Review t9g: only a confirmed state of the connection replaces the form; a passing failure is said with a way to retry.
  it('keeps the form and offers to retry when a lookup fails for a passing reason', async () => {
    failing.set(`/api/integrations/linear/teams/${INF}/projects`, 'LINEAR_UNAVAILABLE');
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('[data-part="linear-unavailable"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="linear-team"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="linear-lookup-failed"]').text()).toContain('Linear no responde en este momento');
    failing.clear();
    await wrapper.get('[data-part="linear-lookup-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="linear-lookup-failed"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="linear-project"] option').map((option) => option.text())).toContain('Soporte interno');
    wrapper.unmount();
  });

  // Review R3: «Estados» saves only the rows its tables show; with no team states to show it must never send a PUT that empties the saved mappings.
  it('never empties the saved status mappings when the team states cannot be read for a passing reason', async () => {
    failing.set(`/api/integrations/linear/teams/${INF}/states`, 'LINEAR_UNAVAILABLE');
    const wrapper = mountPage();
    await flushPromises();
    await openTab(wrapper, 'Estados');

    expect(wrapper.get('[data-part="linear-lookup-failed"]').text()).toContain('Linear no responde en este momento');
    expect(wrapper.find('[data-part="linear-from-linear"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="linear-save-states"]').exists()).toBe(false);

    await openTab(wrapper, 'Sincronización');
    await wrapper.get('[data-part="linear-save-sync"]').trigger('click');
    await flushPromises();

    expect(puts()).toMatchObject([{ statusesFromLinear: saved.statusesFromLinear, statusesToLinear: saved.statusesToLinear }]);
    wrapper.unmount();
  });

  it('offers to retry when the teams cannot be read for a passing reason', async () => {
    teamsRefusal = 'LINEAR_UNAVAILABLE';
    const wrapper = mountPage();
    await flushPromises();

    expect(wrapper.find('[data-part="linear-unavailable"]').exists()).toBe(false);
    teamsRefusal = undefined;
    await wrapper.get('[data-part="linear-lookup-retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="linear-team"]').exists()).toBe(true);
    wrapper.unmount();
  });

  // Review t9g: saving one tab keeps the other tab's unsaved edits, and the link read back does not overwrite them.
  it('keeps the unsaved rows of «Estados» when «Sincronización» is saved, and saves them later', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await openTab(wrapper, 'Estados');
    await wrapper.findAll('[data-part="linear-from-linear"] select')[0]?.setValue(OPEN);
    await openTab(wrapper, 'Sincronización');
    await wrapper.get('[data-part="linear-comment-mode"] input[value="PUBLIC_REPLY"]').setValue(true);
    await wrapper.get('[data-part="linear-save-sync"]').trigger('click');
    await flushPromises();

    await openTab(wrapper, 'Estados');
    expect((wrapper.findAll('[data-part="linear-from-linear"] select')[0]?.element as HTMLSelectElement).value).toBe(OPEN);
    await wrapper.get('[data-part="linear-save-states"]').trigger('click');
    await flushPromises();
    expect(puts().at(-1)).toMatchObject({ commentMode: 'PUBLIC_REPLY', statusesFromLinear: [{ linearStateId: 's-done', statusId: SOLVED }, { linearStateId: 's-started', statusId: OPEN }] });
    wrapper.unmount();
  });

  it('keeps the unsaved fields of «Sincronización» when «Estados» is saved', async () => {
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="linear-comment-mode"] input[value="PUBLIC_REPLY"]').setValue(true);
    await openTab(wrapper, 'Estados');
    await wrapper.findAll('[data-part="linear-to-linear"] select')[0]?.setValue('s-started');
    await wrapper.get('[data-part="linear-save-states"]').trigger('click');
    await flushPromises();

    expect(puts()).toMatchObject([{ commentMode: 'INTERNAL_NOTE', statusesToLinear: [{ statusId: OPEN, linearStateId: 's-started' }] }]);
    await openTab(wrapper, 'Sincronización');
    expect((wrapper.get('[data-part="linear-comment-mode"] input[value="PUBLIC_REPLY"]').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('saves one tab at a time: a save asked while another runs sends nothing', async () => {
    holdPuts = true;
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="linear-save-sync"]').trigger('click');
    await flushPromises();
    await openTab(wrapper, 'Estados');
    await wrapper.get('[data-part="linear-save-states"]').trigger('click');
    await flushPromises();

    expect(puts()).toHaveLength(1);
    heldPut?.release();
    await flushPromises();
    wrapper.unmount();
  });

  it('says why a save failed and keeps the draft', async () => {
    failing.set(`PUT /api/products/${PRODUCT}/linear`, 'LINEAR_PRODUCT_LINK_INVALID');
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="linear-comment-mode"] input[value="PUBLIC_REPLY"]').setValue(true);
    await wrapper.get('[data-part="linear-save-sync"]').trigger('click');
    await flushPromises();

    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    expect((wrapper.get('[data-part="linear-comment-mode"] input[value="PUBLIC_REPLY"]').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('keeps the unlink dialog open and says why when unlinking fails', async () => {
    failing.set(`DELETE /api/products/${PRODUCT}/linear`, 'LINEAR_UNAVAILABLE');
    const wrapper = mountPage();
    await flushPromises();
    await wrapper.get('[data-part="linear-unlink"]').trigger('click');
    await flushPromises();
    document.body.querySelector<HTMLButtonElement>('[data-part="linear-unlink-dialog"] button[type="submit"]')?.click();
    await flushPromises();

    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    expect(document.body.querySelector('[data-part="linear-unlink-dialog"]')?.textContent).toContain('Desvincular el producto');
    expect(wrapper.find('[data-part="linear-unlink-section"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
