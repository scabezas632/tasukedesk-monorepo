import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeWidgetLogoNormalizer } from '../../../../test/in-memory/fake-widget-logo-normalizer.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Some } from '../../../shared/kernel/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_WIDGET_APPEARANCE, parseBrand } from '../../../shared/kernel/widget-appearance.js';
import type { BrandOptions, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { InvalidWidgetAppearanceError, ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';
import { ChangeProductBrandLogo, ConfigureProductBrand, GetProductBrand, GetProductBrandLogo } from '../product-brand.js';
import type { OrganizationWidgetAppearanceReader } from '../product-widget-appearance.js';

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1);
const OTHER_PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 2);

/** ADR-0163 §1, §4. */
describe('the brand of a product: GetProductBrand, ConfigureProductBrand and its logo', () => {
  let products: InMemoryProductRepository;
  let store: InMemoryWidgetLogoStore;
  let organizationBrand: BrandOptions;
  let bumps: number;
  let configure: ConfigureProductBrand;
  let get: GetProductBrand;
  let change: ChangeProductBrandLogo;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const as = (role: ProductRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
  const save = (options: unknown, actor = as('PRODUCT_ADMIN')) => configure.execute({ actor, productId, options });
  const upload = (bytes: Uint8Array | null) => change.execute({ actor: as('PRODUCT_ADMIN'), productId, theme: 'light', bytes });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    store = new InMemoryWidgetLogoStore();
    organizationBrand = {};
    bumps = 0;
    const organization: OrganizationWidgetAppearanceReader = { organizationOptions: () => Promise.resolve({ radius: 24 }), organizationBrand: () => Promise.resolve(organizationBrand), organizationPublicPages: () => Promise.resolve({}) };
    const policy = new ProductConfigurationPolicy();
    configure = new ConfigureProductBrand(products, organization, { bump: () => Promise.resolve(void (bumps += 1)) }, policy, new InMemoryUnitOfWork(), contexts);
    get = new GetProductBrand(products, organization, new ProductReadPolicy());
    change = new ChangeProductBrandLogo({ products, policy, configure, normalizer: new FakeWidgetLogoNormalizer(), store, logger: new FakeAppLogger() });
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('warns of a highlight that is not told from the header, its own or the one it inherits (ADR-0182 §1)', async () => {
    organizationBrand = expectOk(parseBrand({ colors: { light: { highlight: '#ffc53d' } } }));
    const saved = expectOk(await save({ colors: { light: { headerBackground: '#ffd97a', headerInk: '#111827' } } }));
    expect(saved.resolved.colors.light).toMatchObject({ highlight: '#ffc53d', highlightInk: '#111827' });
    expect(saved.contrastWarnings.map(({ pair, field }) => [pair, field])).toEqual([['highlight/headerBackground', 'colors.light.highlight']]);
  });

  it('inherits the brand of the organization, never what its widget sets for itself', async () => {
    organizationBrand = expectOk(parseBrand({ colors: { light: { accent: '#0f766e' } } }));
    const view = expectOk(await get.execute({ actor: as('AGENT'), productId }));
    expect(view).toMatchObject({ options: {}, organization: organizationBrand, contrastWarnings: [] });
    expect(view.resolved.colors.light.accent).toBe('#0f766e');
    expect(view.resolved.radius).toBe(DEFAULT_WIDGET_APPEARANCE.radius);
  });

  it('is replaced by the product administrator, and records which options changed', async () => {
    expect(expectOk(await save({ colors: { light: { accent: '#0F766E' } }, radius: 4 })).options).toEqual({ colors: { light: { accent: '#0f766e' } }, radius: 4 });
    expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.brand-configured', { productId, options: ['colors', 'radius'] }]]);
    expect(bumps).toBe(1);
    expectOk(await save({ radius: 4, colors: { light: { accent: '#0f766e' } } }));
    expect([products.outbox.length, bumps]).toEqual([1, 1]); // the same options record nothing
  });

  it('warns about a low contrast and saves anyway (ADR-0119)', async () => {
    const view = expectOk(await save({ colors: { light: { ink: '#eeeeee' } } }));
    expect(view.contrastWarnings.map((warning) => warning.field)).toContain('colors.light.ink');
    expect(expectOk(await get.execute({ actor: as('AGENT'), productId })).options).toEqual(view.options);
  });

  it('refuses a member, and an option that belongs to a surface', async () => {
    expectErr(await save({ radius: 4 }, as('AGENT')), ProductAdministrationNotAllowedError);
    expectErr(await save({ theme: 'dark' }), InvalidWidgetAppearanceError);
    expect([products.outbox.length, bumps]).toEqual([0, 0]);
  });

  it('keeps its logo when the options are saved, streams it, and deletes the one it replaces', async () => {
    const first = expectOk(await upload(PNG)).options.logo?.light;
    expect(expectOk(await save({ radius: 2, logo: { light: 'forged' } })).options).toEqual({ radius: 2, logo: { light: first } });
    const second = expectOk(await upload(OTHER_PNG)).options.logo?.light;
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${second}`]);
    expect(Buffer.from(expectOk(await new GetProductBrandLogo(get, store).execute({ actor: as('AGENT'), productId, theme: 'dark' })).bytes)).toEqual(Buffer.from(OTHER_PNG));
  });

  it('keeps the file of a logo the appearance of before the brand still names (ADR-0163, migration)', async () => {
    const shared = expectOk(await upload(PNG)).options.logo?.light as WidgetLogoRef;
    const migrated = Product.fromSnapshot({ ...(await products.findById(productId)).unwrap().toSnapshot(), retainedLogos: [shared] });
    products.findById = () => Promise.resolve(Some(migrated));
    expectOk(await upload(null));
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${shared}`]);
  });
});
