// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiTabs from '../UiTabs.vue';

const tabs = [
  { id: 'a', label: 'Conversación' },
  { id: 'b', label: 'Detalles' },
  { id: 'c', label: 'Historial' },
];
const make = (modelValue = 'a') => mount(UiTabs, { props: { tabs, modelValue, label: 'Secciones' }, attachTo: document.body });

describe('the tabs', () => {
  it('is a tab list with one selected tab that can take the focus', () => {
    const wrapper = make('b');
    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe('Secciones');
    const buttons = wrapper.findAll('[role="tab"]');
    expect(buttons.map((b) => b.attributes('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(buttons.map((b) => b.attributes('tabindex'))).toEqual(['-1', '0', '-1']);
    wrapper.unmount();
  });

  it('selects a tab when it is pressed', async () => {
    const wrapper = make();
    await wrapper.findAll('[role="tab"]')[2]!.trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([['c']]);
    wrapper.unmount();
  });

  it('moves with the arrow keys, wrapping at the ends, and with Home and End', async () => {
    const wrapper = make('a');
    await wrapper.findAll('[role="tab"]')[0]!.trigger('keydown', { key: 'ArrowRight' });
    await wrapper.findAll('[role="tab"]')[0]!.trigger('keydown', { key: 'ArrowLeft' });
    await wrapper.findAll('[role="tab"]')[0]!.trigger('keydown', { key: 'End' });
    await wrapper.findAll('[role="tab"]')[0]!.trigger('keydown', { key: 'Home' });
    expect(wrapper.emitted('update:modelValue')).toEqual([['b'], ['c'], ['c'], ['a']]);
    wrapper.unmount();
  });
});
