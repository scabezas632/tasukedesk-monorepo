// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import ProductMcpActionsSection from '../ProductMcpActionsSection.vue';
import { toasts } from '../../../utils/toasts';

let api: ReturnType<typeof vi.fn>;
let state: Record<string, boolean>;
let readFails: boolean;
let saveFails: boolean;
let refreshFails: boolean;
let puted: boolean;

beforeEach(() => {
  toasts.value = [];
  state = { reply: false, mayConfigure: true };
  readFails = false;
  saveFails = false;
  refreshFails = false;
  puted = false;
  api = vi.fn((url: string, options?: { method?: string; body?: Record<string, boolean> }) => {
    if (url !== '/api/products/p1/mcp-actions') return Promise.reject(new Error(`unexpected ${url}`));
    if (options?.method === 'PUT') {
      if (saveFails) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'FORBIDDEN' } } }));
      state = { ...state, ...options.body };
      puted = true;
      return Promise.resolve(undefined);
    }
    if (refreshFails && puted) return Promise.reject(new Error('503'));
    return readFails ? Promise.reject(new Error('403')) : Promise.resolve(state);
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useAsyncData: (_key: unknown, handler: () => Promise<unknown>) => {
      const data = ref<unknown>(null);
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
        } catch {
          data.value = null;
        }
      };
      void refresh();
      return { data, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const make = () => mount(ProductMcpActionsSection, { props: { productId: 'p1', productName: 'iBuilder' }, attachTo: document.body });
const toggle = (wrapper: ReturnType<typeof make>) => wrapper.get('[data-part="product-mcp-reply"] button[role="switch"]');
const puts = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT');

/** ADR-0153 §5 on the pages that host the switches of a product: «Responder desde asistentes de IA», editable only when the API says the caller may. */
describe('the product switch «Responder desde asistentes de IA»', () => {
  it('is editable when the API says the caller may configure it, and saves the whole setting', async () => {
    const wrapper = make();
    await flushPromises();

    expect(wrapper.text()).toContain('Responder desde asistentes de IA');
    expect(wrapper.text()).toContain('Los agentes de este producto pueden responder a los clientes desde los asistentes de IA que tengan permiso.');
    expect(toggle(wrapper).attributes('aria-checked')).toBe('false');
    await toggle(wrapper).trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: false } }]]);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('shows the four groups of ADR-0156 beside replying, each with its own switch and hint, all off by default', async () => {
    const wrapper = make();
    await flushPromises();

    for (const [part, label, hint] of [
      ['product-mcp-edit-ticket', 'Editar tickets desde asistentes de IA', 'Los agentes de este producto pueden cambiar el estado (nunca a cerrado), el tema, el asignado, la prioridad, las etiquetas y los campos de sus tickets desde los asistentes de IA que tengan permiso.'],
      ['product-mcp-internal-note', 'Notas internas desde asistentes de IA', 'Los agentes de este producto pueden agregar notas internas a sus tickets desde los asistentes de IA que tengan permiso.'],
      ['product-mcp-escalate', 'Derivar desde asistentes de IA', 'Los agentes de este producto pueden derivar sus tickets a otros equipos desde los asistentes de IA que tengan permiso.'],
      ['product-mcp-linear-issue', 'Issues de Linear desde asistentes de IA', 'Los agentes de este producto pueden crear el issue de Linear de sus tickets desde los asistentes de IA que tengan permiso.'],
    ] as const) {
      expect(wrapper.get(`[data-part="${part}"]`).text()).toContain(label);
      expect(wrapper.get(`[data-part="${part}"]`).text()).toContain(hint);
      expect(wrapper.get(`[data-part="${part}"] button[role="switch"]`).attributes('aria-checked')).toBe('false');
    }
    wrapper.unmount();
  });

  it('reads the product again right before the PUT, so a switch another administrator turned off since stays off', async () => {
    state = { reply: true, editTicket: false, internalNote: false, escalate: true, linearIssue: false, mayConfigure: true };
    const wrapper = make();
    await flushPromises();
    // Another administrator turns escalating off while this card still shows it on.
    state = { ...state, escalate: false };

    await wrapper.get('[data-part="product-mcp-linear-issue"] button[role="switch"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: true } }]]);
    wrapper.unmount();
  });

  it('turns a group on writing the five switches whole, keeping the ones that were on, and shows it saved', async () => {
    state = { reply: true, editTicket: false, internalNote: false, escalate: true, linearIssue: false, mayConfigure: true };
    const wrapper = make();
    await flushPromises();

    await wrapper.get('[data-part="product-mcp-linear-issue"] button[role="switch"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: true, editTicket: false, internalNote: false, escalate: true, linearIssue: true } }]]);
    expect(wrapper.get('[data-part="product-mcp-linear-issue"] button[role="switch"]').attributes('aria-checked')).toBe('true');
    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('disables the four groups too while the caller may not configure them', async () => {
    state = { reply: false, mayConfigure: false };
    const wrapper = make();
    await flushPromises();
    for (const part of ['product-mcp-edit-ticket', 'product-mcp-internal-note', 'product-mcp-escalate', 'product-mcp-linear-issue']) {
      expect(wrapper.get(`[data-part="${part}"] button[role="switch"]`).attributes('disabled')).toBeDefined();
    }
    wrapper.unmount();
  });

  it('shows the saved value, and the success toast, when the change is saved but reading it again fails', async () => {
    refreshFails = true;
    const wrapper = make();
    await flushPromises();
    await toggle(wrapper).trigger('click');
    await flushPromises();

    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    expect(wrapper.find('[data-part="product-mcp-actions-error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is shown read-only, and never saves, when the API says the caller may not configure it', async () => {
    state = { reply: true, mayConfigure: false };
    const wrapper = make();
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-actions-read-only"]').exists()).toBe(true);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('true');
    await toggle(wrapper).trigger('click');
    expect(puts()).toHaveLength(0);
    wrapper.unmount();
  });

  it('says a refused change under the switch and keeps it as the API has it', async () => {
    saveFails = true;
    const wrapper = make();
    await flushPromises();
    await toggle(wrapper).trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-actions-error"]').exists()).toBe(true);
    expect(toggle(wrapper).attributes('aria-checked')).toBe('false');
    wrapper.unmount();
  });

  it('is not shown to who may not read it (the API refuses lower roles)', async () => {
    readFails = true;
    const wrapper = make();
    await flushPromises();
    expect(wrapper.find('[data-part="product-mcp-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
