import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeWidgetLogoNormalizer } from '../../../../test/in-memory/fake-widget-logo-normalizer.js';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld, TENANT_ADMIN, productAdminOf } from '../../../../test/support/product-group-world.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { parseWidgetAppearance, WidgetLogoRef } from '../../../shared/kernel/widget-appearance.js';
import { ProductAdministrationNotAllowedError, WidgetLogoDimensionsTooLargeError, WidgetLogoNotFoundError } from '../../domain/product.errors.js';
import { ProductGroupNotFoundError } from '../../domain/product-group.errors.js';
import { ConfigureProductGroupWidgetAppearance, GetProductGroupWidgetAppearance } from '../product-group-widget-appearance.js';
import { ChangeProductGroupWidgetLogo, GetProductGroupWidgetLogo } from '../product-group-widget-logo.js';

const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 1);
const OTHER_PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 2);

describe('the logos of a product group\'s widget (ADR-0116 §5, ADR-0107 §21): ChangeProductGroupWidgetLogo and GetProductGroupWidgetLogo', () => {
  let world: ProductGroupWorld;
  let store: InMemoryWidgetLogoStore;
  let normalizer: FakeWidgetLogoNormalizer;
  let configure: ConfigureProductGroupWidgetAppearance;
  let change: ChangeProductGroupWidgetLogo;
  let getLogo: GetProductGroupWidgetLogo;
  let groupId: string;
  const upload = (bytes: Uint8Array | null, theme: 'light' | 'dark' = 'light', actor = TENANT_ADMIN) => change.execute({ actor, groupId, theme, bytes, correlationId: 'corr-1' });

  beforeEach(async () => {
    world = new ProductGroupWorld();
    store = new InMemoryWidgetLogoStore();
    normalizer = new FakeWidgetLogoNormalizer();
    configure = new ConfigureProductGroupWidgetAppearance(world.groups, world.organization, world.revision, world.policy, world.unitOfWork, world.contexts);
    change = new ChangeProductGroupWidgetLogo({ groups: world.groups, policy: world.policy, configure, normalizer, store, logger: new FakeAppLogger() });
    getLogo = new GetProductGroupWidgetLogo(new GetProductGroupWidgetAppearance(world.groups, world.organization, world.policy), store);
    groupId = (await world.aGroup('Portal')).id;
  });

  it('stores the re-encoded logo as the group\'s own for that theme, recording an event with ids only and bumping the revision, and answers the view', async () => {
    const view = expectOk(await upload(PNG));
    const ref = view.options.logo?.light;
    expect(ref).toBeDefined();
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${ref}`]);
    expect((await world.group(groupId)).widgetAppearance.logo).toEqual({ light: ref });
    expect(view.resolved.logo).toEqual({ light: ref, dark: ref }); // a missing dark logo is the light one
    expect(world.groups.outbox.map((e) => [e.type, e.correlationId, e.payload])).toEqual([['products.product-group-widget-appearance-configured', 'corr-1', { groupId }]]);
    expect(world.revision.bumps).toBe(1);
  });

  it('replaces a logo, deleting the replaced bytes, and keeps the other options', async () => {
    expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId, options: { radius: 4 } }));
    const first = expectOk(await upload(PNG)).options.logo?.light;
    const view = expectOk(await upload(OTHER_PNG));
    expect(view.options).toEqual({ radius: 4, logo: { light: view.options.logo?.light } });
    expect(view.options.logo?.light).not.toBe(first);
    expect(store.keys()).toEqual([`${TEST_TENANT_ID}/${view.options.logo?.light}`]);
  });

  it('removes the group\'s own logo, which inherits the organization\'s again, and deletes the bytes', async () => {
    world.organization.options = { logo: { light: WidgetLogoRef('org-logo') } };
    expectOk(await upload(PNG));
    const view = expectOk(await upload(null));
    expect(view.options).toEqual({});
    expect(view.resolved.logo).toEqual({ light: 'org-logo', dark: 'org-logo' });
    expect(store.keys()).toEqual([]);
  });

  it('refuses an upload the normalizer refuses, storing and saving nothing', async () => {
    normalizer.refusal = new WidgetLogoDimensionsTooLargeError();
    expectErr(await upload(PNG), WidgetLogoDimensionsTooLargeError);
    expect([store.keys(), world.groupEvents(), world.revision.bumps]).toEqual([[], [], 0]);
  });

  it('saves the logo even when a resolved pair is below its contrast, answering the warnings (ADR-0119)', async () => {
    world.organization.options = expectOk(parseWidgetAppearance({ colors: { light: { ink: '#ffff00' } } }));
    const view = expectOk(await upload(PNG));
    expect(view.options.logo?.light).toBeDefined();
    expect(view.contrastWarnings.map((v) => [v.theme, v.pair])).toContainEqual(['light', 'ink/surface']);
    expect(store.keys()).toHaveLength(1);
  });

  it('refuses anyone but the TENANT_ADMIN and answers not found for an unknown group, before decoding anything', async () => {
    expectErr(await upload(PNG, 'light', productAdminOf(GHOST_ID)), ProductAdministrationNotAllowedError);
    expectErr(await change.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, theme: 'light', bytes: PNG }), ProductGroupNotFoundError);
    expect([normalizer.calls, store.keys()]).toEqual([0, []]);
  });

  it('streams the logo the group\'s widget shows for the preview, and answers WIDGET_LOGO_NOT_FOUND without one', async () => {
    expectErr(await getLogo.execute({ actor: TENANT_ADMIN, groupId, theme: 'light' }), WidgetLogoNotFoundError);
    expectOk(await upload(PNG));
    const logo = expectOk(await getLogo.execute({ actor: TENANT_ADMIN, groupId, theme: 'dark' }));
    expect([Buffer.from(logo.bytes), logo.contentType]).toEqual([Buffer.from(PNG), 'image/webp']);
    expectErr(await getLogo.execute({ actor: productAdminOf(GHOST_ID), groupId, theme: 'light' }), ProductAdministrationNotAllowedError);
  });
});
