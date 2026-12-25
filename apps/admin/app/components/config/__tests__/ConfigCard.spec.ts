// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ConfigCard from '../ConfigCard.vue';

describe('a summary card of a configuration screen', () => {
  const word = (props: { state?: 'on' | 'off'; stateLabel?: string }) => mount(ConfigCard, { props: { title: 'Academia', purpose: 'Para qué sirve.', ...props } }).find('[data-part="state-tag"]');

  it('says its state in the common word, or in the one the screen gives it, and nothing without a state', () => {
    expect(word({ state: 'on' }).text()).toBe('Encendido');
    const named = word({ state: 'on', stateLabel: 'Abierta' });
    expect([named.text(), named.attributes('data-state')]).toEqual(['Abierta', 'on']);
    expect(word({}).exists()).toBe(false);
  });
});
