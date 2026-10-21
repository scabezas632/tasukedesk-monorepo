// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ReplySettings } from '@tasuke/sdk';
import RepliesPanel from '../RepliesPanel.vue';

const settings = { undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'es' } as unknown as ReplySettings;

// DESIGN.md, Target layout: the reply settings are always configured, and say so with the neutral tag and its check.
describe('the card of the replies to the customer', () => {
  it('is a raised card with its title, purpose and the «Configurado» tag, and its save in the foot', () => {
    const wrapper = mount(RepliesPanel, { props: { productId: 'p', productName: 'Acme', settings, submit: vi.fn() } });
    const card = wrapper.get('section.cfg-card');
    expect(card.get('h2').text()).toBe(es.config.replies.card.title);
    expect(card.get('[data-part="card-purpose"]').text()).toBe(es.config.replies.card.purpose);
    expect(card.get('header [data-part="state-tag"]').attributes('data-state')).toBe('configured');
    expect(card.find('.cfg-card__foot [data-part="save"]').exists()).toBe(true);
  });
});

// ADR-0073 §3: the quote of the reply, «Sin cita» by default, saved with the rest of the settings.
describe('the quote in the reply', () => {
  const submit = () => vi.fn().mockResolvedValue({ ok: true });

  it('offers «Sin cita» and «Último mensaje del cliente, sin firma», each with what it does, and starts on what the API read', () => {
    const wrapper = mount(RepliesPanel, { props: { productId: 'p', productName: 'Acme', settings: { ...settings, quoteMode: 'LAST_CUSTOMER_MESSAGE' }, submit: submit() } });
    const group = wrapper.get('[data-part="quote-mode"]');
    expect(group.get('legend').text()).toBe(es.config.replies.quote);
    expect(wrapper.get('[data-part="quote-NONE"]').text()).toContain('Sin cita');
    expect(wrapper.get('[data-part="quote-NONE"]').text()).toContain(es.config.replies.quoteOption.NONE.explanation);
    expect(wrapper.get('[data-part="quote-LAST_CUSTOMER_MESSAGE"]').text()).toContain('Último mensaje del cliente, sin firma');
    expect((wrapper.get('[data-part="quote-LAST_CUSTOMER_MESSAGE"] input').element as HTMLInputElement).checked).toBe(true);
  });

  it('reads settings without the field as «Sin cita», and saves the choice with the rest', async () => {
    const send = submit();
    const wrapper = mount(RepliesPanel, { props: { productId: 'p', productName: 'Acme', settings, submit: send } });
    expect((wrapper.get('[data-part="quote-NONE"] input').element as HTMLInputElement).checked).toBe(true);
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'replies.configure', settings: expect.objectContaining({ quoteMode: 'NONE' }) }));
    await wrapper.get('[data-part="quote-LAST_CUSTOMER_MESSAGE"] input').setValue(true);
    await wrapper.get('[data-part="replies-form"]').trigger('submit');
    expect(send).toHaveBeenLastCalledWith({
      kind: 'replies.configure',
      productId: 'p',
      settings: { undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'es', quoteMode: 'LAST_CUSTOMER_MESSAGE' },
    });
  });
});
