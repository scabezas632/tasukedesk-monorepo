import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { DEFAULT_WIDGET_APPEARANCE, parseWidgetAppearance, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import { DEFAULT_PUBLIC_PAGES } from '../../../shared/kernel/public-page-options.js';
import type { PublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import { ProductNotFoundError, WidgetLogoNotFoundError } from '../../domain/product.errors.js';
import type { OrganizationWidgetAppearanceReader } from '../product-widget-appearance.js';
import { GetPublicWidgetAppearance, GetPublicWidgetLogo } from '../public-widget-appearance.js';
import type { PublicWidgetAppearanceDirectory, PublicWidgetGroup, PublicWidgetProduct } from '../public-widget-appearance.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';

const KEY = '019a0000-0000-7000-8000-0000000000a1';
const GROUP_KEY = '019a0000-0000-7000-8000-0000000000b1';
const options = (input: unknown): WidgetAppearanceOptions => expectOk(parseWidgetAppearance(input));

/** The products the widget can name: an active product's own options by its key; anything else (unknown, inactive, suspended organization) is None. */
class FakeDirectory implements PublicWidgetAppearanceDirectory {
  readonly asked: string[] = [];
  products = new Map<string, WidgetAppearanceOptions>();
  brands = new Map<string, BrandOptions>();
  pages = new Map<string, PublicPageOptions>();
  names = new Map<string, string>();
  tenantId = TEST_TENANT_ID;
  productOf(productKey: string): Promise<Option<PublicWidgetProduct>> {
    this.asked.push(productKey);
    const found = this.products.get(productKey);
    return Promise.resolve(found === undefined ? None : Some({ tenantId: this.tenantId, productId: productKey, name: this.names.get(productKey) ?? 'Billing', options: found, brand: this.brands.get(productKey) ?? {}, publicPages: this.pages.get(productKey) ?? {} }));
  }
  /** The groups (ADR-0116 §5): a group's own options by its key, named by the group. */
  groups = new Map<string, WidgetAppearanceOptions>();
  groupOf(groupKey: string): Promise<Option<PublicWidgetGroup>> {
    this.asked.push(groupKey);
    const found = this.groups.get(groupKey);
    return Promise.resolve(found === undefined ? None : Some({ tenantId: this.tenantId, groupId: groupKey, name: 'Portal', options: found }));
  }
  /** The organization itself, whose id the logo of its own public pages carries (ADR-0173 §8). */
  organizations = new Set<string>();
  organizationOf(key: string): Promise<Option<TenantId>> {
    this.asked.push(key);
    return Promise.resolve(this.organizations.has(key) ? Some(this.tenantId) : None);
  }
}

class FakeOrganization implements OrganizationWidgetAppearanceReader {
  reads = 0;
  options: WidgetAppearanceOptions = {};
  brand: BrandOptions = {};
  publicPages: PublicPageOptions = {};
  organizationPublicPages(): Promise<PublicPageOptions> {
    return Promise.resolve(this.publicPages);
  }

  organizationBrand(): Promise<BrandOptions> {
    return Promise.resolve(this.brand);
  }

  organizationOptions(): Promise<WidgetAppearanceOptions> {
    this.reads += 1;
    return Promise.resolve(this.options);
  }
}

describe('GetPublicWidgetAppearance (ADR-0107 §18, §22): the resolved appearance the widget reads by its product-key', () => {
  let directory: FakeDirectory;
  let organization: FakeOrganization;
  let get: GetPublicWidgetAppearance;

  beforeEach(() => {
    directory = new FakeDirectory();
    organization = new FakeOrganization();
    get = new GetPublicWidgetAppearance(directory, organization);
  });

  it('answers the Tasuke defaults for a product and an organization that set nothing', async () => {
    directory.products.set(KEY, {});
    expect(expectOk(await get.execute({ productKey: KEY }))).toEqual({ ownerId: KEY, name: 'Billing', resolved: DEFAULT_WIDGET_APPEARANCE, publicPages: DEFAULT_PUBLIC_PAGES });
  });

  it('names the product by its current name, for the logo\'s alt text and the header without a logo (ADR-0107 §21)', async () => {
    directory.products.set(KEY, {});
    directory.names.set(KEY, 'Cobranza');
    expect(expectOk(await get.execute({ productKey: KEY })).name).toBe('Cobranza');
  });

  it('resolves the product over the organization over the defaults, option by option', async () => {
    directory.products.set(KEY, options({ radius: 4, colors: { light: { accent: '#0f766e' } } }));
    organization.options = options({ radius: 16, variant: 'chat', colors: { light: { ink: '#222222' } } });
    const { resolved } = expectOk(await get.execute({ productKey: KEY }));
    expect([resolved.radius, resolved.variant, resolved.font]).toEqual([4, 'chat', 'brand']);
    expect([resolved.colors.light.accent, resolved.colors.light.ink]).toEqual(['#0f766e', '#222222']);
  });

  it.each([
    ['a key that names no product (or an inactive one, or one of a suspended organization)', 'other-key'],
    ['a blank key', '  '],
  ])('answers not found for %s, without reading any organization and without repeating the key', async (_, productKey) => {
    const refused = expectErr(await get.execute({ productKey }), ProductNotFoundError);
    expect(refused.message).not.toContain(productKey.trim() === '' ? 'undefined' : productKey);
    expect(organization.reads).toBe(0);
  });

  it('answers not found for a request without a product-key, asking nobody', async () => {
    const refused = expectErr(await get.execute({ productKey: undefined }), ProductNotFoundError);
    expect(refused.message).toBe('The product does not exist');
    expect(directory.asked).toEqual([]);
  });

  it('resolves a group over the organization over the defaults for a group-key, named by the group (ADR-0116 §5)', async () => {
    directory.groups.set(GROUP_KEY, options({ radius: 4 }));
    organization.options = options({ radius: 16, variant: 'chat' });
    const { ownerId, name, resolved } = expectOk(await get.execute({ productKey: undefined, groupKey: GROUP_KEY }));
    expect([ownerId, name, resolved.radius, resolved.variant]).toEqual([GROUP_KEY, 'Portal', 4, 'chat']);
    expect(directory.asked).toEqual([GROUP_KEY]);
  });

  it('gives the public pages of a group the colours, the corners and the theme of its widget, over the organization\'s (ADR-0176 §3)', async () => {
    directory.groups.set(GROUP_KEY, options({ radius: 4, theme: 'dark', colors: { light: { accent: '#0f766e' } }, variant: 'chat' }));
    organization.publicPages = { header: 'name', radius: 20 };
    const { publicPages } = expectOk(await get.execute({ productKey: undefined, groupKey: GROUP_KEY }));
    expect(publicPages).toMatchObject({ radius: 4, theme: 'dark', header: 'name', colors: { light: { accent: '#0f766e' } } });
  });

  it('answers the same not found for a group-key that names no group, and for a request with both keys without asking anybody', async () => {
    directory.products.set(KEY, {});
    directory.groups.set(GROUP_KEY, {});
    const unknown = expectErr(await get.execute({ productKey: undefined, groupKey: 'other-key' }), ProductNotFoundError);
    directory.asked.length = 0;
    const both = expectErr(await get.execute({ productKey: KEY, groupKey: GROUP_KEY }), ProductNotFoundError);
    expect(directory.asked).toEqual([]);
    expect(new Set([unknown.message, both.message, 'The product does not exist']).size).toBe(1);
  });

  it('answers the same not found whatever the key, so the answer tells no product or organization apart', async () => {
    const messages = [(await get.execute({ productKey: undefined })).unwrapErr().message, (await get.execute({ productKey: KEY })).unwrapErr().message, (await get.execute({ productKey: 'x' })).unwrapErr().message];
    expect(new Set(messages).size).toBe(1);
  });
});

describe('GetPublicWidgetLogo (ADR-0107 §21): a logo by its public address, only while the product\'s widget shows it', () => {
  let directory: FakeDirectory;
  let organization: FakeOrganization;
  let store: InMemoryWidgetLogoStore;
  let get: GetPublicWidgetLogo;
  const logoOf = (seed: number) => ({ bytes: Uint8Array.of(0x52, 0x49, 0x46, 0x46, seed), contentType: 'image/webp' }) as const;

  beforeEach(() => {
    directory = new FakeDirectory();
    organization = new FakeOrganization();
    store = new InMemoryWidgetLogoStore();
    get = new GetPublicWidgetLogo(directory, organization, store);
  });

  it('serves the product\'s own logo of either theme', async () => {
    const [light, dark] = [await store.put(TEST_TENANT_ID, logoOf(1)), await store.put(TEST_TENANT_ID, logoOf(2))];
    directory.products.set(KEY, { logo: { light, dark } });
    expect(Buffer.from(expectOk(await get.execute({ productId: KEY, ref: light })).bytes)).toEqual(Buffer.from(logoOf(1).bytes));
    expect(Buffer.from(expectOk(await get.execute({ productId: KEY, ref: dark })).bytes)).toEqual(Buffer.from(logoOf(2).bytes));
  });

  it('serves the logo of the brand that the public pages show, also when the widget replaced it (ADR-0163 §2)', async () => {
    const [ofBrand, ofWidget] = [await store.put(TEST_TENANT_ID, logoOf(5)), await store.put(TEST_TENANT_ID, logoOf(6))];
    directory.products.set(KEY, { logo: { light: ofWidget } });
    directory.brands.set(KEY, { logo: { light: ofBrand } });
    expectOk(await get.execute({ productId: KEY, ref: ofBrand }));
    expectOk(await get.execute({ productId: KEY, ref: ofWidget }));
  });

  it('serves the logo the public pages replaced the brand\'s with, and the brand\'s no more once nothing shows it (ADR-0163 §5)', async () => {
    const [ofBrand, ofPages, ofWidget] = [await store.put(TEST_TENANT_ID, logoOf(5)), await store.put(TEST_TENANT_ID, logoOf(6)), await store.put(TEST_TENANT_ID, logoOf(7))];
    directory.products.set(KEY, { logo: { light: ofWidget } });
    directory.brands.set(KEY, { logo: { light: ofBrand } });
    directory.pages.set(KEY, { logo: { light: ofPages } });
    expectOk(await get.execute({ productId: KEY, ref: ofPages }));
    expectErr(await get.execute({ productId: KEY, ref: ofBrand }), WidgetLogoNotFoundError);
  });

  it('serves the organization logo a product inherits, in the organization of the product', async () => {
    const ref = await store.put(TEST_TENANT_ID, logoOf(3));
    directory.products.set(KEY, {});
    organization.options = { logo: { light: ref } };
    expectOk(await get.execute({ productId: KEY, ref }));
  });

  it('serves the organization logo a group inherits, by the group id its URL carries (ADR-0116 §5)', async () => {
    const ref = await store.put(TEST_TENANT_ID, logoOf(4));
    directory.groups.set(GROUP_KEY, {});
    organization.options = { logo: { light: ref } };
    expectOk(await get.execute({ productId: GROUP_KEY, ref }));
  });

  it('serves the logo of the public pages of the organization by its own id, and never the one of a product (ADR-0173 §8)', async () => {
    const [ofBrand, ofPages, ofProduct] = [await store.put(TEST_TENANT_ID, logoOf(5)), await store.put(TEST_TENANT_ID, logoOf(6)), await store.put(TEST_TENANT_ID, logoOf(7))];
    directory.organizations.add(TEST_TENANT_ID);
    directory.products.set(KEY, { logo: { light: ofProduct } });
    organization.brand = { logo: { dark: ofBrand } };
    organization.publicPages = { logo: { light: ofPages } };
    for (const ref of [ofBrand, ofPages]) expectOk(await get.execute({ productId: TEST_TENANT_ID, ref }));
    expectErr(await get.execute({ productId: TEST_TENANT_ID, ref: ofProduct }), WidgetLogoNotFoundError);
    expectErr(await get.execute({ productId: OTHER_TENANT_ID, ref: ofPages }), WidgetLogoNotFoundError);
  });

  it('answers the same not found for a logo the product no longer shows, an organization logo it overrides, another organization\'s bytes and an unknown product', async () => {
    const replaced = await store.put(TEST_TENANT_ID, logoOf(1));
    const own = await store.put(TEST_TENANT_ID, logoOf(2));
    const overridden = await store.put(TEST_TENANT_ID, logoOf(3));
    directory.products.set(KEY, { logo: { light: own, dark: own } });
    organization.options = { logo: { light: overridden } };
    for (const ref of [replaced, overridden, WidgetLogoRef('anything')]) expectErr(await get.execute({ productId: KEY, ref }), WidgetLogoNotFoundError);
    expectErr(await get.execute({ productId: 'unknown', ref: own }), WidgetLogoNotFoundError);
    directory.tenantId = OTHER_TENANT_ID; // the same reference read in another organization's store
    expectErr(await get.execute({ productId: KEY, ref: own }), WidgetLogoNotFoundError);
  });
});
