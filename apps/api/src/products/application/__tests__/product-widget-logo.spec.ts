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
import { parseWidgetAppearance, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import type { PublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import {
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  WidgetLogoDimensionsTooLargeError,
  WidgetLogoNotFoundError,
} from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';
import { ConfigureProductWidgetAppearance, GetProductWidgetAppearance } from '../product-widget-appearance.js';
import type { OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from '../product-widget-appearance.js';
import { ChangeProductWidgetLogo, GetProductWidgetLogo } from '../product-widget-logo.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1);
const OTHER_PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 2);

const member = (productId: string, role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds: [],
});

class FakeOrganizationAppearance implements OrganizationWidgetAppearanceReader {
  options: WidgetAppearanceOptions = {};
  brand: BrandOptions = {};
  organizationPublicPages(): Promise<PublicPageOptions> {
    return Promise.resolve({});
  }

  organizationBrand(): Promise<BrandOptions> {
    return Promise.resolve(this.brand);
  }

  organizationOptions(): Promise<WidgetAppearanceOptions> {
    return Promise.resolve(this.options);
  }
}

class CountingRevision implements WidgetAppearanceRevision {
  bumps = 0;
  bump(): Promise<void> {
    this.bumps += 1;
    return Promise.resolve();
  }
}

describe('the logo of a product\'s widget (ADR-0107 §21, §22): ChangeProductWidgetLogo and GetProductWidgetLogo', () => {
  let products: InMemoryProductRepository;
  let organization: FakeOrganizationAppearance;
  let revision: CountingRevision;
  let store: InMemoryWidgetLogoStore;
  let normalizer: FakeWidgetLogoNormalizer;
  let logger: FakeAppLogger;
  let configure: ConfigureProductWidgetAppearance;
  let change: ChangeProductWidgetLogo;
  let getLogo: GetProductWidgetLogo;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const admin = (): ActorRef => member(productId, 'PRODUCT_ADMIN');
  const upload = (bytes: Uint8Array | null, theme: 'light' | 'dark' = 'light', actor = admin()) => change.execute({ actor, productId, theme, bytes });
  const stored = async (): Promise<WidgetAppearanceOptions> => (await products.findById(productId)).unwrap().widgetAppearance;

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    organization = new FakeOrganizationAppearance();
    revision = new CountingRevision();
    store = new InMemoryWidgetLogoStore();
    normalizer = new FakeWidgetLogoNormalizer();
    logger = new FakeAppLogger();
    configure = new ConfigureProductWidgetAppearance(products, organization, revision, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    change = new ChangeProductWidgetLogo({ products, policy: new ProductConfigurationPolicy(), configure, normalizer, store, logger });
    getLogo = new GetProductWidgetLogo(new GetProductWidgetAppearance(products, organization, new ProductReadPolicy()), store);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  describe('uploading', () => {
    it('stores the re-encoded logo, sets it as the product\'s own for that theme through the configure use case, and answers the view', async () => {
      const view = expectOk(await upload(PNG));
      const ref = view.options.logo?.light;
      expect(ref).toBeDefined();
      expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${ref}`]);
      expect((await stored()).logo).toEqual({ light: ref });
      expect(view.resolved.logo).toEqual({ light: ref, dark: ref }); // a missing dark logo is the light one
      expect(products.outbox.map((e) => [e.type, e.payload])).toEqual([['products.widget-appearance-configured', { productId }]]);
      expect(revision.bumps).toBe(1);
    });

    it('keeps the other theme and every other option', async () => {
      expectOk(await configure.execute({ actor: admin(), productId, options: { radius: 4 } }));
      const light = expectOk(await upload(PNG)).options.logo?.light;
      const view = expectOk(await upload(OTHER_PNG, 'dark'));
      expect(view.options).toEqual({ radius: 4, logo: { light, dark: view.options.logo?.dark } });
      expect(store.keys()).toHaveLength(2);
    });

    it('replaces a logo, deleting the replaced bytes once the save committed', async () => {
      const first = expectOk(await upload(PNG)).options.logo?.light;
      const second = expectOk(await upload(OTHER_PNG)).options.logo?.light;
      expect(second).not.toBe(first);
      expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${second}`]);
    });

    it('still answers the new logo when the replaced bytes cannot be deleted, and logs a constant line', async () => {
      expectOk(await upload(PNG));
      store.failDeletes = true;
      const second = expectOk(await upload(OTHER_PNG)).options.logo?.light;
      expect((await stored()).logo?.light).toBe(second);
      expect(logger.warnings.map((line) => line.event)).toEqual(['widget_logo_delete_failed']);
    });

    it('refuses an upload the normalizer refuses, storing and saving nothing', async () => {
      normalizer.refusal = new WidgetLogoDimensionsTooLargeError();
      expectErr(await upload(PNG), WidgetLogoDimensionsTooLargeError);
      expect([store.keys(), products.outbox, revision.bumps]).toEqual([[], [], 0]);
    });

    it('saves the logo even when a resolved pair is below its contrast, answering the warnings (ADR-0119)', async () => {
      organization.options = expectOk(parseWidgetAppearance({ colors: { light: { ink: '#ffff00' } } }));
      const view = expectOk(await upload(PNG));
      expect(view.options.logo?.light).toBeDefined();
      expect(view.contrastWarnings.map((v) => [v.theme, v.pair])).toContainEqual(['light', 'ink/surface']);
      expect(store.keys()).toHaveLength(1);
    });

    it.each([
      ['an AGENT of the product', (id: string) => member(id, 'AGENT')],
      ['a PRODUCT_ADMIN of another product', () => member(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
    ])('refuses %s before decoding anything', async (_, actorFor) => {
      expectErr(await upload(PNG, 'light', actorFor(productId)), ProductAdministrationNotAllowedError);
      expect([normalizer.calls, store.keys()]).toEqual([0, []]);
    });

    it('answers not found for a product that does not exist, before decoding anything', async () => {
      expectErr(await change.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, theme: 'light', bytes: PNG }), ProductNotFoundError);
      expect(normalizer.calls).toBe(0);
    });
  });

  describe('removing', () => {
    it('clears the product\'s own logo of that theme, which inherits the organization\'s again, and deletes the bytes', async () => {
      organization.options = { logo: { light: WidgetLogoRef('org-logo') } };
      expectOk(await upload(PNG));
      const view = expectOk(await upload(null));
      expect(view.options).toEqual({});
      expect(view.resolved.logo).toEqual({ light: 'org-logo', dark: 'org-logo' });
      expect(store.keys()).toEqual([]);
    });

    it('is a no-op without a logo of that theme: nothing recorded', async () => {
      expectOk(await upload(null, 'dark'));
      expect([products.outbox, revision.bumps]).toEqual([[], 0]);
    });
  });

  describe('the options PUT', () => {
    it('ignores a logo in its body and keeps the stored ones', async () => {
      const ref = expectOk(await upload(PNG)).options.logo?.light;
      const view = expectOk(await configure.execute({ actor: admin(), productId, options: { radius: 8, logo: { light: 'someone-elses', dark: 'x' } } }));
      expect(view.options).toEqual({ radius: 8, logo: { light: ref } });
      expectOk(await configure.execute({ actor: admin(), productId, options: { radius: 8 } }));
      expect((await stored()).logo).toEqual({ light: ref });
    });
  });

  describe('reading it for the preview', () => {
    it('streams the logo the widget shows in that theme: the product\'s own, or the dark falling back to the light', async () => {
      expectOk(await upload(PNG));
      const logo = expectOk(await getLogo.execute({ actor: member(productId, 'AGENT'), productId, theme: 'dark' }));
      expect([Buffer.from(logo.bytes), logo.contentType]).toEqual([Buffer.from(PNG), 'image/webp']);
    });

    it('answers WIDGET_LOGO_NOT_FOUND without a logo, and refuses an agent without a role', async () => {
      expectErr(await getLogo.execute({ actor: admin(), productId, theme: 'light' }), WidgetLogoNotFoundError);
      expectErr(await getLogo.execute({ actor: member(OTHER_PRODUCT, 'AGENT'), productId, theme: 'light' }), ProductAdministrationNotAllowedError);
    });
  });
});
