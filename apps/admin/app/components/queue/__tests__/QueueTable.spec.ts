// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import QueueTable from '../QueueTable.vue';

const table = (slots: Record<string, string> = {}) =>
  mount(QueueTable, { props: { label: 'Derivaciones' }, attrs: { class: 'mine', 'data-part': 'list' }, slots: { head: '<th>Ticket</th>', default: '<tr><td>IBU-1</td></tr>', ...slots } });

describe('the base of a queue table', () => {
  it('names the table, gives it the attributes of whoever shows it, and its class to the sheet', () => {
    const wrapper = table();
    expect(wrapper.get('table').attributes()).toMatchObject({ 'aria-label': 'Derivaciones', role: 'table', 'data-part': 'list' });
    expect(wrapper.get('.queue-sheet').classes()).toContain('mine');
  });

  it('keeps what goes over the head when something takes the place of the table', () => {
    const wrapper = table({ top: '<nav>tabs</nav>', instead: '<p>vacía</p>' });
    expect(wrapper.find('table').exists()).toBe(false);
    expect(wrapper.get('nav').text()).toBe('tabs');
    expect(wrapper.get('p').text()).toBe('vacía');
  });
});
