import { describe, expect, it } from 'vitest';
import {
  createOrganizationReportDashboardRequestSchema,
  createReportDashboardRequestSchema,
  previewOrganizationReportCardRequestSchema,
  previewReportCardRequestSchema,
  reportCardResultQuerySchema,
  reportCardResultSchema,
  reportCardTicketsQuerySchema,
  reportDashboardSchema,
  updateOrganizationReportDashboardRequestSchema,
  updateReportDashboardRequestSchema,
} from '../report-dashboards.js';

const [ID, FIELD] = ['00000000-0000-7000-8000-0000000000b1', '00000000-0000-7000-8000-0000000000f1'];
const definition = { title: 'Created by topic', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'BARS' };
const card = { ...definition, place: { x: 0, y: 0, w: 12, h: 8 } };
const dashboard = { name: 'General', periodDays: 30, minimumRole: 'SUPERVISOR', cards: [card] };
const days = { from: '2026-12-01', to: '2026-12-31' };

describe('the report dashboards contract (ADR-0192)', () => {
  it('takes a dashboard with its cards, the known ones by their id, and a version when it is saved', () => {
    expect(createReportDashboardRequestSchema.parse(dashboard)).toEqual(dashboard);
    const edited = { ...dashboard, cards: [{ ...card, id: ID }, card], expectedVersion: 3 };
    expect(updateReportDashboardRequestSchema.parse(edited)).toEqual(edited);
    expect(updateReportDashboardRequestSchema.safeParse(dashboard).success).toBe(false);
  });

  it('takes one of several products, by their ids, and a card tried over them (§8)', () => {
    const ofSeveral = { ...dashboard, productIds: [ID, FIELD], cards: [{ ...card, groupings: [{ by: 'OWN_PRODUCT' }] }] };
    expect(createOrganizationReportDashboardRequestSchema.parse(ofSeveral)).toEqual(ofSeveral);
    expect(updateOrganizationReportDashboardRequestSchema.parse({ ...ofSeveral, expectedVersion: 2 })).toMatchObject({ productIds: [ID, FIELD], expectedVersion: 2 });
    expect(previewOrganizationReportCardRequestSchema.parse({ ...days, productIds: [ID], card: definition })).toMatchObject({ productIds: [ID] });
    for (const productIds of [undefined, [], ['iBuilder']]) expect(createOrganizationReportDashboardRequestSchema.safeParse({ ...ofSeveral, productIds }).success).toBe(false);
    expect(createReportDashboardRequestSchema.safeParse(ofSeveral).success).toBe(false);
    expect(previewOrganizationReportCardRequestSchema.safeParse({ from: days.to, to: days.from, productIds: [ID], card: definition }).success).toBe(false);
  });

  it('takes every kind of grouping and filter', () => {
    const groupings = [{ by: 'TIME', step: 'WEEK' }, { by: 'CUSTOM_FIELD', fieldId: FIELD }];
    const filters = [{ by: 'PRIORITY', values: ['HIGH'] }, { by: 'PRODUCT_GROUP', values: [ID] }, { by: 'ALIAS', values: [ID, null] }, { by: 'TOPIC', values: [null, ID] }, { by: 'CUSTOM_FIELD', fieldId: FIELD, values: ['north'] }];
    const full = { ...definition, groupings, filters, shape: 'LINE' };
    expect(previewReportCardRequestSchema.parse({ ...days, card: full }).card).toEqual(full);
  });

  it.each([
    ['a grouping that does not exist', { groupings: [{ by: 'CONTACT' }] }],
    ['a time without its step', { groupings: [{ by: 'TIME' }] }],
    ['a custom field without its id', { groupings: [{ by: 'CUSTOM_FIELD' }] }],
    ['a filter by the time', { filters: [{ by: 'TIME', values: ['2026-12-01'] }] }],
    ['three groupings', { groupings: [{ by: 'TOPIC' }, { by: 'PRIORITY' }, { by: 'SOURCE' }] }],
    ['a measure that does not exist', { measure: 'SATISFACTION' }],
    ['no title', { title: '  ' }],
    ['something nobody declared', { query: '{}' }],
    ['no place', { place: undefined }],
    ['a place past the last column', { place: { x: 13, y: 0, w: 12, h: 8 } }],
  ])('refuses %s', (_, over) => {
    expect(createReportDashboardRequestSchema.safeParse({ ...dashboard, cards: [{ ...card, ...over }] }).success).toBe(false);
  });

  it('tries a card without a place: what it shows does not depend on where it is', () => {
    expect(previewReportCardRequestSchema.safeParse({ ...days, card }).success).toBe(false);
  });

  it.each([
    [{ from: '2026-01-01', to: '2026-01-01' }, true],
    [{ from: '2028-01-01', to: '2028-12-31' }, true], // a leap year: 366 days, both included
    [{ from: '2026-01-01', to: '2027-01-01' }, true],
    [{ from: '2026-01-01', to: '2027-01-02' }, false],
    [{ from: '2026-01-02', to: '2026-01-01' }, false],
    [{ from: '1999-12-31', to: '2000-01-01' }, false],
    [{ from: '2026-02-29', to: '2026-03-01' }, false],
    [{ from: '2026-01-01T00:00:00.000Z', to: '2026-01-02' }, false],
    [{ from: '2026-01-01' }, false],
  ])('the period %o is taken: %s', (period, taken) => {
    expect(reportCardResultQuerySchema.safeParse(period).success).toBe(taken);
    expect(reportCardTicketsQuerySchema.safeParse(period).success).toBe(taken);
    expect(previewReportCardRequestSchema.safeParse({ ...period, card: definition }).success).toBe(taken);
  });

  it('asks for the tickets of a group a page at a time, as the text of a query', () => {
    expect(reportCardTicketsQuerySchema.parse({ ...days, group: '[null]', limit: '50', cursor: 'abc' })).toEqual({ ...days, group: '[null]', limit: 50, cursor: 'abc' });
    expect(reportCardTicketsQuerySchema.safeParse({ ...days, limit: '101' }).success).toBe(false);
  });

  it('answers a dashboard, and the figures of a card of any kind', () => {
    const read = { id: ID, version: 1, productId: ID, ...dashboard, cards: [{ id: ID, ...card }], createdAt: '2026-12-31T12:00:00.000Z', updatedAt: '2026-12-31T12:00:00.000Z' };
    expect(reportDashboardSchema.parse(read)).toEqual(read);
    const group = { id: '["x"]', keys: [{ kind: 'VALUE', value: ID, name: 'Billing' }] };
    const result = {
      ...days,
      timeZone: 'America/Santiago',
      measure: 'RESOLUTION_TIME',
      hours: 'BUSINESS',
      groupings: [{ by: 'CUSTOM_FIELD', fieldId: FIELD, name: 'Zone', type: 'SELECT' }],
      missing: [],
      figures: {
        total: { count: 2, medianSeconds: 60, averageSeconds: 90, totalSeconds: 180 },
        groups: [{ ...group, figures: { count: 0, medianSeconds: null, averageSeconds: null, totalSeconds: null } }],
        groupsLeftOut: 0,
        chart: [{ ...group, figures: { count: 4, met: 1, breached: 3, percentage: 25 } }],
        overlaps: false,
        importedLeftOut: true,
      },
    };
    expect(reportCardResultSchema.parse(result)).toEqual(result);
    const lost = { ...result, groupings: [{ by: 'CUSTOM_FIELD', fieldId: FIELD }], missing: [{ part: 'GROUPING', by: 'CUSTOM_FIELD', fieldId: FIELD }], figures: null };
    expect(reportCardResultSchema.parse(lost)).toEqual(lost);
  });
});
