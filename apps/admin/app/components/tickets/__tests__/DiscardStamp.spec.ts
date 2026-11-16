// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import DiscardStamp from '../DiscardStamp.vue';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');

describe('the discard stamp', () => {
  it('says the ticket is discarded, why, and until when it can be restored', () => {
    const wrapper = mount(DiscardStamp, { props: { reason: 'SPAM', discardedAt: '2026-10-01T09:00:00.000Z', now: NOW, timeZone: 'UTC' } });
    expect(wrapper.get('[data-part="stamp"]').text()).toBe('Descartado');
    expect(wrapper.get('[data-part="reason"]').text()).toBe('Spam');
    expect(wrapper.get('[data-part="deadline"]').text()).toBe('Se puede restaurar hasta el 31 oct 2026');
    expect(wrapper.get('[data-part="deadline"]').attributes('datetime')).toBe('2026-10-31T09:00:00.000Z');
  });

  it('says the window is over once it is', () => {
    const wrapper = mount(DiscardStamp, { props: { reason: 'NOT_SUPPORT', discardedAt: '2026-08-01T09:00:00.000Z', now: NOW, timeZone: 'UTC' } });
    expect(wrapper.get('[data-part="reason"]').text()).toBe('No es soporte');
    expect(wrapper.get('[data-part="deadline"]').text()).toBe('El plazo para restaurar terminó el 31 ago 2026');
  });

  // ADR-0095 §3: a ticket moved to another product is discarded as MOVED and is never restored, so the stamp names no restore window.
  it('names a move as the reason and offers no restore window for it', () => {
    const wrapper = mount(DiscardStamp, { props: { reason: 'MOVED', discardedAt: '2026-10-01T09:00:00.000Z', now: NOW, timeZone: 'UTC' } });
    expect(wrapper.get('[data-part="stamp"]').text()).toBe('Descartado');
    expect(wrapper.get('[data-part="reason"]').text()).toBe('Movido');
    expect(wrapper.find('[data-part="deadline"]').exists()).toBe(false);
  });

  it('keeps the stamp and says no deadline when the discard date cannot be read', () => {
    const wrapper = mount(DiscardStamp, { props: { reason: 'SPAM', discardedAt: 'garbage', now: NOW } });
    expect(wrapper.get('[data-part="stamp"]').text()).toBe('Descartado');
    expect(wrapper.find('[data-part="deadline"]').exists()).toBe(false);
  });
});
