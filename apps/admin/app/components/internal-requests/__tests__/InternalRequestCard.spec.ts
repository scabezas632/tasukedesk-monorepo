// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { TicketDependency } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import InternalRequestCard from '../InternalRequestCard.vue';
import { dependency, unreadable } from './fixtures';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const card = (value: TicketDependency) =>
  mount(InternalRequestCard, { props: { dependency: value, openerName: 'Bruno Baja', now: NOW }, attachTo: document.body, global: { stubs: { NuxtLink } } });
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

  it('shows only the number and the product to who cannot read the dependent ticket', () => {
    const wrapper = card(unreadable());
    expect(wrapper.get('[data-part="request-number"]').text()).toBe('TI-9');
    expect(wrapper.get('[data-part="request-number"]').attributes('href')).toBeUndefined();
    expect(wrapper.find('[data-part="request-state"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
