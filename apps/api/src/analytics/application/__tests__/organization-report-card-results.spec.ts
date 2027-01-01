import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryOrganizationReportDashboardRepository } from '../../../../test/in-memory/in-memory-organization-report-dashboard.repository.js';
import { InMemoryTicketDependencyFactStore } from '../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { OrganizationReportDashboard } from '../../domain/organization-report-dashboard.js';
import type { ReportCardDefinition } from '../../domain/report-card.js';
import { InvalidReportCardError, InvalidReportDashboardError, ReportCardNotFoundError, ReportDashboardNotFoundError } from '../../domain/report-dashboard.errors.js';
import { GetOrganizationReportCardResult, ListOrganizationReportCardTickets, PreviewOrganizationReportCard } from '../organization-report-card-results.js';
import type { ReportTicket } from '../ports/report-tickets.reader.js';
import { ReportCalculator } from '../report-calculator.js';
import { ReportDashboardPolicy } from '../report-dashboard.policy.js';

const id = (group: string, n: number): string => `00000000-0000-7000-8000-0000000${group}${n.toString(16).padStart(3, '0')}`;
const [SUPPORT, BILLING] = [id('0a', 1), id('0a', 2)];
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

const ticket = (n: number): ReportTicket => ({
  ticketId: id('01', n),
  createdAt: new Date('2026-12-10T12:00:00.000Z'),
  discarded: false,
  imported: false,
  statusId: id('0b', 1),
  statusCategory: StatusCategory.OPEN,
  priority: 'NORMAL',
  topicId: null,
  assigneeId: null,
  companyId: null,
  source: 'WEB',
  tagIds: [],
  groupId: null,
  aliasId: null,
  options: new Map(),
  firstResponseAt: null,
  firstResponseClock: null,
  resolutionClock: null,
});

const agent = (support: ProductRole | null, billing: ProductRole | null): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: id('0e', 1),
  tenantAdmin: true,
  memberships: [[SUPPORT, support] as const, [BILLING, billing] as const].flatMap(([productId, role]) => (role === null ? [] : [{ productId, role }])),
  teamIds: [],
});
const ADMIN = agent('PRODUCT_ADMIN', 'PRODUCT_ADMIN');
const CARD: ReportCardDefinition = { title: 'Created', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'OWN_PRODUCT' }], filters: [], shape: 'BARS' };

async function world() {
  const tickets = new Map([[SUPPORT, [ticket(1), ticket(2)]], [BILLING, [ticket(3)]]]);
  const reads: string[] = [];
  const catalog = {
    namesOf: (_: unknown, __: unknown, ids: readonly string[]) => Promise.resolve(new Map(ids.map((one) => [one, one === SUPPORT ? 'Support' : 'Billing']))),
    fieldOf: () => Promise.resolve(None),
  };
  const calculator = new ReportCalculator({
    statuses: new InMemoryTicketStatusFactStore(),
    requests: new InMemoryTicketDependencyFactStore(),
    tickets: {
      createdBetween: (productId) => {
        reads.push(productId);
        return Promise.resolve(tickets.get(productId) ?? []);
      },
      ticketsOf: () => Promise.resolve(new Map()),
      importedOpenBetween: () => Promise.resolve([]),
    },
    escalations: { openedBetween: () => Promise.resolve([]), closedBetween: () => Promise.resolve([]) },
    catalog,
    calendars: { calendarOf: () => Promise.resolve(Some(expectOk(BusinessCalendar.defaultIn('America/Santiago')))) },
    clock: new FakeClock(new Date('2027-01-01T12:00:00.000Z')),
  });
  const dashboards = new InMemoryOrganizationReportDashboardRepository();
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const dashboard = expectOk(
    OrganizationReportDashboard.create(
      { productIds: [SUPPORT, BILLING], name: 'Todos', periodDays: 30, minimumRole: 'AGENT', cards: [{ ...CARD, place: { x: 0, y: 0, w: 12, h: 8 } }] },
      contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    ),
  );
  expectOk(await dashboards.save(dashboard));
  const deps = { dashboards, policy: new ReportDashboardPolicy(), catalog, calculator };
  const [result, preview, behind] = [new GetOrganizationReportCardResult(deps), new PreviewOrganizationReportCard(deps), new ListOrganizationReportCardTickets(deps)];
  const saved = { reportDashboardId: dashboard.id, cardId: dashboard.cards[0]?.id as string, ...DECEMBER };
  return {
    reads,
    result: (actor: ActorRef, over: Partial<typeof saved> = {}) => result.execute({ actor, ...saved, ...over }),
    behind: (actor: ActorRef, over: Partial<typeof saved> & { group?: string; limit?: number; cursor?: string } = {}) => behind.execute({ actor, ...saved, ...over }),
    preview: (actor: ActorRef, over: Partial<ReportCardDefinition> = {}, productIds: readonly string[] = [SUPPORT, BILLING]) =>
      preview.execute({ actor, productIds, card: { ...CARD, ...over }, ...DECEMBER }),
  };
}

describe('the figures of a card of several products (ADR-0192 §8)', () => {
  it('are of all of them, with the name of each one', async () => {
    const { result } = await world();
    const shown = expectOk(await result(agent('AGENT', 'AGENT')));
    expect(shown).toMatchObject({ timeZone: 'America/Santiago', groupings: [{ by: 'OWN_PRODUCT' }], missing: [], figures: { total: { count: 3 } } });
    expect(shown.figures?.groups.map(({ keys, figures }) => [keys[0]?.name, figures.count])).toEqual([['Support', 2], ['Billing', 1]]);
  });

  it('lead to their tickets: of a group and of the total, a page at a time', async () => {
    const { result, behind } = await world();
    const group = expectOk(await result(ADMIN)).figures?.groups[1]?.id as string;
    expect(expectOk(await behind(ADMIN, { group }))).toEqual({ ticketIds: [id('01', 3)], nextCursor: null, total: 1 });
    const first = expectOk(await behind(ADMIN, { limit: 2 }));
    expect(first).toMatchObject({ ticketIds: [id('01', 3), id('01', 2)], total: 3 });
    expect(expectOk(await behind(ADMIN, { limit: 2, cursor: first.nextCursor as string })).ticketIds).toEqual([id('01', 1)]);
    expectErr(await behind(ADMIN, { cursor: 'not a cursor' }), InvalidListQueryError);
  });

  it('are read by who sees the dashboard alone, and nothing is read for anybody else', async () => {
    const { reads, result, behind } = await world();
    for (const outsider of [agent('PRODUCT_ADMIN', 'VIEWER'), agent('PRODUCT_ADMIN', null), agent(null, null)]) {
      expectErr(await result(outsider), ReportDashboardNotFoundError);
      expectErr(await behind(outsider), ReportDashboardNotFoundError);
    }
    expectErr(await result(ADMIN, { cardId: id('0f', 1) }), ReportCardNotFoundError);
    expectErr(await behind(ADMIN, { cardId: 'not-an-id' }), ReportCardNotFoundError);
    expect(reads).toEqual([]);
  });

  it('of a card that is not saved are only for who could create the dashboard', async () => {
    const { reads, preview } = await world();
    expectErr(await preview(agent('PRODUCT_ADMIN', 'AGENT')), ProductAdministrationNotAllowedError);
    expectErr(await preview(agent(null, null)), ProductAdministrationNotAllowedError);
    expect(expectErr(await preview(ADMIN, {}, []), InvalidReportDashboardError).problemField).toEqual({ field: 'productIds', reason: 'TOO_FEW' });
    expect(expectErr(await preview(ADMIN, { groupings: [{ by: 'TOPIC' }] }), InvalidReportCardError).problemField).toEqual({ field: 'groupings', reason: 'NOT_FOR_MEASURE' });
    expect(reads).toEqual([]);
    expect(expectOk(await preview(agent('SUPERVISOR', 'SUPERVISOR'))).figures?.total).toEqual({ count: 3 });
    // What is left of a dashboard when the other products were deleted is still edited.
    expect(expectOk(await preview(ADMIN, {}, [BILLING])).figures?.total).toEqual({ count: 1 });
  });
});
