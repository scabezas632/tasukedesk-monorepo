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
