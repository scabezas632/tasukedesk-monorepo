// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { CustomField } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormPanel from '../FormPanel.vue';

const copy = es.config.formFields;
const ok: ConfigOutcome = { ok: true };
const project = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
const old = aField({ id: 'f3', key: 'legacy', label: 'Sistema antiguo', archived: true });

function make(fields: CustomField[] = [project, platform, old], submit: (action: ConfigAction) => Promise<ConfigOutcome> = vi.fn(() => Promise.resolve(ok)), max = 20) {
  const wrapper = mount(FormPanel, { props: { productId: 'p', catalog: aCatalog(fields, [], max), submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, key: string) => wrapper.get(`tbody tr[data-key="${key}"]`);
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
const act = async (target: ReturnType<typeof row>, part: string) => {
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="row-menu"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the fields of the «Formulario» page (ADR-0118 §2, §9)', () => {
  it('lists the active fields in form order with their key and what the customer does, and the archived ones apart', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="field-name"]').map((n) => n.text())).toEqual(['Obra', 'Plataforma']);
    expect(row(wrapper, 'platform').get('[data-part="field-sentence"]').text()).toBe(copy.types.SELECT.sentence);
    expect(row(wrapper, 'projectId').get('[data-part="default-rule"]').text()).toBe('Por defecto: Opcional');
    expect(wrapper.get('[data-part="archived-fields"]').text()).toContain('Sistema antiguo');
    wrapper.unmount();
  });

  it('counts the active fields against the limit, and offers no new field nor a restore at it', () => {
    const { wrapper } = make([project, platform, old], undefined, 2);
    expect(wrapper.get('[data-part="field-count"]').text()).toBe('2 de 2 campos activos');
    expect(wrapper.get('[data-part="limit-reached"]').text()).toContain('máximo de 2 campos activos');
    expect(wrapper.get('[data-part="new-field"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-part="restore"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('teaches how to start when there are no fields', () => {
    const { wrapper } = make([]);
    expect(wrapper.text()).toContain(copy.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });

  it('adds a MANUAL list with its options, the key proposed from the name', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="new-field"]').trigger('click');
    const dialog = dialogOf(wrapper, copy.addTitle);
    await dialog.get('[data-part="field-label"] input').setValue('Versión de la app');
    expect((dialog.get('[data-part="field-key"] input').element as HTMLInputElement).value).toBe('versionDeLaApp');
    await dialog.get('[data-part="field-type"] select').setValue('SELECT');
    await dialog.get('[data-part="add-option"]').trigger('click');
    await dialog.get('[data-part="option"] input').setValue('App móvil');
    expect((dialog.findAll('[data-part="option"] input')[1]!.element as HTMLInputElement).value).toBe('app-movil');
    await dialog.get('[data-part="field-default-rule"] select').setValue('HIDDEN');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'customField.add',
      productId: 'p',
      field: { key: 'versionDeLaApp', type: 'SELECT', fill: 'MANUAL', label: 'Versión de la app', help: null, options: [{ label: 'App móvil', value: 'app-movil' }], defaultRule: 'HIDDEN', visibleToCustomer: true, sharedWithIntegrations: false, condition: null },
    });
    wrapper.unmount();
  });

  it('edits a field without its key or type, keeping its condition', async () => {
    const dependent = aField({ id: 'f4', key: 'appVersion', label: 'Versión', defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
    const { wrapper, submit } = make([project, platform, dependent]);
    await act(row(wrapper, 'appVersion'), 'edit');
    const dialog = dialogOf(wrapper, 'Editar «Versión»');
    expect(dialog.find('[data-part="field-key"]').exists()).toBe(false);
    expect(dialog.get('[data-part="fixed"]').text()).toContain('appVersion');
    await dialog.get('[data-part="field-label"] input').setValue('Versión de la app');
    await dialog.get('[data-part="field-help"] input').setValue(' La que dice Ajustes ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'customField.change',
      productId: 'p',
      fieldId: 'f4',
      field: { label: 'Versión de la app', help: 'La que dice Ajustes', options: [], defaultRule: 'HIDDEN', visibleToCustomer: true, sharedWithIntegrations: false, condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } },
    });
    wrapper.unmount();
  });

  it('moves a field one place, sending the whole active order', async () => {
    const { wrapper, submit } = make();
    expect(row(wrapper, 'projectId').find('[data-part="move-up"]').exists()).toBe(false);
    await act(row(wrapper, 'platform'), 'move-up');
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.reorder', productId: 'p', fieldIds: ['f2', 'f1'] });
    wrapper.unmount();
  });

  it('archives after saying what happens to values and rules, and names the field that depends on it when refused', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'CUSTOM_FIELD_CONTROLS_OTHERS', dependentFieldId: 'f1' }));
    const { wrapper } = make(undefined, submit);
    await act(row(wrapper, 'platform'), 'archive');
    const dialog = dialogOf(wrapper, 'Archivar «Plataforma»');
    expect(dialog.text()).toContain(copy.archiveText);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.archive', productId: 'p', fieldId: 'f2' });
    expect(dialog.get('[data-part="dependent"]').text()).toBe('«Obra» depende de este campo por su condición.');
    expect(dialog.text()).toContain(es.errors.CUSTOM_FIELD_CONTROLS_OTHERS);
    wrapper.unmount();
  });

  it('restores an archived field', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="restore"]').trigger('click');
    await dialogOf(wrapper, 'Restaurar «Sistema antiguo»').get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.restore', productId: 'p', fieldId: 'f3' });
    wrapper.unmount();
  });
});
