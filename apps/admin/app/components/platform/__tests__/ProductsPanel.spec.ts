// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { ProductUsages } from '@tasuke/sdk';
import type { CreatedProduct, NewProduct } from '../../../utils/products';
import ProductsPanel from '../ProductsPanel.vue';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Alfa', prefix: 'ALF', active: true },
  { id: 'p3', name: 'Zeta', prefix: 'ZET', active: false },
];

function maker(...answers: CreatedProduct[]): Mock<(input: NewProduct) => Promise<CreatedProduct>> {
  const fn = vi.fn<(input: NewProduct) => Promise<CreatedProduct>>();
  answers.forEach((answer, index) => (index === answers.length - 1 ? fn.mockResolvedValue(answer) : fn.mockResolvedValueOnce(answer)));
  return fn;
}

const none = { teams: 0, statuses: 0, topics: 0, tags: 0, workflowVersions: 0, slaPolicies: 0, automationRules: 0, cannedResponses: 0, contacts: 0, mailboxes: 0, apiKeys: 0, signatureFiles: 0, widgetLogos: 0 };
const usagesOf = (productId: string, tickets = 0): ProductUsages => ({ productId, active: true, tickets: { count: tickets, capped: false }, escalations: { count: 0, capped: false }, toDelete: none, agentsLosingRole: [] });

function make(
  options: { list?: typeof products; createProduct?: Mock<(input: NewProduct) => Promise<CreatedProduct>>; submit?: (action: ConfigAction) => Promise<ConfigOutcome>; loadUsages?: (productId: string) => Promise<ProductUsages> } = {},
) {
  const createProduct = options.createProduct ?? maker({ ok: true, id: 'p9' });
  const submit = options.submit ?? vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: true }));
  const loadUsages = options.loadUsages ?? vi.fn((productId: string) => Promise.resolve(usagesOf(productId)));
  const wrapper = mount(ProductsPanel, { props: { products: options.list ?? products, createProduct, submit, loadUsages }, attachTo: document.body });
  return { wrapper, createProduct, submit: submit as ReturnType<typeof vi.fn> };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, name: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="name"]').text() === name)!;
const dialog = (wrapper: W) => wrapper.findAll('dialog').find((d) => d.text().includes(es.platform.products.createTitle))!;
const field = (wrapper: W, label: string) => dialog(wrapper).findAll('.field').find((f) => f.find('label').text().includes(label))!;
const nameInput = (wrapper: W) => field(wrapper, es.platform.products.nameLabel).get('input');
const prefixInput = (wrapper: W) => field(wrapper, es.platform.products.prefixLabel).get('input');
const ownerBox = (wrapper: W) => dialog(wrapper).get('input[type="checkbox"]');
const zoneSelect = (wrapper: W) => field(wrapper, es.platform.products.timeZoneLabel).get('select');
/** The browser's zone, which the form starts on (ADR-0058 §8). */
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

async function openForm(wrapper: W): Promise<void> {
  await wrapper.get('[data-part="new-product"]').trigger('click');
}
async function fill(wrapper: W, name: string, prefix: string): Promise<void> {
  await nameInput(wrapper).setValue(name);
  await prefixInput(wrapper).setValue(prefix);
}
async function submit(wrapper: W): Promise<void> {
  await dialog(wrapper).get('form').trigger('submit');
  await flushPromises();
}

describe('the products of the organization', () => {
  it('lists them by name with their prefix, and says which one is inactive', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="name"]').map((n) => n.text())).toEqual(['Alfa', 'iBuilder', 'Zeta']);
    expect(row(wrapper, 'iBuilder').get('[data-part="prefix"]').text()).toBe('IBU');
    expect(row(wrapper, 'iBuilder').get('[data-part="state"]').text()).toBe(es.platform.products.active);
    expect(row(wrapper, 'Zeta').get('[data-part="state"]').text()).toBe(es.platform.products.inactive);
    wrapper.unmount();
  });

  it('labels every cell for the phone layout', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Alfa').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Producto', 'Prefijo', 'Estado', 'Acciones']);
    wrapper.unmount();
  });

  it('marks an inactive product with a badge and offers to reactivate or delete it; an active one is deactivated first (ADR-0114)', () => {
    const { wrapper } = make();
    const parts = (name: string) => row(wrapper, name).findAll('button').map((button) => button.attributes('data-part'));
    expect(row(wrapper, 'Zeta').get('[data-part="state"]').classes()).toContain('cfg-tag');
    expect(parts('Zeta')).toEqual(['rename', 'reactivate', 'delete']);
    expect(parts('Alfa')).toEqual(['rename', 'deactivate', 'delete']);
    expect(row(wrapper, 'Alfa').get('[data-part="delete"]').attributes('aria-disabled')).toBe('true');
    expect(row(wrapper, 'Alfa').get('[data-part="delete"]').text()).toContain(es.platform.products.deleteNeedsInactive);
    expect(row(wrapper, 'Zeta').get('[data-part="delete"]').attributes('aria-disabled')).toBeUndefined();
    wrapper.unmount();
  });

  it('teaches how to start when there are none', () => {
    const { wrapper } = make({ list: [] });
    expect(wrapper.text()).toContain(es.platform.products.empty.title);
    expect(wrapper.text()).toContain(es.platform.products.empty.text);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('a new product', () => {
  it('offers to make the creator its initial owner, ticked, and says what that means (ADR-0030 §4)', async () => {
    const { wrapper } = make();
    await openForm(wrapper);
    expect((ownerBox(wrapper).element as HTMLInputElement).checked).toBe(true);
    expect(dialog(wrapper).text()).toContain(es.platform.products.ownerLabel);
    expect(dialog(wrapper).text()).toContain(es.platform.products.ownerHelp);
    expect(dialog(wrapper).text()).toContain(es.platform.products.prefixHint);
    wrapper.unmount();
  });

  it('is created with its name, its prefix in uppercase and the creator as its owner, and the panel is told where to go', async () => {
    const { wrapper, createProduct } = make();
    await openForm(wrapper);
    await fill(wrapper, '  Facturación ', 'fac');
    await submit(wrapper);
    expect(createProduct).toHaveBeenCalledWith({ name: 'Facturación', prefix: 'FAC', timeZone: ZONE, ownerMembership: true });
    expect(wrapper.emitted('created')).toEqual([[{ id: 'p9', ownerMembership: true }]]);
    expect((dialog(wrapper).element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('is created without the creator in it when the box is unticked', async () => {
    const { wrapper, createProduct } = make();
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await ownerBox(wrapper).setValue(false);
    await submit(wrapper);
    expect(createProduct).toHaveBeenCalledWith({ name: 'Facturación', prefix: 'FAC', timeZone: ZONE, ownerMembership: false });
    expect(wrapper.emitted('created')).toEqual([[{ id: 'p9', ownerMembership: false }]]);
    wrapper.unmount();
  });

  it.each([
    ['', 'FAC', 'name', es.platform.products.nameEmpty],
    ['x'.repeat(101), 'FAC', 'name', es.platform.products.nameTooLong],
    ['Facturación', '', 'prefix', es.platform.products.prefixEmpty],
    ['Facturación', 'F', 'prefix', es.platform.products.prefixFormat],
    ['Facturación', 'FACTUR', 'prefix', es.platform.products.prefixFormat],
    ['Facturación', 'FÁC', 'prefix', es.platform.products.prefixFormat],
    ['Facturación', 'tri', 'prefix', es.platform.products.prefixReserved],
  ])('refuses the name %j with the prefix %j next to the %s, without asking the API', async (name, prefix, which, text) => {
    const { wrapper, createProduct } = make();
    await openForm(wrapper);
    await fill(wrapper, name, prefix);
    await submit(wrapper);
    const label = which === 'name' ? es.platform.products.nameLabel : es.platform.products.prefixLabel;
    expect(field(wrapper, label).get('.field__error').text()).toBe(text);
    expect(createProduct).not.toHaveBeenCalled();
    expect((dialog(wrapper).element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });

  it('says next to the prefix that another product already has it, and keeps what was typed (409 PRODUCT_PREFIX_TAKEN)', async () => {
    const { wrapper, createProduct } = make({ createProduct: maker({ ok: false, code: 'PRODUCT_PREFIX_TAKEN' }, { ok: true, id: 'p9' }) });
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'IBU');
    await submit(wrapper);
    expect(field(wrapper, es.platform.products.prefixLabel).get('.field__error').text()).toBe(es.errors.PRODUCT_PREFIX_TAKEN);
    expect(dialog(wrapper).find('[role="alert"]').exists()).toBe(false);
    expect((nameInput(wrapper).element as HTMLInputElement).value).toBe('Facturación');
    expect(wrapper.emitted('created')).toBeUndefined();

    await prefixInput(wrapper).setValue('FAC');
    await submit(wrapper);
    expect(createProduct).toHaveBeenLastCalledWith({ name: 'Facturación', prefix: 'FAC', timeZone: ZONE, ownerMembership: true });
    expect(wrapper.emitted('created')).toEqual([[{ id: 'p9', ownerMembership: true }]]);
    wrapper.unmount();
  });

  it('says any other refusal for the whole form, in words', async () => {
    const { wrapper } = make({ createProduct: maker({ ok: false, code: 'PRODUCT_OWNER_UNAVAILABLE' }) });
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await submit(wrapper);
    expect(dialog(wrapper).get('[role="alert"]').text()).toBe(es.errors.PRODUCT_OWNER_UNAVAILABLE);
    wrapper.unmount();
  });

  it('opens empty and ticked again after a product was created', async () => {
    const { wrapper } = make();
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await ownerBox(wrapper).setValue(false);
    await submit(wrapper);
    await openForm(wrapper);
    expect((nameInput(wrapper).element as HTMLInputElement).value).toBe('');
    expect((prefixInput(wrapper).element as HTMLInputElement).value).toBe('');
    expect((ownerBox(wrapper).element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('is not sent twice while the first request is on its way', async () => {
    let answer: (value: CreatedProduct) => void = () => undefined;
    const createProduct = vi.fn<(input: NewProduct) => Promise<CreatedProduct>>(() => new Promise((resolve) => (answer = resolve)));
    const { wrapper } = make({ createProduct });
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await submit(wrapper);
    await submit(wrapper);
    expect(createProduct).toHaveBeenCalledTimes(1);
    answer({ ok: true, id: 'p9' });
    await flushPromises();
    wrapper.unmount();
  });
});

describe('the time zone of a new product (ADR-0058 §8)', () => {
  it('starts on the zone of the browser, chosen among the IANA zones, and says what it is for', async () => {
    const { wrapper } = make();
    await openForm(wrapper);
    expect((zoneSelect(wrapper).element as HTMLSelectElement).value).toBe(ZONE);
    expect(zoneSelect(wrapper).findAll('option').map((o) => o.attributes('value'))).toContain('America/Santiago');
    expect(dialog(wrapper).text()).toContain(es.platform.products.timeZoneHint);
    wrapper.unmount();
  });

  it('sends the zone the administrator chose', async () => {
    const { wrapper, createProduct } = make();
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await zoneSelect(wrapper).setValue('Europe/Madrid');
    await submit(wrapper);
    expect(createProduct).toHaveBeenCalledWith({ name: 'Facturación', prefix: 'FAC', timeZone: 'Europe/Madrid', ownerMembership: true });
    wrapper.unmount();
  });
});

describe('a time zone the API does not take (ADR-0058 §2)', () => {
  it('is said next to the time zone, keeping what was typed and chosen (422 INVALID_PRODUCT_DATA)', async () => {
    const { wrapper } = make({ createProduct: maker({ ok: false, code: 'INVALID_PRODUCT_DATA', field: 'timeZone' }) });
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await zoneSelect(wrapper).setValue('Europe/Madrid');
    await submit(wrapper);
    expect(field(wrapper, es.platform.products.timeZoneLabel).element.parentElement?.querySelector('[data-part="zone-error"]')?.textContent?.trim()).toBe(es.platform.products.timeZoneUnknown);
    expect(dialog(wrapper).find('[role="alert"]').exists()).toBe(false);
    expect((zoneSelect(wrapper).element as HTMLSelectElement).value).toBe('Europe/Madrid');
    expect((nameInput(wrapper).element as HTMLInputElement).value).toBe('Facturación');
    expect(wrapper.emitted('created')).toBeUndefined();
    wrapper.unmount();
  });
});

describe('product data the API refuses (422 INVALID_PRODUCT_DATA)', () => {
  it('is said next to the name when the API names the name', async () => {
    const { wrapper } = make({ createProduct: maker({ ok: false, code: 'INVALID_PRODUCT_DATA', field: 'name' }) });
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await submit(wrapper);
    expect(field(wrapper, es.platform.products.nameLabel).get('.field__error').text()).toBe(es.platform.products.nameInvalid);
    expect(dialog(wrapper).find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is said next to the prefix when the API names the prefix', async () => {
    const { wrapper } = make({ createProduct: maker({ ok: false, code: 'INVALID_PRODUCT_DATA', field: 'prefix' }) });
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await submit(wrapper);
    expect(field(wrapper, es.platform.products.prefixLabel).get('.field__error').text()).toBe(es.platform.products.prefixFormat);
    expect(dialog(wrapper).find('[role="alert"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is said for the whole form when the API names no field the form has', async () => {
    const { wrapper } = make({ createProduct: maker({ ok: false, code: 'INVALID_PRODUCT_DATA' }) });
    await openForm(wrapper);
    await fill(wrapper, 'Facturación', 'FAC');
    await submit(wrapper);
    expect(dialog(wrapper).get('[role="alert"]').text()).toBe(es.errors.INVALID_PRODUCT_DATA);
    expect(dialog(wrapper).find('[data-part="zone-error"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('a browser that does not say its time zone', () => {
  it('starts on no zone and asks for one before creating', async () => {
    const real = Intl.DateTimeFormat;
    const silent = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation((...args: ConstructorParameters<typeof Intl.DateTimeFormat>) => {
      const format = new real(...args);
      return Object.assign(Object.create(format) as Intl.DateTimeFormat, { resolvedOptions: () => ({ ...format.resolvedOptions(), timeZone: '' }) });
    });
    const { wrapper, createProduct } = make();
    await openForm(wrapper);
    expect((zoneSelect(wrapper).element as HTMLSelectElement).value).toBe('');
    await fill(wrapper, 'Facturación', 'FAC');
    await submit(wrapper);
    expect(dialog(wrapper).get('[data-part="zone-error"]').text()).toBe(es.platform.products.timeZoneEmpty);
    expect(createProduct).not.toHaveBeenCalled();
    silent.mockRestore();
    wrapper.unmount();
  });
});

describe('renaming a product (only its name: the prefix never changes, ADR-0018)', () => {
  const renameDialog = (wrapper: W, name: string) => wrapper.findAll('dialog').find((d) => d.text().includes(`Renombrar ${name}`))!;

  it('starts from the current name, says the prefix stays, and sends the new name trimmed', async () => {
    const { wrapper, submit } = make();
    const button = row(wrapper, 'iBuilder').get('[data-part="rename"]');
    expect(button.attributes('aria-label')).toBe('Renombrar el producto iBuilder');
    await button.trigger('click');
    const open = renameDialog(wrapper, 'iBuilder');
    expect((open.get('input').element as HTMLInputElement).value).toBe('iBuilder');
    expect(open.text()).toContain('IBU');
    await open.get('input').setValue('  iBuilder Cloud ');
    await open.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'product.rename', productId: 'p1', name: 'iBuilder Cloud' });
    expect((open.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('asks for nothing when the name did not change, and says what is wrong with a blank or long one', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Alfa').get('[data-part="rename"]').trigger('click');
    const open = renameDialog(wrapper, 'Alfa');
    await open.get('form').trigger('submit');
    await flushPromises();
    expect(submit).not.toHaveBeenCalled();
    await row(wrapper, 'Alfa').get('[data-part="rename"]').trigger('click');
    await open.get('input').setValue(' ');
    await open.get('form').trigger('submit');
    expect(open.text()).toContain(es.platform.products.nameEmpty);
    await open.get('input').setValue('x'.repeat(101));
    await open.get('form').trigger('submit');
    await flushPromises();
    expect(open.text()).toContain(es.platform.products.nameTooLong);
    expect(submit).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('says a refusal of the API in words, in the dialog', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'PRODUCT_NOT_FOUND' })) });
    await row(wrapper, 'iBuilder').get('[data-part="rename"]').trigger('click');
    const open = renameDialog(wrapper, 'iBuilder');
    await open.get('input').setValue('Otro');
    await open.get('form').trigger('submit');
    await flushPromises();
    expect(open.get('[data-part="error"]').text()).toBe(es.errors.PRODUCT_NOT_FOUND);
    wrapper.unmount();
  });
});

describe('deactivating and reactivating a product (ADR-0114 §4)', () => {
  const activationDialog = (wrapper: W) => wrapper.findAll('dialog').find((d) => d.find('[data-part="activation"]').exists())!;

  it('says what stops working and how many tickets it has before deactivating it', async () => {
    const loadUsages = vi.fn((productId: string) => Promise.resolve(usagesOf(productId, 12)));
    const { wrapper, submit } = make({ loadUsages });
    await row(wrapper, 'Alfa').get('[data-part="deactivate"]').trigger('click');
    await flushPromises();
    const found = activationDialog(wrapper);
    expect(loadUsages).toHaveBeenCalledWith('p2');
    expect(found.text()).toContain(es.platform.products.deactivateText);
    expect(found.get('[data-part="activation-tickets"]').text()).toBe('Tiene 12 tickets: se siguen leyendo, y los abiertos se pueden atender y cerrar.');
    await found.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'product.deactivate', productId: 'p2' });
    wrapper.unmount();
  });

  it('reactivates an inactive product after asking', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Zeta').get('[data-part="reactivate"]').trigger('click');
    await flushPromises();
    const found = activationDialog(wrapper);
    expect(found.text()).toContain(es.platform.products.reactivateText);
    await found.get('form').trigger('submit');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({ kind: 'product.reactivate', productId: 'p3' });
    wrapper.unmount();
  });

  it('opens the deletion of an inactive product, never of an active one', async () => {
    const { wrapper } = make();
    await row(wrapper, 'Alfa').get('[data-part="delete"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="product-delete"]').exists()).toBe(false);
    await row(wrapper, 'Zeta').get('[data-part="delete"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="product-delete"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
