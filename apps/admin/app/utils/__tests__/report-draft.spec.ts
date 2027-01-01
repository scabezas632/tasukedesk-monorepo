import { describe, expect, it } from 'vitest';
import type { CustomField, ReportFilter } from '@tasuke/sdk';
import { i18n } from '../../test-support/setup';
import { reportCard } from '../../test-support/reports';
import { EMPTY_DIRECTORY } from '../directory';
import { cardGallery, cardProblem, computedBy, daysOf, draftOf, filterDimensions, filterValues, groupingChoices, newCard, newDraft, NONE_VALUE, requestOf, sameDraft, shapeFits, withFilter, withGrouping, withMeasure } from '../report-draft';
import type { DraftAlias, DraftCard, DraftSources } from '../report-draft';

const FIELD = '5f1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const t = (key: string, params: Record<string, unknown> = {}): string => i18n.global.t(key, params);
const field = (content: Partial<CustomField>): CustomField => ({ id: FIELD, label: 'Módulo', type: 'SELECT', archived: false, options: [{ value: 'bodega', label: 'Bodega' }], ...content }) as CustomField;
const sources = (content: Partial<DraftSources> = {}): DraftSources => ({ directory: EMPTY_DIRECTORY, fields: [], products: [], aliases: [], ...content });
const alias = (id: string, label: string, groupId: string, groupName: string, content: Partial<DraftAlias> = {}): DraftAlias => ({ id, label, groupId, groupName, available: true, ...content });
const card = (content: Parameters<typeof reportCard>[0] = {}) => ({ ...reportCard(content), key: 'k' });

describe('a card that is being written', () => {
  it('starts as something that can already be drawn', () => {
    expect(newCard('new-1', [])).toEqual({ key: 'new-1', title: '', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TIME', step: 'WEEK' }], filters: [], shape: 'BARS', place: { x: 0, y: 0, w: 12, h: 9 } });
  });

  it.each(['PRODUCT', 'ORGANIZATION'] as const)('comes from a list of them, each one something the API takes, under a name of its own (%s)', (scope) => {
    const kinds = cardGallery(scope).flatMap((group) => group.kinds);
    for (const { kind, content } of kinds) {
      const made = { ...newCard(kind, [card()], content), title: t(`analytics.dashboards.editor.gallery.kinds.${kind}`) };
      expect(made.title).not.toContain('gallery.kinds');
      expect(cardProblem(made)).toBeUndefined();
      expect(shapeFits(made.shape, made.groupings)).toBe(true);
      expect(withMeasure(made, made.measure, scope)).toEqual(made);
      expect(made.place).toMatchObject({ x: 0, y: 8 });
    }
    expect(new Set(kinds.map(({ kind }) => kind)).size).toBe(kinds.length);
  });

  it('is asked for again only when what it computes changes', () => {
    const asked = computedBy(card(), 30);
    expect(computedBy(card({ title: 'Otro', shape: 'TABLE', place: { x: 5, y: 5, w: 6, h: 6 } }), 30)).toBe(asked);
    expect(computedBy(card({ filters: [{ by: 'SOURCE', values: [] }] }), 30)).toBe(asked);
    expect(computedBy(card({ filters: [{ by: 'SOURCE', values: ['WEB'] }] }), 30)).not.toBe(asked);
    expect(computedBy(card(), 31)).not.toBe(asked);
  });

  it('asks which hours only of a time', () => {
    const timed = withMeasure(card(), 'RESOLUTION_TIME');
    expect(timed.hours).toBe('BUSINESS');
    expect(withMeasure({ ...timed, hours: 'ELAPSED' }, 'FIRST_RESPONSE_TIME').hours).toBe('ELAPSED');
    expect(withMeasure(timed, 'TICKETS_OPEN').hours).toBeNull();
  });

  it('keeps of its groupings and filters what the new measure can be told by, and a shape they can be drawn in', () => {
    const before = card({ groupings: [{ by: 'TIME', step: 'DAY' }, { by: 'TOPIC' }], filters: [{ by: 'PRIORITY', values: ['HIGH'] }], shape: 'LINE' });
    expect(withMeasure(before, 'ESCALATIONS_OPENED')).toMatchObject({ groupings: [{ by: 'TIME', step: 'DAY' }], filters: [], shape: 'LINE' });
    expect(withMeasure(card({ groupings: [{ by: 'TOPIC' }], shape: 'BARS' }), 'REQUESTS_SENT')).toMatchObject({ groupings: [], shape: 'FIGURE' });
    expect(withMeasure(card({ groupings: [{ by: 'TOPIC' }], shape: 'TABLE' }), 'REQUESTS_SENT')).toMatchObject({ groupings: [], shape: 'TABLE' });
  });

  it('changes, adds and takes away a grouping, and never groups twice by the same', () => {
    const two = card({ groupings: [{ by: 'TIME', step: 'DAY' }, { by: 'TOPIC' }], shape: 'LINE' });
    expect(withGrouping(two, 0, 'TIME:MONTH').groupings).toEqual([{ by: 'TIME', step: 'MONTH' }, { by: 'TOPIC' }]);
    expect(withGrouping(two, 0, 'TOPIC')).toMatchObject({ groupings: [{ by: 'TOPIC' }], shape: 'BARS' });
    expect(withGrouping(two, 0, '')).toMatchObject({ groupings: [{ by: 'TOPIC' }], shape: 'BARS' });
    expect(withGrouping(card(), 0, '')).toMatchObject({ groupings: [], shape: 'FIGURE' });
    expect(withGrouping(card({ groupings: [], shape: 'FIGURE' }), 0, `CUSTOM_FIELD:${FIELD}`)).toMatchObject({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: FIELD }], shape: 'BARS' });
    expect(withGrouping(card(), 1, 'SOURCE').groupings).toEqual([{ by: 'TOPIC' }, { by: 'SOURCE' }]);
  });

  it('is a figure only without groupings, and a line only over time', () => {
    const shapes = (groupings: ReturnType<typeof card>['groupings']) => (['FIGURE', 'BARS', 'LINE', 'TABLE'] as const).filter((shape) => shapeFits(shape, groupings));
    expect(shapes([])).toEqual(['FIGURE', 'TABLE']);
    expect(shapes([{ by: 'TOPIC' }])).toEqual(['BARS', 'TABLE']);
    expect(shapes([{ by: 'TIME', step: 'DAY' }, { by: 'TOPIC' }])).toEqual(['BARS', 'LINE', 'TABLE']);
  });

  it('needs a title, and a value in each filter', () => {
    expect(cardProblem(card())).toBeUndefined();
    expect(cardProblem(card({ title: '  ' }))).toBe('title');
    expect(cardProblem(card({ filters: [{ by: 'SOURCE', values: [] }] }))).toBe('filters');
  });
});

describe('what a card is grouped and filtered by', () => {
  it('offers the time only first, never what the other grouping has, and the fields with a closed set of answers', () => {
    const fields = [field({}), field({ id: 'text', type: 'TEXT', label: 'Detalle' }), field({ id: 'old', label: 'Antiguo', archived: true })];
    const of = (index: 0 | 1, content = {}) => groupingChoices(card(content), index, sources({ fields }), t).map(({ value }) => value);
    expect(of(0, { groupings: [{ by: 'TOPIC' }, { by: 'SOURCE' }] })).toEqual(['TIME:DAY', 'TIME:WEEK', 'TIME:MONTH', 'STATUS', 'STATUS_CATEGORY', 'PRIORITY', 'TOPIC', 'ASSIGNEE', 'COMPANY', 'TAG', `CUSTOM_FIELD:${FIELD}`]);
    expect(of(1)).toEqual(['STATUS', 'STATUS_CATEGORY', 'PRIORITY', 'ASSIGNEE', 'COMPANY', 'SOURCE', 'TAG', `CUSTOM_FIELD:${FIELD}`]);
    expect(of(1, { measure: 'ESCALATIONS_OPENED', groupings: [{ by: 'TIME', step: 'DAY' }] })).toEqual(['TEAM']);
  });

  it('still names the archived field a card already uses, and one that is gone', () => {
    const used = card({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: 'old' }] });
    expect(groupingChoices(used, 0, sources({ fields: [field({ id: 'old', label: 'Antiguo', archived: true })] }), t).at(-1)).toMatchObject({ value: 'CUSTOM_FIELD:old', label: 'Antiguo' });
    expect(groupingChoices(used, 0, sources(), t).at(-1)).toMatchObject({ value: 'CUSTOM_FIELD:old', label: 'Ya no existe' });
  });

  it('filters by anything but the time, once each', () => {
    expect(filterDimensions(card({ measure: 'REQUESTS_SENT' }), sources(), t)).toEqual([{ value: 'PRODUCT', label: 'Producto relacionado' }]);
    expect(filterDimensions(card({ measure: 'REQUESTS_SENT', filters: [{ by: 'PRODUCT', values: ['p2'] }] }), sources(), t)).toEqual([]);
  });

  it('names the values of a filter, with the tickets that have none where there may be some', () => {
    const topics = [{ id: 'a', name: 'Pagos', archived: false, parentTopicId: null, depth: 1 }, { id: 'b', name: 'Facturas', archived: false, parentTopicId: 'a', depth: 2 }];
    const directory = { ...EMPTY_DIRECTORY, topics: topics as never, statuses: [{ id: 's1', name: 'En análisis', archived: false }, { id: 's2', name: 'Viejo', archived: true }] as never };
    expect(filterValues({ by: 'TOPIC', values: [] }, sources({ directory }), t)).toEqual([{ value: NONE_VALUE, label: 'Sin tema' }, { value: 'a', label: 'Pagos' }, { value: 'b', label: 'Pagos › Facturas' }]);
    expect(filterValues({ by: 'STATUS', values: [] }, sources({ directory }), t).map(({ label }) => label)).toEqual(['En análisis']);
    expect(filterValues({ by: 'STATUS', values: ['s2', 'gone'] }, sources({ directory }), t).map(({ label }) => label)).toEqual(['En análisis', 'Viejo', 'Ya no existe']);
    expect(filterValues({ by: 'PRIORITY', values: [] }, sources(), t).map(({ label }) => label)).toEqual(['Urgente', 'Alta', 'Normal', 'Baja']);
    expect(filterValues({ by: 'CUSTOM_FIELD', fieldId: FIELD, values: [] }, sources({ fields: [field({})] }), t).map(({ label }) => label)).toEqual(['Sin respuesta', 'Bodega']);
    expect(filterValues({ by: 'CUSTOM_FIELD', fieldId: FIELD, values: [] }, sources({ fields: [field({ type: 'CHECKBOX', options: [] })] }), t).map(({ value }) => value)).toEqual([NONE_VALUE, 'true', 'false']);
  });

  it('sets the values of a filter, adds one and takes it away', () => {
    const added = withFilter(card(), 'TOPIC', []);
    expect(added.filters).toEqual([{ by: 'TOPIC', values: [] }]);
    expect(withFilter(added, 'TOPIC', [NONE_VALUE, 'a']).filters).toEqual([{ by: 'TOPIC', values: [null, 'a'] }]);
    expect(withFilter(added, `CUSTOM_FIELD:${FIELD}`, ['x']).filters).toEqual([{ by: 'TOPIC', values: [] }, { by: 'CUSTOM_FIELD', fieldId: FIELD, values: ['x'] }]);
    expect(withFilter(added, 'TOPIC', undefined).filters).toEqual([]);
  });
});

describe('the group and the alias of the widget (ADR-0116 §15)', () => {
  const aliases = [alias('a1', 'Cobros', 'g1', 'Suite'), alias('a2', 'Firma', 'g1', 'Suite', { available: false }), alias('a3', 'Cobros', 'g2', 'Terreno')];

  it('tell the tickets apart, and nothing else', () => {
    const of = (measure: DraftCard['measure']) => filterDimensions(card({ measure, filters: [] }), sources({ aliases }), t);
    expect(of('TICKETS_CREATED')).toEqual(expect.arrayContaining([{ value: 'PRODUCT_GROUP', label: 'Grupo de productos' }, { value: 'ALIAS', label: 'Alias del widget' }]));
    expect(of('ESCALATIONS_OPENED').map(({ value }) => value)).toEqual(['TEAM']);
  });

  it('are not offered without an alias to choose, unless the card names them already', () => {
    const of = (content = {}) => groupingChoices(card({ groupings: [], ...content }), 0, sources(), t).map(({ value }) => value);
    expect(of()).not.toEqual(expect.arrayContaining(['PRODUCT_GROUP']));
    expect(of()).not.toEqual(expect.arrayContaining(['ALIAS']));
    expect(of({ groupings: [{ by: 'ALIAS' }] })).toEqual(expect.arrayContaining(['ALIAS']));
  });

  it('are chosen once each, an alias with its group and whether the widget offers it, and none of them too', () => {
    expect(filterValues({ by: 'PRODUCT_GROUP', values: [] }, sources({ aliases }), t)).toEqual([{ value: NONE_VALUE, label: 'Sin grupo' }, { value: 'g1', label: 'Suite' }, { value: 'g2', label: 'Terreno' }]);
    expect(filterValues({ by: 'ALIAS', values: ['gone'] }, sources({ aliases }), t).map(({ label }) => label)).toEqual(['Sin alias', 'Cobros · Suite', 'Firma · Suite (no disponible)', 'Cobros · Terreno', 'Ya no está en uso']);
  });

  it('say of a group with no alias left here that it is not in use, not that it is gone: it may still exist', () => {
    expect(filterValues({ by: 'PRODUCT_GROUP', values: ['g9'] }, sources({ aliases }), t).at(-1)).toEqual({ value: 'g9', label: 'Ya no está en uso' });
  });
});

describe('a card over several products (ADR-0192 §8)', () => {
  const north = { id: 'n', name: 'Norte' };
  const south = { id: 's', name: 'Sur' };
  const west = { id: 'w', name: 'Oeste' };
  const teams = [{ id: 't1', name: 'Soporte', productId: 'n' }, { id: 't2', name: 'Soporte', productId: 's' }, { id: 't3', name: 'Obras', productId: 'w' }];
  const several = (content: Partial<DraftSources> = {}) => sources({ products: [north, south, west], reported: [south, north], directory: { ...EMPTY_DIRECTORY, teams: teams as never }, ...content });

  it('is told apart only by what means the same in every product', () => {
    const of = (measure: DraftCard['measure']) => groupingChoices(card({ measure, groupings: [] }), 1, several({ fields: [field({})] }), t).map(({ value }) => value);
    expect(of('TICKETS_CREATED')).toEqual(['OWN_PRODUCT', 'STATUS_CATEGORY', 'PRIORITY', 'COMPANY', 'SOURCE', `CUSTOM_FIELD:${FIELD}`]);
    expect(of('ESCALATIONS_OPENED')).toEqual(['OWN_PRODUCT', 'TEAM']);
    expect(groupingChoices(card({ measure: 'REQUESTS_SENT', groupings: [] }), 1, several(), t)).toEqual([{ value: 'OWN_PRODUCT', label: 'Producto' }, { value: 'PRODUCT', label: 'Producto relacionado' }]);
  });

  it('keeps with another measure what that one can be told by there', () => {
    const before = card({ groupings: [{ by: 'OWN_PRODUCT' }, { by: 'PRIORITY' }], filters: [{ by: 'OWN_PRODUCT', values: ['n'] }] });
    expect(withMeasure(before, 'ESCALATIONS_OPENED', 'ORGANIZATION')).toMatchObject({ groupings: [{ by: 'OWN_PRODUCT' }], filters: [{ by: 'OWN_PRODUCT', values: ['n'] }] });
    expect(withMeasure(before, 'ESCALATIONS_OPENED')).toMatchObject({ groupings: [], filters: [] });
  });

  it('filters by the products of the dashboard, and by a team with the name of its product', () => {
    const labels = (filter: ReportFilter) => filterValues(filter, several(), t).map(({ label }) => label);
    expect(labels({ by: 'OWN_PRODUCT', values: [] })).toEqual(['Norte', 'Sur']);
    expect(labels({ by: 'PRODUCT', values: [] })).toEqual(['Norte', 'Oeste', 'Sur']);
    expect(labels({ by: 'TEAM', values: [] })).toEqual(['Soporte (Norte)', 'Soporte (Sur)']);
  });

  it('offers the groups and the aliases of its products, and no other', () => {
    const aliases = [alias('a1', 'Cobros', 'g1', 'Suite', { productId: 'n' }), alias('a3', 'Obras', 'g2', 'Terreno', { productId: 'w' })];
    const values = (filter: ReportFilter) => filterValues(filter, several({ aliases }), t).map(({ value }) => value);
    expect(groupingChoices(card({ groupings: [] }), 1, several({ aliases }), t).map(({ value }) => value)).toEqual(expect.arrayContaining(['PRODUCT_GROUP', 'ALIAS']));
    expect(values({ by: 'PRODUCT_GROUP', values: [] })).toEqual([NONE_VALUE, 'g1']);
    expect(values({ by: 'ALIAS', values: ['a3'] })).toEqual([NONE_VALUE, 'a1', 'a3']);
  });

  it('still names what it filters by when its product leaves the dashboard, so that it can be taken out', () => {
    const labels = (filter: ReportFilter) => filterValues(filter, several(), t).map(({ label }) => label);
    expect(labels({ by: 'OWN_PRODUCT', values: ['w'] })).toEqual(['Norte', 'Oeste', 'Sur']);
    expect(labels({ by: 'TEAM', values: ['t3', 'gone'] })).toEqual(['Obras (Oeste)', 'Soporte (Norte)', 'Soporte (Sur)', 'Ya no existe']);
  });

  it('is computed again when the products change', () => {
    expect(computedBy(card(), 30, ['n', 's'])).not.toBe(computedBy(card(), 30, ['n', 'w']));
  });
});

describe('a dashboard that is being written', () => {
  const stored = { id: 'd', productId: 'p', name: 'Soporte', periodDays: 7, minimumRole: 'AGENT' as const, version: 3, createdAt: '', updatedAt: '', cards: [reportCard()] };

  it('is sent whole, each card with its id only when the API gave it one', () => {
    const draft = draftOf(stored);
    expect(requestOf({ ...draft, name: ' Soporte ', cards: [...draft.cards, { ...newCard('new-1', draft.cards), title: 'Otra ' }] })).toEqual({
      name: 'Soporte',
      periodDays: 7,
      minimumRole: 'AGENT',
      cards: [reportCard(), { title: 'Otra', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TIME', step: 'WEEK' }], filters: [], shape: 'BARS', place: { x: 0, y: 8, w: 12, h: 9 } }],
    });
  });

  it('names its products only when it is of several', () => {
    const draft = draftOf({ ...stored, productIds: ['n', 's'] });
    expect(draft.productIds).toEqual(['n', 's']);
    expect(requestOf(draft)).toMatchObject({ productIds: ['n', 's'], name: 'Soporte' });
    expect(requestOf(draftOf(stored))).not.toHaveProperty('productIds');
    expect(sameDraft(draft, { ...draft, productIds: ['s', 'n'] })).toBe(false);
  });

  it('knows what changed', () => {
    const draft = draftOf(stored);
    expect(sameDraft(draft, draftOf(stored))).toBe(true);
    expect(sameDraft(draft, { ...draft, periodDays: '8' })).toBe(false);
    expect(sameDraft(newDraft(), newDraft())).toBe(true);
  });

  it('opens with a whole number of days, from 1 to 366', () => {
    expect(['1', ' 30 ', '366', '0', '367', '1.5', '', 'x'].map(daysOf)).toEqual([1, 30, 366, undefined, undefined, undefined, undefined, undefined]);
  });
});
