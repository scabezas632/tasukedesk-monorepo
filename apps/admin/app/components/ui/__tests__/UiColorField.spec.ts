// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { h } from 'vue';
import es from '../../../../i18n/locales/es.json';
import UiColorField from '../UiColorField.vue';

const base = { label: 'Acento', modelValue: '#1e3a8a' };
const text = (wrapper: ReturnType<typeof mount>) => wrapper.get('[data-part="color-text"]');
const describedBy = (wrapper: ReturnType<typeof mount>): string[] => (text(wrapper).attributes('aria-describedby') ?? '').split(' ').filter(Boolean);

/** DESIGN.md, «Color field»: a hex text field that is the accessible source of truth, a swatch beside it, and a contrast state said with a word and a mark. */
describe('the color field', () => {
  it('is a text field named by its label, holding the hex value', () => {
    const wrapper = mount(UiColorField, { props: base, attachTo: document.body });
    const input = text(wrapper);
    expect(input.attributes('type')).toBe('text');
    expect(wrapper.get('label').attributes('for')).toBe(input.attributes('id'));
    expect(wrapper.get('label').text()).toBe('Acento');
    expect((input.element as HTMLInputElement).value).toBe('#1e3a8a');
    wrapper.unmount();
  });

  it('reports what the user types as it is typed', async () => {
    const wrapper = mount(UiColorField, { props: base });
    await text(wrapper).setValue('#ABC');
    expect(wrapper.emitted('update:modelValue')).toEqual([['#ABC']]);
  });

  it.each([
    ['#8D95A8', '#8d95a8'],
    ['8d95a8', '#8d95a8'],
    ['  #8d95A8 ', '#8d95a8'],
    ['#ABC', '#aabbcc'],
  ])('writes %j as %j when the field is left', async (typed, written) => {
    const wrapper = mount(UiColorField, { props: { ...base, modelValue: typed } });
    await text(wrapper).trigger('blur');
    expect(wrapper.emitted('update:modelValue')).toEqual([[written]]);
  });

  it('reports nothing when a value already written as #rrggbb is left', async () => {
    const wrapper = mount(UiColorField, { props: base });
    await text(wrapper).trigger('blur');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('says a value that is not a color in a sentence once the field is left, not while it is typed', async () => {
    const wrapper = mount(UiColorField, { props: { ...base, modelValue: 'azul' } });
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
    expect(text(wrapper).attributes('aria-invalid')).toBeUndefined();
    await text(wrapper).trigger('blur');
    const message = wrapper.get('[data-part="error"]');
    expect(message.text()).toBe(es.common.colorField.invalid);
    expect(text(wrapper).attributes('aria-invalid')).toBe('true');
    expect(describedBy(wrapper)).toContain(message.attributes('id'));
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('drops the sentence when the value becomes a color', async () => {
    const wrapper = mount(UiColorField, { props: { ...base, modelValue: 'azul' } });
    await text(wrapper).trigger('blur');
    await wrapper.setProps({ modelValue: '#1e3a8a' });
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
  });

  it('shows the error it is given, tied to the field, ahead of its own', async () => {
    const wrapper = mount(UiColorField, { props: { ...base, modelValue: 'azul', error: 'El borde no se distingue de la superficie.' } });
    await text(wrapper).trigger('blur');
    expect(wrapper.findAll('[data-part="error"]').map((error) => error.text())).toEqual(['El borde no se distingue de la superficie.']);
    expect(text(wrapper).attributes('aria-invalid')).toBe('true');
  });

  it('ties its hint to the field', () => {
    const wrapper = mount(UiColorField, { props: { ...base, hint: 'Botones y enlaces.' } });
    const hint = wrapper.get('[data-part="hint"]');
    expect(hint.text()).toBe('Botones y enlaces.');
    expect(describedBy(wrapper)).toContain(hint.attributes('id'));
  });

  describe('the swatch', () => {
    it('is a native color picker beside the field, named for what it picks', () => {
      const swatch = mount(UiColorField, { props: base }).get('[data-part="color-swatch"]');
      expect(swatch.attributes('type')).toBe('color');
      expect(swatch.attributes('aria-label')).toBe('Elegir Acento en el selector de color');
      expect((swatch.element as HTMLInputElement).value).toBe('#1e3a8a');
    });

    it('reports the picked color in lower case', async () => {
      const wrapper = mount(UiColorField, { props: base });
      await wrapper.get('[data-part="color-swatch"]').setValue('#C9CDD6');
      expect(wrapper.emitted('update:modelValue')).toEqual([['#c9cdd6']]);
    });

    it('keeps the last color while the text is not one', async () => {
      const wrapper = mount(UiColorField, { props: base });
      await wrapper.setProps({ modelValue: '#1e3a' });
      expect((wrapper.get('[data-part="color-swatch"]').element as HTMLInputElement).value).toBe('#1e3a8a');
    });
  });

  describe('the contrast state', () => {
    it.each([
      ['pass', 'Cumple 4,5:1', 'check'],
      ['warn', '1,6:1, se recomienda 3:1', 'triangle-alert'],
    ] as const)('says %s with its words and a mark, tied to the field', (kind, words, mark) => {
      const wrapper = mount(UiColorField, { props: { ...base, state: { kind, text: words } } });
      const state = wrapper.get('[data-part="state"]');
      expect(state.attributes('data-state')).toBe(kind);
      expect(state.get('[data-part="state-word"]').text()).toBe(words);
      expect(state.get('[data-part="state-mark"]').attributes('data-mark')).toBe(mark);
      expect(state.get('[data-part="state-mark"]').attributes('aria-hidden')).toBe('true'); // the words say it; the mark backs them
      expect(describedBy(wrapper)).toContain(state.attributes('id'));
    });

    it('says a colour below the recommended contrast as a warning, never as an invalid field (ADR-0119)', () => {
      const wrapper = mount(UiColorField, { props: { ...base, state: { kind: 'warn', text: '1,6:1, se recomienda 3:1' } } });
      expect(wrapper.get('[data-part="state"]').classes()).toContain('color-field__state--warn');
      expect(wrapper.get('input[data-part="color-text"]').attributes('aria-invalid')).toBeUndefined();
      expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
    });

    it('takes a line of the caller in its slot instead', () => {
      const wrapper = mount(UiColorField, { props: base, slots: { state: () => h('span', { 'data-own': '' }, 'Heredado de la organización') } });
      expect(wrapper.get('[data-part="state"] [data-own]').text()).toBe('Heredado de la organización');
    });

    it('shows no state line without one', () => {
      expect(mount(UiColorField, { props: base }).find('[data-part="state"]').exists()).toBe(false);
    });
  });

  describe('the suggestion', () => {
    it('offers the passing color in words and writes it into the field when pressed', async () => {
      const wrapper = mount(UiColorField, { props: { ...base, modelValue: '#c9cdd6', suggestion: '#8d95a8' }, attachTo: document.body });
      const button = wrapper.get('[data-part="suggest"]');
      expect(button.text()).toBe('Usar #8d95a8');
      await button.trigger('click');
      expect(wrapper.emitted('update:modelValue')).toEqual([['#8d95a8']]);
      expect(document.activeElement).toBe(text(wrapper).element); // the button may go with the suggestion: the focus stays on the field
      wrapper.unmount();
    });

    it('offers nothing without a suggestion', () => {
      expect(mount(UiColorField, { props: base }).find('[data-part="suggest"]').exists()).toBe(false);
    });
  });
});
