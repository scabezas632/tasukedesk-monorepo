// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import SortSelect from '../SortSelect.vue';

describe('the sort of the list', () => {
  it('says what each option orders by', () => {
    const wrapper = mount(SortSelect, { props: { sort: 'newest' } });
    expect(wrapper.get('label').text()).toBe('Orden');
    expect(wrapper.findAll('option').map((o) => o.text())).toEqual(['Creación: más nuevos primero', 'Creación: más antiguos primero', 'Prioridad, luego más nuevos']);
  });

  it('reports the choice', async () => {
    const wrapper = mount(SortSelect, { props: { sort: 'newest' } });
    await wrapper.get('select').setValue('priority');
    expect(wrapper.emitted('update:sort')).toEqual([['priority']]);
  });
});
