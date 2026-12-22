import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { GHOST_ID, ProductGroupWorld, TENANT_ADMIN, productAdminOf } from '../../../../test/support/product-group-world.js';
import { contrastWarnings, DEFAULT_WIDGET_APPEARANCE, parseWidgetAppearance, resolveWidgetAppearance } from '../../../shared/kernel/widget-appearance.js';
import type { WidgetAppearanceOptions } from '../../../shared/kernel/widget-appearance.js';
import { InvalidWidgetAppearanceError, ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { ProductGroupNotFoundError } from '../../domain/product-group.errors.js';
import type { ProductGroup } from '../../domain/product-group.js';
import { ConfigureProductGroupWidgetAppearance, GetProductGroupWidgetAppearance } from '../product-group-widget-appearance.js';

/** A lighter ink with an edge that keeps its 3:1; alone it misses 4.5:1 only on the customer tint (ADR-0119 §5). */
const ORGANIZATION: WidgetAppearanceOptions = expectOk(parseWidgetAppearance({ colors: { light: { ink: '#666666', edge: '#767676' } }, variant: 'chat' }));
/** Valid over the Tasuke defaults, but the organization's lighter ink on it misses 4.5:1. */
const GREY_SURFACE = { colors: { light: { surface: '#dddddd' } } };

describe('the widget appearance of a product group (ADR-0116 §5, ADR-0107 §22): GetProductGroupWidgetAppearance and ConfigureProductGroupWidgetAppearance', () => {
  let world: ProductGroupWorld;
  let get: GetProductGroupWidgetAppearance;
  let configure: ConfigureProductGroupWidgetAppearance;
  let group: ProductGroup;

  beforeEach(async () => {
    world = new ProductGroupWorld();
    get = new GetProductGroupWidgetAppearance(world.groups, world.organization, world.policy);
    configure = new ConfigureProductGroupWidgetAppearance(world.groups, world.organization, world.revision, world.policy, world.unitOfWork, world.contexts);
    group = await world.aGroup('Portal');
  });

  it('shows a never-configured group inheriting everything from the organization, resolved over the defaults', async () => {
    world.organization.options = ORGANIZATION;
    const view = expectOk(await get.execute({ actor: TENANT_ADMIN, groupId: group.id.toUpperCase() }));
    const resolved = resolveWidgetAppearance({ product: {}, organization: ORGANIZATION });
    expect(view).toEqual({ options: {}, organization: ORGANIZATION, organizationBrand: {}, resolved, contrastWarnings: contrastWarnings(resolved) });
    expect(view.resolved.variant).toBe('chat');
  });

  it('saves the group options, recording an event with ids only and bumping the appearance revision once, and answers the new view', async () => {
    const view = expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: { ...GREY_SURFACE, variant: 'chat' }, correlationId: 'corr-1' }));
    expect(view.options).toEqual({ ...GREY_SURFACE, variant: 'chat' });
    expect(view.resolved.colors.light.surface).toBe('#dddddd');
    expect(view.resolved.colors.light.ink).toBe(DEFAULT_WIDGET_APPEARANCE.colors.light.ink);
    expect((await world.group(group.id)).widgetAppearance).toEqual({ ...GREY_SURFACE, variant: 'chat' });
    expect(world.groups.outbox.map((e) => [e.type, e.correlationId, e.payload])).toEqual([['products.product-group-widget-appearance-configured', 'corr-1', { groupId: group.id }]]);
    expect(world.revision.bumps).toBe(1);
  });

  it('checks the contrast on the appearance RESOLVED group over organization over defaults, and saves it anyway with the warnings (ADR-0119)', async () => {
    world.organization.options = ORGANIZATION;
    const view = expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: GREY_SURFACE }));
    expect(view.contrastWarnings.map((v) => [v.theme, v.pair, v.field])).toContainEqual(['light', 'ink/surface', 'colors.light.ink']);
    expect((await world.group(group.id)).widgetAppearance).toEqual(GREY_SURFACE);
    expect(world.groupEvents()).toHaveLength(1);
    expect(world.revision.bumps).toBe(1);
  });

  it('answers the same warnings on read, so the panel shows them on load', async () => {
    world.organization.options = ORGANIZATION;
    expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: GREY_SURFACE }));
    const view = expectOk(await get.execute({ actor: TENANT_ADMIN, groupId: group.id }));
    expect(view.contrastWarnings.map((v) => [v.theme, v.pair])).toContainEqual(['light', 'ink/surface']);
  });

  it('refuses an invalid body naming the field', async () => {
    const refused = expectErr(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: { colors: { light: { accent: 'red' } } } }), InvalidWidgetAppearanceError);
    expect(refused.field).toBe('colors.light.accent');
    expect(world.revision.bumps).toBe(0);
  });

  it('ignores a logo in the body: logos change only through their own upload (ADR-0107 §21)', async () => {
    const view = expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: { ...GREY_SURFACE, logo: { light: { id: GHOST_ID } } } }));
    expect(view.options).toEqual(GREY_SURFACE);
  });

  it('records nothing and bumps nothing when the options do not change', async () => {
    expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: {} }));
    expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: GREY_SURFACE }));
    expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, options: GREY_SURFACE }));
    expect(world.groupEvents()).toEqual(['products.product-group-widget-appearance-configured']);
    expect(world.revision.bumps).toBe(1);
  });

  it('refuses anyone but the TENANT_ADMIN, and answers PRODUCT_GROUP_NOT_FOUND for an unknown group', async () => {
    const someone = productAdminOf(GHOST_ID);
    expectErr(await get.execute({ actor: someone, groupId: group.id }), ProductAdministrationNotAllowedError);
    expectErr(await configure.execute({ actor: someone, groupId: group.id, options: GREY_SURFACE }), ProductAdministrationNotAllowedError);
    expectErr(await get.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID }), ProductGroupNotFoundError);
    expectErr(await configure.execute({ actor: TENANT_ADMIN, groupId: 'nope', options: GREY_SURFACE }), ProductGroupNotFoundError);
    expect(world.revision.bumps).toBe(0);
  });
});
