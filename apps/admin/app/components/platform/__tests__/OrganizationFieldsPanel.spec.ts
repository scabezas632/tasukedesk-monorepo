// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { BulkCustomFieldAdoptionResult, CustomFieldUnifications, OrganizationCustomField } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import OrganizationFieldsPanel from '../OrganizationFieldsPanel.vue';

const copy = es.organizationFields;
const ok: ConfigOutcome = { ok: true };
const anOrgField = (overrides: Partial<OrganizationCustomField> = {}): OrganizationCustomField => ({
  id: 'o1',
  key: 'plan',
  label: 'Plan',
  help: null,
  type: 'TEXT',
  fill: 'MANUAL',
  source: 'STATIC',
  trust: null,
  options: [],
  archived: false,
  ...overrides,
});
const plan = anOrgField();
const company = anOrgField({ id: 'o2', key: 'companyId', label: 'Empresa', type: 'SELECT', options: [{ value: 'acme', label: 'Acme' }] });
const old = anOrgField({ id: 'o3', key: 'legacy', label: 'Sistema antiguo', archived: true });
const products = [
  { id: 'p1', name: 'Obras', prefix: 'OBR', active: true },
  { id: 'p2', name: 'Finanzas', prefix: 'FIN', active: true },
  { id: 'p3', name: 'Antiguo', prefix: 'ANT', active: false },
];

function make(options: { fields?: OrganizationCustomField[]; max?: number; submit?: (action: ConfigAction) => Promise<ConfigOutcome>; adopt?: (fieldId: string, productIds: string[]) => Promise<BulkCustomFieldAdoptionResult>; loadUnifications?: (fieldId: string) => Promise<CustomFieldUnifications> } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const adopt = options.adopt ?? vi.fn(() => Promise.resolve({ products: [] }));
  const loadUnifications = options.loadUnifications ?? vi.fn(() => Promise.resolve<CustomFieldUnifications>({ candidates: [], unifications: [] }));
  const unify = vi.fn(() => Promise.reject(new Error('not expected')));
  const wrapper = mount(OrganizationFieldsPanel, {
    props: { catalog: { maxActiveFields: options.max ?? 30, fields: options.fields ?? [plan, company, old] }, products, submit, adopt, loadUnifications, unify },
    attachTo: document.body,
  });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn>, adopt: adopt as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, key: string) => wrapper.get(`tbody tr[data-key="${key}"]`);
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
const act = async (wrapper: W, key: string, part: string) => {
  const target = row(wrapper, key);
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="row-menu"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the «Campos de la organización» page (ADR-0120 §1, §2, §7, §12)', () => {
  it('lists the active fields with their key and what the customer does, the archived ones apart, and the count against the limit', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="field-name"]').map((n) => n.text())).toEqual(['Plan', 'Empresa']);
    expect(row(wrapper, 'companyId').get('[data-part="field-sentence"]').text()).toBe(es.config.formFields.types.SELECT.sentence);
    expect(wrapper.get('[data-part="archived-fields"]').text()).toContain('Sistema antiguo');
    expect(wrapper.get('[data-part="field-count"]').text()).toBe('2 de 30 campos activos');
    // Golden rule 7: the page says no field is a place for the customer's personal data.
    expect(wrapper.text()).toContain(es.config.formFields.noPersonalData);
    wrapper.unmount();
  });

  it('names, per field, the products that use it in words, and says when none does', () => {
    const used = anOrgField({ adoptedBy: [{ productId: 'p2', name: 'Finanzas' }, { productId: 'p1', name: 'Obras' }] });
    const unused = anOrgField({ id: 'o2', key: 'companyId', label: 'Empresa', adoptedBy: [] });
    const { wrapper } = make({ fields: [used, unused] });
    expect(row(wrapper, 'plan').get('[data-part="used-by"]').text()).toBe('Productos que lo usan: Finanzas, Obras');
    expect(row(wrapper, 'companyId').get('[data-part="used-by"]').text()).toBe(copy.usedByNone);
    wrapper.unmount();
  });

  // ADR-0120 §5, §12: per field, the products with an own field of its key, from the row's menu.
  it('opens «Unificar productos» for the field of the row, which reads that field\'s products', async () => {
    const loadUnifications = vi.fn(() => Promise.resolve<CustomFieldUnifications>({ candidates: [{ productId: 'p1', name: 'Obras', localFieldId: 'f1', tickets: 2, eligible: true }], unifications: [] }));
    const { wrapper } = make({ loadUnifications });
    await act(wrapper, 'companyId', 'unify');
    expect(loadUnifications).toHaveBeenCalledWith('o2');
    expect(dialogOf(wrapper, copy.unify.title.replace('{name}', 'Empresa')).findAll('[data-part="unify-candidate"]')).toHaveLength(1);
    wrapper.unmount();
  });

  // ADR-0143 §2: a field of files of the organization says its count and kinds, and is created and changed with them (the PUT resets what it omits).
  it('adds and changes a field of files with its count and categories, and says what the customer attaches', async () => {
    const shots = anOrgField({ id: 'o9', key: 'shots', label: 'Capturas', type: 'FILE', maxFiles: 3, accepts: ['IMAGE', 'PDF'] });
    const { wrapper, submit } = make({ fields: [shots] });
    expect(row(wrapper, 'shots').get('[data-part="field-sentence"]').text()).toBe('El cliente adjunta hasta 3 imágenes o PDF.');
    await act(wrapper, 'shots', 'edit');
    const edit = dialogOf(wrapper, 'Capturas');
    expect((edit.get('[data-part="field-max-files"] input').element as HTMLInputElement).value).toBe('3');
    await edit.get('[data-part="field-max-files"] input').setValue('5');
    await edit.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'organizationField.change', fieldId: 'o9', field: { label: 'Capturas', help: null, options: [], maxFiles: 5, accepts: ['IMAGE', 'PDF'] } });
    wrapper.unmount();
    const created = make();
    await created.wrapper.get('[data-part="new-field"]').trigger('click');
    const dialog = dialogOf(created.wrapper, es.config.formFields.addTitle);
    await dialog.get('[data-part="field-label"] input').setValue('Planos');
    await dialog.get('[data-part="field-type"] select').setValue('FILE');
    await dialog.get('[data-part="field-max-files"] input').setValue('2');
    await dialog.findAll('[data-part="field-accepts"] input[type="checkbox"]')[1]!.setValue(true);
    expect(dialog.find('[data-part="field-default-rule"]').exists()).toBe(false);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(created.submit).toHaveBeenCalledWith({ kind: 'organizationField.add', field: { key: 'planos', type: 'FILE', fill: 'MANUAL', source: 'STATIC', label: 'Planos', help: null, options: [], maxFiles: 2, accepts: ['PDF'] } });
    created.wrapper.unmount();
  });

  it('says in the archive dialog which products the field leaves', async () => {
    const { wrapper } = make({ fields: [anOrgField({ adoptedBy: [{ productId: 'p1', name: 'Obras' }] }), anOrgField({ id: 'o2', key: 'companyId', label: 'Empresa', adoptedBy: [] })] });
    await act(wrapper, 'plan', 'archive');
    expect(dialogOf(wrapper, 'Plan').get('[data-part="archive-used-by"]').text()).toBe('Hoy lo usan: Obras.');
    wrapper.unmount();
    const other = make({ fields: [anOrgField({ id: 'o2', key: 'companyId', label: 'Empresa', adoptedBy: [] })] }).wrapper;
    await act(other, 'companyId', 'archive');
    expect(dialogOf(other, 'Empresa').get('[data-part="archive-used-by"]').text()).toBe(copy.archiveUsedByNone);
    other.unmount();
  });

  it('offers no new field nor a restore at the limit, and says why', () => {
    const { wrapper } = make({ max: 2 });
    expect(wrapper.get('[data-part="limit-reached"]').text()).toContain('máximo de 2 campos activos');
    expect(wrapper.get('[data-part="new-field"]').attributes('disabled')).toBeDefined();
    expect(wrapper.get('[data-part="restore"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('adds a field with its kind and shared part only: what each product decides is not asked', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="new-field"]').trigger('click');
    const dialog = dialogOf(wrapper, es.config.formFields.addTitle);
    expect(dialog.find('[data-part="field-default-rule"]').exists()).toBe(false);
    expect(dialog.find('[data-part="field-visible"]').exists()).toBe(false);
    expect(dialog.find('[data-part="field-shared"]').exists()).toBe(false);
    await dialog.get('[data-part="field-label"] input').setValue('Número de obra');
    expect((dialog.get('[data-part="field-key"] input').element as HTMLInputElement).value).toBe('numeroDeObra');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'organizationField.add', field: { key: 'numeroDeObra', type: 'TEXT', fill: 'MANUAL', source: 'STATIC', label: 'Número de obra', help: null, options: [] } });
    wrapper.unmount();
  });

  it('says a key the organization already has beside the key', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN' })) });
    await wrapper.get('[data-part="new-field"]').trigger('click');
    const dialog = dialogOf(wrapper, es.config.formFields.addTitle);
    await dialog.get('[data-part="field-label"] input').setValue('Plan');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="field-key"]').text()).toContain(es.errors.ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN);
    wrapper.unmount();
  });

  it('edits the name, the help and the options, the kind read-only', async () => {
    const { wrapper, submit } = make();
    await act(wrapper, 'companyId', 'edit');
    const dialog = dialogOf(wrapper, 'Editar «Empresa»');
    expect(dialog.find('[data-part="field-key"]').exists()).toBe(false);
    expect(dialog.get('[data-part="fixed"]').text()).toContain('companyId');
    await dialog.get('[data-part="field-label"] input').setValue('Empresa cliente');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'organizationField.change', fieldId: 'o2', field: { label: 'Empresa cliente', help: null, options: [{ value: 'acme', label: 'Acme' }] } });
    wrapper.unmount();
  });

  it('archives a field, and names in words the products where it is still in use', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'ORGANIZATION_CUSTOM_FIELD_IN_USE', productIds: ['p2', 'p1'] }));
    const { wrapper } = make({ submit });
    await act(wrapper, 'plan', 'archive');
    const dialog = dialogOf(wrapper, 'Archivar «Plan»');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'organizationField.archive', fieldId: 'o1' });
    expect(dialog.get('[data-part="in-use"]').text()).toContain('Finanzas, Obras');
    expect(dialog.text()).not.toContain('ORGANIZATION_CUSTOM_FIELD_IN_USE');
    wrapper.unmount();
  });

  it('restores an archived field', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="restore"]').trigger('click');
    await flushPromises();
    await dialogOf(wrapper, 'Restaurar «Sistema antiguo»').get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'organizationField.restore', fieldId: 'o3' });
    wrapper.unmount();
  });

  it('uses a field in several active products and says what happened in each', async () => {
    const adopt = vi.fn(() => Promise.resolve<BulkCustomFieldAdoptionResult>({ products: [{ productId: 'p1', outcome: 'ADOPTED' }, { productId: 'p2', outcome: 'CUSTOM_FIELD_KEY_TAKEN' }] }));
    const { wrapper } = make({ adopt });
    await act(wrapper, 'plan', 'adopt');
    const dialog = dialogOf(wrapper, 'Usar «Plan» en productos');
    expect(dialog.findAll('[data-part="adopt-product"]').map((n) => n.text())).toEqual(['Obras', 'Finanzas']);
    expect(dialog.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    for (const box of dialog.findAll('[data-part="adopt-product"] input')) await box.setValue(true);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(adopt).toHaveBeenCalledWith('o1', ['p1', 'p2']);
    const results = dialog.findAll('[data-part="adopt-result"]').map((n) => n.text());
    expect(results[0]).toContain('Obras');
    expect(results[0]).toContain(copy.adopt.outcomes.ADOPTED);
    expect(results[1]).toContain('Finanzas');
    expect(results[1]).toContain(copy.adopt.outcomes.CUSTOM_FIELD_KEY_TAKEN.replace('{key}', 'plan'));
    wrapper.unmount();
  });
});
