import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryProductWidgetAppearances } from '../../../../test/in-memory/in-memory-product-widget-appearances.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetAppearanceSettings } from '../../../../test/in-memory/in-memory-widget-appearance-settings.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { InvalidWidgetAppearanceError, WidgetAppearanceBreaksProductsError, WidgetAppearanceContrastInsufficientError } from '../../../products/domain/product.errors.js';
import { Product } from '../../../products/domain/product.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { DEFAULT_WIDGET_APPEARANCE } from '../../../shared/kernel/widget-appearance.js';
import { ConfigureOrganizationWidgetAppearance, GetOrganizationWidgetAppearance, ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED } from '../organization-widget-appearance.js';

const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };
const ADA = '00000000-0000-7000-8000-00000000ad02';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/** Valid alone: a lighter ink with an edge that keeps its 3:1. */
const LIGHTER_INK = { colors: { light: { ink: '#666666', edge: '#767676' } } };
/** A product's own surface: fine over the Tasuke defaults, below 4.5:1 under the lighter ink. */
const GREY_SURFACE = { colors: { light: { surface: '#dddddd' } } };

const admin = (tenantAdmin: boolean, memberships: { productId: string; role: 'PRODUCT_ADMIN' }[] = []): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships,
  teamIds: [],
});

describe('the widget appearance of the organization (ADR-0107 §22): GetOrganizationWidgetAppearance and ConfigureOrganizationWidgetAppearance', () => {
  let settings: InMemoryWidgetAppearanceSettings;
  let products: InMemoryProductRepository;
  let events: InMemoryEventRecorder;
  let clock: FakeClock;
  let get: GetOrganizationWidgetAppearance;
  let configure: ConfigureOrganizationWidgetAppearance;
  let contexts: DefaultDomainContextFactory;

  const seedProduct = async (name: string, prefix: string, options: unknown): Promise<string> => {
    const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(product.configureWidgetAppearance(options, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    return product.id;
  };

  beforeEach(() => {
    settings = new InMemoryWidgetAppearanceSettings();
    products = new InMemoryProductRepository();
    events = new InMemoryEventRecorder();
    clock = new FakeClock(new Date('2026-11-10T12:00:00.000Z'));
    contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    get = new GetOrganizationWidgetAppearance(settings);
    configure = new ConfigureOrganizationWidgetAppearance(settings, new InMemoryProductWidgetAppearances(products), events, new InMemoryUnitOfWork(), contexts);
  });

  describe('reading it', () => {
    it('shows the Tasuke defaults while the organization never saved it', async () => {
      expect(expectOk(await get.execute({ actor: admin(true) }))).toEqual({ options: {}, resolved: DEFAULT_WIDGET_APPEARANCE });
    });

    it('resolves the saved options over the defaults', async () => {
      expectOk(await configure.execute({ actor: admin(true), options: { ...LIGHTER_INK, variant: 'chat' } }));
      const view = expectOk(await get.execute({ actor: admin(true) }));
      expect(view.options).toEqual({ ...LIGHTER_INK, variant: 'chat' });
      expect(view.resolved).toMatchObject({ variant: 'chat', radius: DEFAULT_WIDGET_APPEARANCE.radius });
      expect(view.resolved.colors.light).toMatchObject({ ink: '#666666', surface: '#ffffff' });
    });

    it.each([
      ['a PRODUCT_ADMIN', admin(false, [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }])],
      ['the system', SYSTEM],
    ])('is refused to %s', async (_, actor) => {
      expectErr(await get.execute({ actor }), InsufficientRoleError);
    });
  });

  describe('saving it', () => {
    it('lets the tenant admin save it with its instant and author, recording the change without the options', async () => {
      const view = expectOk(await configure.execute({ actor: admin(true), options: LIGHTER_INK, correlationId: 'corr-1' }));
      expect(view.options).toEqual(LIGHTER_INK);
      expect(await settings.widgetAppearance()).toEqual({ options: LIGHTER_INK, configuredAt: new Date('2026-11-10T12:00:00.000Z'), configuredBy: ADA });
      expect(events.events.map((e) => [e.type, e.aggregateId, e.productId, e.payload, e.correlationId])).toEqual([[ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED, TEST_TENANT_ID, null, {}, 'corr-1']]);
    });

    it('refuses an agent who is not the tenant admin, writing nothing', async () => {
      expectErr(await configure.execute({ actor: admin(false, [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }]), options: LIGHTER_INK }), InsufficientRoleError);
      expect(await settings.widgetAppearance()).toBeUndefined();
      expect(events.events).toEqual([]);
    });

    it('rejects an invalid body naming the field, writing nothing', async () => {
      const refused = expectErr(await configure.execute({ actor: admin(true), options: { radius: 30 } }), InvalidWidgetAppearanceError);
      expect(refused.field).toBe('radius');
      expect(await settings.widgetAppearance()).toBeUndefined();
    });

    it('rejects options that miss their contrast on their own, listing the violations', async () => {
      const refused = expectErr(await configure.execute({ actor: admin(true), options: { colors: { light: { ink: '#ffff00' } } } }), WidgetAppearanceContrastInsufficientError);
      expect(refused.violations).toContainEqual(expect.objectContaining({ theme: 'light', pair: 'ink/surface' }));
      expect(await settings.widgetAppearance()).toBeUndefined();
      expect(events.events).toEqual([]);
    });

    it('rejects a change that would leave inheriting products without contrast, listing only those products, and saves nothing', async () => {
      const grey = await seedProduct('Grey', 'GRY', GREY_SURFACE);
      await seedProduct('Plain', 'PLN', {});
      await seedProduct('Own ink', 'INK', { colors: { light: { surface: '#dddddd', ink: '#111111' } } });
      const refused = expectErr(await configure.execute({ actor: admin(true), options: LIGHTER_INK }), WidgetAppearanceBreaksProductsError);
      expect(refused.products.map((p) => [p.productId, p.productName])).toEqual([[grey, 'Grey']]);
      expect(refused.products[0]?.violations).toContainEqual(
        expect.objectContaining({ theme: 'light', pair: 'ink/surface', required: 4.5, field: 'colors.light.ink', suggestion: expect.stringMatching(/^#[0-9a-f]{6}$/) }),
      );
      expect(refused.problemMembers).toEqual({ products: refused.products.map((p) => ({ ...p, violations: p.violations.map((v) => ({ ...v })) })) });
      expect(await settings.widgetAppearance()).toBeUndefined();
      expect(events.events).toEqual([]);
    });

    it('records nothing when the options do not change, nor an empty body while never saved', async () => {
      expectOk(await configure.execute({ actor: admin(true), options: {} }));
      expect(await settings.widgetAppearance()).toBeUndefined();
      expectOk(await configure.execute({ actor: admin(true), options: LIGHTER_INK }));
      clock.advance({ seconds: 30 });
      expectOk(await configure.execute({ actor: admin(true), options: { colors: { light: { ink: '#666666', edge: '#767676' } } } }));
      expect(events.events).toHaveLength(1);
      expect((await settings.widgetAppearance())?.configuredAt).toEqual(new Date('2026-11-10T12:00:00.000Z'));
    });

    it('records nothing when the stored options come back with their keys in another order', async () => {
      const stored = { theme: 'dark', radius: 4, colors: { light: { edge: '#767676', ink: '#666666' } } } as never;
      await settings.configureWidgetAppearance({ options: stored, configuredAt: new Date('2026-11-01T00:00:00.000Z'), configuredBy: ADA });
      expectOk(await configure.execute({ actor: admin(true), options: { colors: { light: { ink: '#666666', edge: '#767676' } }, radius: 4, theme: 'dark' } }));
      expect(events.events).toEqual([]);
      expect((await settings.widgetAppearance())?.configuredAt).toEqual(new Date('2026-11-01T00:00:00.000Z'));
    });

    it('bumps the per-tenant appearance revision once per save, so a concurrent product save conflicts with it', async () => {
      expectOk(await configure.execute({ actor: admin(true), options: LIGHTER_INK }));
      expect(settings.revision()).toBe(1);
      expectOk(await configure.execute({ actor: admin(true), options: {} }));
      expect(settings.revision()).toBe(2);
    });

    it('does not bump the revision when nothing is saved: a no-op, a refusal or a change that breaks a product', async () => {
      expectOk(await configure.execute({ actor: admin(true), options: {} }));
      expectErr(await configure.execute({ actor: admin(false), options: LIGHTER_INK }), InsufficientRoleError);
      await seedProduct('Grey', 'GRY', GREY_SURFACE);
      expectErr(await configure.execute({ actor: admin(true), options: LIGHTER_INK }), WidgetAppearanceBreaksProductsError);
      expect(settings.revision()).toBe(0);
    });

    it('goes back to the defaults with an empty body once saved', async () => {
      expectOk(await configure.execute({ actor: admin(true), options: LIGHTER_INK }));
      expect(expectOk(await configure.execute({ actor: admin(true), options: {} }))).toEqual({ options: {}, resolved: DEFAULT_WIDGET_APPEARANCE });
      expect((await settings.widgetAppearance())?.options).toEqual({});
      expect(events.events).toHaveLength(2);
    });
  });
});
