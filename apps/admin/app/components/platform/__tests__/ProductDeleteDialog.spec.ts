// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { ProductUsages } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { ProductChoice } from '../../../utils/platform-admin';
import ProductDeleteDialog from '../ProductDeleteDialog.vue';

const product: ProductChoice = { id: 'p1', name: 'Pruebas', prefix: 'PRU', active: false };
const none = { teams: 0, statuses: 0, topics: 0, tags: 0, workflowVersions: 0, slaPolicies: 0, automationRules: 0, cannedResponses: 0, contacts: 0, mailboxes: 0, apiKeys: 0, signatureFiles: 0, widgetLogos: 0 };
const empty: ProductUsages = { productId: 'p1', active: false, tickets: { count: 0, capped: false }, escalations: { count: 0, capped: false }, toDelete: none, agentsLosingRole: [] };

function make(usages: Partial<ProductUsages> = {}, options: { product?: ProductChoice; submit?: (action: ConfigAction) => Promise<ConfigOutcome> } = {}) {
  const loadUsages = vi.fn(() => Promise.resolve({ ...empty, ...usages }));
  const submit = vi.fn(options.submit ?? (() => Promise.resolve<ConfigOutcome>({ ok: true })));
  const wrapper = mount(ProductDeleteDialog, { props: { product: options.product ?? product, loadUsages, submit }, attachTo: document.body });
  return { wrapper, loadUsages, submit };
}
const parts = (wrapper: ReturnType<typeof make>['wrapper']) => wrapper.findAll('.dialog__foot button').map((button) => button.attributes('data-part'));

describe('deleting a product', () => {
  it('lists what goes with it and who loses a role, and deletes only once its name is typed', async () => {
    const { wrapper, loadUsages, submit } = make({ toDelete: { ...none, teams: 2, statuses: 5, contacts: 1 }, agentsLosingRole: [{ id: 'a1', name: 'Ana' }, { id: 'a2', name: 'Luis' }] });
    await flushPromises();
    expect(loadUsages).toHaveBeenCalledWith('p1');
    expect(wrapper.findAll('[data-part="to-delete"] li').map((item) => item.text())).toEqual(['2 equipos', '5 estados', '1 contacto']);
    expect(wrapper.get('[data-part="agents-losing-role"]').text()).toBe('Pierden su rol en el producto: Ana, Luis.');
    expect(parts(wrapper)).toEqual(['cancel', 'submit']);
    const remove = wrapper.get('[data-part="submit"]');
    expect(remove.attributes('disabled')).toBeDefined();
    await wrapper.get('[data-part="confirm-name"] input').setValue('pruebas');
    expect(remove.attributes('disabled')).toBeDefined();
    await wrapper.get('[data-part="confirm-name"] input').setValue(' Pruebas ');
    expect(remove.attributes('disabled')).toBeUndefined();
    await remove.trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'product.delete', productId: 'p1' });
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('only closes when tickets or escalations relate to it', async () => {
    const { wrapper } = make({ tickets: { count: 4, capped: false }, escalations: { count: 1, capped: false } });
    await flushPromises();
    expect(wrapper.get('[data-part="usage-blocking"]').text()).toContain('Tiene 4 tickets y 1 derivación.');
    expect(wrapper.find('[data-part="confirm-name"]').exists()).toBe(false);
    expect(parts(wrapper)).toEqual(['done']);
    wrapper.unmount();
  });

  it('asks to deactivate an active product first and offers nothing to delete', async () => {
    const { wrapper } = make({ active: true }, { product: { ...product, active: true } });
    await flushPromises();
    expect(wrapper.get('[data-part="still-active"]').text()).toBe(es.platform.products.deleteDialog.stillActive);
    expect(parts(wrapper)).toEqual(['done']);
    wrapper.unmount();
  });

  it('counts the articles and the courses of Dojo that go with it, and the certificates nobody will be able to check (ADR-0170 §7)', async () => {
    const { wrapper } = make({ toDelete: { ...none, articles: 1, courses: 2, certificates: 3 } });
    await flushPromises();
    expect(wrapper.findAll('[data-part="to-delete"] li').map((item) => item.text())).toEqual(['1 artículo de Tasuke Dojo', '2 cursos de Tasuke Dojo', '3 certificados de Tasuke Dojo, que ya no se podrán comprobar']);
    wrapper.unmount();
  });

  it('counts the paths of courses that go with it (ADR-0177 §3)', async () => {
    const { wrapper } = make({ toDelete: { ...none, courses: 2, learningPaths: 1 } });
    await flushPromises();
    expect(wrapper.findAll('[data-part="to-delete"] li').map((item) => item.text())).toEqual(['2 cursos de Tasuke Dojo', '1 ruta de Tasuke Dojo']);
    wrapper.unmount();
  });

  it('counts the aliases of product groups that go with it (ADR-0116 §10)', async () => {
    const { wrapper } = make({ toDelete: { ...none, teams: 1 }, groupAliases: 3 });
    await flushPromises();
    expect(wrapper.findAll('[data-part="to-delete"] li').map((item) => item.text())).toEqual(['1 equipo', '3 alias de grupos de productos']);
    wrapper.unmount();
  });

  it('lists the aliases of product groups even when nothing else goes with it', async () => {
    const { wrapper } = make({ groupAliases: 1 });
    await flushPromises();
    expect(wrapper.findAll('[data-part="to-delete"] li').map((item) => item.text())).toEqual(['1 alias de un grupo de productos']);
    wrapper.unmount();
  });

  it('stays open and says why when the API refuses', async () => {
    const { wrapper } = make({}, { submit: () => Promise.resolve<ConfigOutcome>({ ok: false, code: 'PRODUCT_HAS_TICKETS' }) });
    await flushPromises();
    await wrapper.get('[data-part="confirm-name"] input').setValue('Pruebas');
    await wrapper.get('[data-part="submit"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.PRODUCT_HAS_TICKETS);
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });

  it('says when there are more tickets and escalations than it counted', async () => {
    const { wrapper } = make({ tickets: { count: 500, capped: true }, escalations: { count: 500, capped: true } });
    await flushPromises();
    expect(wrapper.get('[data-part="usage-blocking"]').text()).toContain('Tiene más de 500 tickets y más de 500 derivaciones.');
    expect(parts(wrapper)).toEqual(['done']);
    wrapper.unmount();
  });

  it('says it could not read what relates to it and offers nothing to delete', async () => {
    const loadUsages = vi.fn(() => Promise.reject(Object.assign(new Error('x'), { data: { code: 'PRODUCT_NOT_FOUND' } })));
    const wrapper = mount(ProductDeleteDialog, { props: { product, loadUsages, submit: vi.fn() }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.get('[data-part="usages-error"]').text()).toBe(es.errors.PRODUCT_NOT_FOUND);
    expect(wrapper.find('[data-part="confirm-name"]').exists()).toBe(false);
    expect(parts(wrapper)).toEqual(['done']);
    wrapper.unmount();
  });

  it('shows only what relates to the latest product when two readings answer out of order', async () => {
    const answers = new Map<string, (usages: ProductUsages) => void>();
    const loadUsages = vi.fn((productId: string) => new Promise<ProductUsages>((resolve) => answers.set(productId, resolve)));
    const later: ProductChoice = { id: 'p2', name: 'Demo', prefix: 'DEM', active: false };
    const wrapper = mount(ProductDeleteDialog, { props: { product, loadUsages, submit: vi.fn() }, attachTo: document.body });
    await wrapper.setProps({ product: later });
    answers.get('p2')!({ ...empty, productId: 'p2', toDelete: { ...none, teams: 1 } });
    await flushPromises();
    answers.get('p1')!({ ...empty, tickets: { count: 4, capped: false } });
    await flushPromises();
    expect(wrapper.find('[data-part="usage-blocking"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="to-delete"] li').map((item) => item.text())).toEqual(['1 equipo']);
    expect(parts(wrapper)).toEqual(['cancel', 'submit']);
    wrapper.unmount();
  });
});
