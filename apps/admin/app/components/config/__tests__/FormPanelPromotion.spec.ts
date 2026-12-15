// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { CustomField, OrganizationCustomField, OrganizationCustomFieldCatalog } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import { aCatalog, aField } from '../../../utils/__tests__/custom-field-fixtures';
import FormPanel from '../FormPanel.vue';

/** ADR-0120 §5, §12: the organization's administrator makes a field of the product the organization's, from «Formulario». */
const copy = es.config.formFields.organization;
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
const own = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const adopted = aField({ id: 'o1', key: 'plan', label: 'Plan', scope: 'ORGANIZATION' });
const context = aField({ id: 'f2', key: 'companyId', label: 'Empresa', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });

function make(options: { fields?: CustomField[]; submit?: (action: ConfigAction) => Promise<ConfigOutcome>; organization?: OrganizationCustomFieldCatalog; canPromote?: boolean } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const wrapper = mount(FormPanel, {
    props: {
      productId: 'p',
      catalog: aCatalog(options.fields ?? [own, adopted, context]),
      topics: [],
      submit,
      organizationFields: options.organization ?? { maxActiveFields: 30, fields: [anOrgField()] },
      organizationPage: '/platform/organization-fields',
      canPromote: options.canPromote ?? true,
    },
    attachTo: document.body,
    global: { stubs: { NuxtLink: RouterLinkStub } },
  });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, key: string) => wrapper.get(`[data-part="field"][data-key="${key}"]`);
const openMenu = async (wrapper: W, key: string) => {
  await row(wrapper, key).get('[data-part="row-menu"]').trigger('click');
  await flushPromises();
};
const promoteDialog = (wrapper: W) => wrapper.findAll('dialog').find((d) => d.find('[data-part="promote-text"]').exists())!;
const isOpen = (wrapper: W): boolean => (promoteDialog(wrapper).element as HTMLDialogElement).open;
const openPromote = async (wrapper: W, key = 'projectId') => {
  await openMenu(wrapper, key);
  await row(wrapper, key).get('[data-part="promote"]').trigger('click');
  await flushPromises();
  return promoteDialog(wrapper);
};

describe('«Pasar a la organización» on «Formulario» (ADR-0120 §5, §12)', () => {
  it('is offered on a field of the product, not on one of the organization, and only to the organization administrator', async () => {
    const { wrapper } = make();
    await openMenu(wrapper, 'projectId');
    expect(row(wrapper, 'projectId').get('[data-part="promote"]').text()).toBe(copy.promote);
    await openMenu(wrapper, 'plan');
    expect(row(wrapper, 'plan').find('[data-part="promote"]').exists()).toBe(false);
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click');
    expect(wrapper.get('[data-part="context-field"][data-key="companyId"]').find('[data-part="promote"]').exists()).toBe(true);
    wrapper.unmount();

    const other = make({ canPromote: false });
    await openMenu(other.wrapper, 'projectId');
    expect(other.wrapper.find('[data-part="promote"]').exists()).toBe(false);
    other.wrapper.unmount();
  });

  it('says in words what happens and when it cannot be done, then promotes the same field', async () => {
    const { wrapper, submit } = make();
    const dialog = await openPromote(wrapper);
    expect(dialog.text()).toContain('Pasar «Obra» a la organización');
    expect(dialog.get('[data-part="promote-text"]').text()).toBe(copy.promoteText);
    expect(dialog.get('[data-part="promote-keeps"]').text()).toBe(copy.promoteKeeps);
    expect(dialog.get('[data-part="promote-when-not"]').text()).toBe(copy.promoteWhenNot);
    expect(dialog.text()).not.toContain('ORGANIZATION');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.promote', productId: 'p', fieldId: 'f1' });
    expect(isOpen(wrapper)).toBe(false);
    wrapper.unmount();
  });

  it('says beforehand that the organization already has the key or is full, and does not send it', async () => {
    const taken = make({ organization: { maxActiveFields: 30, fields: [anOrgField({ key: 'PROJECTID', archived: true })] } });
    const dialog = await openPromote(taken.wrapper);
    expect(dialog.get('[data-part="promote-blocked"]').text()).toBe(copy.promoteBlocked.KEY_TAKEN.replace('{key}', 'projectId'));
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(taken.submit).not.toHaveBeenCalled();
    taken.wrapper.unmount();

    const full = make({ organization: { maxActiveFields: 1, fields: [anOrgField()] } });
    expect((await openPromote(full.wrapper)).get('[data-part="promote-blocked"]').text()).toBe(copy.promoteBlocked.LIMIT_REACHED.replace('{max}', '1'));
    full.wrapper.unmount();
  });

  it('says a refusal of the API in words of the promotion and stays open', async () => {
    const submit = vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN' }));
    const { wrapper } = make({ submit });
    const dialog = await openPromote(wrapper);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(promoteDialog(wrapper).get('[data-part="promote-refused"]').text()).toBe(copy.promoteRefused.ORGANIZATION_CUSTOM_FIELD_KEY_TAKEN);
    expect(isOpen(wrapper)).toBe(true);
    wrapper.unmount();
  });

  it('promotes a context field from «Contexto»', async () => {
    const { wrapper, submit } = make();
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click');
    await wrapper.get('[data-part="context-field"][data-key="companyId"] [data-part="promote"]').trigger('click');
    await flushPromises();
    await promoteDialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'customField.promote', productId: 'p', fieldId: 'f2' });
    wrapper.unmount();
  });
});
