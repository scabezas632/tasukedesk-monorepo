// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import TriageTicketPanel from '../TriageTicketPanel.vue';

const ticket = {
  id: 't1',
  number: 'TRI-7',
  version: 2,
  priority: 'NORMAL' as const,
  source: 'EMAIL' as const,
  contact: { contactId: 'c1', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T09:00:00.000Z',
  lastMessageAt: '2026-10-08T09:30:00.000Z',
  messageCount: 2,
  subject: 'No puedo entrar',
  originalSubject: 'No puedo entrar',
  excerpt: 'Hola',
  discard: null,
  messages: [
    { id: 'm1', visibility: 'PUBLIC' as const, author: { type: 'CONTACT' as const, id: 'c1' }, body: 'Hola, no puedo entrar', createdAt: '2026-10-08T09:00:00.000Z' },
    { id: 'm2', visibility: 'INTERNAL' as const, author: { type: 'AGENT' as const, id: 'a1' }, body: 'Parece de iBuilder', createdAt: '2026-10-08T09:30:00.000Z' },
  ],
};
const products = [{ id: 'p1', name: 'iBuilder', prefix: 'IBU' }, { id: 'p2', name: 'Ops', prefix: 'OPS' }];
const mountPanel = (props: Record<string, unknown> = {}) => mount(TriageTicketPanel, { props: { ticket, products, classifying: false, discarding: false, ...props } as never });

describe('a ticket in triage', () => {
  it('shows its number, subject, requester and the conversation, the internal note marked as such', () => {
    const wrapper = mountPanel();
    expect(wrapper.text()).toContain('TRI-7');
    expect(wrapper.get('h1').text()).toBe('No puedo entrar');
    expect(wrapper.text()).toContain('Jane Customer');
    expect(wrapper.text()).toContain('Nota interna');
    expect(wrapper.text()).toContain('Parece de iBuilder');
    expect(wrapper.text()).not.toMatch(/Responder/);
  });

  // ADR-0191 §5: nobody sorts nor discards it, and only the privacy officer reads it.
  it('says that its data are frozen, and has no way out of the queue', () => {
    const frozenAt = '2026-10-08T10:00:00.000Z';
    const wrapper = mountPanel({ ticket: { ...ticket, subject: null, originalSubject: null, excerpt: '', messages: [], frozenAt, contentWithheld: true } });
    expect(wrapper.get('h1').text()).toBe('Datos congelados');
    expect(wrapper.text()).toContain('Persona no visible');
    expect(wrapper.get('[data-part="frozen"]').text()).toContain('8 oct 2026');
    expect([wrapper.find('[data-part="classify"]').exists(), wrapper.find('[data-part="discard"]').exists()]).toEqual([false, false]);
    const read = mountPanel({ ticket: { ...ticket, frozenAt } });
    expect(read.get('h1').text()).toBe('No puedo entrar');
    expect(read.find('[data-part="classify"]').exists()).toBe(false);
  });

  it('names the ticket of an inactive product it answers, linked when the agent may open it and as a plain number otherwise (ADR-0115)', () => {
    const linked = mount(TriageTicketPanel, {
      props: { ticket: { ...ticket, origin: { kind: 'INACTIVE_PRODUCT_REPLY' as const, number: 'IBU-1042', ticketId: 'tk1' } }, products, classifying: false, discarding: false } as never,
      global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
    });
    expect(linked.get('[data-part="ticket-link"]').text()).toBe('Respuesta a IBU-1042');
    expect(linked.get('[data-part="ticket-link"] a').attributes('href')).toBe('/inbox/tk1');
    const plain = mountPanel({ ticket: { ...ticket, origin: { kind: 'INACTIVE_PRODUCT_REPLY' as const, number: 'IBU-1042', ticketId: null } } });
    expect(plain.get('[data-part="ticket-link"]').text()).toBe('Respuesta a IBU-1042');
    expect(plain.find('[data-part="ticket-link"] a').exists()).toBe(false);
    expect(mountPanel().find('[data-part="ticket-link"]').exists()).toBe(false);
  });

  it('assigns it to the product chosen, and only once one is chosen', async () => {
    const wrapper = mountPanel();
    const form = wrapper.get('[data-part="classify"]');
    expect(form.get('button').attributes('disabled')).toBeDefined();
    await form.get('select').setValue('p2');
    await form.trigger('submit');
    expect(wrapper.emitted('classify')).toEqual([['p2']]);
  });

  it('discards it for the reason chosen', async () => {
    const wrapper = mountPanel();
    const form = wrapper.get('[data-part="discard"]');
    await form.get('select').setValue('NOT_SUPPORT');
    await form.trigger('submit');
    expect(wrapper.emitted('discard')).toEqual([['NOT_SUPPORT']]);
  });

  it('offers neither action once it was discarded, and says why', () => {
    const wrapper = mountPanel({ ticket: { ...ticket, discard: { reason: 'SPAM', discardedAt: '2026-10-08T10:00:00.000Z' } } });
    expect(wrapper.find('[data-part="classify"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="discarded"]').text()).toBe('Descartado: Spam');
  });

  it('opens a bare address of a message through the redirect page, every other character as written (ADR-0108 §2)', () => {
    const body = 'Mi pantalla: https://shots.example.com/a/1.\nGracias';
    const wrapper = mountPanel({ ticket: { ...ticket, messages: [{ ...ticket.messages[0], body }] } });
    const part = wrapper.get('.ticket__body');
    expect(part.element.textContent).toBe(body);
    expect(part.get('a').text()).toBe('https://shots.example.com/a/1');
    expect(part.get('a').attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Fshots.example.com%2Fa%2F1', target: '_blank', rel: 'noopener noreferrer nofollow' });
  });

  it('keeps a message without an address as text, and never reads it as markup', () => {
    const body = '<img src=x onerror=alert(1)> sin enlace';
    const part = mountPanel({ ticket: { ...ticket, messages: [{ ...ticket.messages[0], body }] } }).get('.ticket__body');
    expect(part.element.textContent).toBe(body);
    expect(part.find('a').exists()).toBe(false);
    expect(part.find('img').exists()).toBe(false);
  });

  // ADR-0137 §6: the triage team reads a table of the e-mail in columns too.
  it('draws a data table of a message in a block of its own, in columns, and the rest of the body as before', () => {
    const table = 'Código   Nombre\n1001     Ana Pérez';
    const body = `Hola, estos son los datos:\n\n${table}\n\nGracias`;
    const wrapper = mountPanel({ ticket: { ...ticket, messages: [{ ...ticket.messages[0]!, body, tables: [{ start: body.indexOf(table), length: table.length }] }] } });
    const block = wrapper.get('[data-part="email-table"]');
    expect(block.get('pre').text()).toBe(table);
    expect(block.attributes('role')).toBe('group');
    expect(block.attributes('tabindex')).toBe('0');
    expect(block.attributes('aria-label')).toBe('Tabla del correo');
    expect(wrapper.text()).toContain('Hola, estos son los datos:');
    expect(wrapper.text()).toContain('Gracias');
  });

  it('draws a message without table marks as it always did, with no table block', () => {
    const wrapper = mountPanel();
    expect(wrapper.find('[data-part="email-table"]').exists()).toBe(false);
    expect(wrapper.findAll('.ticket__body').map((body) => body.text())).toEqual(['Hola, no puedo entrar', 'Parece de iBuilder']);
  });

  it('says why an action failed', () => {
    expect(mountPanel({ error: 'Este ticket ya no está en triage' }).get('[role="alert"]').text()).toBe('Este ticket ya no está en triage');
  });
});
