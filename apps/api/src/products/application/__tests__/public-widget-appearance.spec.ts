import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { DEFAULT_WIDGET_APPEARANCE, parseWidgetAppearance, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import { ProductNotFoundError, WidgetLogoNotFoundError } from '../../domain/product.errors.js';
import type { OrganizationWidgetAppearanceReader } from '../product-widget-appearance.js';
import { GetPublicWidgetAppearance, GetPublicWidgetLogo } from '../public-widget-appearance.js';
import type { PublicWidgetAppearanceDirectory, PublicWidgetProduct } from '../public-widget-appearance.js';

const KEY = '019a0000-0000-7000-8000-0000000000a1';
const options = (input: unknown): WidgetAppearanceOptions => expectOk(parseWidgetAppearance(input));

/** The products the widget can name: an active product's own options by its key; anything else (unknown, inactive, suspended organization) is None. */
class FakeDirectory implements PublicWidgetAppearanceDirectory {
  readonly asked: string[] = [];
  products = new Map<string, WidgetAppearanceOptions>();
  names = new Map<string, string>();
  tenantId = TEST_TENANT_ID;
  productOf(productKey: string): Promise<Option<PublicWidgetProduct>> {
    this.asked.push(productKey);
    const found = this.products.get(productKey);
    return Promise.resolve(found === undefined ? None : Some({ tenantId: this.tenantId, productId: productKey, name: this.names.get(productKey) ?? 'Billing', options: found }));
  }
}

class FakeOrganization implements OrganizationWidgetAppearanceReader {
  reads = 0;
  options: WidgetAppearanceOptions = {};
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
    expect(expectOk(await get.execute({ productKey: KEY }))).toEqual({ productId: KEY, productName: 'Billing', resolved: DEFAULT_WIDGET_APPEARANCE });
  });

  it('names the product by its current name, for the logo\'s alt text and the header without a logo (ADR-0107 §21)', async () => {
    directory.products.set(KEY, {});
    directory.names.set(KEY, 'Cobranza');
    expect(expectOk(await get.execute({ productKey: KEY })).productName).toBe('Cobranza');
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
    expect(refused.message).toBe('Product for this product-key does not exist');
    expect(directory.asked).toEqual([]);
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

  it('serves the organization logo a product inherits, in the organization of the product', async () => {
    const ref = await store.put(TEST_TENANT_ID, logoOf(3));
    directory.products.set(KEY, {});
    organization.options = { logo: { light: ref } };
    expectOk(await get.execute({ productId: KEY, ref }));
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
