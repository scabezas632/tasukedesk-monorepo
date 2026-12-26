import { bulletinsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import {
  ComponentGroupLimitReachedError,
  ComponentGroupNameTakenError,
  ComponentGroupNotEmptyError,
  ComponentGroupNotFoundError,
  InvalidServiceCatalogDataError,
  ServiceComponentLimitReachedError,
  ServiceComponentNameTakenError,
  ServiceComponentNotFoundError,
  VisibilityRequiredError,
} from '../service-catalog.errors.js';
import { ServiceCatalog } from '../service-catalog.js';
import type { Visibility, WidgetRef } from '../visibility.js';

const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] };
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor });
const IBUILDER: WidgetRef = { kind: 'PRODUCT', id: '019a0000-0000-7000-8000-0000000000a1' };
const ICONSTRUYE: WidgetRef = { kind: 'PRODUCT_GROUP', id: '019a0000-0000-7000-8000-0000000000b2' };
const WIDGETS = [IBUILDER, ICONSTRUYE];
const ALL: Visibility = { kind: 'ALL' };
const only = (...widgets: WidgetRef[]): Visibility => ({ kind: 'SOME', widgets });

const open = () => ServiceCatalog.open(TEST_TENANT_ID);
/** The catalog as it reads after being stored: nothing changed, nothing recorded. */
const stored = (catalog: ServiceCatalog) => ServiceCatalog.fromSnapshot(catalog.toSnapshot());
const group = (catalog: ServiceCatalog, name: string, visibility: Visibility = only(IBUILDER)) => catalog.createGroup({ name, visibility }, WIDGETS, ctx).unwrap();
const component = (catalog: ServiceCatalog, name: string, groupId: string | null = null, visibility?: Visibility) =>
  catalog.createComponent({ name, groupId, ...(groupId === null ? { visibility: visibility ?? only(IBUILDER) } : {}) }, WIDGETS, ctx).unwrap();
const events = (catalog: ServiceCatalog) => catalog.pullEvents().map((event) => [event.type, event.payload]);
const namesIn = (catalog: ServiceCatalog, groupId: string | null) => catalog.toSnapshot().components.filter((c) => c.groupId === groupId).map((c) => c.name);

describe('component groups (ADR-0173 §3)', () => {
  it('keeps the name trimmed, in the order they were added, with the ids of the event only', () => {
    const catalog = open();
    const id = group(catalog, '  iBuilder  ');
    group(catalog, 'Agilice');
    expect(catalog.toSnapshot().groups.map((g) => g.name)).toEqual(['iBuilder', 'Agilice']);
    const recorded = events(catalog);
    expect(recorded[0]).toEqual(['bulletins.component-group-created', { componentGroupId: id }]);
    for (const [type, payload] of recorded) expect(bulletinsEventSchemas[type as keyof typeof bulletinsEventSchemas].safeParse(payload).success).toBe(true);
  });

  it.each(['', '   ', 'x'.repeat(101)])('refuses the name %j', (name) => {
    expect(open().createGroup({ name, visibility: ALL }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(InvalidServiceCatalogDataError);
  });

  it('refuses a name another group has, whatever the case and the accents', () => {
    const catalog = open();
    group(catalog, 'Facturación');
    const other = group(catalog, 'Compras');
    expect(catalog.createGroup({ name: 'FACTURACION', visibility: ALL }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ComponentGroupNameTakenError);
    expect(catalog.updateGroup(other, { name: 'facturacion', visibility: ALL }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ComponentGroupNameTakenError);
  });

  it('holds at most 20', () => {
    const catalog = open();
    for (let i = 0; i < 20; i += 1) group(catalog, `Group ${i}`);
    expect(catalog.createGroup({ name: 'One more', visibility: ALL }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ComponentGroupLimitReachedError);
  });

  it('records the first choice of where it is seen, of a group and of a component without one, never of a component inside a group', () => {
    const catalog = open();
    const id = group(catalog, 'iBuilder', ALL);
    component(catalog, 'Ingreso', id);
    const alone = component(catalog, 'Sitio', null, only(ICONSTRUYE));
    expect(events(catalog).filter(([type]) => type === 'bulletins.visibility-changed')).toEqual([
      ['bulletins.visibility-changed', { componentGroupId: id, visibility: 'ALL', widgetIds: [] }],
      ['bulletins.visibility-changed', { componentId: alone, visibility: 'SOME', widgetIds: [ICONSTRUYE.id] }],
    ]);
  });

  it('records where it is seen only when that changes, and nothing when nothing does', () => {
    const seed = open();
    const id = group(seed, 'iBuilder', only(IBUILDER, ICONSTRUYE));
    const catalog = stored(seed);
    catalog.updateGroup(id, { name: 'iBuilder', visibility: only(ICONSTRUYE, IBUILDER) }, WIDGETS, ctx).unwrap();
    expect([catalog.hasChanges, events(catalog)]).toEqual([false, []]);
    catalog.updateGroup(id, { name: 'iBuilder', visibility: ALL }, WIDGETS, ctx).unwrap();
    expect(events(catalog)).toEqual([['bulletins.visibility-changed', { componentGroupId: id, visibility: 'ALL', widgetIds: [] }]]);
    catalog.updateGroup(id, { name: 'iBuilder 2', visibility: ALL }, WIDGETS, ctx).unwrap();
    expect(events(catalog)).toEqual([['bulletins.component-group-changed', { componentGroupId: id }]]);
  });

  it('is renamed as it is when nobody sees it, though there are widgets to choose', () => {
    const catalog = open();
    const id = group(catalog, 'iBuilder', only());
    catalog.pullEvents();
    expect(catalog.updateGroup(id, { name: 'iBuilder 2', visibility: only() }, WIDGETS, ctx).isOk()).toBe(true);
    expect(catalog.toSnapshot().groups).toEqual([{ id, name: 'iBuilder 2', visibility: only(), archived: false }]);
    expect(events(catalog).map(([type]) => type)).not.toContain('bulletins.visibility-changed');
  });

  it('is deleted only without components', () => {
    const catalog = open();
    const id = group(catalog, 'iBuilder');
    const inside = component(catalog, 'Ingreso', id);
    expect(catalog.deleteGroup(id, ctx).unwrapErr()).toBeInstanceOf(ComponentGroupNotEmptyError);
    catalog.deleteComponent(inside, false, ctx).unwrap();
    catalog.pullEvents();
    catalog.deleteGroup(id, ctx).unwrap();
    expect(catalog.toSnapshot().groups).toEqual([]);
    expect(events(catalog)).toEqual([['bulletins.component-group-deleted', { componentGroupId: id }]]);
    expect(catalog.deleteGroup(id, ctx).unwrapErr()).toBeInstanceOf(ComponentGroupNotFoundError);
  });

  it('is reordered with the whole list only, recording nothing', () => {
    const seed = open();
    const [a, b] = [group(seed, 'A'), group(seed, 'B')];
    const catalog = stored(seed);
    for (const ids of [[a], [a, a], [a, b, a], [a, IBUILDER.id]]) expect(catalog.reorderGroups(ids).unwrapErr()).toBeInstanceOf(InvalidServiceCatalogDataError);
    catalog.reorderGroups([a, b]).unwrap();
    expect(catalog.hasChanges).toBe(false);
    catalog.reorderGroups([b, a]).unwrap();
    expect([catalog.hasChanges, events(catalog), catalog.toSnapshot().groups.map((g) => g.name)]).toEqual([true, [], ['B', 'A']]);
  });
});

describe('components (ADR-0173 §3)', () => {
  it('keeps an optional description of up to 300 characters', () => {
    const catalog = open();
    const id = catalog.createComponent({ name: 'Ingreso', description: '  Entrar  ', groupId: null, visibility: ALL }, WIDGETS, ctx).unwrap();
    expect(catalog.toSnapshot().components[0]).toMatchObject({ id, description: 'Entrar' });
    expect(catalog.createComponent({ name: 'b', description: '\u{1F600}'.repeat(300), groupId: null, visibility: ALL }, WIDGETS, ctx).isOk()).toBe(true);
    expect(catalog.createComponent({ name: 'c', description: 'x'.repeat(301), groupId: null, visibility: ALL }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(InvalidServiceCatalogDataError);
  });

  it('has a name of its own inside its group: the same one may be in another', () => {
    const catalog = open();
    const [a, b] = [group(catalog, 'A'), group(catalog, 'B')];
    component(catalog, 'Ingreso', a);
    component(catalog, 'Ingreso', b);
    component(catalog, 'Ingreso');
    for (const groupId of [a, null]) {
      expect(catalog.createComponent({ name: 'ÍNGRESO', groupId, ...(groupId === null ? { visibility: ALL } : {}) }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentNameTakenError);
    }
  });

  it('holds at most 30 in a group and 30 without one, checked where a component moves to', () => {
    const catalog = open();
    const a = group(catalog, 'A');
    for (let i = 0; i < 30; i += 1) {
      component(catalog, `in ${i}`, a);
      component(catalog, `out ${i}`);
    }
    const spare = group(catalog, 'B');
    const moving = component(catalog, 'moving', spare);
    for (const groupId of [a, null]) {
      expect(catalog.createComponent({ name: 'more', groupId, ...(groupId === null ? { visibility: ALL } : {}) }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentLimitReachedError);
      expect(catalog.updateComponent(moving, { name: 'moving', groupId, ...(groupId === null ? { visibility: ALL } : {}) }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentLimitReachedError);
    }
  });

  it('checks the name in the group it moves to', () => {
    const catalog = open();
    const [a, b] = [group(catalog, 'A'), group(catalog, 'B')];
    component(catalog, 'Ingreso', a);
    const other = component(catalog, 'ingreso', b);
    expect(catalog.updateComponent(other, { name: 'ingreso', groupId: a }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentNameTakenError);
  });

  it('refuses a group that is not there, and a visibility for a component inside a group', () => {
    const catalog = open();
    const a = group(catalog, 'A');
    expect(catalog.createComponent({ name: 'x', groupId: IBUILDER.id }, WIDGETS, ctx).unwrapErr()).toMatchObject({ field: 'groupId' });
    expect(catalog.createComponent({ name: 'x', groupId: a, visibility: ALL }, WIDGETS, ctx).unwrapErr()).toMatchObject({ field: 'visibility' });
    const id = component(catalog, 'x', a);
    expect(catalog.updateComponent(id, { name: 'x', groupId: a, visibility: ALL }, WIDGETS, ctx).unwrapErr()).toMatchObject({ field: 'visibility' });
    expect(catalog.updateComponent(IBUILDER.id, { name: 'x', groupId: a }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentNotFoundError);
  });

  it('keeps its own visibility without a group when none is sent', () => {
    const catalog = open();
    const id = component(catalog, 'x', null, ALL);
    catalog.updateComponent(id, { name: 'y', groupId: null }, WIDGETS, ctx).unwrap();
    expect(catalog.effectiveVisibility(id)).toEqual(ALL);
  });

  it('chooses anew where it is seen when it leaves a group, as on creation', () => {
    const catalog = open();
    const a = group(catalog, 'A', ALL);
    const id = component(catalog, 'x', a);
    expect(catalog.updateComponent(id, { name: 'x', groupId: null }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(VisibilityRequiredError);
    catalog.pullEvents();
    catalog.updateComponent(id, { name: 'x', groupId: null }, [ICONSTRUYE], ctx).unwrap();
    expect(catalog.effectiveVisibility(id)).toEqual(only(ICONSTRUYE));
    expect(events(catalog)).toEqual([
      ['bulletins.component-changed', { componentId: id, componentGroupId: null }],
      ['bulletins.visibility-changed', { componentId: id, visibility: 'SOME', widgetIds: [ICONSTRUYE.id] }],
    ]);
  });

  it('is seen where its group is when it moves into one, and says so only when that changes', () => {
    const catalog = open();
    const [a, b] = [group(catalog, 'A', ALL), group(catalog, 'B', only(ICONSTRUYE))];
    const id = component(catalog, 'x', a);
    catalog.pullEvents();
    catalog.updateComponent(id, { name: 'x', groupId: b }, WIDGETS, ctx).unwrap();
    expect(catalog.effectiveVisibility(id)).toEqual(only(ICONSTRUYE));
    expect(events(catalog).map(([type]) => type)).toEqual(['bulletins.component-changed', 'bulletins.visibility-changed']);
  });

  it('is deleted with its id in the event', () => {
    const catalog = open();
    const id = component(catalog, 'x');
    catalog.pullEvents();
    catalog.deleteComponent(id, false, ctx).unwrap();
    expect([catalog.toSnapshot().components, events(catalog)]).toEqual([[], [['bulletins.component-deleted', { componentId: id, componentGroupId: null }]]]);
    expect(catalog.deleteComponent(id, false, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentNotFoundError);
  });

  it('is reordered inside its group or among the ones without one, with the whole list only', () => {
    const seed = open();
    const a = group(seed, 'A');
    const [x, y] = [component(seed, 'x', a), component(seed, 'y', a)];
    const z = component(seed, 'z');
    const catalog = stored(seed);
    for (const ids of [[x], [x, x], [x, z], [x, y, z]]) expect(catalog.reorderComponents(a, ids).unwrapErr()).toMatchObject({ field: 'componentIds' });
    expect(catalog.reorderComponents(IBUILDER.id, []).unwrapErr()).toMatchObject({ field: 'groupId' });
    catalog.reorderComponents(a, [y, x]).unwrap();
    catalog.reorderComponents(null, [z]).unwrap();
    expect([namesIn(catalog, a), namesIn(catalog, null), events(catalog)]).toEqual([['y', 'x'], ['z'], []]);
  });
});

describe('what a bulletin names is archived, not deleted (ADR-0173 §3)', () => {
  const inUse = () => {
    const catalog = open();
    const system = group(catalog, 'iBuilder');
    const login = component(catalog, 'Ingreso', system);
    const upload = component(catalog, 'Documentos', system);
    catalog.pullEvents();
    return { catalog, system, login, upload };
  };

  it('keeps an archived component to be named, out of the lists, the names, the limits and the order', () => {
    const { catalog, system, login, upload } = inUse();
    catalog.deleteComponent(login, true, ctx).unwrap();
    expect(events(catalog)).toEqual([['bulletins.component-archived', { componentId: login, componentGroupId: system }]]);
    expect([catalog.isActive(login), catalog.isActive(upload), catalog.isActive('nothing')]).toEqual([false, true, false]);
    expect(catalog.effectiveVisibility(login)).toEqual(only(IBUILDER));
    expect(catalog.toSnapshot().components.map((c) => [c.name, c.archived])).toEqual([['Ingreso', true], ['Documentos', false]]);
    expect(catalog.reorderComponents(system, [upload]).isOk()).toBe(true);
    expect(catalog.deleteComponent(login, true, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentNotFoundError);
    expect(catalog.updateComponent(login, { name: 'x', groupId: system }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentNotFoundError);
    for (let i = 0; i < 29; i++) component(catalog, i === 0 ? 'ingreso' : `c${i}`, system);
    expect(catalog.createComponent({ name: 'one more', groupId: system }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ServiceComponentLimitReachedError);
  });

  it('archives a group left with archived components only, and frees its name', () => {
    const { catalog, system, login, upload } = inUse();
    catalog.deleteComponent(login, true, ctx).unwrap();
    expect(catalog.deleteGroup(system, ctx).unwrapErr()).toBeInstanceOf(ComponentGroupNotEmptyError);
    catalog.deleteComponent(upload, false, ctx).unwrap();
    catalog.pullEvents();
    catalog.deleteGroup(system, ctx).unwrap();
    expect(events(catalog)).toEqual([['bulletins.component-group-archived', { componentGroupId: system }]]);
    expect(stored(catalog).toSnapshot().groups).toEqual([{ id: system, name: 'iBuilder', visibility: only(IBUILDER), archived: true }]);
    expect(catalog.effectiveVisibility(login)).toEqual(only(IBUILDER));
    expect(catalog.updateGroup(system, { name: 'x', visibility: ALL }, WIDGETS, ctx).unwrapErr()).toBeInstanceOf(ComponentGroupNotFoundError);
    expect(catalog.createComponent({ name: 'x', groupId: system }, WIDGETS, ctx).unwrapErr()).toEqual(new InvalidServiceCatalogDataError('groupId'));
    const again = group(catalog, 'iBuilder');
    expect(catalog.reorderGroups([again]).isOk()).toBe(true);
  });
});

describe('a product or a product group that is gone (ADR-0173 §3)', () => {
  it('leaves every visibility, and one left with none stays seen in none; a second time changes nothing', () => {
    const catalog = open();
    const a = group(catalog, 'A', only(IBUILDER, ICONSTRUYE));
    const b = group(catalog, 'B', ALL);
    const alone = component(catalog, 'x', null, only(IBUILDER));
    component(catalog, 'inside', b);
    catalog.pullEvents();
    catalog.forgetWidget(IBUILDER, ctx);
    expect(events(catalog)).toEqual([
      ['bulletins.visibility-changed', { componentGroupId: a, visibility: 'SOME', widgetIds: [ICONSTRUYE.id] }],
      ['bulletins.visibility-changed', { componentId: alone, visibility: 'SOME', widgetIds: [] }],
    ]);
    expect(catalog.effectiveVisibility(alone)).toEqual(only());
    const again = stored(catalog);
    again.forgetWidget(IBUILDER, ctx);
    expect([again.hasChanges, events(again)]).toEqual([false, []]);
  });
});

describe('a stored catalog', () => {
  it('reads back as it was written', () => {
    const catalog = open();
    const a = group(catalog, 'A');
    component(catalog, 'x', a);
    component(catalog, 'y');
    const snapshot = catalog.toSnapshot();
    expect(ServiceCatalog.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
  });

  it.each([
    ['a component of a group that is not there', { components: [{ id: '019a0000-0000-7000-8000-000000000001', name: 'x', description: null, groupId: IBUILDER.id, visibility: null, archived: false }] }],
    ['a component without a group and without a visibility', { components: [{ id: '019a0000-0000-7000-8000-000000000001', name: 'x', description: null, groupId: null, visibility: null, archived: false }] }],
  ])('refuses %s', (_, broken) => {
    expect(() => ServiceCatalog.fromSnapshot({ id: TEST_TENANT_ID, version: 1, groups: [], ...broken })).toThrow();
  });
});
