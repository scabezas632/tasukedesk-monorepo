// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import ConversationTabs from '../ConversationTabs.vue';

const TABS = [
  { id: 'customer', label: 'Cliente' },
  { id: 'dep1', label: 'TI-87', number: true, waiting: true },
  { id: 'dep2', label: 'FAC-31', number: true },
];
const make = (modelValue = 'customer') => mount(ConversationTabs, { props: { tabs: TABS, modelValue, label: 'Conversaciones', base: 'c' }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the conversation tabs of a ticket (ADR-0110 §5)', () => {
  it('is a tab list whose tabs control their panels, with the selected one alone in the tab order', () => {
    const wrapper = make('dep1');
    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBe('Conversaciones');
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs.map((tab) => tab.attributes('aria-selected'))).toEqual(['false', 'true', 'false']);
    expect(tabs.map((tab) => tab.attributes('tabindex'))).toEqual(['-1', '0', '-1']);
    expect(tabs[1]?.attributes('id')).toBe('c-tab-dep1');
    expect(tabs[1]?.attributes('aria-controls')).toBe('c-panel-dep1');
    wrapper.unmount();
  });

  it('says in a word, not by colour alone, that a request waits on this side', () => {
    const wrapper = make();
    const tabs = wrapper.findAll('[role="tab"]');
    expect(tabs[1]?.text()).toBe('TI-87 Espera');
    expect(tabs[1]?.find('[data-part="tab-waiting"]').exists()).toBe(true);
    expect(tabs[2]?.find('[data-part="tab-waiting"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('selects on click, and with the arrows, Home and End, wrapping around and moving the focus', async () => {
    const wrapper = make();
    const tabs = wrapper.findAll('[role="tab"]');
    await tabs[2]!.trigger('click');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['dep2']);
    await tabs[0]!.trigger('keydown', { key: 'ArrowLeft' });
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['dep2']);
    expect(document.activeElement?.id).toBe('c-tab-dep2');
    await tabs[2]!.trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['customer']);
    await tabs[0]!.trigger('keydown', { key: 'End' });
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['dep2']);
    await tabs[2]!.trigger('keydown', { key: 'Home' });
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['customer']);
    wrapper.unmount();
  });
});
