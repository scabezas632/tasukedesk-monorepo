// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import SortSelect from '../SortSelect.vue';

describe('the sort of the list', () => {
  it('says what each option orders by', () => {
    const wrapper = mount(SortSelect, { props: { sort: 'newest' } });
    expect(wrapper.get('label').text()).toBe('Orden');
    expect(wrapper.get('label').classes()).toContain('sr-only'); // sighted users read the sort in the selected option
    expect(wrapper.findAll('option').map((o) => o.text())).toEqual(['Prioridad, luego la que más espera', 'Creación: más nuevos primero', 'Creación: más antiguos primero', 'Prioridad, luego más nuevos']);
  });

  it('names the sort the inbox opens by first: the priority and then who has waited longest', () => {
    expect(mount(SortSelect, { props: { sort: 'triage' } }).findAll('option')[0]?.text()).toBe('Prioridad, luego la que más espera');
  });

  it('reports the choice', async () => {
    const wrapper = mount(SortSelect, { props: { sort: 'newest' } });
    await wrapper.get('select').setValue('priority');
    expect(wrapper.emitted('update:sort')).toEqual([['priority']]);
  });
});
