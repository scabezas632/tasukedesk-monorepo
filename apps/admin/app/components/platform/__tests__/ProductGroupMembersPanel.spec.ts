// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ProductGroup } from '@tasuke/sdk';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import ProductGroupMembersPanel from '../ProductGroupMembersPanel.vue';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Alfa', prefix: 'ALF', active: true },
  { id: 'p3', name: 'Zeta', prefix: 'ZET', active: false },
  { id: 'p4', name: 'Beta', prefix: 'BET', active: true },
];
const alias = (id: string, productId: string) => ({ id, productId, topicId: `t-${id}`, label: id, available: true });
const group: ProductGroup = {
  id: 'g1',
  name: 'Suite',
  memberIds: ['p1', 'p2'],
  aliases: [alias('a1', 'p1'), alias('a2', 'p1'), alias('a3', 'p2')],
  customerIdentity: null,
  createdAt: '2026-11-17T10:00:00Z',
  updatedAt: '2026-11-17T10:00:00Z',
};

function make(options: { group?: ProductGroup; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: true }));
  const wrapper = mount(ProductGroupMembersPanel, { props: { group: options.group ?? group, products, submit }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialogTitled = (wrapper: W, text: string) => wrapper.findAll('dialog').find((d) => d.text().includes(text))!;

describe('the products of a group (ADR-0116 §4)', () => {
  it('lists its products by name with their prefix and how many aliases each has in the group', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Alfa', 'iBuilder']);
    expect(row(wrapper, 'iBuilder').get('[data-part="prefix"]').text()).toBe('IBU');
    expect(row(wrapper, 'iBuilder').get('[data-part="aliases"]').text()).toBe('2');
    expect(row(wrapper, 'Alfa').get('[data-part="aliases"]').text()).toBe('1');
    wrapper.unmount();
  });

  it('says a group without products offers nothing', () => {
    const { wrapper } = make({ group: { ...group, memberIds: [], aliases: [] } });
    expect(wrapper.text()).toContain(es.platform.productGroups.members.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });

  it('adds a product of the organization that is not in the group yet', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="add-member"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.members.addSubmit);
    const options = dialog.findAll('select option').map((option) => option.attributes('value')).filter((value) => value !== '' && value !== undefined);
    expect(options).toEqual(['p4', 'p3']);
    await dialog.get('select').setValue('p4');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.addMember', groupId: 'g1', productId: 'p4' });
    wrapper.unmount();
  });

  it('asks for a product before asking the API', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="add-member"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.members.addSubmit);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.text()).toContain(es.platform.productGroups.members.productEmpty);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('offers nothing to add when every product is already in the group', () => {
    const { wrapper } = make({ group: { ...group, memberIds: products.map((product) => product.id) } });
    expect(wrapper.get('[data-part="add-member"]').attributes('aria-disabled')).toBe('true');
    wrapper.unmount();
  });

  it('asks before removing a product, saying its aliases in the group are removed too', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'iBuilder').get('[data-part="remove"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.members.removeSubmit);
    expect(dialog.get('[data-part="remove-aliases"]').text()).toBe('Se borran sus 2 alias en este grupo.');
    expect(dialog.text()).toContain(es.platform.productGroups.members.removeText);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.removeMember', groupId: 'g1', productId: 'p1' });
    wrapper.unmount();
  });

  it('names a product it cannot find by its id rather than hiding it', () => {
    const { wrapper } = make({ group: { ...group, memberIds: ['p1', 'gone'], aliases: [] } });
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toContain(es.platform.productGroups.members.unknownProduct);
    wrapper.unmount();
  });
});
