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

// ADR-0143 §12: a field of files is a mock of a file selector: its label, the required mark and how many files, and nothing is uploaded.
describe('the preview of a field of files', () => {
  const shots = (maxFiles: number, defaultRule: 'OPTIONAL' | 'REQUIRED' = 'OPTIONAL') => aField({ id: 'u1', key: 'shots', label: 'Capturas', type: 'FILE', maxFiles, defaultRule });
  const preview = (field: ReturnType<typeof shots>) => mount(FormPreview, { props: { catalog: aCatalog([field]), topics: [], topicId: null, topicName: 'Sin tema' }, attachTo: document.body });

  it('names the selector in the singular, as the widget does, when the field takes one file', () => {
    const wrapper = preview(shots(1, 'OPTIONAL'));
    const text = wrapper.get('[data-key="shots"] [data-part="preview-file"]').text();
    expect(text).toContain('Subir archivo');
    expect(text).not.toContain('Subir archivos');
    expect(text).toContain('Hasta 1 archivo');
    wrapper.unmount();
  });

  it('shows a file selector with its label, the required mark and the count, without an input that uploads', () => {
    const wrapper = preview(shots(3, 'REQUIRED'));
    const field = wrapper.get('[data-key="shots"]');
    expect(field.get('[data-part="preview-file"]').text()).toContain('Capturas (obligatorio)');
    expect(field.get('[data-part="preview-file"]').text()).toContain('Hasta 3 archivos');
    expect(field.get('[data-part="preview-file"]').text()).toContain('Subir archivos'); // the widget's label for a field of several files
    expect(field.find('input[type="file"]').exists()).toBe(false);
    expect(field.find('input[type="text"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('counts a required field of files as missing, since the preview holds no files, and lists it by its label', () => {
    const wrapper = preview(shots(3, 'REQUIRED'));
    expect(wrapper.find('[data-part="preview-ready"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="preview-blocked"]').text()).toContain('«Capturas»');
    wrapper.unmount();
  });

  it('does not count an optional field of files as missing', () => {
    const wrapper = preview(shots(3));
    expect(wrapper.find('[data-part="preview-blocked"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="preview-ready"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says one file in the singular', () => {
    const wrapper = preview(shots(1));
    expect(wrapper.get('[data-part="preview-file"] .preview__hint').text()).toContain('Hasta 1 archivo ·');
    wrapper.unmount();
  });
});

// ADR-0118 §7, §9: a list of site options shows test options, one chosen as a page would, and says they come from the site.
describe('the preview of a list of site options', () => {
  it('offers sample options with the first one chosen, marked as coming from the site', async () => {
    const project = aField({ id: 'h1', key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
    const wrapper = mount(FormPreview, { props: { catalog: aCatalog([project]), topics: [], topicId: null, topicName: 'Sin tema' }, attachTo: document.body });
    const select = wrapper.get('[data-key="projectId"] select');
    expect(select.findAll('option').map((o) => o.text())).toEqual([copy.choose, 'Opción del sitio 1', 'Opción del sitio 2']);
    expect((select.element as HTMLSelectElement).value).toBe('sample-1');
    expect(wrapper.get('[data-key="projectId"] [data-part="from-site"]').text()).toBe(copy.fromSite);
    expect(wrapper.find('[data-part="preview-ready"]').exists()).toBe(true);
    await select.setValue('');
    expect(wrapper.get('[data-part="preview-blocked"]').text()).toContain('«Obra»');
    wrapper.unmount();
  });
});

// ADR-0118 Q8: a multiple selection is a group of checkboxes; a dependent shows when it contains the option, and a required one needs one checked.
describe('the preview of a MULTI_SELECT', () => {
  it('checks options, shows the field a contained option raises and says when the form could be sent', async () => {
    const modules = aField({ id: 'm1', key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', defaultRule: 'REQUIRED', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }] });
    const sheet = aField({ id: 'm2', key: 'sheet', label: 'Lámina', defaultRule: 'HIDDEN', condition: { fieldId: 'm1', values: ['planos'], raiseTo: 'OPTIONAL' } });
    const wrapper = mount(FormPreview, { props: { catalog: aCatalog([modules, sheet]), topics: [], topicId: null, topicName: 'Sin tema' }, attachTo: document.body });
    expect(wrapper.get('[data-key="modules"] legend').text()).toBe('Módulos (obligatorio)');
    expect(wrapper.get('[data-part="preview-blocked"]').text()).toContain('«Módulos»');
    const boxes = () => wrapper.findAll('[data-key="modules"] input[type="checkbox"]');
    await boxes()[1]!.setValue(true);
    expect(keys(wrapper)).toEqual(['modules']);
    expect(wrapper.get('[data-part="preview-ready"]').text()).toBe(copy.ready);
    await boxes()[0]!.setValue(true);
    expect(keys(wrapper)).toEqual(['modules', 'sheet']);
    await boxes()[0]!.setValue(false);
    await boxes()[1]!.setValue(false);
    expect(wrapper.find('[data-part="preview-blocked"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
