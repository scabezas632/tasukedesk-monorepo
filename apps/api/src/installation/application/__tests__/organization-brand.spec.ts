import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeWidgetLogoNormalizer } from '../../../../test/in-memory/fake-widget-logo-normalizer.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryProductWidgetAppearances } from '../../../../test/in-memory/in-memory-product-widget-appearances.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetAppearanceSettings } from '../../../../test/in-memory/in-memory-widget-appearance-settings.js';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { InvalidWidgetAppearanceError, WidgetLogoNotFoundError } from '../../../products/domain/product.errors.js';
import { Product } from '../../../products/domain/product.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { ChangeOrganizationBrandLogo, ConfigureOrganizationBrand, GetOrganizationBrand, GetOrganizationBrandLogo } from '../organization-brand.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1);
const agent = (tenantAdmin: boolean): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin, memberships: [], teamIds: [] });

/** ADR-0163 §1, §4. */
describe('the brand of the organization: GetOrganizationBrand, ConfigureOrganizationBrand and its logo', () => {
  let settings: InMemoryWidgetAppearanceSettings;
  let products: InMemoryProductRepository;
  let events: InMemoryEventRecorder;
  let store: InMemoryWidgetLogoStore;
  let contexts: DefaultDomainContextFactory;
  let get: GetOrganizationBrand;
  let configure: ConfigureOrganizationBrand;
  let change: ChangeOrganizationBrandLogo;
  let getLogo: GetOrganizationBrandLogo;
  const save = (options: unknown, actor = agent(true)) => configure.execute({ actor, options });
  const upload = (bytes: Uint8Array | null) => change.execute({ actor: agent(true), theme: 'light', bytes });

  beforeEach(() => {
    settings = new InMemoryWidgetAppearanceSettings();
    products = new InMemoryProductRepository();
    events = new InMemoryEventRecorder();
    store = new InMemoryWidgetLogoStore();
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const appearances = new InMemoryProductWidgetAppearances(products);
    get = new GetOrganizationBrand(settings, appearances);
    configure = new ConfigureOrganizationBrand(settings, appearances, events, new InMemoryUnitOfWork(), contexts);
    change = new ChangeOrganizationBrandLogo({ configure, normalizer: new FakeWidgetLogoNormalizer(), store, logger: new FakeAppLogger() });
    getLogo = new GetOrganizationBrandLogo(settings, store);
  });

  it('warns of a highlight that is not told from the header, and never for a product, whose widget does not use it (ADR-0182 §1)', async () => {
    expectOk(await products.save(expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: agent(true) })))));
    const view = expectOk(await save({ colors: { dark: { highlight: '#a0b0ff' } } }));
    expect(view.contrastWarnings.map(({ theme, pair }) => [theme, pair])).toEqual([['dark', 'highlight/headerBackground']]);
    expect(view.productContrastWarnings).toEqual([]);
  });

  it('is saved with its instant and author, apart from the widget, and records which options changed', async () => {
    const view = expectOk(await save({ colors: { light: { accent: '#0F766E' } }, radius: 4 }));
    expect(view).toMatchObject({ options: { colors: { light: { accent: '#0f766e' } }, radius: 4 }, resolved: { radius: 4 }, contrastWarnings: [], productContrastWarnings: [] });
    expect(await settings.brand()).toMatchObject({ options: view.options, configuredBy: ADA });
    expect(await settings.widgetAppearance()).toBeUndefined();
    expect(events.events.map((e) => [e.type, e.payload])).toEqual([['installation.brand-configured', { options: ['colors', 'radius'] }]]);
    expectOk(await save(view.options));
    expect([events.events.length, settings.revision()]).toEqual([1, 1]); // the same options record nothing
    expect(expectOk(await get.execute({ actor: agent(true) }))).toEqual(view);
  });

  it('names the products whose widget it leaves below its contrast, and is saved anyway', async () => {
    const system = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const grey = expectOk(Product.create({ name: 'Grey', prefix: 'GRY', timeZone: 'America/Santiago' }, system));
    expectOk(grey.configureBrand({ colors: { light: { surface: '#dddddd' } } }, system));
    expectOk(await products.save(grey));
    const view = expectOk(await save({ colors: { light: { ink: '#666666' } } }));
    expect(view.productContrastWarnings.map((row) => row.productName)).toEqual(['Grey']);
    expect((await settings.brand())?.options).toEqual(view.options);
  });

  it('refuses anybody but the TENANT_ADMIN, and an option that belongs to a surface', async () => {
    expectErr(await save({ radius: 4 }, agent(false)), InsufficientRoleError);
    expectErr(await get.execute({ actor: agent(false) }), InsufficientRoleError);
    expectErr(await save({ font: 'host' }), InvalidWidgetAppearanceError);
    expect(await settings.brand()).toBeUndefined();
  });

  it('streams its own logo, never the one its widget replaced it with', async () => {
    expectErr(await getLogo.execute({ actor: agent(true), theme: 'light' }), WidgetLogoNotFoundError);
    await settings.configureWidgetAppearance({ options: { logo: { light: 'widget-only' as WidgetLogoRef } }, configuredAt: new Date(), configuredBy: ADA });
    expectErr(await getLogo.execute({ actor: agent(true), theme: 'light' }), WidgetLogoNotFoundError);
    expectOk(await upload(PNG));
    expect(Buffer.from(expectOk(await getLogo.execute({ actor: agent(true), theme: 'dark' })).bytes)).toEqual(Buffer.from(PNG));
  });

  it('deletes the file it replaces, unless the appearance of before the brand still names it (ADR-0163, migration)', async () => {
    const shared = expectOk(await upload(PNG)).options.logo?.light as WidgetLogoRef;
    settings.retained = [shared];
    const second = expectOk(await upload(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 2))).options.logo?.light;
    expect(store.keys().sort()).toEqual([`${TEST_TENANT_ID}/${shared}`, `${TEST_TENANT_ID}/${second}`].sort());
    expectOk(await upload(null));
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${shared}`]);
  });
});
