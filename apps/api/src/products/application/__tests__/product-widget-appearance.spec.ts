import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { closestPassingColor, parseHexColor } from '../../../shared/kernel/color-contrast.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_WIDGET_APPEARANCE, parseWidgetAppearance } from '../../../shared/kernel/widget-appearance.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import type { PublicPageOptions } from '../../../shared/kernel/public-page-options.js';
import { InvalidWidgetAppearanceError, ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { ProductReadPolicy } from '../product-read.policy.js';
import { ConfigureProductWidgetAppearance, GetProductWidgetAppearance } from '../product-widget-appearance.js';
import type { OrganizationWidgetAppearanceReader, WidgetAppearanceRevision } from '../product-widget-appearance.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';

/** A lighter ink with an edge that keeps its 3:1; alone it misses 4.5:1 only on the customer tint (ADR-0119 §5). */
const ORGANIZATION: WidgetAppearanceOptions = expectOk(parseWidgetAppearance({ colors: { light: { ink: '#666666', edge: '#767676' } }, variant: 'chat' }));
/** Valid over the Tasuke defaults, but the organization's lighter ink on it misses 4.5:1. */
const GREY_SURFACE = { colors: { light: { surface: '#dddddd' } } };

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

/** Counts the bumps of the organization's appearance revision (the per-tenant document both levels' saves write, so two concurrent saves conflict). */
class CountingRevision implements WidgetAppearanceRevision {
  bumps = 0;
  bump(): Promise<void> {
    this.bumps += 1;
    return Promise.resolve();
  }
}

describe('the widget appearance of a product (ADR-0107 §17, §20, §22, ADR-0119): GetProductWidgetAppearance and ConfigureProductWidgetAppearance', () => {
  let products: InMemoryProductRepository;
  let organization: FakeOrganizationAppearance;
  let revision: CountingRevision;
  let get: GetProductWidgetAppearance;
  let configure: ConfigureProductWidgetAppearance;
  let productId: string;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    organization = new FakeOrganizationAppearance();
    revision = new CountingRevision();
    get = new GetProductWidgetAppearance(products, organization, new ProductReadPolicy());
    configure = new ConfigureProductWidgetAppearance(products, organization, revision, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    products.outbox.length = 0;
  });

  describe('reading it', () => {
    it('shows a never-configured product inheriting everything: no own option, the Tasuke defaults resolved', async () => {
      const view = expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId }));
      expect(view).toEqual({ options: {}, organization: {}, brand: {}, organizationBrand: {}, resolved: DEFAULT_WIDGET_APPEARANCE, contrastWarnings: [] });
    });

    it('answers the contrast warnings of the resolved pairs on read, so the panel shows them on load', async () => {
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: { colors: { light: { ink: '#ffff00' } } } }));
      const view = expectOk(await get.execute({ actor: member(productId, 'AGENT'), productId }));
      expect(view.contrastWarnings).toContainEqual(expect.objectContaining({ theme: 'light', pair: 'ink/surface', field: 'colors.light.ink' }));
    });

    it('shows the organization options next to the product options, and resolves product over organization option by option', async () => {
      organization.options = ORGANIZATION;
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: { variant: 'case', radius: 4 } }));
      const view = expectOk(await get.execute({ actor: member(productId, 'SUPERVISOR'), productId: productId.toUpperCase() }));
      expect(view.options).toEqual({ variant: 'case', radius: 4 });
      expect(view.organization).toEqual(ORGANIZATION);
      expect(view.resolved).toMatchObject({ variant: 'case', radius: 4, font: 'brand' });
      expect(view.resolved.colors.light).toMatchObject({ ink: '#666666', edge: '#767676', surface: '#ffffff' });
    });

    it('is read by the tenant admin, and refused to an agent without a role in the product', async () => {
      expectOk(await get.execute({ actor: member(OTHER_PRODUCT, null, true), productId }));
      expectErr(await get.execute({ actor: member(OTHER_PRODUCT, 'PRODUCT_ADMIN'), productId }), ProductAdministrationNotAllowedError);
      expectErr(await get.execute({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }, productId }), ProductAdministrationNotAllowedError);
    });

    it('answers not found for a product that does not exist', async () => {
      expectErr(await get.execute({ actor: member(GHOST, 'AGENT'), productId: GHOST }), ProductNotFoundError);
    });
  });

  describe('saving it', () => {
    it('lets the PRODUCT_ADMIN save the options, recording the change, and answers the new view', async () => {
      const view = expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId: productId.toUpperCase(), options: GREY_SURFACE, correlationId: 'corr-1' }));
      expect(view.options).toEqual(GREY_SURFACE);
      expect(view.resolved.colors.light.surface).toBe('#dddddd');
      expect((await products.findById(productId)).unwrap().widgetAppearance).toEqual(GREY_SURFACE);
      expect(products.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['products.widget-appearance-configured', { productId }, 'corr-1']]);
    });

    it.each([
      ['an AGENT of the product', (id: string) => member(id, 'AGENT')],
      ['a PRODUCT_ADMIN of another product', () => member(OTHER_PRODUCT, 'PRODUCT_ADMIN')],
      ['the tenant admin without a role in it', () => member(OTHER_PRODUCT, null, true)],
    ])('refuses %s, writing nothing', async (_, actorFor) => {
      expectErr(await configure.execute({ actor: actorFor(productId), productId, options: GREY_SURFACE }), ProductAdministrationNotAllowedError);
      expect(products.outbox).toEqual([]);
    });

    it('rejects an invalid body naming the field, writing nothing', async () => {
      const refused = expectErr(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: { colors: { light: { accent: 'red' } } } }), InvalidWidgetAppearanceError);
      expect({ field: refused.field, reason: refused.reason }).toEqual({ field: 'colors.light.accent', reason: 'INVALID_COLOR' });
      expect(products.outbox).toEqual([]);
    });

    it('saves options whose resolved pairs miss their contrast and answers them as warnings (ADR-0119: a recommendation)', async () => {
      const view = expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: { colors: { light: { ink: '#ffff00' } } } }));
      const yellow = parseHexColor('#ffff00').unwrap();
      const white = parseHexColor('#ffffff').unwrap();
      expect(view.contrastWarnings).toContainEqual(
        expect.objectContaining({ theme: 'light', pair: 'ink/surface', required: 4.5, field: 'colors.light.ink', suggestion: closestPassingColor(yellow, white, 4.5) }),
      );
      expect((await products.findById(productId)).unwrap().widgetAppearance).toEqual({ colors: { light: { ink: '#ffff00' } } });
      expect(products.outbox.map((e) => e.type)).toEqual(['products.widget-appearance-configured']);
      expect(revision.bumps).toBe(1);
    });

    it('checks the contrast on the pairs resolved with the organization options', async () => {
      organization.options = ORGANIZATION;
      const view = expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: GREY_SURFACE }));
      expect(view.contrastWarnings.map((v) => [v.theme, v.pair])).toContainEqual(['light', 'ink/surface']);
      // Rounded down to two decimals: never a ratio on the wire that reads as passing (the kernel spec pins the floor itself).
      for (const warning of view.contrastWarnings) {
        expect(Math.round(warning.ratio * 100) / 100).toBe(warning.ratio);
        expect(warning.ratio).toBeLessThan(warning.required);
      }
    });

    it('answers no warning when every resolved pair passes', async () => {
      const view = expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: GREY_SURFACE }));
      expect(view.contrastWarnings).toEqual([]);
    });

    it('records nothing when the options do not change, and nothing for an empty body on a never-configured product', async () => {
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: {} }));
      expect(products.outbox).toEqual([]);
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: GREY_SURFACE }));
      products.outbox.length = 0;
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: { colors: { light: { surface: '#DDDDDD' } } } }));
      expect(products.outbox).toEqual([]);
    });

    it('bumps the organization appearance revision once per save, so a concurrent organization save conflicts with it (ADR-0107 §22)', async () => {
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: GREY_SURFACE }));
      expect(revision.bumps).toBe(1);
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: { radius: 2 } }));
      expect(revision.bumps).toBe(2);
    });

    it('does not bump the revision when nothing is saved: a no-op, a refusal or an invalid body', async () => {
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: {} }));
      expectErr(await configure.execute({ actor: member(productId, 'AGENT'), productId, options: GREY_SURFACE }), ProductAdministrationNotAllowedError);
      expectErr(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: { radius: 99 } }), InvalidWidgetAppearanceError);
      expect(revision.bumps).toBe(0);
    });

    it('goes back to inheriting everything with an empty body', async () => {
      expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: GREY_SURFACE }));
      const view = expectOk(await configure.execute({ actor: member(productId, 'PRODUCT_ADMIN'), productId, options: {} }));
      expect(view).toEqual({ options: {}, organization: {}, brand: {}, organizationBrand: {}, resolved: DEFAULT_WIDGET_APPEARANCE, contrastWarnings: [] });
    });

    it('answers not found for a product that does not exist', async () => {
      expectErr(await configure.execute({ actor: member(GHOST, 'PRODUCT_ADMIN'), productId: GHOST, options: {} }), ProductNotFoundError);
    });
  });
});
