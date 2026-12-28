// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiSelect from '../UiSelect.vue';

describe('the groups of a select', () => {
  it('puts the options that name a group under it, in their order, and the ones without a group outside', () => {
    const wrapper = mount(UiSelect, {
      props: {
        label: 'Estado',
        modelValue: 'b',
        placeholder: 'Elige',
        options: [
          { value: 'a', label: 'Nuevo', group: 'Nuevo' },
          { value: 'b', label: 'En progreso', group: 'Abierto' },
          { value: 'c', label: 'En análisis', group: 'Abierto' },
          { value: 'd', label: 'Viejo (archivado)' },
        ],
      },
    });
    const groups = wrapper.findAll('optgroup').map((group) => [group.attributes('label'), group.findAll('option').map((option) => option.attributes('value'))]);
    expect(groups).toEqual([['Nuevo', ['a']], ['Abierto', ['b', 'c']]]);
    expect(wrapper.findAll('select > option').map((option) => option.attributes('value'))).toEqual(['', 'd']);
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('b');
  });

  it('has no group when no option names one', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Estado', modelValue: 'a', options: [{ value: 'a', label: 'Nuevo' }] } });
    expect(wrapper.find('optgroup').exists()).toBe(false);
    expect(wrapper.findAll('option')).toHaveLength(1);
  });
});

describe('the help of a select', () => {
  it('says the hint and then the error under it, and ties both to it', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Dominio', modelValue: '', options: [], hint: 'Los agrega quien opera.', error: 'Elige uno.' } });
    expect(wrapper.findAll('p').map((line) => line.text())).toEqual(['Los agrega quien opera.', 'Elige uno.']);
    const ids = wrapper.findAll('p').map((line) => line.attributes('id'));
    expect(new Set(wrapper.get('select').attributes('aria-describedby')?.split(' '))).toEqual(new Set(ids));
  });

  it('has no description without them', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Dominio', modelValue: '', options: [] } });
    expect(wrapper.get('select').attributes('aria-describedby')).toBeUndefined();
  });
});
