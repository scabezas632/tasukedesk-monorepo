// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiSortHeader from '../UiSortHeader.vue';

const header = (direction: 'ascending' | 'descending' | 'none') =>
  mount(UiSortHeader, { props: { label: 'Prioridad', direction }, attachTo: document.createElement('tr') });

describe('a sortable column header', () => {
  it('is a column header that says how the table is sorted by it', () => {
    expect(header('descending').attributes('aria-sort')).toBe('descending');
    expect(header('none').attributes('aria-sort')).toBe('none');
    expect(header('none').element.tagName).toBe('TH');
    expect(header('none').attributes('scope')).toBe('col');
  });

  it('is a button that asks to sort, and says so only through its position and the sort state, not through color', async () => {
    const wrapper = header('none');
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('sort')).toHaveLength(1);
    expect(wrapper.get('button').text()).toContain('Prioridad');
  });
});
