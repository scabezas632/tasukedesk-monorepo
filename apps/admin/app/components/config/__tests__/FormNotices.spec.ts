// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import FormNotices from '../FormNotices.vue';
import type { FormNotice } from '../FormNotices.vue';

const copy = es.config.formFields.notices;
const warning: FormNotice = { id: 'w1', part: 'subtopic-warning', text: '«Plataforma» decide qué otros campos aparecen y solo se ve en «Errores».', fieldId: 'f2' };
const limit: FormNotice = { id: 'limit', part: 'limit-reached', text: 'El producto llegó al máximo de 2 campos activos.' };
const make = (notices: FormNotice[]) => mount(FormNotices, { props: { notices }, attachTo: document.body });

// ADR-0152 §3: one bar, collapsed, for the warnings that are real.
describe('the notices of the «Formulario» page', () => {
  it('shows no bar when there is nothing to warn about', () => {
    const wrapper = make([]);
    expect(wrapper.find('[data-part="notices"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('counts the notices in one collapsed bar, and opens and closes it with «Ver» and «Ocultar»', async () => {
    const wrapper = make([warning, limit]);
    const toggle = wrapper.get('[data-part="notices-toggle"]');
    expect(toggle.text()).toContain('2 avisos sobre este formulario');
    expect(toggle.text()).toContain(copy.show);
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-part="subtopic-warning"]').exists()).toBe(false);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(toggle.text()).toContain(copy.hide);
    expect(wrapper.get(`#${toggle.attributes('aria-controls')}`).findAll('li')).toHaveLength(2);
    expect(wrapper.get('[data-part="subtopic-warning"]').text()).toContain('«Plataforma» decide qué otros campos aparecen');
    expect(wrapper.get('[data-part="limit-reached"]').text()).toContain('máximo de 2 campos activos');
    await toggle.trigger('click');
    expect(wrapper.find('[data-part="limit-reached"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says one notice in the singular', () => {
    const wrapper = make([limit]);
    expect(wrapper.get('[data-part="notices-toggle"]').text()).toContain('1 aviso sobre este formulario');
    wrapper.unmount();
  });

  it('points at the field of a notice that has one with «Ver el campo», and closes the bar', async () => {
    const wrapper = make([warning, limit]);
    await wrapper.get('[data-part="notices-toggle"]').trigger('click');
    expect(wrapper.get('[data-part="limit-reached"]').find('button').exists()).toBe(false);
    const see = wrapper.get('[data-part="subtopic-warning"] button');
    expect(see.text()).toBe(copy.seeField);
    await see.trigger('click');
    expect(wrapper.emitted('show')).toEqual([['f2']]);
    expect(wrapper.get('[data-part="notices-toggle"]').attributes('aria-expanded')).toBe('false');
    wrapper.unmount();
  });
});
