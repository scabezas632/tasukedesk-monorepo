import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeWidgetLogoNormalizer } from '../../../../test/in-memory/fake-widget-logo-normalizer.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { InMemoryWidgetAppearanceSettings } from '../../../../test/in-memory/in-memory-widget-appearance-settings.js';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import { InvalidWidgetAppearanceError, WidgetLogoNotFoundError } from '../../../products/domain/product.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { ChangeOrganizationPublicPagesLogo, ConfigureOrganizationPublicPages, GetOrganizationPublicPages, GetOrganizationPublicPagesLogo } from '../organization-public-pages.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1);
const agent = (tenantAdmin: boolean): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin, memberships: [], teamIds: [] });

/** ADR-0163 §4, §5. */
describe('the public pages of the organization: GetOrganizationPublicPages, ConfigureOrganizationPublicPages and their logo', () => {
  let settings: InMemoryWidgetAppearanceSettings;
  let events: InMemoryEventRecorder;
  let store: InMemoryWidgetLogoStore;
  let get: GetOrganizationPublicPages;
  let configure: ConfigureOrganizationPublicPages;
  let change: ChangeOrganizationPublicPagesLogo;
  let getLogo: GetOrganizationPublicPagesLogo;
  const save = (options: unknown, actor = agent(true)) => configure.execute({ actor, options });
  const upload = (bytes: Uint8Array | null) => change.execute({ actor: agent(true), theme: 'light', bytes });

  beforeEach(() => {
    settings = new InMemoryWidgetAppearanceSettings();
    events = new InMemoryEventRecorder();
    store = new InMemoryWidgetLogoStore();
    get = new GetOrganizationPublicPages(settings);
    configure = new ConfigureOrganizationPublicPages(settings, events, new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()));
    change = new ChangeOrganizationPublicPagesLogo({ configure, normalizer: new FakeWidgetLogoNormalizer(), store, logger: new FakeAppLogger() });
    getLogo = new GetOrganizationPublicPagesLogo(settings, store);
  });

  it('are saved over the brand with their instant and author, and record which options changed, never a text', async () => {
    await settings.configureBrand({ options: { radius: 4 }, configuredAt: new Date(), configuredBy: ADA });
    const options = { rating: 'numbers', texts: { en: { footer: 'Reply to us.' } } };
    const view = expectOk(await save(options));
    expect(view).toMatchObject({ options, brand: { radius: 4 }, resolved: { radius: 4, rating: 'numbers', texts: { en: { footer: 'Reply to us.' } } }, contrastWarnings: [] });
    expect(await settings.publicPages()).toMatchObject({ options, configuredBy: ADA });
    expect(events.events.map((e) => [e.type, e.payload])).toEqual([['installation.public-pages-configured', { options: ['rating', 'texts'] }]]);
    expectOk(await save(view.options));
    expect([events.events.length, settings.revision()]).toEqual([1, 1]); // the same options record nothing
    expect(expectOk(await get.execute({ actor: agent(true) }))).toEqual(view);
  });

  it('warn about a low contrast and are saved anyway (ADR-0119)', async () => {
    expect(expectOk(await save({ colors: { light: { ink: '#eeeeee' } } })).contrastWarnings.map((warning) => warning.field)).toContain('colors.light.ink');
  });

  it('refuse anybody but the TENANT_ADMIN, and an option they do not have', async () => {
    expectErr(await save({ header: 'name' }, agent(false)), InsufficientRoleError);
    expectErr(await get.execute({ actor: agent(false) }), InsufficientRoleError);
    expectErr(await getLogo.execute({ actor: agent(false), theme: 'light' }), InsufficientRoleError);
    expectErr(await save({ tasu: true }), InvalidWidgetAppearanceError);
    expect(await settings.publicPages()).toBeUndefined();
  });

  it('stream their own logo over the brand\'s, never the widget\'s, and go back to it without deleting a file another level names', async () => {
    await settings.configureWidgetAppearance({ options: { logo: { light: 'widget-only' as WidgetLogoRef } }, configuredAt: new Date(), configuredBy: ADA });
    expectErr(await getLogo.execute({ actor: agent(true), theme: 'light' }), WidgetLogoNotFoundError);
    const brandLogo = await store.put(TEST_TENANT_ID, { bytes: Uint8Array.of(9), contentType: 'image/webp' });
    await settings.configureBrand({ options: { logo: { light: brandLogo } }, configuredAt: new Date(), configuredBy: ADA });
    expectOk(await upload(PNG));
    expect(Buffer.from(expectOk(await getLogo.execute({ actor: agent(true), theme: 'dark' })).bytes)).toEqual(Buffer.from(PNG));
    expect(expectOk(await upload(null)).resolved.logo.light).toBe(brandLogo);
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${brandLogo}`]);
  });
});
