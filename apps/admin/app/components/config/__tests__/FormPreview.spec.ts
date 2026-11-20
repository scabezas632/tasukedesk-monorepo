// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormPreview from '../FormPreview.vue';

const copy = es.config.formFields.preview;
const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
const version = aField({ id: 'f3', key: 'appVersion', label: 'Versión', defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
const count = aField({ id: 'f5', key: 'users', label: 'Usuarios', type: 'NUMBER', defaultRule: 'REQUIRED' });
const make = () => mount(FormPreview, { props: { catalog: aCatalog([platform, version, count]), topics: [], topicId: null, topicName: 'Sin tema' }, attachTo: document.body });
const keys = (wrapper: ReturnType<typeof make>) => wrapper.findAll('[data-part="preview-field"]').map((field) => field.attributes('data-key'));

// ADR-0118 §9: the preview works the form out as the widget does, with the values the administrator tries.
describe('the preview of the widget form', () => {
  it('shows the fields of the topic, marks the required ones and says what is missing', () => {
    const wrapper = make();
    expect(keys(wrapper)).toEqual(['platform', 'users']);
    expect(wrapper.get('[data-key="users"] label').text()).toBe('Usuarios (obligatorio)');
    expect(wrapper.get('[data-part="preview-blocked"]').text()).toContain('«Usuarios»');
    wrapper.unmount();
  });

  it('shows a field once its condition is met by a test value, and says when the form could be sent', async () => {
    const wrapper = make();
    await wrapper.get('[data-key="platform"] select').setValue('app');
    expect(keys(wrapper)).toEqual(['platform', 'appVersion', 'users']);
    expect(wrapper.get('[data-key="appVersion"] [data-part="raised"]').text()).toBe(copy.raised);
    await wrapper.get('[data-key="appVersion"] input').setValue('4.2.1');
    await wrapper.get('[data-key="users"] input').setValue('12');
    expect(wrapper.get('[data-part="preview-ready"]').text()).toBe(copy.ready);
    wrapper.unmount();
  });
});
