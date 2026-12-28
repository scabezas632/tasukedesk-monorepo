import { describe, expect, it } from 'vitest';
import type { ComponentVisibility, ServiceCatalog } from '@tasuke/sdk';
import { addsWidgets, audienceError, audienceMode, audienceOf, audienceRequest, reordered, seenIn, widensComponent, widgetChoices, widgetKey } from '../service-catalog';

const ibuilder = { kind: 'PRODUCT_GROUP' as const, id: 'g1' };
const agilice = { kind: 'PRODUCT' as const, id: 'p2' };
const widgets: ServiceCatalog['widgets'] = [
  { ...ibuilder, name: 'iBuilder', products: ['Mesa de Ayuda', 'Tecnología'] },
  { ...agilice, name: 'Agilice', products: ['Soporte Agilice'] },
];
const only = (...refs: (typeof ibuilder | typeof agilice)[]): ComponentVisibility => ({ kind: 'SOME', widgets: refs.map(({ kind, id }) => ({ kind, id })) });
const gone = { kind: 'PRODUCT' as const, id: 'gone' };

describe('where a group or a component is seen (ADR-0173 §3)', () => {
  it('says every widget, the names of some, or that none shows it', () => {
    expect(seenIn({ kind: 'ALL' }, widgets)).toEqual({ kind: 'ALL' });
    expect(seenIn(only(agilice, ibuilder), widgets)).toEqual({ kind: 'SOME', names: ['Agilice', 'iBuilder'] });
    expect(seenIn(only(), widgets)).toEqual({ kind: 'NONE' });
  });

  it('keeps a stored widget that is no longer listed, without a name', () => {
    expect(seenIn(only(gone), widgets)).toEqual({ kind: 'SOME', names: [undefined] });
    expect(widgetChoices(widgets, only(gone)).map((choice) => [choice.key, choice.name])).toEqual([[widgetKey(ibuilder), 'iBuilder'], [widgetKey(agilice), 'Agilice'], [widgetKey(gone), undefined]]);
  });

  it('names the products of a widget only when they say more than its name', () => {
    const own = { kind: 'PRODUCT' as const, id: 'p3', name: 'Tasuke', products: ['Tasuke'] };
    expect(widgetChoices([...widgets, own]).map((choice) => choice.products)).toEqual([['Mesa de Ayuda', 'Tecnología'], ['Soporte Agilice'], []]);
  });
});

describe('the question of who sees it (ADR-0173 §3)', () => {
  it('is asked of a new one only when there is more than one widget', () => {
    expect(audienceMode(widgets)).toBe('ASK');
    expect(audienceMode(widgets.slice(0, 1))).toBe('SINGLE');
    expect(audienceMode([])).toBe('NONE');
  });

  it('is asked of a stored one while there is something to choose', () => {
    expect(audienceMode(widgets.slice(0, 1), only())).toBe('ASK');
    expect(audienceMode([], only(gone))).toBe('ASK');
    expect(audienceMode([], only())).toBe('NONE');
  });

  it('preselects nothing on a new one, nor on one that nobody sees', () => {
    expect(audienceOf()).toEqual({ choice: undefined, selected: [] });
    expect(audienceOf(only())).toEqual({ choice: undefined, selected: [] });
    expect(audienceOf(only(agilice))).toEqual({ choice: 'SOME', selected: [widgetKey(agilice)] });
    expect(audienceOf({ kind: 'ALL' })).toEqual({ choice: 'ALL', selected: [] });
  });

  it('needs a choice, and «some» needs a widget', () => {
    expect(audienceError('ASK', { choice: undefined, selected: [] })).toBe('CHOICE');
    expect(audienceError('ASK', { choice: 'SOME', selected: [] })).toBe('WIDGET');
    expect(audienceError('ASK', { choice: 'ALL', selected: [] })).toBeUndefined();
    expect(audienceError('SINGLE', audienceOf())).toBeUndefined();
  });

  it('sends what was chosen, nothing for a new one that was not asked, and the stored one when there is nothing to ask', () => {
    expect(audienceRequest('ASK', { choice: 'ALL', selected: [widgetKey(agilice)] })).toEqual({ kind: 'ALL' });
    expect(audienceRequest('ASK', { choice: 'SOME', selected: [widgetKey(agilice)] })).toEqual(only(agilice));
    expect(audienceRequest('SINGLE', audienceOf())).toBeUndefined();
    expect(audienceRequest('NONE', audienceOf())).toBeUndefined();
    expect(audienceRequest('NONE', audienceOf(only()), only())).toEqual(only());
  });

  it('leaves one that nobody sees as it is while nothing is chosen', () => {
    expect(audienceError('ASK', audienceOf(only()), only())).toBeUndefined();
    expect(audienceRequest('ASK', audienceOf(only()), only())).toEqual(only());
    expect(audienceError('ASK', { choice: 'SOME', selected: [] }, only())).toBe('WIDGET');
    expect(audienceError('ASK', { choice: undefined, selected: [] }, only(agilice))).toBe('CHOICE');
  });

  it('knows when a change shows it to more widgets', () => {
    expect(addsWidgets(only(ibuilder), { choice: 'SOME', selected: [widgetKey(ibuilder), widgetKey(agilice)] })).toBe(true);
    expect(addsWidgets(only(ibuilder), { choice: 'ALL', selected: [] })).toBe(true);
    expect(addsWidgets(only(ibuilder, agilice), { choice: 'SOME', selected: [widgetKey(agilice)] })).toBe(false);
    expect(addsWidgets({ kind: 'ALL' }, { choice: 'ALL', selected: [] })).toBe(false);
  });
});

describe('a change of a component that shows it to more customers', () => {
  const group = (id: string, visibility: ComponentVisibility) => ({ id, name: id, visibility, onStatusPage: false, state: 'OPERATIONAL' as const, components: [] });
  const catalog: ServiceCatalog = {
    widgets,
    groups: [group('mine', only(ibuilder)), group('other', only(agilice)), group('everyone', { kind: 'ALL' })],
    components: [],
    ungroupedOnStatusPage: false,
  };
  const grouped = { id: 'c1', name: 'Ingreso', state: 'OPERATIONAL' as const };
  const loose = { ...grouped, visibility: only(ibuilder) };
  const none = { choice: undefined, selected: [] };

  it('is one that moves to a group seen where it was not', () => {
    expect(widensComponent(catalog, grouped, 'mine', 'other', none)).toBe(true);
    expect(widensComponent(catalog, grouped, 'mine', 'everyone', none)).toBe(true);
    expect(widensComponent(catalog, loose, null, 'mine', none)).toBe(false);
    expect(widensComponent(catalog, grouped, 'everyone', 'other', none)).toBe(false);
  });

  it('is one that leaves its group, or changes its own visibility, to add a widget', () => {
    expect(widensComponent(catalog, grouped, 'mine', null, { choice: 'SOME', selected: [widgetKey(agilice)] })).toBe(true);
    expect(widensComponent(catalog, grouped, 'mine', null, { choice: 'SOME', selected: [widgetKey(ibuilder)] })).toBe(false);
    expect(widensComponent(catalog, loose, null, null, { choice: 'ALL', selected: [] })).toBe(true);
    expect(widensComponent(catalog, loose, null, null, { choice: 'SOME', selected: [widgetKey(ibuilder)] })).toBe(false);
  });

  it('counts the only widget a component gets without being asked', () => {
    const single = { ...catalog, widgets: [widgets[1]!] };
    expect(widensComponent(single, grouped, 'mine', null, none)).toBe(true);
    expect(widensComponent({ ...catalog, widgets: [] }, grouped, 'mine', null, none)).toBe(false);
  });

  it('is one that moves to where a public page shows it, unless it was in that page already', () => {
    const [everyone, open] = [{ kind: 'ALL' as const }, ['open', 'open too']];
    const pages = { ...catalog, groups: ['closed', ...open].map((id) => ({ ...group(id, everyone), onStatusPage: open.includes(id) })), ungroupedOnStatusPage: true };
    const widens = (from: string | null, to: string | null, of: ServiceCatalog = pages) => widensComponent(of, from === null ? { ...grouped, visibility: everyone } : grouped, from, to, { choice: 'ALL', selected: [] });
    expect([widens('closed', 'open'), widens('open', 'open too'), widens(null, 'open'), widens('closed', null)]).toEqual([true, true, true, true]);
    expect([widens('open', 'open'), widens('open', 'closed'), widens(null, null)]).toEqual([false, false, false]);
    // Those without a group show only in the general page, which showed it already with the other groups.
    expect(widens('open', null)).toBe(false);
    expect(widens('closed', null, { ...pages, ungroupedOnStatusPage: false })).toBe(false);
  });
});

describe('reordering', () => {
  it('moves one a place, and not past the ends', () => {
    const list = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
    expect(reordered(list, 'a', 1)?.map((entry) => entry.id)).toEqual(['b', 'a', 'c']);
    expect(reordered(list, 'a', -1)).toBeUndefined();
    expect(reordered(list, 'c', 1)).toBeUndefined();
  });
});
