// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import UiCheckbox from '../UiCheckbox.vue';
import UiInput from '../UiInput.vue';
import UiSelect from '../UiSelect.vue';

describe('the input', () => {
  it('is named by its label, whatever its id', () => {
    const wrapper = mount(UiInput, { props: { label: 'Asunto', modelValue: '' }, attachTo: document.body });
    const input = wrapper.get('input');
    expect(wrapper.get('label').attributes('for')).toBe(input.attributes('id'));
    wrapper.unmount();
  });

  it('reports what the user types and takes its value from the model', async () => {
    const wrapper = mount(UiInput, { props: { label: 'Asunto', modelValue: 'hola' } });
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('hola');
    await wrapper.get('input').setValue('adiós');
    expect(wrapper.emitted('update:modelValue')).toEqual([['adiós']]);
  });

  it('says what is wrong in words, tied to the control', () => {
    const wrapper = mount(UiInput, { props: { label: 'Asunto', modelValue: '', error: 'Es demasiado largo' } });
    const input = wrapper.get('input');
    expect(input.attributes('aria-invalid')).toBe('true');
    const message = wrapper.get('[data-part="error"]');
    expect(message.text()).toBe('Es demasiado largo');
    expect(input.attributes('aria-describedby')).toContain(message.attributes('id'));
  });

  it('is a multi-line text area on request', () => {
    expect(mount(UiInput, { props: { label: 'Nota', modelValue: '', multiline: true } }).find('textarea').exists()).toBe(true);
  });
});

describe('the select', () => {
  const options = [
    { value: 'a', label: 'Alta' },
    { value: 'b', label: 'Baja' },
  ];

  it('lists its options under a label and reports the choice', async () => {
    const wrapper = mount(UiSelect, { props: { label: 'Prioridad', modelValue: 'a', options } });
    expect(wrapper.get('label').text()).toBe('Prioridad');
    expect(wrapper.findAll('option').map((o) => o.text())).toEqual(['Alta', 'Baja']);
    await wrapper.get('select').setValue('b');
    expect(wrapper.emitted('update:modelValue')).toEqual([['b']]);
  });

  it('offers an empty first option when it has a placeholder', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Tema', modelValue: '', options, placeholder: 'Todos' } });
    expect(wrapper.findAll('option')[0]?.text()).toBe('Todos');
    expect(wrapper.findAll('option')[0]?.attributes('value')).toBe('');
  });

  it('shows a disabled option without offering it, and can be disabled as a whole', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Estado', modelValue: 'a', options: [options[0]!, { ...options[1]!, disabled: true }], disabled: true } });
    expect(wrapper.findAll('option').map((o) => o.attributes('disabled'))).toEqual([undefined, '']);
    expect(wrapper.get('select').attributes('disabled')).toBeDefined();
  });

  it('is tied to the text that explains it', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Estado', modelValue: 'a', options, describedBy: 'why' } });
    expect(wrapper.get('select').attributes('aria-describedby')).toBe('why');
    expect(mount(UiSelect, { props: { label: 'Estado', modelValue: 'a', options } }).get('select').attributes('aria-describedby')).toBeUndefined();
  });

  it('goes back to its model after a choice when it is controlled, and follows the model when it changes', async () => {
    const wrapper = mount(UiSelect, { props: { label: 'Estado', modelValue: 'a', options, controlled: true } });
    const select = wrapper.get('select').element as HTMLSelectElement;
    await wrapper.get('select').setValue('b');
    expect(wrapper.emitted('update:modelValue')).toEqual([['b']]);
    await nextTick();
    expect(select.value).toBe('a');
    await wrapper.setProps({ modelValue: 'b' });
    expect(select.value).toBe('b');
  });

  it('keeps the choice of the user when it is not controlled', async () => {
    const wrapper = mount(UiSelect, { props: { label: 'Prioridad', modelValue: 'a', options } });
    await wrapper.get('select').setValue('b');
    await nextTick();
    expect((wrapper.get('select').element as HTMLSelectElement).value).toBe('b');
  });
});

describe('the checkbox', () => {
  it('is named by its label and reports its state', async () => {
    const wrapper = mount(UiCheckbox, { props: { label: 'Solo míos', modelValue: false } });
    expect(wrapper.get('label').text()).toBe('Solo míos');
    await wrapper.get('input').setValue(true);
    expect(wrapper.emitted('update:modelValue')).toEqual([[true]]);
  });
});
