import { analyticsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { MAX_REPORTED_PRODUCTS, OrganizationReportDashboard } from '../organization-report-dashboard.js';
import type { OrganizationReportDashboardContent } from '../organization-report-dashboard.js';
import { InvalidReportCardError, InvalidReportDashboardError } from '../report-dashboard.errors.js';
import type { ReportDashboardCardInput } from '../report-dashboard.js';

const product = (n: number): string => `00000000-0000-7000-8000-00000000a${n.toString(16).padStart(3, '0')}`;
const [SUPPORT, BILLING, SALES] = [product(1), product(2), product(3)];
const clock = new FakeClock(new Date('2027-01-01T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

const card = (over: Partial<ReportDashboardCardInput> = {}): ReportDashboardCardInput => ({
  title: 'Created',
  measure: 'TICKETS_CREATED',
  hours: null,
  groupings: [{ by: 'OWN_PRODUCT' }],
  filters: [],
  shape: 'BARS',
  place: { x: 0, y: 0, w: 12, h: 8 },
  ...over,
});
const content = (over: Partial<OrganizationReportDashboardContent> = {}): OrganizationReportDashboardContent => ({
  productIds: [SUPPORT, BILLING],
  name: 'Todos',
  periodDays: 30,
  minimumRole: 'SUPERVISOR',
  cards: [card()],
  ...over,
});
const stored = (over: Partial<OrganizationReportDashboardContent> = {}, productIds?: readonly string[]): OrganizationReportDashboard => {
  const snapshot = expectOk(OrganizationReportDashboard.create(content(over), ctx())).toSnapshot();
  return OrganizationReportDashboard.fromSnapshot({ ...snapshot, version: 1, productIds: productIds ?? snapshot.productIds });
};
const refusal = (over: Partial<OrganizationReportDashboardContent>) => {
  const { field, reason } = expectErr(OrganizationReportDashboard.create(content(over), ctx()), InvalidReportDashboardError);
  return { field, reason };
};

describe('a report dashboard of several products (ADR-0192 §8)', () => {
  it('is created for a list of products, in its order, with an event of ids alone and of no product', () => {
    const dashboard = expectOk(OrganizationReportDashboard.create(content({ productIds: [BILLING.toUpperCase(), SUPPORT] }), ctx()));
    const { id, cards, ...rest } = dashboard.toSnapshot();

    expect(rest).toEqual({ version: 0, productIds: [BILLING, SUPPORT], name: 'Todos', periodDays: 30, minimumRole: 'SUPERVISOR', createdAt: clock.now(), updatedAt: clock.now() });
    expect(cards.map(({ groupings }) => groupings)).toEqual([[{ by: 'OWN_PRODUCT' }]]);
    const [event, ...others] = dashboard.peekEvents();
    expect(others).toEqual([]);
    expect(event).toMatchObject({
      type: 'analytics.organization-report-dashboard-created',
      aggregateId: id,
      productId: null,
      payload: { reportDashboardId: id, productIds: [BILLING, SUPPORT], minimumRole: 'SUPERVISOR' },
    });
    expect(analyticsEventSchemas['analytics.organization-report-dashboard-created'].safeParse(event?.payload).success).toBe(true);
  });

  it.each<[string, readonly string[], string]>([
    ['no product', [], 'TOO_FEW'],
    ['one product, which has its own dashboards', [SUPPORT], 'TOO_FEW'],
    ['the same one twice', [SUPPORT, SUPPORT.toUpperCase()], 'REPEATED'],
    ['something that is not an id', [SUPPORT, 'billing'], 'INVALID'],
    ['more than it may have', Array.from({ length: MAX_REPORTED_PRODUCTS + 1 }, (_, n) => product(n)), 'TOO_MANY'],
  ])('refuses %s', (_, productIds, reason) => {
    expect(refusal({ productIds })).toEqual({ field: 'productIds', reason });
  });

  it('takes as many products as it may have', () => {
    expect(MAX_REPORTED_PRODUCTS).toBe(50);
    expectOk(OrganizationReportDashboard.create(content({ productIds: Array.from({ length: MAX_REPORTED_PRODUCTS }, (_, n) => product(n)) }), ctx()));
  });

  it('has the rules of any dashboard, and only the cards that mean the same in every product', () => {
    expect(refusal({ name: ' ' })).toEqual({ field: 'name', reason: 'REQUIRED' });
    expect(refusal({ periodDays: 367 })).toEqual({ field: 'periodDays', reason: 'INVALID' });
    const error = expectErr(OrganizationReportDashboard.create(content({ cards: [card({ groupings: [{ by: 'TOPIC' }] })] }), ctx()), InvalidReportCardError);
    expect([error.field, error.reason, error.position]).toEqual(['groupings', 'NOT_FOR_MEASURE', 0]);
  });

  it('is edited whole, also its products and their order, and says nothing when nothing changed', () => {
    const dashboard = stored();
    const [kept] = dashboard.cards;
    expectOk(dashboard.update(content({ cards: [{ ...card(), id: kept?.id }] }), ctx()));
    expect(dashboard.peekEvents()).toEqual([]);

    expectOk(dashboard.update(content({ productIds: [BILLING, SUPPORT, SALES], cards: [] }), ctx()));
    expect(dashboard.toSnapshot()).toMatchObject({ productIds: [BILLING, SUPPORT, SALES], cards: [] });
    expect(dashboard.peekEvents().map(({ type, payload }) => [type, payload])).toEqual([
      ['analytics.organization-report-dashboard-updated', { reportDashboardId: dashboard.id, productIds: [BILLING, SUPPORT, SALES], minimumRole: 'SUPERVISOR' }],
    ]);
  });

  it('may keep the only product that is left to it when the others were deleted, and never comes down to one', () => {
    const left = stored({}, [SUPPORT]);
    expectOk(left.update(content({ productIds: [SUPPORT], name: 'Still here', cards: [] }), ctx()));
    expect(left.toSnapshot().name).toBe('Still here');
    const other = expectErr(left.update(content({ productIds: [BILLING] }), ctx()), InvalidReportDashboardError);
    expect([other.field, other.reason]).toEqual(['productIds', 'TOO_FEW']);
    const both = expectErr(stored().update(content({ productIds: [SUPPORT] }), ctx()), InvalidReportDashboardError);
    expect([both.field, both.reason]).toEqual(['productIds', 'TOO_FEW']);
  });

  it('is deleted once, with its event', () => {
    const dashboard = stored();
    dashboard.delete(ctx());
    dashboard.delete(ctx());
    expect(dashboard.isDeleted).toBe(true);
    expect(dashboard.peekEvents().map(({ type }) => type)).toEqual(['analytics.organization-report-dashboard-deleted']);
  });
});
