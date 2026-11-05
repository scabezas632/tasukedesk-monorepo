// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../test-support/setup';
import PriorityTape from '../PriorityTape.vue';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const at = (minutesAgo: number): string => new Date(NOW - minutesAgo * 60_000).toISOString();
const band = (priority: 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW', minutesAgo: number) => mount(PriorityTape, { props: { priority, lastMessageAt: at(minutesAgo), now: NOW } });

afterEach(() => setLocale('es'));

describe('the priority tape', () => {
  it('shows the priority code and the time since the last message', () => {
    const wrapper = band('URGENT', 12);
    expect(wrapper.get('[data-part="code"]').text()).toBe('URG');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('12m');
  });

  it('as the mark of an option holds no text at all and no wait, so the option keeps its own name alone', () => {
    const wrapper = mount(PriorityTape, { props: { priority: 'HIGH', mark: true } });
    expect(wrapper.element.textContent).toBe('');
    expect(wrapper.attributes('data-code')).toBe('ALTA');
    expect(wrapper.classes()).toContain('tape--high');
    expect(wrapper.find('[data-part="wait"]').exists()).toBe(false);
  });

  it.each([
    ['URGENT', 'URG', 'urgent'],
    ['HIGH', 'ALTA', 'high'],
    ['NORMAL', 'NORM', 'normal'],
    ['LOW', 'BAJA', 'low'],
  ] as const)('wears %s as %s on the %s step of the tape ramp', (priority, code, tone) => {
    const wrapper = band(priority, 5);
    expect(wrapper.get('[data-part="code"]').text()).toBe(code);
    expect(wrapper.classes()).toContain(`tape--${tone}`);
  });

  it('counts hours and days with the unit in the compact wait', () => {
    expect(band('NORMAL', 3 * 60).get('[data-part="wait"]').text()).toBe('3h');
    expect(band('NORMAL', 4 * 24 * 60).get('[data-part="wait"]').text()).toBe('4d');
  });

  it('tells a screen reader the whole thing in words, so the glyphs need no reading', () => {
    const wrapper = band('HIGH', 90);
    expect(wrapper.get('.sr-only').text()).toBe('Prioridad alta, esperando 1 hora');
    expect(wrapper.get('[data-part="code"]').attributes('aria-hidden')).toBe('true');
    expect(band('URGENT', 12).get('.sr-only').text()).toBe('Prioridad urgente, esperando 12 minutos');
  });

  it('speaks English when the locale is English', () => {
    setLocale('en');
    const wrapper = band('HIGH', 90);
    expect(wrapper.get('[data-part="code"]').text()).toBe('HIGH');
    expect(wrapper.get('.sr-only').text()).toBe('High priority, waiting 1 hour');
  });

  it('is not a control: the scale is never pressable', () => {
    const wrapper = band('URGENT', 1);
    expect(wrapper.find('button, a, [role="button"], [tabindex]').exists()).toBe(false);
  });
});
