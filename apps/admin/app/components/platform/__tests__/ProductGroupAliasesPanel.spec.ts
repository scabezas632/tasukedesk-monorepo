// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ProductGroup } from '@tasuke/sdk';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { GroupProductTopics } from '../../../utils/product-groups';
import ProductGroupAliasesPanel from '../ProductGroupAliasesPanel.vue';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Facturación', prefix: 'FAC', active: true },
  { id: 'p3', name: 'Oculto', prefix: 'OCU', active: true },
];
const topics: GroupProductTopics[] = [
  {
    productId: 'p1',
    topics: [
      { id: 't1', name: 'Anomalías', archived: false },
      { id: 't2', name: 'Accesos', archived: false },
      { id: 't3', name: 'Antiguo', archived: true },
    ],
  },
  { productId: 'p2', topics: [{ id: 't4', name: 'Cobros', archived: false }] },
  { productId: 'p3', topics: null },
];
const group: ProductGroup = {
  id: 'g1',
  name: 'Suite',
  memberIds: ['p1', 'p2', 'p3'],
  aliases: [
    { id: 'a1', productId: 'p1', topicId: 't1', label: 'Anomalía en el sistema', available: true },
    { id: 'a2', productId: 'p2', topicId: 't4', label: 'Pagos', available: true },
    { id: 'a3', productId: 'p1', topicId: 't3', label: 'Viejo', available: false },
  ],
  customerIdentity: null,
  createdAt: '2026-11-17T10:00:00Z',
  updatedAt: '2026-11-17T10:00:00Z',
};

function make(options: { group?: ProductGroup; topics?: GroupProductTopics[]; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const submit = vi.fn(options.submit ?? (() => Promise.resolve<ConfigOutcome>({ ok: true })));
  const wrapper = mount(ProductGroupAliasesPanel, { props: { group: options.group ?? group, products, topics: options.topics ?? topics, submit }, attachTo: document.body });
  return { wrapper, submit };
}
type W = ReturnType<typeof make>['wrapper'];
const labels = (wrapper: W) => wrapper.findAll('tbody [data-part="label"]').map((cell) => cell.text());
const row = (wrapper: W, label: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="label"]').text() === label)!;
const dialogTitled = (wrapper: W, text: string) => wrapper.findAll('dialog').find((d) => d.text().includes(text))!;
const choices = (select: ReturnType<W['get']>) => select.findAll('option').map((option) => option.attributes('value')).filter((value) => value !== '' && value !== undefined);

describe('the aliases of a group (ADR-0116 §6, §10)', () => {
  it('lists them in the order of the group with their product, their level-1 topic and whether the widget offers them', () => {
    const { wrapper } = make();
    expect(labels(wrapper)).toEqual(['Anomalía en el sistema', 'Pagos', 'Viejo']);
    expect(row(wrapper, 'Pagos').get('[data-part="product"]').text()).toBe('Facturación');
    expect(row(wrapper, 'Pagos').get('[data-part="topic"]').text()).toBe('Cobros');
    expect(row(wrapper, 'Pagos').find('[data-part="unavailable"]').exists()).toBe(false);
    expect(row(wrapper, 'Viejo').get('[data-part="unavailable"]').text()).toContain(es.platform.productGroups.aliases.unavailable);
    wrapper.unmount();
  });

  it('says a group without aliases offers nothing yet', () => {
    const { wrapper } = make({ group: { ...group, aliases: [] } });
    expect(wrapper.text()).toContain(es.platform.productGroups.aliases.empty.title);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });

  it('adds an alias from a product of the group and one of its active level-1 topics, named after the topic unless renamed', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="add-alias"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.aliases.addSubmit);
    const [product] = dialog.findAll('select');
    expect(choices(product!)).toEqual(['p2', 'p1']);
    await product!.setValue('p1');
    expect(choices(dialog.findAll('select')[1]!)).toEqual(['t2', 't1']);
    await dialog.findAll('select')[1]!.setValue('t2');
    expect(dialog.get<HTMLInputElement>('[data-part="alias-label"] input').element.value).toBe('Accesos');
    await dialog.get('[data-part="alias-label"] input').setValue('  Problemas de acceso ');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.addAlias', groupId: 'g1', productId: 'p1', topicId: 't2', label: 'Problemas de acceso' });
    wrapper.unmount();
  });

  it('keeps the label on the chosen topic across a change of product, never the name of a topic of the product left behind', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="add-alias"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.aliases.addSubmit);
    const label = () => dialog.get<HTMLInputElement>('[data-part="alias-label"] input').element.value;
    await dialog.findAll('select')[0]!.setValue('p1');
    await dialog.findAll('select')[1]!.setValue('t2');
    expect(label()).toBe('Accesos');
    await dialog.findAll('select')[0]!.setValue('p2');
    expect(label()).toBe('');
    await dialog.findAll('select')[1]!.setValue('t4');
    expect(label()).toBe('Cobros');
    wrapper.unmount();
  });

  it('keeps a label the administrator wrote across topics and products, and follows the topic again once they clear it', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="add-alias"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.aliases.addSubmit);
    const input = () => dialog.get<HTMLInputElement>('[data-part="alias-label"] input');
    await dialog.findAll('select')[0]!.setValue('p1');
    await dialog.findAll('select')[1]!.setValue('t2');
    await input().setValue('Anomalías');
    await dialog.findAll('select')[1]!.setValue('t1');
    await dialog.findAll('select')[1]!.setValue('t2');
    expect(input().element.value).toBe('Anomalías'); // written by the administrator, even when it is another topic's name
    await dialog.findAll('select')[0]!.setValue('p2');
    expect(input().element.value).toBe('Anomalías');
    await input().setValue('');
    await dialog.findAll('select')[1]!.setValue('t4');
    expect(input().element.value).toBe('Cobros');
    wrapper.unmount();
  });

  it('asks for a product and a topic before asking the API', async () => {
    const { wrapper, submit } = make();
    await wrapper.get('[data-part="add-alias"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.aliases.addSubmit);
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(dialog.text()).toContain(es.platform.productGroups.aliases.topicEmpty);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('offers nothing to add when no product of the group has a topic it can read', () => {
    const { wrapper } = make({ topics: [{ productId: 'p3', topics: null }] });
    expect(wrapper.get('[data-part="add-alias"]').attributes('aria-disabled')).toBe('true');
    wrapper.unmount();
  });

  it('says a topic it cannot read instead of inventing a name', () => {
    const { wrapper } = make({ group: { ...group, aliases: [{ id: 'a9', productId: 'p3', topicId: 't9', label: 'Otro', available: true }] } });
    expect(row(wrapper, 'Otro').get('[data-part="topic"]').text()).toBe(es.platform.productGroups.aliases.unknownTopic);
    wrapper.unmount();
  });

  it('renames an alias', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Pagos').get('[data-part="rename"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.aliases.renameSubmit);
    expect(dialog.get<HTMLInputElement>('input').element.value).toBe('Pagos');
    await dialog.get('input').setValue('Cobros y pagos');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.renameAlias', groupId: 'g1', aliasId: 'a2', label: 'Cobros y pagos' });
    wrapper.unmount();
  });

  it('moves an alias up or down by sending the whole new order', async () => {
    const { wrapper, submit } = make();
    expect(row(wrapper, 'Anomalía en el sistema').get('[data-part="move-up"]').attributes('disabled')).toBeDefined();
    expect(row(wrapper, 'Viejo').get('[data-part="move-down"]').attributes('disabled')).toBeDefined();
    await row(wrapper, 'Pagos').get('[data-part="move-up"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.reorderAliases', groupId: 'g1', aliasIds: ['a2', 'a1', 'a3'] });
    await row(wrapper, 'Pagos').get('[data-part="move-down"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenLastCalledWith({ kind: 'productGroup.reorderAliases', groupId: 'g1', aliasIds: ['a1', 'a3', 'a2'] });
    wrapper.unmount();
  });

  it('says a refused move in words', async () => {
    const { wrapper } = make({ submit: () => Promise.resolve<ConfigOutcome>({ ok: false, code: 'ALIAS_NOT_FOUND' }) });
    await row(wrapper, 'Pagos').get('[data-part="move-up"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="order-error"]').text()).toBe(es.errors.ALIAS_NOT_FOUND);
    wrapper.unmount();
  });

  it('asks before removing an alias, saying the rules that use it are paused', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Pagos').get('[data-part="remove"]').trigger('click');
    const dialog = dialogTitled(wrapper, es.platform.productGroups.aliases.removeSubmit);
    expect(dialog.text()).toContain(es.platform.productGroups.aliases.removeRules);
    expect(submit).not.toHaveBeenCalled();
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'productGroup.removeAlias', groupId: 'g1', aliasId: 'a2' });
    wrapper.unmount();
  });
});
