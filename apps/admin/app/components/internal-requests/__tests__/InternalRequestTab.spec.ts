// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TicketDependency } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import InternalRequestTab from '../InternalRequestTab.vue';
import { dependency, unreadable } from './fixtures';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const tab = (value: TicketDependency, send = vi.fn(() => Promise.resolve(true))) =>
  mount(InternalRequestTab, {
    props: { dependency: value, openerName: 'Bruno Baja', originNumber: 'IBU-1042', originProductName: 'Portal de obras', now: NOW, send },
    attachTo: document.body,
    global: { stubs: { NuxtLink } },
  });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the tab of a request to another product (ADR-0110 §4, §5)', () => {
  it('opens on a band that says the product, the subject, who opened it and when, that the customer never sees it, and the state as a seal', () => {
    const wrapper = tab(dependency());
    const band = wrapper.get('[data-part="request-band"]');
    expect(band.text()).toContain('TI · VPN caída · abierta por Bruno Baja hace 2 horas. El cliente no ve esta pestaña.');
    expect(band.get('[data-part="request-state"]').text()).toContain('Esperando tu respuesta');
    expect(band.find('.seal').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says a discarded request in words, without a seal', () => {
    const wrapper = tab(dependency({ discarded: true }));
    expect(wrapper.get('[data-part="request-state"]').text()).toBe('Descartada');
    expect(wrapper.find('[data-part="request-band"] .seal').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the public thread as message cards, signed with the product of each side, and says the internal notes are not shown', () => {
    const wrapper = tab(dependency({ earlierMessagesOmitted: true }));
    const messages = wrapper.findAll('[data-part="request-message"]');
    expect(messages.map((message) => message.get('[data-part="request-author"]').text())).toEqual(['Bruno Baja', 'TI']);
    expect(messages[0]?.get('[data-part="request-meta"]').text()).toContain('· Portal de obras ·');
    expect(messages[1]?.get('[data-part="request-meta"]').text()).toContain('· TI ·');
    expect(wrapper.text()).toContain('¿Desde qué red se conectan?');
    expect(wrapper.text()).toContain('Las notas internas de TI no se muestran aquí.');
    expect(wrapper.find('[data-part="request-omitted"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('gives the interlocutor the composer, which says the customer never sees it and why they answer', async () => {
    const send = vi.fn(() => Promise.resolve(true));
    const wrapper = tab(dependency(), send);
    const composer = wrapper.get('[data-part="internal-request-composer"]');
    expect(composer.text()).toContain('Mensaje a TI · el cliente no lo ve');
    expect(composer.get('[data-part="internal-request-send"]').text()).toBe('Enviar a TI');
    expect(composer.get('[data-part="internal-request-send"]').classes()).toContain('btn--action');
    expect(composer.text()).toContain(es.escalations.composer.shortcut);
    expect(composer.text()).toContain('Respondes tú porque tienes asignado IBU-1042.');
    expect(wrapper.find('[data-part="request-interlocutor"]').exists()).toBe(false);

    await composer.get('textarea').setValue('  Desde la red de la oficina  ');
    await composer.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true });
    await flushPromises();
    expect(send).toHaveBeenCalledWith('Desde la red de la oficina');
    expect((composer.get('textarea').element as HTMLTextAreaElement).value).toBe('');
    wrapper.unmount();
  });

  it('keeps the text when the message was refused', async () => {
    const wrapper = tab(dependency(), vi.fn(() => Promise.resolve(false)));
    await wrapper.get('[data-part="internal-request-composer"] textarea').setValue('Hola');
    await wrapper.get('[data-part="internal-request-composer"]').trigger('submit');
    await flushPromises();
    expect((wrapper.get('[data-part="internal-request-composer"] textarea').element as HTMLTextAreaElement).value).toBe('Hola');
    wrapper.unmount();
  });

  it('tells anyone else who answers, and gives them no composer', () => {
    const wrapper = tab(dependency({ canReply: false }));
    expect(wrapper.find('[data-part="internal-request-composer"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="request-interlocutor"]').text()).toBe('Responde a TI quien tiene asignado IBU-1042: Ada Agent. Si se reasigna el ticket, el hilo pasa a la nueva persona.');
    wrapper.unmount();
  });

  it('shows only the number and the product to who cannot read the dependent ticket', () => {
    const wrapper = tab(unreadable());
    expect(wrapper.get('[data-part="request-band"]').text()).toContain('TI-9 · TI. El cliente no ve esta pestaña.');
    expect(wrapper.find('[data-part="request-state"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="request-message"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="internal-request-composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="request-interlocutor"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
