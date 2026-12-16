// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpClients } from '@tasuke/sdk';
import AllProductsMcpSection from '../AllProductsMcpSection.vue';
import { toasts } from '../../../utils/toasts';

type Flags = { conversation: boolean; internalNotes: boolean; escalationDialogue: boolean; ticketData: boolean };
const OFF: Flags = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false };
const PRODUCTS = [
  { id: 'p1', name: 'iBuilder' },
  { id: 'p2', name: 'Zeta' },
];
const CLIENTS: McpClients = { clients: [{ client: 'claude', ...OFF, conversation: true, internalNotes: true, reply: false }], updatedAt: null, catalog: [] };

let api: ReturnType<typeof vi.fn>;
let content: Record<string, Flags>;
let reply: Record<string, boolean>;
let unreadable: Set<string>;
let refused: Set<string>;

beforeEach(() => {
  toasts.value = [];
  content = { p1: { ...OFF }, p2: { ...OFF } };
  reply = { p1: false, p2: false };
  unreadable = new Set();
  refused = new Set();
  api = vi.fn((url: string, options?: { method?: string; body?: Record<string, boolean> }) => {
    const [, , , id, kind] = url.split('/');
    if (id === undefined || !(id in content)) return Promise.reject(new Error(`unexpected ${url}`));
    if (options?.method === 'PUT') {
      if (refused.has(id)) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'FORBIDDEN' } } }));
      if (kind === 'mcp-content') content[id] = { ...OFF, ...options.body };
      else reply[id] = options.body?.['reply'] === true;
      return Promise.resolve(undefined);
    }
    if (unreadable.has(id)) return Promise.reject(new Error('503'));
    if (kind === 'mcp-content') return Promise.resolve({ ...content[id], mayConfigure: true });
    return Promise.resolve({ reply: reply[id], mayConfigure: true });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const make = () => mount(AllProductsMcpSection, { props: { products: PRODUCTS, clients: CLIENTS }, attachTo: document.body });
const toggle = (wrapper: ReturnType<typeof make>, part: string) => wrapper.get(`[data-part="${part}"] button[role="switch"]`);
const puts = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'PUT');
const reads = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === undefined).length;

/**
 * «Todos los productos» on «Asistentes de IA»: the MCP content and actions switches of every product at once. Each change writes each product's own switch (the two keys
 * of ADR-0104 §2 and ADR-0153 §5 stay per product), only that kind, and only where the product does not have it yet.
 */
describe('the switches of every product at once', () => {
  it('shows a kind on while any product has it on, and in how many products it is on when they differ', async () => {
    content.p1 = { ...OFF, conversation: true };
    reply.p2 = true;
    const wrapper = make();
    await flushPromises();

    expect(wrapper.get('[data-part="product-mcp-content"]').text()).toContain('Qué contenido de los tickets de todos los productos pueden recibir');
    expect(toggle(wrapper, 'product-mcp-content-conversation').attributes('aria-checked')).toBe('true');
    expect(wrapper.get('[data-part="product-mcp-content-conversation-note"]').text()).toBe('Encendido en 1 de 2 productos.');
    expect(toggle(wrapper, 'product-mcp-content-internalNotes').attributes('aria-checked')).toBe('false');
    expect(wrapper.find('[data-part="product-mcp-content-internalNotes-note"]').exists()).toBe(false);
    expect(toggle(wrapper, 'product-mcp-reply').attributes('aria-checked')).toBe('true');
    expect(wrapper.get('[data-part="product-mcp-reply-note"]').text()).toBe('Encendido en 1 de 2 productos.');
    expect(wrapper.get('[data-part="product-mcp-actions"]').text()).toContain('Los agentes de cada producto pueden responder a los clientes desde los asistentes de IA que tengan permiso.');
    wrapper.unmount();
  });

  it('turns a kind on in every product after its third-party warning, keeping the other kinds of each product', async () => {
    content.p1 = { ...OFF, internalNotes: true };
    const wrapper = make();
    await flushPromises();

    await toggle(wrapper, 'product-mcp-content-conversation').trigger('click');
    expect(puts()).toHaveLength(0);
    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([
      ['/api/products/p1/mcp-content', { method: 'PUT', body: { ...OFF, conversation: true, internalNotes: true } }],
      ['/api/products/p2/mcp-content', { method: 'PUT', body: { ...OFF, conversation: true } }],
    ]);
    expect(toggle(wrapper, 'product-mcp-content-conversation').attributes('aria-checked')).toBe('true');
    expect(wrapper.find('[data-part="product-mcp-content-conversation-note"]').exists()).toBe(false);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: 'Guardado en los 2 productos.' });
    wrapper.unmount();
  });

  it('turns a kind off at once in every product that has it, and writes no product that already has it off', async () => {
    content.p1 = { ...OFF, conversation: true, ticketData: true };
    const wrapper = make();
    await flushPromises();

    await toggle(wrapper, 'product-mcp-content-conversation').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/products/p1/mcp-content', { method: 'PUT', body: { ...OFF, ticketData: true } }]]);
    expect(toggle(wrapper, 'product-mcp-content-conversation').attributes('aria-checked')).toBe('false');
    wrapper.unmount();
  });

  it('turns replying from AI assistants on in every product that does not have it', async () => {
    reply.p1 = true;
    reply.p2 = false;
    content.p1 = { ...OFF };
    const wrapper = make();
    await flushPromises();

    await toggle(wrapper, 'product-mcp-reply').trigger('click');
    await flushPromises();
    expect(puts()).toEqual([['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: false } }]]);

    await toggle(wrapper, 'product-mcp-reply').trigger('click');
    await flushPromises();
    expect(puts().slice(1)).toEqual([
      ['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: true } }],
      ['/api/products/p2/mcp-actions', { method: 'PUT', body: { reply: true } }],
    ]);
    expect(toggle(wrapper, 'product-mcp-reply').attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('says in how many products a change was saved when some refuse it, and reads every product again', async () => {
    refused.add('p2');
    const wrapper = make();
    await flushPromises();
    const before = reads();

    await toggle(wrapper, 'product-mcp-reply').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-part="product-mcp-actions-error"]').text()).toContain('Se guardó en 1 de 2 productos.');
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error' });
    expect(reads()).toBeGreaterThan(before);
    expect(wrapper.get('[data-part="product-mcp-reply-note"]').text()).toBe('Encendido en 1 de 2 productos.');
    wrapper.unmount();
  });

  it('shows no switch while a product cannot be read, since a change could not keep that product\'s other kinds', async () => {
    unreadable.add('p2');
    const wrapper = make();
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-content"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="product-mcp-actions"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="all-products-mcp-unreadable"]').text()).toBe('No se pudo leer la configuración de todos los productos. Vuelve a intentarlo en un momento.');
    wrapper.unmount();
  });
});
