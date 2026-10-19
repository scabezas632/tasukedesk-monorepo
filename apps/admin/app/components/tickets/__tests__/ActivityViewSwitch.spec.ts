// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import ActivityViewSwitch from '../ActivityViewSwitch.vue';

const make = (view: 'conversation' | 'history' | 'all' = 'conversation') => mount(ActivityViewSwitch, { props: { view, controls: 'ticket-activity' }, attachTo: document.body });

describe('the selector of the «Actividad» area (ADR-0067 §1, §9)', () => {
  it('is a radio group named «Actividad» with «Conversación», «Historial» and «Todo», the current view checked and the only one in the tab order', () => {
    const wrapper = make('history');
    const group = wrapper.get('[role="radiogroup"]');
    expect(group.attributes('aria-label')).toBe(es.tickets.activity.label);
    const radios = wrapper.findAll('[role="radio"]');
    expect(radios.map((radio) => radio.text())).toEqual([es.tickets.activity.views.conversation, es.tickets.activity.views.history, es.tickets.activity.views.all]);
    expect(radios.map((radio) => radio.attributes('aria-checked'))).toEqual(['false', 'true', 'false']);
    expect(radios.map((radio) => radio.attributes('tabindex'))).toEqual(['-1', '0', '-1']);
    expect(radios.every((radio) => radio.attributes('aria-controls') === 'ticket-activity')).toBe(true);
    wrapper.unmount();
  });

  it('asks for the view clicked, and not for the one already shown', async () => {
    const wrapper = make();
    await wrapper.findAll('[role="radio"]')[0]!.trigger('click');
    await wrapper.findAll('[role="radio"]')[2]!.trigger('click');
    expect(wrapper.emitted('update:view')).toEqual([['all']]);
    wrapper.unmount();
  });

  it('moves with the arrow keys, Home and End, wrapping around, and takes the focus along', async () => {
    const wrapper = make('conversation');
    const radios = () => wrapper.findAll('[role="radio"]');
    await radios()[0]!.trigger('keydown', { key: 'ArrowRight' });
    expect(wrapper.emitted('update:view')?.at(-1)).toEqual(['history']);
    await wrapper.setProps({ view: 'history' });
    await flushPromises();
    expect(document.activeElement).toBe(radios()[1]!.element);
    await radios()[1]!.trigger('keydown', { key: 'End' });
    expect(wrapper.emitted('update:view')?.at(-1)).toEqual(['all']);
    await wrapper.setProps({ view: 'all' });
    await radios()[2]!.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.emitted('update:view')?.at(-1)).toEqual(['conversation']);
    await wrapper.setProps({ view: 'conversation' });
    await radios()[0]!.trigger('keydown', { key: 'ArrowLeft' });
    expect(wrapper.emitted('update:view')?.at(-1)).toEqual(['all']);
    await radios()[0]!.trigger('keydown', { key: 'Home' });
    expect(wrapper.emitted('update:view')).toHaveLength(4); // Home on the first one asks for nothing
    wrapper.unmount();
  });
});
