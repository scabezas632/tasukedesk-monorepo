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
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { parsePublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import type { PublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import type { BrandOptions } from '../../../shared/kernel/widget-appearance.js';
import { InvalidWidgetAppearanceError, ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ConfigureProductBrand } from '../product-brand.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ChangeProductPublicPagesLogo, ConfigureProductPublicPages, GetProductPublicPages, GetProductPublicPagesLogo } from '../product-public-pages.js';
import { ProductReadPolicy } from '../product-read.policy.js';
import type { OrganizationWidgetAppearanceReader } from '../product-widget-appearance.js';

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1);

/** ADR-0163 §4, §5. */
describe('the public pages of a product: GetProductPublicPages, ConfigureProductPublicPages and their logo', () => {
  let products: InMemoryProductRepository;
  let store: InMemoryWidgetLogoStore;
  let organizationPages: PublicPageOptions;
  let organizationBrand: BrandOptions;
  let bumps: number;
  let configure: ConfigureProductPublicPages;
  let configureBrand: ConfigureProductBrand;
  let get: GetProductPublicPages;
  let change: ChangeProductPublicPagesLogo;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const as = (role: ProductRole): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });
  const save = (options: unknown, actor = as('PRODUCT_ADMIN')) => configure.execute({ actor, productId, options });
  const upload = (bytes: Uint8Array | null) => change.execute({ actor: as('PRODUCT_ADMIN'), productId, theme: 'light', bytes });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    store = new InMemoryWidgetLogoStore();
    organizationPages = {};
    organizationBrand = {};
    bumps = 0;
    const organization: OrganizationWidgetAppearanceReader = {
      organizationOptions: () => Promise.resolve({ radius: 24, theme: 'dark' }),
      organizationBrand: () => Promise.resolve(organizationBrand),
      organizationPublicPages: () => Promise.resolve(organizationPages),
    };
    const policy = new ProductConfigurationPolicy();
    const revision = { bump: () => Promise.resolve(void (bumps += 1)) };
    configure = new ConfigureProductPublicPages(products, organization, revision, policy, new InMemoryUnitOfWork(), contexts);
    configureBrand = new ConfigureProductBrand(products, organization, revision, policy, new InMemoryUnitOfWork(), contexts);
    get = new GetProductPublicPages(products, organization, new ProductReadPolicy());
    change = new ChangeProductPublicPagesLogo({ products, policy, configure, normalizer: new FakeWidgetLogoNormalizer(), store, logger: new FakeAppLogger() });
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  it('shows every level it inherits from, never what the widget sets for itself', async () => {
    organizationPages = expectOk(parsePublicPageOptions({ header: 'logo', texts: { es: { footer: 'De la organización' } } }));
    organizationBrand = { radius: 4 };
    const view = expectOk(await get.execute({ actor: as('AGENT'), productId }));
    expect(view).toMatchObject({ options: {}, organization: organizationPages, brand: {}, organizationBrand, contrastWarnings: [] });
    expect(view.resolved).toMatchObject({ header: 'logo', radius: 4, theme: 'light', texts: { es: { footer: 'De la organización' } } });
  });

  it('are replaced by the product administrator, and record which options changed, never a text', async () => {
    const options = { header: 'name', texts: { es: { surveyQuestion: '¿Qué tal?' } } };
    expect(expectOk(await save(options))).toMatchObject({ options, resolved: { header: 'name' } });
    expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.public-pages-configured', { productId, options: ['header', 'texts'] }]]);
    expectOk(await save({ texts: { es: { surveyQuestion: '  ¿Qué   tal? ' } }, header: 'name' }));
    expect([products.outbox.length, bumps]).toEqual([1, 1]); // the same options record nothing
  });

  it('warns about a low contrast and saves anyway (ADR-0119)', async () => {
    expect(expectOk(await save({ colors: { light: { ink: '#eeeeee' } } })).contrastWarnings.map((warning) => warning.field)).toContain('colors.light.ink');
  });

  it('refuses a member, and an option they do not have', async () => {
    expectErr(await save({ header: 'name' }, as('AGENT')), ProductAdministrationNotAllowedError);
    expectErr(await save({ variant: 'chat' }), InvalidWidgetAppearanceError);
    expect([products.outbox.length, bumps]).toEqual([0, 0]);
  });

  it('replace the logo of the brand for themselves only, and go back to it without deleting its file', async () => {
    const brandLogo = await store.put(TEST_TENANT_ID, { bytes: Uint8Array.of(9), contentType: 'image/webp' });
    expectOk(await configureBrand.apply({ actor: as('PRODUCT_ADMIN'), productId }, () => ({ logo: { light: brandLogo } })));
    const own = expectOk(await upload(PNG)).options.logo?.light;
    expect(expectOk(await save({ header: 'logo', logo: { light: 'forged' } })).options).toEqual({ header: 'logo', logo: { light: own } });
    const streamed = await new GetProductPublicPagesLogo(get, store).execute({ actor: as('AGENT'), productId, theme: 'light' });
    expect(Buffer.from(expectOk(streamed).bytes)).toEqual(Buffer.from(PNG));
    expect(expectOk(await upload(null)).resolved.logo.light).toBe(brandLogo);
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${brandLogo}`]);
  });
});
