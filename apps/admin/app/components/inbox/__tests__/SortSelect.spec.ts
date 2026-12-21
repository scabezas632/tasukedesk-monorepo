// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import SortSelect from '../SortSelect.vue';

const options = [
  { value: 'triage', label: 'Prioridad: urgente primero' },
  { value: 'subject-desc', label: 'Asunto: de la Z a la A' },
];

describe('the sort of the list', () => {
  it('says what each order of the screen is, and which one is on', () => {
    const wrapper = mount(SortSelect, { props: { sort: 'subject-desc', options } });
    expect(wrapper.get('label').text()).toBe('Orden');
    expect(wrapper.get('label').classes()).toContain('sr-only'); // sighted users read the sort in the selected option
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual(['Prioridad: urgente primero', 'Asunto: de la Z a la A']);
    expect(wrapper.get('select').element.value).toBe('subject-desc');
  });

  it('reports the choice', async () => {
    const wrapper = mount(SortSelect, { props: { sort: 'triage', options } });
    await wrapper.get('select').setValue('subject-desc');
    expect(wrapper.emitted('update:sort')).toEqual([['subject-desc']]);
  });
});
