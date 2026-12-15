// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { CustomField, OrganizationCustomField, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormPanel from '../FormPanel.vue';

/** ADR-0120 §2, §3, §7, §12: the fields of the organization a product uses, on its «Formulario» page. */
const copy = es.config.formFields.organization;
const ok: ConfigOutcome = { ok: true };
const anOrgField = (overrides: Partial<OrganizationCustomField> = {}): OrganizationCustomField => ({
  id: 'o1',
  key: 'plan',
  label: 'Plan',
  help: null,
  type: 'SELECT',
  fill: 'MANUAL',
  source: 'STATIC',
  trust: null,
  options: [{ value: 'pro', label: 'Pro' }],
  archived: false,
  ...overrides,
});
const own = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const plan = aField({ id: 'o1', key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }], scope: 'ORGANIZATION' });
const stopped = aField({ id: 'o4', key: 'region', label: 'Región', scope: 'ORGANIZATION', archived: true });
const organization: OrganizationCustomFieldCatalog = {
  maxActiveFields: 30,
  fields: [anOrgField(), anOrgField({ id: 'o2', key: 'companyId', label: 'Empresa', type: 'TEXT', options: [] }), anOrgField({ id: 'o3', key: 'ProjectID', label: 'Proyecto', type: 'TEXT', options: [] }), anOrgField({ id: 'o4', key: 'region', label: 'Región', type: 'TEXT', options: [] }), anOrgField({ id: 'o5', key: 'old', label: 'Viejo', archived: true })],
};

function make(options: { fields?: CustomField[]; submit?: (action: ConfigAction) => Promise<ConfigOutcome>; organizationFields?: OrganizationCustomFieldCatalog | undefined } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const wrapper = mount(FormPanel, {
    props: { productId: 'p', catalog: aCatalog(options.fields ?? [own, plan, stopped]), topics: [], submit, organizationFields: 'organizationFields' in options ? options.organizationFields : organization, organizationPage: '/platform/organization-fields' },
    attachTo: document.body,
    global: { stubs: { NuxtLink: RouterLinkStub } },
  });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, key: string) => wrapper.get(`[data-part="field"][data-key="${key}"]`);
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
const act = async (wrapper: W, key: string, part: string) => {
  const target = row(wrapper, key);
  if (!target.find(`[data-part="${part}"]`).exists()) await target.get('[data-part="row-menu"]').trigger('click');
  await target.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

describe('the fields of the organization on «Formulario» (ADR-0120 §2, §3, §7, §12)', () => {
  it('marks a field of the organization, and only those, in words', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'plan').get('[data-part="organization-badge"]').text()).toBe(es.config.formFields.chips.organization);
    expect(row(wrapper, 'projectId').find('[data-part="organization-badge"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('ORGANIZATION');
    wrapper.unmount();
  });

  it('shows the shared parts read-only with a link to the organization, keeps the product parts editable, and saves the shared ones unchanged', async () => {
    const { wrapper, submit } = make();
    await act(wrapper, 'plan', 'edit');
    const dialog = dialogOf(wrapper, 'Editar «Plan»');
    expect(dialog.find('[data-part="field-label"]').exists()).toBe(false);
    expect(dialog.find('[data-part="field-help"]').exists()).toBe(false);
    expect(dialog.find('[data-part="options"]').exists()).toBe(false);
    const shared = dialog.get('[data-part="shared"]');
    expect(shared.text()).toContain('Plan');
    expect(shared.text()).toContain('Pro');
    expect(shared.getComponent(RouterLinkStub).props('to')).toBe('/platform/organization-fields');
    await dialog.get('[data-part="field-default-rule"] select').setValue('REQUIRED');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'customField.change',
      productId: 'p',
      fieldId: 'o1',
      field: { label: 'Plan', help: null, options: [{ value: 'pro', label: 'Pro' }], defaultRule: 'REQUIRED', visibleToCustomer: true, sharedWithIntegrations: false, condition: null },
    });
    wrapper.unmount();
  });

  // ADR-0143 §2: the shared count and categories are the organization's: read-only here, and sent as they are (a PUT without them would reset them).
  it('shows the count and kinds of a shared field of files read-only, and saves them unchanged', async () => {
    const shots = aField({ id: 'o7', key: 'shots', label: 'Capturas', type: 'FILE', maxFiles: 3, accepts: ['IMAGE', 'PDF'], scope: 'ORGANIZATION' });
    const { wrapper, submit } = make({ fields: [own, shots] });
    await act(wrapper, 'shots', 'edit');
    const dialog = dialogOf(wrapper, 'Capturas');
    expect(dialog.get('[data-part="shared"]').text()).toContain('El cliente adjunta hasta 3 imágenes o PDF.');
    expect(dialog.find('[data-part="field-max-files"]').exists()).toBe(false);
    await dialog.get('[data-part="field-default-rule"] select').setValue('REQUIRED');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'customField.change',
      productId: 'p',
      fieldId: 'o7',
      field: { label: 'Capturas', help: null, options: [], maxFiles: 3, accepts: ['IMAGE', 'PDF'], defaultRule: 'REQUIRED', visibleToCustomer: true, sharedWithIntegrations: false, condition: null },
    });
    wrapper.unmount();
  });

  it('stops using a field of the organization instead of archiving it', async () => {
    const { wrapper, submit } = make();
    expect(row(wrapper, 'plan').find('[data-part="archive"]').exists()).toBe(false);
    await act(wrapper, 'plan', 'stop-using');
    const dialog = dialogOf(wrapper, 'Dejar de usar «Plan»');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.stopUsing', productId: 'p', fieldId: 'o1' });
    wrapper.unmount();
  });

  it('uses again a field of the organization it stopped using, instead of restoring it', async () => {
    const { wrapper, submit } = make();
    await wrapper.findAll('[role="tab"]')[2]!.trigger('click');
    const item = wrapper.findAll('[data-part="archived-field"]').find((n) => n.text().includes('Región'))!;
    await item.get('[data-part="use-again"]').trigger('click');
    await flushPromises();
    await dialogOf(wrapper, 'Volver a usar «Región»').get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.adopt', productId: 'p', fieldId: 'o4' });
    wrapper.unmount();
  });

  it('adds a field of the organization the product does not use, a taken key disabled with its reason', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="add-menu"]').trigger('click');
    await wrapper.get('[data-part="add-organization-field"]').trigger('click');
    const dialog = dialogOf(wrapper, copy.addTitle);
    const choices = dialog.findAll('[data-part="organization-choice"]');
    // Only active fields of the organization the product has no entry for: «Plan» is used, «Región» was used (it comes back from «Archivados»), «Viejo» is archived.
    expect(choices.map((n) => n.get('[data-part="choice-name"]').text())).toEqual(['Empresa', 'Proyecto']);
    const taken = choices[1]!;
    expect(taken.get('input').attributes('disabled')).toBeDefined();
    expect(taken.get('[data-part="choice-taken"]').text()).toBe(copy.keyTaken.replace('{key}', 'ProjectID'));
    await choices[0]!.get('input').setValue(true);
    await dialog.get('[data-part="field-default-rule"] select').setValue('HIDDEN');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.adopt', productId: 'p', fieldId: 'o2', defaultRule: 'HIDDEN' });
    wrapper.unmount();
  });

  it('offers no field of the organization when it could not be read', () => {
    const { wrapper } = make({ organizationFields: undefined });
    expect(wrapper.find('[data-part="add-menu"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="add-organization-field"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
