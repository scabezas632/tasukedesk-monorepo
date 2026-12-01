// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import LayoutToggle from '../LayoutToggle.vue';

describe('the «Tabla / Kanban» toggle', () => {
  it('is a named group of two buttons, the current layout pressed', () => {
    const wrapper = mount(LayoutToggle, { props: { layout: 'table' } });
    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe(es.inbox.layout.label);
    const [table, kanban] = wrapper.findAll('button');
    expect(table!.text()).toBe(es.inbox.layout.table);
    expect(table!.attributes('aria-pressed')).toBe('true');
    expect(kanban!.text()).toBe(es.inbox.layout.kanban);
    expect(kanban!.attributes('aria-pressed')).toBe('false');
  });

  it('asks for the other layout, and not for the one already shown', async () => {
    const wrapper = mount(LayoutToggle, { props: { layout: 'table' } });
    await wrapper.get('[data-layout="table"]').trigger('click');
    await wrapper.get('[data-layout="kanban"]').trigger('click');
    expect(wrapper.emitted('update:layout')).toEqual([['kanban']]);
  });

  // ADR-0082: a text search is a table; the board cannot be asked for while it is on.
  it('offers the board disabled when the page cannot show it', () => {
    const wrapper = mount(LayoutToggle, { props: { layout: 'table', kanbanDisabled: true } });
    expect(wrapper.get('[data-layout="kanban"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-layout="table"]').attributes('disabled')).toBeUndefined();
  });

  // ADR-0129 §1: the escalation screens name the group their own way and keep the words of the two options.
  it('names the group with the label a screen gives it, with the same two options', () => {
    const wrapper = mount(LayoutToggle, { props: { layout: 'kanban', label: es.escalations.layout.label } });
    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe(es.escalations.layout.label);
    expect(wrapper.findAll('button').map((button) => button.text())).toEqual([es.inbox.layout.table, es.inbox.layout.kanban]);
  });
});
