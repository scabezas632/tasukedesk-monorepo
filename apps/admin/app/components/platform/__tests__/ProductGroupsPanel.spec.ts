// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ProductGroupSummary } from '@tasuke/sdk';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { CreatedProductGroup } from '../../../utils/product-groups';
import ProductGroupsPanel from '../ProductGroupsPanel.vue';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Alfa', prefix: 'ALF', active: true },
  { id: 'p3', name: 'Zeta', prefix: 'ZET', active: false },
];
const groups: ProductGroupSummary[] = [
  { id: 'g1', name: 'Suite', memberIds: ['p1', 'p2'], aliasCount: 3, customerIdentityConfigured: true },
  { id: 'g2', name: 'Archivo', memberIds: [], aliasCount: 0, customerIdentityConfigured: false },
];
const stubs = { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } };

function make(options: { list?: ProductGroupSummary[]; createGroup?: (name: string) => Promise<CreatedProductGroup>; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const createGroup = options.createGroup ?? vi.fn(() => Promise.resolve<CreatedProductGroup>({ ok: true, id: 'g9' }));
  const submit = options.submit ?? vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: true }));
  const wrapper = mount(ProductGroupsPanel, { props: { groups: options.list ?? groups, products, createGroup, submit }, attachTo: document.body, global: { stubs } });
  return { wrapper, createGroup: createGroup as ReturnType<typeof vi.fn>, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialogTitled = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;

describe('the product groups of the organization (ADR-0116)', () => {
  it('lists them by name, each with its products, how many aliases it offers and whether it verifies customers', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Archivo', 'Suite']);
    expect(row(wrapper, 'Suite').get('[data-part="members"]').text()).toBe('Alfa, iBuilder');
    expect(row(wrapper, 'Archivo').get('[data-part="members"]').text()).toBe(es.platform.productGroups.noMembers);
    expect(row(wrapper, 'Suite').get('[data-part="aliases"]').text()).toBe('3');
    expect(row(wrapper, 'Suite').get('[data-part="identity"]').text()).toBe(es.platform.productGroups.identityConfigured);
    expect(row(wrapper, 'Archivo').get('[data-part="identity"]').text()).toBe(es.platform.productGroups.identityMissing);
    wrapper.unmount();
  });

  it('leads from each group to its page', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Suite').get('a[data-part="name"]').attributes('href')).toBe('/platform/product-groups/g1');
    wrapper.unmount();
  });

  it('labels every cell for the phone layout', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Suite').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Grupo', 'Productos', 'Alias', 'Identidad de clientes', 'Acciones']);
    wrapper.unmount();
  });

  it('teaches how to start when there are none', () => {
    const { wrapper } = make({ list: [] });
    expect(wrapper.text()).toContain(es.platform.productGroups.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('a new product group', () => {
  it('is created with its name trimmed, and the panel is told which one it is', async () => {
    const { wrapper, createGroup } = make();
    await wrapper.get('[data-part="new-group"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.createTitle);
    await dialog.get('input').setValue('  Suite Cloud ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(createGroup).toHaveBeenCalledWith('Suite Cloud');
    expect(wrapper.emitted('created')).toEqual([['g9']]);
    wrapper.unmount();
  });

  it('asks for a name before asking the API', async () => {
    const { wrapper, createGroup } = make();
    await wrapper.get('[data-part="new-group"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.createTitle);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.text()).toContain(es.platform.productGroups.nameEmpty);
    expect(createGroup).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says why the API refused it and keeps the dialog open', async () => {
    const { wrapper } = make({ createGroup: vi.fn(() => Promise.resolve<CreatedProductGroup>({ ok: false, code: 'INVALID_PRODUCT_GROUP_DATA' })) });
    await wrapper.get('[data-part="new-group"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.createTitle);
    await dialog.get('input').setValue('Suite');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.INVALID_PRODUCT_GROUP_DATA);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });
});

describe('renaming and deleting a product group', () => {
  it('renames it, and asks nothing when the name is the same', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Suite').get('[data-part="rename"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.renameSubmit);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    await row(wrapper, 'Suite').get('[data-part="rename"]').trigger('click');
    await dialog.get('input').setValue('Suite 2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.rename', groupId: 'g1', name: 'Suite 2' });
    wrapper.unmount();
  });

  it('asks before deleting it, saying its aliases go too and the tickets keep where they came from', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Suite').get('[data-part="delete"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.deleteSubmit);
    expect(dialog.get('[data-part="delete-aliases"]').text()).toBe('Se borran sus 3 alias.');
    expect(dialog.text()).toContain(es.platform.productGroups.deleteText);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.delete', groupId: 'g1' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('keeps the delete dialog open with the reason when the API refuses', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'PRODUCT_GROUP_NOT_FOUND' })) });
    await row(wrapper, 'Archivo').get('[data-part="delete"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.deleteSubmit);
    expect(dialog.find('[data-part="delete-aliases"]').exists()).toBe(false);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.PRODUCT_GROUP_NOT_FOUND);
    wrapper.unmount();
  });
});
