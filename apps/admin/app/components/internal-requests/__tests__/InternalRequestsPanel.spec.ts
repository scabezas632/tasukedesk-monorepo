// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTicketView, TicketDependency } from '@tasuke/sdk';
import { toasts } from '../../../utils/toasts';
import { lookup, ticket } from '../../tickets/__tests__/fixtures';
import InternalRequestsPanel from '../InternalRequestsPanel.vue';
import { dependency, unreadable } from './fixtures';

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body?: unknown;
}

let calls: Call[];
let stored: TicketDependency[];
let refuse: string | undefined;
const TARGETS = {
  items: [
    { id: 'p', name: 'Portal de obras', topics: [] },
    { id: 'ti', name: 'TI', topics: [{ id: 'net', name: 'Redes', parentTopicId: null, depth: 1 }] },
  ],
};

beforeEach(() => {
  calls = [];
  stored = [];
  refuse = undefined;
  toasts.value = [];
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
    if (method === 'GET' && url === '/api/internal-request-targets') return Promise.resolve(TARGETS);
    if (method === 'GET') return Promise.resolve({ items: stored });
    if (refuse !== undefined) return Promise.reject(Object.assign(new Error(refuse), { data: { data: { code: refuse } } }));
    if (url.endsWith('/internal-requests')) {
      stored = [dependency()];
      return Promise.resolve({ id: 'dep1', number: 'TI-4' });
    }
    return Promise.resolve({ messageId: 'dm3' });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const panel = (value: AgentTicketView = ticket(), wide = false) => mount(InternalRequestsPanel, { props: { ticket: value, lookup, wide, selected: 'customer' }, attachTo: document.body, global: { stubs: { NuxtLink } } });
const dialog = (): HTMLDialogElement | null => document.body.querySelector('dialog[open]');

describe('the requests of a ticket to other products (ADR-0110)', () => {
  it('reads the dependencies of the ticket and, in the side pane, shows a chip per request that selects its tab', async () => {
    stored = [dependency(), dependency({ ticketId: 'dep3', number: 'TI-5', statusCategory: 'SOLVED', resolvedAt: '2026-10-08T11:30:00.000Z' })];
    const wrapper = panel();
    await flushPromises();
    expect(calls[0]?.url).toBe('/api/tickets/tk1/dependencies');
    expect(wrapper.get('[data-part="internal-requests"]').attributes('id')).toBe('internal-requests');
    expect(wrapper.get('h3').text()).toBe('Solicitudes a otros productos · 2');
    const chips = wrapper.findAll('[data-part="request-chip"]');
    expect(chips.map((chip) => chip.text())).toEqual(['TI-4 · Esperando tu respuesta', 'TI-5 · Resuelto']);
    expect(chips.map((chip) => chip.attributes('data-waiting'))).toEqual(['true', undefined]);
    expect(chips[0]?.element.tagName).toBe('BUTTON');
    await chips[1]!.trigger('click');
    expect(wrapper.emitted('select')?.at(-1)).toEqual(['dep3']);
    expect(wrapper.find('[data-part="request-row"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="open-internal-request"]').classes()).toContain('btn--quiet');
    expect(wrapper.emitted('open-dependencies')?.at(-1)?.[0]).toEqual([stored[0]]);
    wrapper.unmount();
  });

  it('in the wide view, is an index of rows with the product, the number and the state as a seal, and a secondary «Abrir solicitud»', async () => {
    stored = [dependency(), dependency({ ticketId: 'dep3', number: 'TI-5', statusCategory: 'OPEN' })];
    const wrapper = panel(ticket(), true);
    await flushPromises();
    const rows = wrapper.findAll('[data-part="request-row"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.get('[data-part="request-product"]').text()).toBe('TI');
    expect(rows[0]?.get('[data-part="request-number"]').text()).toBe('TI-4');
    expect(rows[0]?.get('[data-part="request-state"]').text()).toContain('Esperando tu respuesta');
    expect(rows[0]?.find('.seal').exists()).toBe(true);
    await rows[1]!.trigger('click');
    expect(wrapper.emitted('select')?.at(-1)).toEqual(['dep3']);
    expect(wrapper.find('[data-part="request-chip"]').exists()).toBe(false);
    const open = wrapper.get('[data-part="open-internal-request"]');
    expect(open.classes()).toContain('btn--secondary');
    expect(open.text()).toBe('Abrir solicitud');
    wrapper.unmount();
  });

  it('shows only the number and the product of a request the agent cannot read', async () => {
    stored = [unreadable()];
    const wrapper = panel();
    await flushPromises();
    expect(wrapper.get('[data-part="request-chip"]').text()).toBe('TI-9 · TI');
    wrapper.unmount();
  });

  it('marks the request whose tab is selected', async () => {
    stored = [dependency()];
    const wrapper = panel();
    await flushPromises();
    await wrapper.setProps({ selected: 'dep1' });
    expect(wrapper.get('[data-part="request-chip"]').attributes('aria-current')).toBe('true');
    wrapper.unmount();
  });

  it('shows nothing on a ticket without dependencies', async () => {
    const wrapper = panel();
    await flushPromises();
    expect(wrapper.find('[data-part="internal-requests"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens a request to another product: only the products that receive them, never the ticket’s own, and the section shows it', async () => {
    const wrapper = panel();
    await flushPromises();
    (wrapper.vm as unknown as { openRequest: () => void }).openRequest();
    await flushPromises();
    const open = dialog();
    expect(open?.textContent).toContain('Abrir solicitud a otro producto');
    expect(open?.textContent).toContain('Solo aparecen los productos que reciben solicitudes internas.');
    const product = open?.querySelector<HTMLSelectElement>('#internal-request-product');
    expect([...(product?.options ?? [])].map((option) => option.textContent?.trim())).not.toContain('Portal de obras');
    // The only other product is chosen for the agent, with what it receives in so many words.
    expect(product?.value).toBe('ti');
    // ADR-0125 §1: what is copied, and that the customer's address and phone are not shown.
    expect(open?.querySelector('[data-part="internal-request-scope"]')?.textContent).toContain(
      'TI recibe la conversación pública de IBU-1042, las notas que marques y sus adjuntos, además de lo que escribes aquí. No se muestran el correo ni el teléfono del cliente. Tú quedas como solicitante.',
    );
    // The agent's notes, none checked, with the same warning as a move: a customer message or a reply is never offered.
    const notes = open?.querySelector('[data-part="move-notes"]');
    expect(notes?.textContent).toContain('Revisa que no nombren derivaciones ni equipos de este producto.');
    const boxes = [...(notes?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])];
    expect(boxes.map((box) => [box.value, box.checked])).toEqual([['m2', false]]);
    expect(notes?.textContent).toContain('Pedir logs antes de escalar');
    boxes[0]!.click();

    const topic = open?.querySelector<HTMLSelectElement>('#internal-request-topic');
    topic!.value = 'net';
    topic!.dispatchEvent(new Event('change'));
    const [subject, description] = [...(open?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type]), input[type="text"], textarea') ?? [])];
    subject!.value = ' VPN caída ';
    subject!.dispatchEvent(new Event('input'));
    description!.value = 'No conecta desde ayer';
    description!.dispatchEvent(new Event('input'));
    await flushPromises();
    open?.querySelector<HTMLButtonElement>('[data-part="submit"]')?.click();
    await flushPromises();

    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/tickets/tk1/internal-requests', method: 'POST', body: { targetProductId: 'ti', subject: 'VPN caída', description: 'No conecta desde ayer', topicId: 'net', noteIds: ['m2'] } });
    expect(dialog()).toBeNull();
    expect(toasts.value.at(-1)?.message).toBe('Se abrió la solicitud TI-4.');
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(wrapper.findAll('[data-part="request-chip"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says why the API refused the request and keeps the dialog open', async () => {
    refuse = 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE';
    const wrapper = panel();
    await flushPromises();
    (wrapper.vm as unknown as { openRequest: () => void }).openRequest();
    await flushPromises();
    const open = dialog();
    const [subject, description] = [...(open?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type]), input[type="text"], textarea') ?? [])];
    subject!.value = 'VPN';
    subject!.dispatchEvent(new Event('input'));
    description!.value = 'x';
    description!.dispatchEvent(new Event('input'));
    await flushPromises();
    open?.querySelector<HTMLButtonElement>('[data-part="submit"]')?.click();
    await flushPromises();
    expect(dialog()?.querySelector('[data-part="error"]')?.textContent).toContain('Ese producto ya no recibe solicitudes internas');
    wrapper.unmount();
  });

  it('offers «Abrir solicitud» in its head, and never on a closed or discarded ticket', async () => {
    stored = [dependency()];
    const wrapper = panel();
    await flushPromises();
    expect(wrapper.find('[data-part="open-internal-request"]').exists()).toBe(true);
    await wrapper.setProps({ ticket: ticket({ statusCategory: 'CLOSED' }) });
    expect(wrapper.find('[data-part="open-internal-request"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('tells the ticket every dependency it read, for the tabs of its conversations', async () => {
    stored = [dependency(), dependency({ ticketId: 'dep3', number: 'TI-5', statusCategory: 'SOLVED', resolvedAt: '2026-10-08T11:30:00.000Z' })];
    const wrapper = panel();
    await flushPromises();
    expect(wrapper.emitted('dependencies')?.at(-1)?.[0]).toEqual(stored);
    wrapper.unmount();
  });

  const sendOf = (wrapper: ReturnType<typeof panel>) => (wrapper.vm as unknown as { send: (dependency: TicketDependency, body: string) => Promise<boolean> }).send;

  it('sends the interlocutor message to the dependent ticket and reads the conversation again', async () => {
    stored = [dependency()];
    const wrapper = panel();
    await flushPromises();
    expect(await sendOf(wrapper)(dependency(), 'Desde la oficina')).toBe(true);
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/tickets/tk1/dependencies/dep1/messages', method: 'POST', body: { body: 'Desde la oficina' } });
    expect(toasts.value.at(-1)?.message).toBe('Mensaje enviado a TI.');
    expect(calls.filter((call) => call.url === '/api/tickets/tk1/dependencies')).toHaveLength(2);
    wrapper.unmount();
  });

  it('says so when the agent is no longer the interlocutor', async () => {
    stored = [dependency()];
    refuse = 'INTERNAL_REQUEST_REPLY_NOT_ALLOWED';
    const wrapper = panel();
    await flushPromises();
    expect(await sendOf(wrapper)(dependency(), 'Hola')).toBe(false);
    expect(toasts.value.at(-1)?.message).toContain('Solo responde quien tiene asignado el ticket');
    wrapper.unmount();
  });
});
