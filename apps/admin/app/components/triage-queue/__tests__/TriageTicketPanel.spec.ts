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

  it('says why an action failed', () => {
    expect(mountPanel({ error: 'Este ticket ya no está en triage' }).get('[role="alert"]').text()).toBe('Este ticket ya no está en triage');
  });
});
