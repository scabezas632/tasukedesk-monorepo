// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { BulkCustomFieldAdoptionResult, OrganizationCustomField } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ProductChoice } from '../../../utils/platform-admin';
import OrganizationFieldAdoptDialog from '../OrganizationFieldAdoptDialog.vue';

const copy = es.organizationFields.adopt;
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
const company = anOrgField({ id: 'o2', key: 'companyId', label: 'Empresa' });
const PRODUCTS: ProductChoice[] = [
  { id: 'p1', name: 'Obras', prefix: 'OBR', active: true },
  { id: 'p2', name: 'Finanzas', prefix: 'FIN', active: true },
  { id: 'p3', name: 'Antiguo', prefix: 'ANT', active: false },
];

type Adopt = (fieldId: string, productIds: string[]) => Promise<BulkCustomFieldAdoptionResult>;
function make(options: { products?: ProductChoice[]; adopt?: Adopt } = {}) {
  const adopt = vi.fn(options.adopt ?? (() => Promise.resolve<BulkCustomFieldAdoptionResult>({ products: [] })));
  const wrapper = mount(OrganizationFieldAdoptDialog, { props: { field: plan, products: options.products ?? PRODUCTS, adopt }, attachTo: document.body });
  return { wrapper, adopt };
}
type W = ReturnType<typeof make>['wrapper'];
const submit = async (wrapper: W) => {
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};
/** A request the test answers when it wants: `resolve` or `reject` it after the dialog moved on. */
function pending() {
  let resolve: (result: BulkCustomFieldAdoptionResult) => void = () => undefined;
  let reject: (failure: unknown) => void = () => undefined;
  const promise = new Promise<BulkCustomFieldAdoptionResult>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { adopt: () => promise, resolve, reject };
}
/** A refusal the BFF forwarded, as `$fetch` throws it. */
const aProblem = (code: string) => Object.assign(new Error(code), { data: { code } });

describe('«Usar en productos»: one organization field in several products at once (ADR-0120 §2)', () => {
  it('says there is no active product to use it in, and offers nothing to send', () => {
    const { wrapper } = make({ products: [{ id: 'p3', name: 'Antiguo', prefix: 'ANT', active: false }] });
    expect(wrapper.get('[data-part="adopt-none"]').text()).toBe(copy.none);
    expect(wrapper.findAll('[data-part="adopt-product"]')).toHaveLength(0);
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('sends the products in the order the list shows them, whatever order they were ticked in', async () => {
    const { wrapper, adopt } = make();
    expect(wrapper.findAll('[data-part="adopt-product"]').map((n) => n.text())).toEqual(['Obras', 'Finanzas']);
    const [obras, finanzas] = wrapper.findAll('[data-part="adopt-product"] input');
    await finanzas!.setValue(true);
    await obras!.setValue(true);
    await submit(wrapper);
    expect(adopt).toHaveBeenCalledWith('o1', ['p1', 'p2']);
    wrapper.unmount();
  });

  it('lists what happened in each product, and «Listo» closes without sending again', async () => {
    const { wrapper, adopt } = make({ adopt: () => Promise.resolve({ products: [{ productId: 'p2', outcome: 'ALREADY_ADOPTED' }, { productId: 'gone', outcome: 'PRODUCT_NOT_FOUND' }] }) });
    await wrapper.findAll('[data-part="adopt-product"] input')[1]!.setValue(true);
    await submit(wrapper);
    const results = wrapper.findAll('[data-part="adopt-result"]');
    expect(results.map((n) => n.attributes('data-outcome'))).toEqual(['ALREADY_ADOPTED', 'PRODUCT_NOT_FOUND']);
    expect(results[0]!.text()).toBe(`Finanzas${copy.outcomes.ALREADY_ADOPTED}`);
    expect(results[1]!.text()).toBe(`${copy.unknownProduct}${copy.outcomes.PRODUCT_NOT_FOUND}`);
    expect(wrapper.get('[data-part="submit"]').text()).toBe(copy.done);
    await submit(wrapper);
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(adopt).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('says why the API refused the request, and keeps the choice', async () => {
    const { wrapper } = make({ adopt: () => Promise.reject(aProblem('ORGANIZATION_CUSTOM_FIELD_ARCHIVED')) });
    await wrapper.findAll('[data-part="adopt-product"] input')[0]!.setValue(true);
    await submit(wrapper);
    expect(wrapper.find('[data-part="error"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-part="adopt-result"]')).toHaveLength(0);
    wrapper.unmount();
  });

  // R3-001: an answer belongs to the request that asked for it; once the dialog moved to another field or closed, it is dropped.
  it('drops the answer of a request for another field: no results, no busy button', async () => {
    const request = pending();
    const { wrapper } = make({ adopt: request.adopt });
    await wrapper.findAll('[data-part="adopt-product"] input')[0]!.setValue(true);
    await submit(wrapper);
    expect(wrapper.get('[data-part="submit"]').attributes('aria-busy')).toBe('true');
    await wrapper.setProps({ field: company });
    request.resolve({ products: [{ productId: 'p1', outcome: 'ADOPTED' }] });
    await flushPromises();
    expect(wrapper.findAll('[data-part="adopt-result"]')).toHaveLength(0);
    expect(wrapper.get('[data-part="submit"]').attributes('aria-busy')).toBeUndefined();
    expect(wrapper.get('[data-part="submit"]').text()).toBe(copy.submit);
    wrapper.unmount();
  });

  it('drops the refusal of a request made before the dialog closed and opened again', async () => {
    const request = pending();
    const { wrapper } = make({ adopt: request.adopt });
    await wrapper.findAll('[data-part="adopt-product"] input')[0]!.setValue(true);
    await submit(wrapper);
    await wrapper.setProps({ field: undefined });
    await wrapper.setProps({ field: plan });
    request.reject(aProblem('ORGANIZATION_CUSTOM_FIELD_ARCHIVED'));
    await flushPromises();
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="submit"]').attributes('aria-busy')).toBeUndefined();
    wrapper.unmount();
  });
});
