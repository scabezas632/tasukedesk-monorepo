import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryReportDashboardRepository } from '../../../../test/in-memory/in-memory-report-dashboard.repository.js';
import { InMemoryTicketDependencyFactStore } from '../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { inColumn } from '../../../../test/support/report-cards.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ReportCardInput } from '../../domain/report-card.js';
import { InvalidReportCardError, ReportCardNotFoundError, ReportDashboardNotFoundError, ReportPeriodTooLargeError } from '../../domain/report-dashboard.errors.js';
import { ReportDashboard } from '../../domain/report-dashboard.js';
import type { ReportCatalogReader, ReportFieldDefinition } from '../ports/report-catalog.reader.js';
import type { ReportEscalation } from '../ports/report-escalations.reader.js';
import type { ImportedReportTicket, ReportTicket } from '../ports/report-tickets.reader.js';
import { ReportCalculator } from '../report-calculator.js';
import type { ReportLimits } from '../report-calculator.js';
import { GetReportCardResult, ListReportCardTickets, PreviewReportCard } from '../report-card-results.js';
import { ReportDashboardPolicy } from '../report-dashboard.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const id = (group: string, n: number): string => `00000000-0000-7000-8000-0000000${group}${n.toString(16).padStart(3, '0')}`;
const ticketId = (n: number): string => id('01', n);
const [INVOICES, LOGIN, GONE] = [id('0a', 1), id('0a', 2), id('0a', 9)];
const [OPEN, SOLVED] = [id('0b', 1), id('0b', 2)];
const [PLAN, PROJECT, NOTES] = [id('0c', 1), id('0c', 2), id('0c', 3)];
const [TECH, ANA] = [id('0d', 1), id('0e', 1)];
const [SUITE, CHARGES] = [id('0f', 1), id('0f', 2)];

/** In Santiago, three hours behind UTC in December. */
const at = (day: string, hour = 12): Date => new Date(`2026-12-${day}T${String(hour).padStart(2, '0')}:00:00.000-03:00`);
const NOW = at('31', 15);
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

const agent = (role: ProductRole | null): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: id('0e', 9),
  tenantAdmin: true,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds: [],
});

const ticket = (n: number, over: Partial<ReportTicket> = {}): ReportTicket => ({
  ticketId: ticketId(n),
  createdAt: at('10'),
  discarded: false,
  imported: false,
  statusId: OPEN,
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
  ...over,
});

const card = (over: Partial<ReportCardInput> = {}): ReportCardInput => ({
  title: 'A card',
  measure: 'TICKETS_CREATED',
  hours: null,
  groupings: [],
  filters: [],
  shape: 'TABLE',
  place: { x: 0, y: 0, w: 12, h: 8 },
  ...over,
});

const NAMES: Readonly<Record<string, string>> = { [INVOICES]: 'Invoices', [LOGIN]: 'Login', [OPEN]: 'In progress', [SOLVED]: 'Solved', [TECH]: 'Technology', [ANA]: 'Ana', [OTHER_PRODUCT]: 'Billing', [SUITE]: 'Suite', [CHARGES]: 'Charges · Suite' };
const FIELDS: Readonly<Record<string, ReportFieldDefinition>> = {
  [PLAN]: { name: 'Plan', type: 'SELECT', options: new Map([['pro', 'Professional'], ['free', 'Free']]) },
  [PROJECT]: { name: 'Project', type: 'SELECT', options: null },
};

function world(limits?: ReportLimits) {
  const reads: { readonly port: string; readonly from: Date; readonly to: Date; readonly limit: number }[] = [];
  const tickets: ReportTicket[] = [];
  const imported: ImportedReportTicket[] = [];
  const escalations: ReportEscalation[] = [];
  const read = <T>(port: string, from: Date, to: Date, limit: number, rows: readonly T[]): Promise<readonly T[]> => {
    reads.push({ port, from, to, limit });
    return Promise.resolve(rows.slice(0, limit));
  };
  const statuses = new InMemoryTicketStatusFactStore();
  const requests = new InMemoryTicketDependencyFactStore();
  const catalog: ReportCatalogReader = {
    namesOf: (_product, _by, ids) => Promise.resolve(new Map(ids.flatMap((one) => (NAMES[one] === undefined ? [] : [[one, NAMES[one]] as const])))),
    fieldOf: (_product, fieldId) => Promise.resolve(FIELDS[fieldId] === undefined ? None : Some(FIELDS[fieldId])),
  };
  const clock = new FakeClock(NOW);
  const calculator = new ReportCalculator({
    statuses,
    requests,
    tickets: {
      createdBetween: (_product, from, to, limit) => read('created', from, to, limit, tickets.filter(({ createdAt }) => createdAt >= from && createdAt < to)),
      ticketsOf: (ids) => Promise.resolve(new Map(tickets.filter((one) => ids.includes(one.ticketId)).map((one) => [one.ticketId, one]))),
      importedOpenBetween: (_product, from, to, limit) => read('imported', from, to, limit, imported),
    },
    escalations: {
      openedBetween: (_product, from, to, limit) => read('opened', from, to, limit, escalations.filter(({ openedAt }) => openedAt >= from && openedAt < to)),
      closedBetween: (_product, from, to, limit) => read('closed', from, to, limit, escalations.filter(({ closure }) => closure !== null && closure.at >= from && closure.at < to)),
    },
    catalog,
    calendars: { calendarOf: (product) => Promise.resolve(product === PRODUCT ? Some(expectOk(BusinessCalendar.defaultIn('America/Santiago'))) : None) },
    clock,
    ...(limits === undefined ? {} : { limits }),
  });
  const dashboards = new InMemoryReportDashboardRepository();
  const deps = { dashboards, policy: new ReportDashboardPolicy(), calculator, catalog };
  const [result, preview, behind] = [new GetReportCardResult(deps), new PreviewReportCard(deps), new ListReportCardTickets(deps)];
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());

  /** A dashboard with these cards, and the ids it got. */
  const publish = async (cards: readonly ReportCardInput[], minimumRole: ProductRole = 'VIEWER') => {
    const dashboard = expectOk(ReportDashboard.create(PRODUCT, { name: 'Support', periodDays: 30, minimumRole, cards }, contexts.create({ actor: agent('PRODUCT_ADMIN') })));
    expectOk(await dashboards.save(dashboard));
    return { reportDashboardId: dashboard.id, cardIds: dashboard.toSnapshot().cards.map((one) => one.id) };
  };
  const show = async (one: Partial<ReportCardInput> = {}, days = DECEMBER, actor = agent('SUPERVISOR')) => preview.execute({ actor, productId: PRODUCT, card: card(one), ...days });
  return {
    reads,
    tickets,
    imported,
    escalations,
    statuses,
    requests,
    publish,
    show,
    preview,
    seen: async (one: Partial<ReportCardInput> = {}, days = DECEMBER) => expectOk(await show(one, days)),
    result: (reportDashboardId: string, cardId: string, actor = agent('VIEWER'), productId = PRODUCT) => result.execute({ actor, productId, reportDashboardId, cardId, ...DECEMBER }),
    behind: (reportDashboardId: string, cardId: string, over: { group?: string; limit?: number; cursor?: string; actor?: ActorRef } = {}) =>
      behind.execute({ actor: agent('VIEWER'), productId: PRODUCT, reportDashboardId, cardId, ...DECEMBER, ...over }),
    entered: (n: number, version: number, when: Date, category: StatusCategory, statusId = OPEN) =>
      statuses.recordMark(ticketId(n), { version, at: when, kind: 'STATUS', productId: PRODUCT, statusId, statusCategory: category, final: false }),
  };
}

const value = (text: string, name: string | null = null) => ({ kind: 'VALUE', value: text, name });
const WITHOUT = { kind: 'NONE', value: null, name: null };

describe('the figures of a report card (ADR-0192 §5)', () => {
  it('counts, names every group and says how the card was read', async () => {
    const { tickets, seen } = world();
    tickets.push(ticket(1, { topicId: INVOICES }), ticket(2, { topicId: INVOICES }), ticket(3, { topicId: GONE }), ticket(4));

    const shown = await seen({ groupings: [{ by: 'TOPIC' }], shape: 'BARS' });

    expect(shown).toMatchObject({ ...DECEMBER, timeZone: 'America/Santiago', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], missing: [] });
    expect(shown.figures).toMatchObject({ total: { count: 4 }, groupsLeftOut: 0, overlaps: false, importedLeftOut: false });
    // One whose topic is no longer in the product is told apart from one without a topic.
    expect(shown.figures?.groups.map(({ keys, figures }) => [keys, figures.count])).toEqual([
      [[value(INVOICES, 'Invoices')], 2],
      [[value(GONE)], 1],
      [[WITHOUT], 1],
    ]);
    expect(new Set(shown.figures?.groups.map((group) => group.id)).size).toBe(3);
  });

  it('names the group and the alias of the widget a ticket entered by', async () => {
    const { tickets, seen } = world();
    tickets.push(ticket(1, { groupId: SUITE, aliasId: CHARGES }), ticket(2, { groupId: SUITE, aliasId: CHARGES }), ticket(3));
    const keysBy = async (by: 'PRODUCT_GROUP' | 'ALIAS') => (await seen({ groupings: [{ by }], shape: 'BARS' })).figures?.groups.map(({ keys }) => keys);

    expect(await keysBy('PRODUCT_GROUP')).toEqual([[value(SUITE, 'Suite')], [WITHOUT]]);
    expect(await keysBy('ALIAS')).toEqual([[value(CHARGES, 'Charges · Suite')], [WITHOUT]]);
  });

  it('reads whole days of the product, never past now', async () => {
    const { reads, seen } = world();
    await seen({}, { from: '2026-12-10', to: '2026-12-11' });
    await seen();
    expect(reads.map(({ from, to }) => [from.toISOString(), to.toISOString()])).toEqual([
      ['2026-12-10T03:00:00.000Z', '2026-12-12T03:00:00.000Z'],
      ['2026-12-01T03:00:00.000Z', NOW.toISOString()],
    ]);
  });

  it('answers zero for days that have not come', async () => {
    const { tickets, imported, seen } = world();
    tickets.push(ticket(1));
    imported.push({ ticket: ticket(2, { imported: true }), leftAt: null });
    const days = { from: '2027-01-02', to: '2027-01-09' };
    expect((await seen({}, days)).figures?.total).toEqual({ count: 0 });
    expect((await seen({ measure: 'TICKETS_OPEN' }, days)).figures?.total).toEqual({ count: 0 });
  });

  it('fills every day of the period, in the zone of the product', async () => {
    const { tickets, seen } = world();
    tickets.push(ticket(1, { createdAt: at('10', 23) }));
    const shown = await seen({ groupings: [{ by: 'TIME', step: 'DAY' }], shape: 'LINE' }, { from: '2026-12-09', to: '2026-12-11' });
    expect(shown.groupings).toEqual([{ by: 'TIME', step: 'DAY' }]);
    expect(shown.figures?.chart.map(({ keys, figures }) => [keys[0]?.value, figures.count])).toEqual([
      ['2026-12-09', 0],
      ['2026-12-10', 1],
      ['2026-12-11', 0],
    ]);
  });

  it('tells a time in every hour or in the hours of the product', async () => {
    const { tickets, seen } = world();
    // From a Friday at 17:00 to the Monday after at 10:00.
    tickets.push(ticket(1, { createdAt: at('11', 17), firstResponseAt: at('14', 10) }));
    const elapsed = await seen({ measure: 'FIRST_RESPONSE_TIME', hours: 'ELAPSED' });
    const business = await seen({ measure: 'FIRST_RESPONSE_TIME', hours: 'BUSINESS' });
    expect(elapsed.figures?.total).toEqual({ count: 1, medianSeconds: 65 * 3600, averageSeconds: 65 * 3600, totalSeconds: 65 * 3600 });
    expect(business.figures?.total.medianSeconds).toBeLessThan(10 * 3600);
    expect(business.figures?.total.medianSeconds).toBeGreaterThan(0);
  });

  it('reads what depends on the history of a ticket', async () => {
    const { tickets, entered, seen } = world();
    tickets.push(ticket(1), ticket(2));
    await entered(1, 1, at('10'), StatusCategory.OPEN);
    await entered(1, 2, at('12'), StatusCategory.SOLVED, SOLVED);
    await entered(1, 3, at('14'), StatusCategory.OPEN);
    await entered(2, 1, at('10'), StatusCategory.OPEN);

    expect((await seen({ measure: 'TICKETS_RESOLVED' })).figures?.total).toEqual({ count: 1 });
    expect((await seen({ measure: 'TICKETS_REOPENED' })).figures?.total).toEqual({ count: 1 });
    expect((await seen({ measure: 'TICKETS_OPEN' })).figures?.total).toEqual({ count: 2 });
    expect((await seen({ measure: 'RESOLUTION_TIME', hours: 'ELAPSED' })).figures?.total.medianSeconds).toBe(48 * 3600);
    const inStatus = await seen({ measure: 'TIME_IN_STATUS', hours: 'ELAPSED', groupings: [{ by: 'STATUS' }] });
    expect(inStatus.figures?.groups.map(({ keys }) => keys[0]?.name).sort()).toEqual(['In progress', 'Solved']);
  });

  it('reads the escalations by team and the internal requests by the other product', async () => {
    const { escalations, requests, seen } = world();
    escalations.push({ escalationId: id('02', 1), ticketIds: [ticketId(1)], teamId: TECH, openedAt: at('10'), closure: { at: at('11'), kind: 'RESOLVED' } });
    const ids = { originTicketId: ticketId(1), originProductId: PRODUCT, dependentTicketId: ticketId(2), dependentProductId: OTHER_PRODUCT };
    await requests.record({ dependencyId: id('03', 1), ...ids }, { kind: 'OPENED', at: at('10'), version: 1 });
    await requests.record({ dependencyId: id('03', 1), ...ids }, { kind: 'RESOLVED', at: at('12'), version: 2 });

    const byTeam = await seen({ measure: 'ESCALATIONS_OPENED', groupings: [{ by: 'TEAM' }] });
    expect(byTeam.figures?.groups).toMatchObject([{ keys: [value(TECH, 'Technology')], figures: { count: 1 } }]);
    expect((await seen({ measure: 'ESCALATIONS_RESOLVED' })).figures?.total).toEqual({ count: 1 });
    expect((await seen({ measure: 'ESCALATIONS_RETURNED' })).figures?.total).toEqual({ count: 0 });
    expect((await seen({ measure: 'ESCALATION_RESOLUTION_TIME', hours: 'ELAPSED' })).figures?.total.medianSeconds).toBe(24 * 3600);

    const byProduct = await seen({ measure: 'REQUESTS_SENT', groupings: [{ by: 'PRODUCT' }] });
    expect(byProduct.figures?.groups).toMatchObject([{ keys: [value(OTHER_PRODUCT, 'Billing')], figures: { count: 1 } }]);
    expect((await seen({ measure: 'REQUESTS_RECEIVED' })).figures?.total).toEqual({ count: 0 });
    expect((await seen({ measure: 'REQUEST_WAITING_TIME', hours: 'ELAPSED' })).figures?.total.medianSeconds).toBe(48 * 3600);
  });

  it('counts the escalations and the requests of a ticket that was discarded, which are the work of each team, and not the ticket', async () => {
    const { tickets, escalations, requests, seen } = world();
    tickets.push(ticket(1, { discarded: true }));
    escalations.push({ escalationId: id('02', 1), ticketIds: [ticketId(1)], teamId: TECH, openedAt: at('10'), closure: null });
    await requests.record({ dependencyId: id('03', 1), originTicketId: ticketId(1), originProductId: PRODUCT, dependentTicketId: ticketId(2), dependentProductId: OTHER_PRODUCT }, { kind: 'OPENED', at: at('10'), version: 1 });

    expect((await seen({ measure: 'TICKETS_CREATED' })).figures?.total).toEqual({ count: 0 });
    expect((await seen({ measure: 'ESCALATIONS_OPENED' })).figures?.total).toEqual({ count: 1 });
    expect((await seen({ measure: 'REQUESTS_SENT' })).figures?.total).toEqual({ count: 1 });
  });

  it('says when imported tickets are left out, and not when they count', async () => {
    const { tickets, imported, seen } = world();
    const old = ticket(1, { imported: true });
    tickets.push(old);
    imported.push({ ticket: old, leftAt: null });
    const leftOut = async (measure: ReportCardInput['measure'], hours: ReportCardInput['hours'] = null) => (await seen({ measure, hours })).figures?.importedLeftOut;

    expect(await leftOut('TICKETS_CREATED')).toBe(false);
    expect(await leftOut('TICKETS_OPEN')).toBe(false);
    expect(await leftOut('ESCALATIONS_OPENED')).toBe(false);
    expect(await leftOut('FIRST_RESPONSE_TIME', 'ELAPSED')).toBe(true);
    expect(await leftOut('TICKETS_RESOLVED')).toBe(true);
    expect(await leftOut('TIME_IN_STATUS', 'ELAPSED')).toBe(true);
    expect((await seen({ measure: 'TICKETS_OPEN' })).figures?.total).toEqual({ count: 1 });
  });

  it('names the options of a field: the ones of its list, or the ones the tickets were given', async () => {
    const { tickets, seen } = world();
    const chose = (plan: string, project: string) => ({
      options: new Map([
        [PLAN, [{ value: plan, label: 'An old label' }]],
        [PROJECT, [{ value: project, label: 'North tower' }]],
      ]),
    });
    tickets.push(ticket(1, chose('pro', 'p-1')), ticket(2, chose('pro', 'p-1')), ticket(3));

    const byPlan = await seen({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: PLAN }] });
    expect(byPlan.groupings).toEqual([{ by: 'CUSTOM_FIELD', fieldId: PLAN, name: 'Plan', type: 'SELECT' }]);
    expect(byPlan.figures?.groups.map(({ keys }) => keys[0])).toEqual([value('pro', 'Professional'), WITHOUT]);
    const byProject = await seen({ groupings: [{ by: 'CUSTOM_FIELD', fieldId: PROJECT }] });
    expect(byProject.figures?.groups.map(({ keys }) => keys[0])).toEqual([value('p-1', 'North tower'), WITHOUT]);
  });
});

describe('a card that names something gone shows no figure (§3)', () => {
  it.each<[string, Partial<ReportCardInput>, unknown]>([
    ['a topic', { filters: [{ by: 'TOPIC', values: [INVOICES, GONE] }] }, { part: 'FILTER', by: 'TOPIC' }],
    ['a field', { filters: [{ by: 'CUSTOM_FIELD', fieldId: GONE, values: ['pro'] }] }, { part: 'FILTER', by: 'CUSTOM_FIELD', fieldId: GONE }],
    ['an option', { filters: [{ by: 'CUSTOM_FIELD', fieldId: PLAN, values: ['gold'] }] }, { part: 'FILTER', by: 'CUSTOM_FIELD', fieldId: PLAN }],
    ['a field without options', { groupings: [{ by: 'CUSTOM_FIELD', fieldId: NOTES }] }, { part: 'GROUPING', by: 'CUSTOM_FIELD', fieldId: NOTES }],
  ])('%s', async (_, over, missing) => {
    const { reads, tickets, seen } = world();
    tickets.push(ticket(1, { topicId: INVOICES }));
    const shown = await seen(over);
    expect(shown.missing).toEqual([missing]);
    expect(shown.figures).toBeNull();
    expect(reads).toEqual([]);
  });

  it('keeps a filter by «without», by a closed set or by an option only the product knows', async () => {
    const { tickets, seen } = world();
    tickets.push(ticket(1), ticket(2, { topicId: LOGIN, priority: 'HIGH' }));
    expect((await seen({ filters: [{ by: 'TOPIC', values: [null] }] })).figures?.total).toEqual({ count: 1 });
    expect((await seen({ filters: [{ by: 'PRIORITY', values: ['HIGH'] }] })).figures?.total).toEqual({ count: 1 });
    expect(await seen({ filters: [{ by: 'CUSTOM_FIELD', fieldId: PROJECT, values: ['p-9'] }] })).toMatchObject({ missing: [], figures: { total: { count: 0 } } });
  });
});

describe('the cap of a card: never a partial figure (§5)', () => {
  const LIMITS = { subjects: 2, slowSubjects: 1 };

  it('refuses the period above it and reads only one row more', async () => {
    const { reads, tickets, show, seen } = world(LIMITS);
    tickets.push(ticket(1), ticket(2));
    expect((await seen()).figures?.total).toEqual({ count: 2 });
    tickets.push(ticket(3));
    expectErr(await show(), ReportPeriodTooLargeError);
    expect(reads.at(-1)?.limit).toBe(3);
  });

  it('is lower for business hours and for the time in each status, which are slow to compute', async () => {
    const { tickets, entered, show } = world(LIMITS);
    tickets.push(ticket(1), ticket(2));
    await entered(1, 1, at('10'), StatusCategory.OPEN);
    await entered(2, 1, at('10'), StatusCategory.OPEN);
    expectOk(await show({ measure: 'FIRST_RESPONSE_TIME', hours: 'ELAPSED' }));
    expectOk(await show({ measure: 'RESOLUTION_TIME', hours: 'ELAPSED' }));
    expectErr(await show({ measure: 'FIRST_RESPONSE_TIME', hours: 'BUSINESS' }), ReportPeriodTooLargeError);
    expectErr(await show({ measure: 'RESOLUTION_TIME', hours: 'BUSINESS' }), ReportPeriodTooLargeError);
    expectErr(await show({ measure: 'TIME_IN_STATUS', hours: 'ELAPSED' }), ReportPeriodTooLargeError);
  });

  it('holds for escalations and requests, and for open tickets with the imported ones', async () => {
    const { escalations, requests, imported, show } = world(LIMITS);
    for (const n of [1, 2, 3]) {
      escalations.push({ escalationId: id('02', n), ticketIds: [ticketId(n)], teamId: TECH, openedAt: at('10'), closure: null });
      imported.push({ ticket: ticket(n, { imported: true }), leftAt: null });
      const ids = { dependencyId: id('03', n), originTicketId: ticketId(n), originProductId: PRODUCT, dependentTicketId: ticketId(n + 10), dependentProductId: OTHER_PRODUCT };
      await requests.record(ids, { kind: 'OPENED', at: at('10'), version: 1 });
    }
    expectErr(await show({ measure: 'ESCALATIONS_OPENED' }), ReportPeriodTooLargeError);
    expectErr(await show({ measure: 'REQUESTS_SENT' }), ReportPeriodTooLargeError);
    expectErr(await show({ measure: 'TICKETS_OPEN' }), ReportPeriodTooLargeError);
  });

  it('reads the open tickets of a figure at its only cut, however long the period', async () => {
    const { reads, seen } = world();
    await seen({ measure: 'TICKETS_OPEN' });
    await seen({ measure: 'TICKETS_OPEN', groupings: [{ by: 'TIME', step: 'WEEK' }] });
    const [figure, line] = reads.filter(({ port }) => port === 'imported');
    expect(figure?.from.getTime()).toBe(NOW.getTime() - 1);
    expect(line?.from.toISOString()).toBe('2026-12-01T03:00:00.000Z');
  });
});

describe('who reads a card (§4)', () => {
  it('reads a saved card of a dashboard the role sees', async () => {
    const { tickets, publish, result } = world();
    tickets.push(ticket(1));
    const { reportDashboardId, cardIds } = await publish([card()]);
    expect(expectOk(await result(reportDashboardId, cardIds[0] as string)).figures?.total).toEqual({ count: 1 });
    expect(expectOk(await result(reportDashboardId.toUpperCase(), (cardIds[0] as string).toUpperCase())).figures?.total).toEqual({ count: 1 });
  });

  it('answers the same for a dashboard above the role, one of another product and one that does not exist, and reads nothing', async () => {
    const { reads, publish, result, behind } = world();
    const { reportDashboardId, cardIds } = await publish([card()], 'SUPERVISOR');
    const cardId = cardIds[0] as string;
    expectErr(await result(reportDashboardId, cardId, agent('AGENT')), ReportDashboardNotFoundError);
    expectErr(await behind(reportDashboardId, cardId, { actor: agent('AGENT') }), ReportDashboardNotFoundError);
    expectErr(await result(id('0f', 1), cardId, agent('PRODUCT_ADMIN')), ReportDashboardNotFoundError);
    expectErr(await result(reportDashboardId, cardId, agent('PRODUCT_ADMIN'), OTHER_PRODUCT), ProductAdministrationNotAllowedError);
    expectErr(await result(reportDashboardId, cardId, agent(null)), ProductAdministrationNotAllowedError);
    expect(reads).toEqual([]);
  });

  it('keeps the figures by agent for a supervisor or above, also when their tickets are asked for', async () => {
    const { reads, tickets, publish, result, behind } = world();
    tickets.push(ticket(1, { assigneeId: ANA }));
    const { reportDashboardId, cardIds } = await publish(inColumn([card({ groupings: [{ by: 'ASSIGNEE' }] }), card({ filters: [{ by: 'ASSIGNEE', values: [ANA] }] })]));
    for (const cardId of cardIds) {
      expectErr(await result(reportDashboardId, cardId, agent('AGENT')), ReportCardNotFoundError);
      expectErr(await behind(reportDashboardId, cardId, { actor: agent('AGENT') }), ReportCardNotFoundError);
    }
    expect(reads).toEqual([]);
    const shown = expectOk(await result(reportDashboardId, cardIds[0] as string, agent('SUPERVISOR')));
    expect(shown.figures?.groups[0]?.keys).toEqual([value(ANA, 'Ana')]);
  });

  it('answers the same for a card that does not exist', async () => {
    const { publish, result } = world();
    const { reportDashboardId } = await publish([card()]);
    expectErr(await result(reportDashboardId, id('0f', 1)), ReportCardNotFoundError);
    expectErr(await result(reportDashboardId, 'not-an-id'), ReportCardNotFoundError);
  });

  it('lets only who creates dashboards try a card that is not saved', async () => {
    const { reads, show, preview } = world();
    for (const role of ['VIEWER', 'AGENT', null] as const) expectErr(await show({}, DECEMBER, agent(role)), ProductAdministrationNotAllowedError);
    expect(reads).toEqual([]);
    expectOk(await show({}, DECEMBER, agent('PRODUCT_ADMIN')));
    expect(expectErr(await show({ title: ' ' }), InvalidReportCardError).problemField).toEqual({ field: 'title', reason: 'REQUIRED' });
    const ghost: ActorRef = { ...agent(null), memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }] } as ActorRef;
    expectErr(await preview.execute({ actor: ghost, productId: OTHER_PRODUCT, card: card(), ...DECEMBER }), ProductNotFoundError);
  });
});

describe('the tickets behind a figure (§6)', () => {
  it('come from the same calculation: of a group, of «the rest» and of the total, the newest first', async () => {
    const { tickets, publish, result, behind } = world();
    const topics = Array.from({ length: 13 }, (_, n) => id('0a', 100 + n));
    topics.forEach((topicId, n) => tickets.push(ticket(n + 1, { topicId })));
    tickets.push(ticket(50, { topicId: topics[0] as string }));
    const { reportDashboardId, cardIds } = await publish([card({ groupings: [{ by: 'TOPIC' }], shape: 'BARS' })]);
    const cardId = cardIds[0] as string;
    const figures = expectOk(await result(reportDashboardId, cardId)).figures;

    const first = figures?.chart[0];
    expect(expectOk(await behind(reportDashboardId, cardId, { group: first?.id as string }))).toEqual({ ticketIds: [ticketId(50), ticketId(1)], nextCursor: null, total: 2 });
    const rest = figures?.chart.at(-1);
    expect(rest?.keys).toEqual([{ kind: 'OTHERS', value: null, name: null }]);
    expect(expectOk(await behind(reportDashboardId, cardId, { group: rest?.id as string })).total).toBe(rest?.figures.count);
    expect(expectOk(await behind(reportDashboardId, cardId)).total).toBe(14);
  });

  it('go by pages', async () => {
    const { tickets, publish, behind } = world();
    tickets.push(ticket(1), ticket(2), ticket(3));
    const { reportDashboardId, cardIds } = await publish([card()]);
    const cardId = cardIds[0] as string;
    const page = expectOk(await behind(reportDashboardId, cardId, { limit: 2 }));
    expect(page).toMatchObject({ ticketIds: [ticketId(3), ticketId(2)], total: 3 });
    expect(expectOk(await behind(reportDashboardId, cardId, { limit: 2, cursor: page.nextCursor as string }))).toEqual({ ticketIds: [ticketId(1)], nextCursor: null, total: 3 });
    expectErr(await behind(reportDashboardId, cardId, { cursor: 'nonsense' }), InvalidListQueryError);
    expectErr(await behind(reportDashboardId, cardId, { limit: 0 }), InvalidListQueryError);
  });

  it('are none for a group that is no longer there, and for a card that names something gone', async () => {
    const { tickets, publish, behind } = world();
    tickets.push(ticket(1));
    const { reportDashboardId, cardIds } = await publish(inColumn([card({ groupings: [{ by: 'TOPIC' }] }), card({ filters: [{ by: 'TOPIC', values: [GONE] }] })]));
    const none = { ticketIds: [], nextCursor: null, total: 0 };
    expect(expectOk(await behind(reportDashboardId, cardIds[0] as string, { group: 'whatever' }))).toEqual(none);
    expect(expectOk(await behind(reportDashboardId, cardIds[1] as string))).toEqual(none);
  });
});
