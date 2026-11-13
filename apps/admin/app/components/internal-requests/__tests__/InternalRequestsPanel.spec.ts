// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentTicketView, TicketDependency } from '@tasuke/sdk';
import { toasts } from '../../../utils/toasts';
import { lookup, ticket } from '../../tickets/__tests__/fixtures';
import InternalRequestsPanel from '../InternalRequestsPanel.vue';
import { dependency } from './fixtures';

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
const panel = (value: AgentTicketView = ticket()) => mount(InternalRequestsPanel, { props: { ticket: value, lookup }, attachTo: document.body, global: { stubs: { NuxtLink } } });
const dialog = (): HTMLDialogElement | null => document.body.querySelector('dialog[open]');

describe('the requests of a ticket to other products (ADR-0110)', () => {
  it('reads the dependencies of the ticket and shows a card for each, with how many are open', async () => {
    stored = [dependency(), dependency({ ticketId: 'dep3', number: 'TI-5', statusCategory: 'SOLVED', resolvedAt: '2026-10-08T11:30:00.000Z' })];
    const wrapper = panel();
    await flushPromises();
    expect(calls[0]?.url).toBe('/api/tickets/tk1/dependencies');
    expect(wrapper.get('[data-part="internal-requests"]').attributes('id')).toBe('internal-requests');
    expect(wrapper.text()).toContain('Solicitudes a otros productos');
    expect(wrapper.findAll('[data-dependency-id]').map((card) => card.attributes('data-dependency-id'))).toEqual(['dep1', 'dep3']);
    expect(wrapper.get('[data-part="internal-requests-count"]').text()).toBe('1 abierta de 2');
    expect(wrapper.emitted('open-dependencies')?.at(-1)?.[0]).toEqual([stored[0]]);
    wrapper.unmount();
  });

  it('shows nothing on a ticket without dependencies', async () => {
    const wrapper = panel();
    await flushPromises();
    expect(wrapper.find('[data-part="internal-requests"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens a request to another product: only the products that receive them, never the ticket’s own, and the card shows it', async () => {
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
    expect(open?.querySelector('[data-part="internal-request-scope"]')?.textContent).toContain('TI recibe solo lo que escribes aquí y una referencia a IBU-1042. No se copian mensajes, notas, adjuntos ni datos del cliente. Tú quedas como solicitante.');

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

    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/tickets/tk1/internal-requests', method: 'POST', body: { targetProductId: 'ti', subject: 'VPN caída', description: 'No conecta desde ayer', topicId: 'net' } });
    expect(dialog()).toBeNull();
    expect(toasts.value.at(-1)?.message).toBe('Se abrió la solicitud TI-4.');
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(wrapper.findAll('[data-dependency-id]')).toHaveLength(1);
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

  it('sends the interlocutor message to the dependent ticket and reads the conversation again', async () => {
    stored = [dependency()];
    const wrapper = panel();
    await flushPromises();
    await wrapper.get('[data-part="internal-request-composer"] textarea').setValue('Desde la oficina');
    await wrapper.get('[data-part="internal-request-composer"]').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/tickets/tk1/dependencies/dep1/messages', method: 'POST', body: { body: 'Desde la oficina' } });
    expect(toasts.value.at(-1)?.message).toBe('Mensaje enviado a TI.');
    expect(calls.filter((call) => call.url === '/api/tickets/tk1/dependencies')).toHaveLength(2);
    wrapper.unmount();
  });

  it('says so when the agent is no longer the interlocutor, and keeps the text', async () => {
    stored = [dependency()];
    refuse = 'INTERNAL_REQUEST_REPLY_NOT_ALLOWED';
    const wrapper = panel();
    await flushPromises();
    await wrapper.get('[data-part="internal-request-composer"] textarea').setValue('Hola');
    await wrapper.get('[data-part="internal-request-composer"]').trigger('submit');
    await flushPromises();
    expect(toasts.value.at(-1)?.message).toContain('Solo responde quien tiene asignado el ticket');
    expect((wrapper.get('[data-part="internal-request-composer"] textarea').element as HTMLTextAreaElement).value).toBe('Hola');
    wrapper.unmount();
  });

  it('comes into view when the agent came for it', async () => {
    stored = [dependency()];
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const wrapper = mount(InternalRequestsPanel, { props: { ticket: ticket(), lookup, focus: true }, attachTo: document.body, global: { stubs: { NuxtLink } } });
    await flushPromises();
    expect(scroll).toHaveBeenCalled();
    expect(document.activeElement?.textContent?.trim()).toBe('Solicitudes a otros productos');
    wrapper.unmount();
  });
});
