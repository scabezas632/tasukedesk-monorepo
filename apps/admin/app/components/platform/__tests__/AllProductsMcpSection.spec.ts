// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpClients } from '@tasuke/sdk';
import AllProductsMcpSection from '../AllProductsMcpSection.vue';
import { toasts } from '../../../utils/toasts';

type Flags = { conversation: boolean; internalNotes: boolean; escalationDialogue: boolean; ticketData: boolean; attachments: boolean };
const OFF: Flags = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
const PRODUCTS = [
  { id: 'p1', name: 'iBuilder' },
  { id: 'p2', name: 'Zeta' },
];
const CLIENTS: McpClients = { clients: [{ client: 'claude', ...OFF, conversation: true, internalNotes: true, reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false }], updatedAt: null, catalog: [] };

let api: ReturnType<typeof vi.fn>;
let content: Record<string, Flags>;
let reply: Record<string, boolean>;
let unreadable: Set<string>;
/** ADR-0156: the four groups each product has on (an answer of before it has none). */
let groups: Record<string, Record<string, boolean>>;
let refused: Set<string>;
let locked: Set<string>;
/** While set, every read answers what it would have answered then, only when released. */
let holding: Array<() => void> | undefined;
let inFlight: number;
let mostInFlight: number;

beforeEach(() => {
  toasts.value = [];
  content = { p1: { ...OFF }, p2: { ...OFF } };
  reply = { p1: false, p2: false };
  groups = { p1: {}, p2: {} };
  unreadable = new Set();
  refused = new Set();
  locked = new Set();
  holding = undefined;
  inFlight = 0;
  mostInFlight = 0;
  api = vi.fn(async (url: string, options?: { method?: string; body?: Record<string, boolean> }) => {
    inFlight += 1;
    mostInFlight = Math.max(mostInFlight, inFlight);
    try {
      await Promise.resolve();
      return await answer(url, options);
    } finally {
      inFlight -= 1;
    }
  });
  const answer = (url: string, options?: { method?: string; body?: Record<string, boolean> }): Promise<unknown> => {
    const [, , , id, kind] = url.split('/');
    if (id === undefined || !(id in content)) return Promise.reject(new Error(`unexpected ${url}`));
    if (options?.method === 'PUT') {
      if (refused.has(id)) return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'FORBIDDEN' } } }));
      if (kind === 'mcp-content') content[id] = { ...OFF, ...options.body };
      else {
        reply[id] = options.body?.['reply'] === true;
        groups[id] = Object.fromEntries(['editTicket', 'internalNote', 'escalate', 'linearIssue'].map((key) => [key, options.body?.[key] === true]));
      }
      return Promise.resolve(undefined);
    }
    if (unreadable.has(id)) return Promise.reject(new Error('503'));
    const read = kind === 'mcp-content' ? { ...content[id], mayConfigure: !locked.has(id) } : { reply: reply[id], ...groups[id], mayConfigure: !locked.has(id) };
    const held = holding;
    if (held === undefined) return Promise.resolve(read);
    return new Promise((resolve) => held.push(() => resolve(read)));
  };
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

  it('turns attachments on in every product that does not have it, writing the five switches of each (ADR-0157 §1)', async () => {
    content.p1 = { ...OFF, internalNotes: true };
    const wrapper = make();
    await flushPromises();

    await toggle(wrapper, 'product-mcp-content-attachments').trigger('click');
    expect(puts()).toHaveLength(0);
    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([
      ['/api/products/p1/mcp-content', { method: 'PUT', body: { ...OFF, internalNotes: true, attachments: true } }],
      ['/api/products/p2/mcp-content', { method: 'PUT', body: { ...OFF, attachments: true } }],
    ]);
    expect(toggle(wrapper, 'product-mcp-content-attachments').attributes('aria-checked')).toBe('true');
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
    expect(puts()).toEqual([['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false } }]]);

    await toggle(wrapper, 'product-mcp-reply').trigger('click');
    await flushPromises();
    expect(puts().slice(1)).toEqual([
      ['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: false } }],
      ['/api/products/p2/mcp-actions', { method: 'PUT', body: { reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: false } }],
    ]);
    expect(toggle(wrapper, 'product-mcp-reply').attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('shows the four groups of ADR-0156 beside replying, on while any product has them on, and says in how many products they differ', async () => {
    groups.p1 = { editTicket: true };
    const wrapper = make();
    await flushPromises();

    expect(toggle(wrapper, 'product-mcp-edit-ticket').attributes('aria-checked')).toBe('true');
    expect(wrapper.get('[data-part="product-mcp-edit-ticket-note"]').text()).toBe('Encendido en 1 de 2 productos.');
    for (const part of ['product-mcp-internal-note', 'product-mcp-escalate', 'product-mcp-linear-issue']) expect(toggle(wrapper, part).attributes('aria-checked')).toBe('false');
    expect(wrapper.text()).toContain('Los agentes de cada producto pueden editar los tickets desde los asistentes de IA que tengan permiso.');
    wrapper.unmount();
  });

  it('turns a group on in every product that does not have it, writing the five switches whole and keeping what each product has otherwise', async () => {
    reply.p1 = true;
    groups.p2 = { escalate: true };
    const wrapper = make();
    await flushPromises();

    await toggle(wrapper, 'product-mcp-linear-issue').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([
      ['/api/products/p1/mcp-actions', { method: 'PUT', body: { reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: true } }],
      ['/api/products/p2/mcp-actions', { method: 'PUT', body: { reply: false, editTicket: false, internalNote: false, escalate: true, linearIssue: true } }],
    ]);
    expect(toggle(wrapper, 'product-mcp-linear-issue').attributes('aria-checked')).toBe('true');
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
    expect(wrapper.get('[data-part="all-products-mcp-unreadable"]').text()).toContain('No se pudo leer la configuración de todos los productos. Vuelve a intentarlo en un momento.');
    wrapper.unmount();
  });

  it('reads each product again right before writing it, so a kind another administrator changed meanwhile is kept', async () => {
    const wrapper = make();
    await flushPromises();
    content.p1 = { ...OFF, ticketData: true };

    await toggle(wrapper, 'product-mcp-content-conversation').trigger('click');
    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([
      ['/api/products/p1/mcp-content', { method: 'PUT', body: { ...OFF, conversation: true, ticketData: true } }],
      ['/api/products/p2/mcp-content', { method: 'PUT', body: { ...OFF, conversation: true } }],
    ]);
    wrapper.unmount();
  });

  it('writes no product that, read again, already has the value', async () => {
    const wrapper = make();
    await flushPromises();
    content.p2 = { ...OFF, conversation: true };

    await toggle(wrapper, 'product-mcp-content-conversation').trigger('click');
    await wrapper.get('[data-part="mcp-content-accept"]').trigger('click');
    await flushPromises();

    expect(puts()).toEqual([['/api/products/p1/mcp-content', { method: 'PUT', body: { ...OFF, conversation: true } }]]);
    wrapper.unmount();
  });

  it('says in how many products a content change was saved when some refuse it', async () => {
    content.p1 = { ...OFF, conversation: true };
    content.p2 = { ...OFF, conversation: true };
    refused.add('p2');
    const wrapper = make();
    await flushPromises();

    await toggle(wrapper, 'product-mcp-content-conversation').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-part="product-mcp-content-error"]').text()).toContain('Se guardó en 1 de 2 productos.');
    expect(wrapper.get('[data-part="product-mcp-content-conversation-note"]').text()).toBe('Encendido en 1 de 2 productos.');
    wrapper.unmount();
  });

  it('offers «Reintentar» when a product cannot be read, and shows the switches once every product reads', async () => {
    unreadable.add('p2');
    const wrapper = make();
    await flushPromises();
    unreadable.clear();

    await wrapper.get('[data-part="all-products-mcp-retry"]').trigger('click');
    await flushPromises();

    expect(wrapper.find('[data-part="all-products-mcp-unreadable"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="product-mcp-content"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('keeps the latest read when an earlier one answers after it', async () => {
    holding = [];
    const wrapper = make();
    await flushPromises();
    const first = holding;
    holding = undefined;
    content.p1 = { ...OFF, internalNotes: true };

    await wrapper.setProps({ products: [...PRODUCTS].reverse() });
    await flushPromises();
    first.forEach((release) => release());
    await flushPromises();

    expect(toggle(wrapper, 'product-mcp-content-internalNotes').attributes('aria-checked')).toBe('true');
    wrapper.unmount();
  });

  it('asks for a few products at a time, never for all of a long catalog at once', async () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ id: `q${index}`, name: `Producto ${index}` }));
    for (const product of many) {
      content[product.id] = { ...OFF };
      reply[product.id] = false;
    }
    const wrapper = mount(AllProductsMcpSection, { props: { products: many, clients: CLIENTS }, attachTo: document.body });
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-content"]').exists()).toBe(true);
    expect(mostInFlight).toBeGreaterThan(0);
    expect(mostInFlight).toBeLessThanOrEqual(8);
    wrapper.unmount();
  });

  it('shows the switches read-only while any product says they cannot be changed', async () => {
    locked.add('p2');
    const wrapper = make();
    await flushPromises();

    expect(wrapper.find('[data-part="product-mcp-content-read-only"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="product-mcp-actions-read-only"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
