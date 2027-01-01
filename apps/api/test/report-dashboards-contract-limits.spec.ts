import * as contracts from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import * as organization from '../src/analytics/domain/organization-report-dashboard.js';
import * as card from '../src/analytics/domain/report-card.js';
import * as dashboard from '../src/analytics/domain/report-dashboard.js';
import { ProductRole } from '../src/shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { inColumn } from './support/report-cards.js';
import { TEST_TENANT_ID } from './support/tenant.js';

/** The contracts cannot import the domain, so the sets and the numbers of ADR-0192 are written twice: this ties one to the other. */
describe('the limits of the report dashboards contracts are the limits of the domain', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const CARD: card.ReportCardInput = { title: 'Open', measure: 'TICKETS_OPEN', hours: null, groupings: [], filters: [], shape: 'FIGURE', place: { x: 0, y: 0, w: 12, h: 8 } };
  const GENERAL: dashboard.ReportDashboardContent = { name: 'General', periodDays: 30, minimumRole: 'SUPERVISOR', cards: [CARD] };
  const taken = (content: dashboard.ReportDashboardContent) => [
    dashboard.ReportDashboard.create('00000000-0000-7000-8000-0000000000aa', content, ctx).isOk(),
    contracts.createReportDashboardRequestSchema.safeParse(content).success,
  ];

  it('the same measures, dimensions, roles and numbers', () => {
    expect(contracts.reportMeasureSchema.options).toEqual(card.REPORT_MEASURES);
    for (const by of card.REPORT_DIMENSIONS) {
      const grouping = by === 'TIME' ? { by, step: 'DAY' } : by === 'CUSTOM_FIELD' ? { by, fieldId: '00000000-0000-7000-8000-0000000000f1' } : { by };
      expect(contracts.reportGroupingSchema.safeParse(grouping).success, by).toBe(true);
    }
    for (const minimumRole of Object.values(ProductRole)) expect(taken({ ...GENERAL, minimumRole })).toEqual([true, true]);
    expect([contracts.MAX_REPORT_DASHBOARDS, contracts.MAX_REPORT_DASHBOARD_CARDS, contracts.MAX_REPORT_PERIOD_DAYS, contracts.MAX_REPORT_GROUPINGS, contracts.MAX_REPORT_FILTERS, contracts.MAX_REPORT_FILTER_VALUES, contracts.REPORT_GRID_COLUMNS, contracts.MAX_REPORT_CARD_ROWS, contracts.MAX_REPORT_GRID_ROWS, contracts.MIN_REPORT_CARD_SIZE]).toEqual([
      dashboard.MAX_REPORT_DASHBOARDS, dashboard.MAX_REPORT_DASHBOARD_CARDS, dashboard.MAX_REPORT_PERIOD_DAYS, card.MAX_REPORT_GROUPINGS, card.MAX_REPORT_FILTERS, card.MAX_REPORT_FILTER_VALUES,
      card.REPORT_GRID_COLUMNS, card.MAX_REPORT_CARD_ROWS, card.MAX_REPORT_GRID_ROWS, card.MIN_REPORT_CARD_SIZE,
    ]);
  });

  it.each([
    ['', false],
    ['  ', false],
    ['x'.repeat(80), true],
    ['x'.repeat(81), false],
    [`  ${'x'.repeat(80)}\n`, true],
    [`${'x'.repeat(79)}é`, true],
  ])('the name and the title %j are taken by both: %s', (text, accepted) => {
    expect(taken({ ...GENERAL, name: text })).toEqual([accepted, accepted]);
    expect(taken({ ...GENERAL, cards: [{ ...CARD, title: text }] })).toEqual([accepted, accepted]);
  });

  it.each([
    [0, false],
    [1, true],
    [366, true],
    [367, false],
    [1.5, false],
  ])('a period of %s days is taken by both: %s', (periodDays, accepted) => {
    expect(taken({ ...GENERAL, periodDays })).toEqual([accepted, accepted]);
  });

  it.each([
    [{ x: 20, y: 0, w: 4, h: 3 }, true],
    [{ x: 0, y: 0, w: 24, h: 24 }, true],
    [{ x: 0, y: 592, w: 12, h: 8 }, true],
    [{ x: 21, y: 0, w: 4, h: 3 }, false],
    [{ x: 0, y: 593, w: 12, h: 8 }, false],
    [{ x: 0, y: 0, w: 3, h: 3 }, false],
    [{ x: 0, y: 0, w: 4, h: 2 }, false],
    [{ x: 0, y: 0, w: 12, h: 25 }, false],
    [{ x: 0.5, y: 0, w: 12, h: 8 }, false],
    [{ x: -1, y: 0, w: 12, h: 8 }, false],
  ])('the place %j is taken by both: %s', (place, accepted) => {
    expect(taken({ ...GENERAL, cards: [{ ...CARD, place }] })).toEqual([accepted, accepted]);
  });

  it('as many products and dashboards of the organization (§8)', () => {
    const productIds = (many: number) => Array.from({ length: many }, (_, n) => `00000000-0000-7000-8000-00000000a${n.toString(16).padStart(3, '0')}`);
    const both = (many: number) => [
      organization.OrganizationReportDashboard.create({ ...GENERAL, productIds: productIds(many) }, ctx).isOk(),
      contracts.createOrganizationReportDashboardRequestSchema.safeParse({ ...GENERAL, productIds: productIds(many) }).success,
    ];
    expect([both(2), both(50), both(51), both(0)]).toEqual([[true, true], [true, true], [false, false], [false, false]]);
    // One alone is for what is left of a dashboard (ADR-0115 §3), which the domain knows.
    expect(both(1)).toEqual([false, true]);
    expect([contracts.MIN_REPORTED_PRODUCTS, contracts.MAX_REPORTED_PRODUCTS, contracts.MAX_ORGANIZATION_REPORT_DASHBOARDS]).toEqual([
      organization.MIN_REPORTED_PRODUCTS, organization.MAX_REPORTED_PRODUCTS, organization.MAX_ORGANIZATION_REPORT_DASHBOARDS,
    ]);
  });

  it('as many cards, filters, values and characters of an option', () => {
    const cards = (many: number) => inColumn(Array.from({ length: many }, () => CARD));
    expect(taken({ ...GENERAL, cards: cards(12) })).toEqual([true, true]);
    expect(taken({ ...GENERAL, cards: cards(13) })).toEqual([false, false]);
    const fieldId = '00000000-0000-7000-8000-0000000000f1';
    const values = (of: readonly string[]) => ({ ...GENERAL, cards: [{ ...CARD, filters: [{ by: 'CUSTOM_FIELD' as const, fieldId, values: of }] }] });
    const options = (many: number) => Array.from({ length: many }, (_, index) => `option ${String(index)}`);
    expect(taken(values(options(50)))).toEqual([true, true]);
    expect(taken(values(options(51)))).toEqual([false, false]);
    expect(taken(values(['x'.repeat(200)]))).toEqual([true, true]);
    expect(taken(values(['x'.repeat(201)]))).toEqual([false, false]);
    expect(taken(values([]))).toEqual([false, false]);
  });
});
