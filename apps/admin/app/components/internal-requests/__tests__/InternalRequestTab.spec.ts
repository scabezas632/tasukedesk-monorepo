// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TicketDependency } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { agentHueOf } from '../../../utils/agent-hue';
import InternalRequestTab from '../InternalRequestTab.vue';
import { dependency, unreadable } from './fixtures';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const tab = (value: TicketDependency, send = vi.fn(() => Promise.resolve(true))) =>
  mount(InternalRequestTab, {
    props: { dependency: value, openerName: 'Bruno Baja', originTicketId: 'origin1', originNumber: 'IBU-1042', originProductName: 'Portal de obras', now: NOW, send },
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

  it('says that the data of the customer are frozen in the place of the subject (ADR-0191 §5)', () => {
    const wrapper = tab(dependency({ subject: null, messages: [], frozenAt: '2026-10-08T10:00:00.000Z', contentWithheld: true }));
    expect(wrapper.get('[data-part="request-band"]').text()).toContain('Datos congelados');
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
    expect(messages.map((message) => message.get('header [data-part="request-author"]').text())).toEqual(['Bruno Baja', 'TI']);
    expect(messages.map((message) => message.get('header [data-part="request-product"]').text())).toEqual(['Portal de obras', 'TI']);
    expect(messages[0]?.get('header time').attributes('datetime')).toBe('2026-10-08T10:00:00.000Z');
    expect(wrapper.text()).toContain('¿Desde qué red se conectan?');
    expect(wrapper.text()).toContain('Las notas internas de TI no se muestran aquí.');
    expect(wrapper.find('[data-part="request-omitted"]').exists()).toBe(true);
    wrapper.unmount();
  });

  // ADR-0158 §7: this ticket's product answers from the trailing lane, the other product from the leading one; each author wears a mark outside the card.
  it('puts this ticket product on the trailing lane and the other product on the leading one, each author marked outside the card', () => {
    const wrapper = tab(dependency());
    const entries = wrapper.findAll('[data-part="request-entry"]');
    expect(entries.map((entry) => entry.attributes('data-lane'))).toEqual(['end', 'start']);
    const marks = entries.map((entry) => entry.get('[data-part="agent-mark"]'));
    expect(marks[0]!.attributes('data-initials')).toBe('BB');
    expect(marks[0]!.attributes('data-hue')).toBe(agentHueOf('a2'));
    expect(marks[1]!.attributes('data-initials')).toBe('T');
    expect(marks[1]!.attributes('data-hue')).toBeUndefined();
    expect(entries.every((entry) => !entry.get('[data-part="request-message"]').find('[data-part="agent-mark"]').exists())).toBe(true);
    wrapper.unmount();
  });

  it('shows the images of the conversation in place and lists its other files, through the route of the request (ADR-0110 §5)', () => {
    const png = { id: 'f1', filename: 'error-vpn.png', contentType: 'image/png', size: 2048, scanStatus: 'CLEAN' as const, expiredAt: null };
    const pdf = { id: 'f2', filename: 'registro.pdf', contentType: 'application/pdf', size: 4096, scanStatus: 'CLEAN' as const, expiredAt: null };
    const reply = { id: 'dm3', author: { kind: 'PRODUCT' as const, agentId: null, displayName: 'TI' }, body: 'Mira el error ![error](attachment:f1)', bodyFormat: 'MARKDOWN' as const, createdAt: '2026-10-08T11:30:00.000Z', attachments: [png, pdf] };
    const wrapper = tab(dependency({ messages: [...dependency().messages, reply] }));
    const message = wrapper.findAll('[data-part="request-message"]')[2];
    expect(message?.get('img').attributes('src')).toBe('/api/tickets/origin1/dependencies/dep1/attachments/f1?disposition=inline');
    const files = wrapper.findAll('[data-part="attachment-download"]');
    // The image keeps its download chip under it; the PDF, which the text does not show, is listed once.
    expect(files.map((file) => [file.text(), file.attributes('href')])).toEqual([
      ['error-vpn.png', '/api/tickets/origin1/dependencies/dep1/attachments/f1'],
      ['registro.pdf', '/api/tickets/origin1/dependencies/dep1/attachments/f2'],
    ]);
    wrapper.unmount();
  });

  // ADR-0195 §1
  it('offers a file of the text the antivirus could not check as a question, not as a link', () => {
    const ZIP = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';
    const zip = { id: ZIP, filename: 'planos.zip', contentType: 'application/zip', size: 2048, scanStatus: 'UNSCANNABLE' as const, expiredAt: null };
    const reply = { id: 'dm3', author: { kind: 'PRODUCT' as const, agentId: null, displayName: 'TI' }, body: `Mira [planos.zip](attachment:${ZIP})`, bodyFormat: 'MARKDOWN' as const, createdAt: '2026-10-08T11:30:00.000Z', attachments: [zip] };
    const wrapper = tab(dependency({ messages: [...dependency().messages, reply] }));
    expect(wrapper.findAll('[data-part="request-message"]')[2]?.get('[data-part="inline-file"]').element.tagName).toBe('BUTTON');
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
