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
    expect(document.activeElement).toBe(wrapper.findAll('[role="tab"]')[0]!.element);
    wrapper.unmount();
  });

  it('can still be reached by the keyboard when the model matches no tab: the first one takes the focus', () => {
    const wrapper = make('gone');
    expect(wrapper.findAll('[role="tab"]').map((b) => b.attributes('tabindex'))).toEqual(['0', '-1', '-1']);
    wrapper.unmount();
  });

  it('gives every instance ids of its own', () => {
    const Both = { components: { UiTabs }, setup: () => ({ tabs }), template: '<div><UiTabs :tabs="tabs" model-value="a" label="Uno" /><UiTabs :tabs="tabs" model-value="a" label="Dos" /></div>' };
    const wrapper = mount(Both, { attachTo: document.body });
    const ids = wrapper.findAll('[role="tab"]').map((b) => b.attributes('id'));
    expect(new Set(ids).size).toBe(ids.length);
    wrapper.unmount();
  });

  it('keeps the id of a tab stable while the selection moves, and derived from the id of the tab', async () => {
    const wrapper = make('a');
    const before = wrapper.findAll('[role="tab"]').map((b) => b.attributes('id'));
    await wrapper.setProps({ modelValue: 'c' });
    expect(wrapper.findAll('[role="tab"]').map((b) => b.attributes('id'))).toEqual(before);
    expect(before.map((id) => id?.split('-tab-')[1])).toEqual(['a', 'b', 'c']);
    wrapper.unmount();
  });
});
