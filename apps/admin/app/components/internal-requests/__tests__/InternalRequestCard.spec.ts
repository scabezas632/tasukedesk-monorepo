// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TicketDependency } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import InternalRequestCard from '../InternalRequestCard.vue';
import { dependency, unreadable } from './fixtures';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const card = (value: TicketDependency, send = vi.fn(() => Promise.resolve(true))) =>
  mount(InternalRequestCard, { props: { dependency: value, openerName: 'Bruno Baja', customerName: 'Jane Customer', now: NOW, send }, attachTo: document.body, global: { stubs: { NuxtLink } } });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('a request to another product, on the origin ticket (ADR-0110 §4, §5)', () => {
  it('shows the product, the number and subject of its ticket, its state, who opened it and when', () => {
    const wrapper = card(dependency());
    expect(wrapper.get('[data-part="request-product"]').text()).toBe('TI');
    expect(wrapper.get('[data-part="request-number"]').text()).toBe('TI-4');
    expect(wrapper.get('[data-part="request-number"]').attributes('href')).toBe('/inbox/dep1');
    expect(wrapper.get('[data-part="request-subject"]').text()).toBe('VPN caída');
    expect(wrapper.get('[data-part="request-state"]').text()).toBe('Esperando tu respuesta');
    expect(wrapper.get('[data-part="request-opened"]').text()).toBe('Abierta por Bruno Baja · hace 2 horas');
    wrapper.unmount();
  });

  it.each([
    ['OPEN' as const, false, es.tickets.category.OPEN],
    ['SOLVED' as const, false, es.tickets.category.SOLVED],
    ['NEW' as const, true, 'Descartada'],
  ])('says a %s one (discarded: %s) by its category', (statusCategory, discarded, words) => {
    const wrapper = card(dependency({ statusCategory, discarded }));
    expect(wrapper.get('[data-part="request-state"]').text()).toBe(words);
    wrapper.unmount();
  });

  it('shows the public conversation with the other product, says its internal notes are not shown, and who answers it', () => {
    const wrapper = card(dependency());
    expect(wrapper.text()).toContain('Conversación con TI');
    expect(wrapper.text()).toContain('Las notas internas de TI no se muestran aquí.');
    expect(wrapper.findAll('[data-part="request-author"]').map((author) => author.text())).toEqual(['Bruno Baja', 'TI']);
    expect(wrapper.text()).toContain('¿Desde qué red se conectan?');
    expect(wrapper.get('[data-part="request-interlocutor"]').text()).toBe('Responde a TI quien tiene asignado TI-4: Ada Agent. Si se reasigna el ticket, el hilo pasa a la nueva persona.');
    wrapper.unmount();
  });

  it('offers the interlocutor a composer of its own, which says the customer never sees it', async () => {
    const send = vi.fn(() => Promise.resolve(true));
    const wrapper = card(dependency(), send);
    const composer = wrapper.get('[data-part="internal-request-composer"]');
    expect(composer.text()).toContain('Mensaje a TI');
    expect(composer.text()).toContain('Lo recibe el equipo de TI. Jane Customer (cliente) no lo ve.');
    expect(composer.get('[data-part="internal-request-send"]').text()).toBe('Enviar a TI');

    await composer.get('textarea').setValue('  Desde la red de la oficina  ');
    await composer.trigger('submit');
    await flushPromises();
    expect(send).toHaveBeenCalledWith('Desde la red de la oficina');
    expect((composer.get('textarea').element as HTMLTextAreaElement).value).toBe('');
    wrapper.unmount();
  });

  it('keeps the text when the message was refused', async () => {
    const wrapper = card(dependency(), vi.fn(() => Promise.resolve(false)));
    await wrapper.get('[data-part="internal-request-composer"] textarea').setValue('Hola');
    await wrapper.get('[data-part="internal-request-composer"]').trigger('submit');
    await flushPromises();
    expect((wrapper.get('[data-part="internal-request-composer"] textarea').element as HTMLTextAreaElement).value).toBe('Hola');
    wrapper.unmount();
  });

  it('gives no composer to anyone who is not the interlocutor', () => {
    const wrapper = card(dependency({ canReply: false }));
    expect(wrapper.find('[data-part="internal-request-composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="request-interlocutor"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows only the number and the product to who cannot read the dependent ticket', () => {
    const wrapper = card(unreadable());
    expect(wrapper.get('[data-part="request-number"]').text()).toBe('TI-9');
    expect(wrapper.get('[data-part="request-number"]').attributes('href')).toBeUndefined();
    expect(wrapper.find('[data-part="request-state"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="request-message"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="internal-request-composer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says when earlier messages were left out', () => {
    const wrapper = card(dependency({ earlierMessagesOmitted: true }));
    expect(wrapper.find('[data-part="request-omitted"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
