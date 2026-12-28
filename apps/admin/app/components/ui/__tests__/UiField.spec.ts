// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it, vi } from 'vitest';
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

describe('an input that goes on with a text', () => {
  it('shows what goes before what is typed, and says it with the field, not as part of its name', () => {
    const wrapper = mount(UiInput, { props: { label: 'Dirección', modelValue: 'obras', prefix: 'desk.example.test/status/', hint: 'Letras minúsculas' } });
    const input = wrapper.get('input');
    const prefix = wrapper.get('[data-part="prefix"]');
    expect(prefix.text()).toBe('desk.example.test/status/');
    expect(wrapper.get('label').text()).toBe('Dirección');
    expect(input.attributes('aria-describedby')?.split(' ')).toEqual([prefix.attributes('id'), wrapper.get('.field__hint').attributes('id')]);
    expect((input.element as HTMLInputElement).value).toBe('obras');
    expect(mount(UiInput, { props: { label: 'Dirección', modelValue: '' } }).find('[data-part="prefix"]').exists()).toBe(false);
  });
});

describe('an input in a row that names it', () => {
  it('keeps its label for screen readers only', () => {
    const label = (hideLabel?: boolean) => mount(UiInput, { props: { label: 'Valor', modelValue: '', hideLabel } }).get('label');
    expect(label(true).text()).toBe('Valor');
    expect(label(true).element.closest('.sr-only')).not.toBeNull();
    expect(label().element.closest('.sr-only')).toBeNull();
  });
});

describe('the select', () => {
  const options = [
    { value: 'a', label: 'Alta' },
    { value: 'b', label: 'Baja' },
  ];
  const marked = [
    { value: 's', label: 'En progreso', mark: { kind: 'seal', category: 'OPEN' } },
    { value: 't', label: 'Urgente', mark: { kind: 'tape', priority: 'URGENT' } },
    { value: 'i', label: 'Grace Hopper (yo)', mark: { kind: 'initials', initials: 'GH' } },
    { value: 'n', label: 'Sin asignar', mark: { kind: 'nobody' } },
    { value: 'x', label: '(?)', mark: { kind: 'initials', initials: '' } },
    { value: 'p', label: 'Sin marca' },
  ] as const;

  it('stays a real select whose button mirrors the chosen option', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Estado', modelValue: 's', options: marked } });
    const select = wrapper.get('select').element as HTMLSelectElement;
    expect(select.firstElementChild?.tagName).toBe('BUTTON');
    expect(select.firstElementChild?.firstElementChild?.tagName).toBe('SELECTEDCONTENT');
    expect(select.options).toHaveLength(marked.length);
  });

  it('adds no button to a select with no marks: the browser shows its chosen word by itself', () => {
    expect(mount(UiSelect, { props: { label: 'Tema', modelValue: 'a', options } }).find('select button').exists()).toBe(false);
  });

  it('keeps the words of an option alone in its text, so a mark never joins its name in a system list', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Estado', modelValue: 's', options: marked, placeholder: 'Todos' } });
    expect(wrapper.findAll('option').map((option) => (option.element.textContent ?? '').trim())).toEqual(['Todos', 'En progreso', 'Urgente', 'Grace Hopper (yo)', 'Sin asignar', '(?)', 'Sin marca']);
  });

  it('draws the mark an option asks for, hidden from assistive technology, and no mark for the rest', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Estado', modelValue: 's', options: marked, placeholder: 'Todos' } });
    const [placeholder, seal, tape, initials, nobody, nameless, plain] = wrapper.findAll('option');
    expect(seal?.get('[data-part="mark"]').attributes('aria-hidden')).toBe('true');
    expect(seal?.find('.seal').exists()).toBe(true);
    expect(tape?.find('.tape').exists()).toBe(true);
    expect(initials?.get('[data-part="agent-mark"]').attributes('data-initials')).toBe('GH');
    expect(nobody?.get('[data-part="agent-mark"]').classes()).toContain('agent-mark--nobody');
    expect(nameless?.get('[data-part="agent-mark"]').classes()).not.toContain('agent-mark--nobody'); // someone, whose name gives no initials
    expect(nameless?.get('[data-part="agent-mark"]').attributes('data-initials')).toBeUndefined();
    expect(placeholder?.find('[data-part="mark"]').exists()).toBe(false);
    expect(plain?.find('[data-part="mark"]').exists()).toBe(false);
  });

  it('keeps a key or a press inside an open list from reaching what holds the select', async () => {
    const onKey = vi.fn();
    const onClick = vi.fn();
    const wrapper = mount({
      components: { UiSelect },
      setup: () => ({ onKey, onClick, options }),
      template: '<div @keydown="onKey" @click="onClick"><UiSelect label="Estado" model-value="a" :options="options" /></div>',
    });
    await wrapper.get('option').trigger('keydown', { key: 'j' });
    await wrapper.get('option').trigger('click');
    expect(onKey).not.toHaveBeenCalled();
    expect(onClick).not.toHaveBeenCalled();
    await wrapper.get('select').trigger('keydown', { key: 'j' });
    expect(onKey).toHaveBeenCalledOnce();
  });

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

describe('a select with an error', () => {
  const options = [{ value: 'a', label: 'A' }];

  it('says it under the control, marks the control and ties the two, next to what already explained it', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Etiqueta', modelValue: '', options, error: 'Elige una etiqueta.', describedBy: 'why' } });
    const error = wrapper.get('[data-part="error"]');
    const control = wrapper.get('select');
    expect(error.text()).toBe('Elige una etiqueta.');
    expect(control.attributes('aria-invalid')).toBe('true');
    expect(control.attributes('aria-describedby')).toBe(`${error.attributes('id')} why`);
  });

  it('marks nothing without one', () => {
    const wrapper = mount(UiSelect, { props: { label: 'Etiqueta', modelValue: 'a', options } });
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
    expect(wrapper.get('select').attributes('aria-invalid')).toBeUndefined();
    expect(wrapper.get('select').attributes('aria-describedby')).toBeUndefined();
  });
});
