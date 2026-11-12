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
import { UnsupportedWidgetLogoTypeError, WidgetLogoNotFoundError } from '../../../products/domain/product.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ChangeOrganizationWidgetLogo, GetOrganizationWidgetLogo } from '../organization-widget-appearance-logo.js';
import { ConfigureOrganizationWidgetAppearance, GetOrganizationWidgetAppearance, ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED } from '../organization-widget-appearance.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1);
const agent = (tenantAdmin: boolean): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin, memberships: [], teamIds: [] });

describe('the organization\'s widget logo (ADR-0107 §21, §22): ChangeOrganizationWidgetLogo and GetOrganizationWidgetLogo', () => {
  let settings: InMemoryWidgetAppearanceSettings;
  let events: InMemoryEventRecorder;
  let store: InMemoryWidgetLogoStore;
  let normalizer: FakeWidgetLogoNormalizer;
  let configure: ConfigureOrganizationWidgetAppearance;
  let change: ChangeOrganizationWidgetLogo;
  let getLogo: GetOrganizationWidgetLogo;
  const upload = (bytes: Uint8Array | null, theme: 'light' | 'dark' = 'light', actor = agent(true)) => change.execute({ actor, theme, bytes });

  beforeEach(() => {
    settings = new InMemoryWidgetAppearanceSettings();
    events = new InMemoryEventRecorder();
    store = new InMemoryWidgetLogoStore();
    normalizer = new FakeWidgetLogoNormalizer();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    configure = new ConfigureOrganizationWidgetAppearance(settings, new InMemoryProductWidgetAppearances(new InMemoryProductRepository()), events, new InMemoryUnitOfWork(), contexts);
    change = new ChangeOrganizationWidgetLogo({ configure, normalizer, store, logger: new FakeAppLogger() });
    getLogo = new GetOrganizationWidgetLogo(new GetOrganizationWidgetAppearance(settings), store);
  });

  it('stores the logo and saves it as the organization\'s through the configure use case: audited, revision bumped', async () => {
    const view = expectOk(await upload(PNG, 'dark'));
    const ref = view.options.logo?.dark;
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${ref}`]);
    expect((await settings.widgetAppearance())?.options.logo).toEqual({ dark: ref });
    expect(events.events.map((e) => e.type)).toEqual([ORGANIZATION_WIDGET_APPEARANCE_CONFIGURED]);
    expect(settings.revision()).toBe(1);
  });

  it('replaces and removes it, deleting the bytes it no longer names', async () => {
    expectOk(await upload(PNG));
    const second = expectOk(await upload(Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 2))).options.logo?.light;
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${second}`]);
    expect(expectOk(await upload(null)).options).toEqual({});
    expect(store.keys()).toEqual([]);
  });

  it('keeps its logos when the options PUT sends none, or another one', async () => {
    const ref = expectOk(await upload(PNG)).options.logo?.light;
    expect(expectOk(await configure.execute({ actor: agent(true), options: { radius: 2, logo: { dark: 'x' } } })).options).toEqual({ radius: 2, logo: { light: ref } });
  });

  it('refuses anybody but the TENANT_ADMIN before decoding anything, and a refused upload stores nothing', async () => {
    expectErr(await upload(PNG, 'light', agent(false)), InsufficientRoleError);
    expect(normalizer.calls).toBe(0);
    normalizer.refusal = new UnsupportedWidgetLogoTypeError();
    expectErr(await upload(PNG), UnsupportedWidgetLogoTypeError);
    expect([store.keys(), events.events]).toEqual([[], []]);
  });

  it('streams the logo for the preview, the dark one falling back to the light, to the TENANT_ADMIN only', async () => {
    expectErr(await getLogo.execute({ actor: agent(true), theme: 'light' }), WidgetLogoNotFoundError);
    expectOk(await upload(PNG));
    expect(Buffer.from(expectOk(await getLogo.execute({ actor: agent(true), theme: 'dark' })).bytes)).toEqual(Buffer.from(PNG));
    expectErr(await getLogo.execute({ actor: agent(false), theme: 'light' }), InsufficientRoleError);
  });
});
