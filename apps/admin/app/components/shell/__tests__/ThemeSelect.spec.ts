// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../../test-support/setup';
import ThemeSelect from '../ThemeSelect.vue';

afterEach(() => setLocale('es'));

describe('the theme selector', () => {
  it('is a native select named by its label, with the three options in words of the catalog', () => {
    const wrapper = mount(ThemeSelect, { props: { modelValue: 'system' } });
    expect(wrapper.get('label').text()).toContain('Tema');
    expect(wrapper.get('label').element.contains(wrapper.get('select').element)).toBe(true);
    expect(wrapper.findAll('option').map((option) => [option.attributes('value'), option.text()])).toEqual([
      ['system', 'Sistema'],
      ['light', 'Claro'],
      ['dark', 'Oscuro'],
    ]);
  });

  it('speaks English too', () => {
    setLocale('en');
    const wrapper = mount(ThemeSelect, { props: { modelValue: 'system' } });
    expect(wrapper.get('label').text()).toContain('Theme');
    expect(wrapper.findAll('option').map((option) => option.text())).toEqual(['System', 'Light', 'Dark']);
  });

  it('has the current preference selected, and follows it', async () => {
    const wrapper = mount(ThemeSelect, { props: { modelValue: 'dark' } });
    expect(wrapper.get('select').element.value).toBe('dark');
    await wrapper.setProps({ modelValue: 'light' });
    expect(wrapper.get('select').element.value).toBe('light');
  });

  it('passes the choice on', async () => {
    const wrapper = mount(ThemeSelect, { props: { modelValue: 'system' } });
    await wrapper.get('select').setValue('dark');
    expect(wrapper.emitted('update:modelValue')).toEqual([['dark']]);
  });

  it('takes the look of the rail when it lies on it', () => {
    expect(mount(ThemeSelect, { props: { modelValue: 'system', onRail: true } }).classes()).toContain('theme-select--rail');
    expect(mount(ThemeSelect, { props: { modelValue: 'system' } }).classes()).not.toContain('theme-select--rail');
  });

  it('takes the look of the cover of the sign-in frame when it lies at its foot', () => {
    expect(mount(ThemeSelect, { props: { modelValue: 'system', onCover: true } }).classes()).toContain('theme-select--cover');
    expect(mount(ThemeSelect, { props: { modelValue: 'system' } }).classes()).not.toContain('theme-select--cover');
  });
});
