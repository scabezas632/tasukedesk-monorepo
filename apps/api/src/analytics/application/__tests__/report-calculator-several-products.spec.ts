import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryTicketDependencyFactStore } from '../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ReportCardDefinition } from '../../domain/report-card.js';
import { ReportPeriodTooLargeError } from '../../domain/report-dashboard.errors.js';
import type { ReportCatalogReader } from '../ports/report-catalog.reader.js';
import type { ReportEscalation } from '../ports/report-escalations.reader.js';
import type { ImportedReportTicket, ReportTicket } from '../ports/report-tickets.reader.js';
import { ReportCalculator } from '../report-calculator.js';
import type { ReportLimits } from '../report-calculator.js';
import { severalProducts } from '../reported-products.js';

const id = (group: string, n: number): string => `00000000-0000-7000-8000-0000000${group}${n.toString(16).padStart(3, '0')}`;
const [SUPPORT, BILLING, GONE] = [id('0a', 1), id('0a', 2), id('0a', 9)];
const ticketId = (n: number): string => id('01', n);
const STATUS = id('0b', 1);
const TEAM = id('0d', 1);

/** In Santiago, three hours behind UTC in December; Madrid is one ahead. */
const at = (day: string, hour = 12): Date => new Date(`2026-12-${day}T${String(hour).padStart(2, '0')}:00:00.000-03:00`);
const DECEMBER = { from: '2026-12-01', to: '2026-12-31' };

const ticket = (n: number, over: Partial<ReportTicket> = {}): ReportTicket => ({
  ticketId: ticketId(n),
  createdAt: at('10'),
  discarded: false,
  imported: false,
  statusId: STATUS,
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

const card = (over: Partial<ReportCardDefinition> = {}): ReportCardDefinition => ({ title: 'A card', measure: 'TICKETS_CREATED', hours: null, groupings: [], filters: [], shape: 'TABLE', ...over });

function world(limits?: ReportLimits) {
  const reads: { readonly productId: string; readonly limit: number }[] = [];
  const tickets = new Map<string, ReportTicket[]>([[SUPPORT, []], [BILLING, []]]);
  const imported = new Map<string, ImportedReportTicket[]>();
  const escalations = new Map<string, ReportEscalation[]>();
  const read = <T>(rows: ReadonlyMap<string, readonly T[]>, productId: string, limit: number): Promise<readonly T[]> => {
    reads.push({ productId, limit });
    return Promise.resolve((rows.get(productId) ?? []).slice(0, limit));
  };
  const statuses = new InMemoryTicketStatusFactStore();
  const requests = new InMemoryTicketDependencyFactStore();
  const catalog: ReportCatalogReader = {
    namesOf: ({ productIds }, by, ids) => Promise.resolve(new Map(ids.filter((one) => by !== 'OWN_PRODUCT' || productIds.includes(one)).map((one) => [one, one]))),
    fieldOf: () => Promise.resolve(None),
  };
  const calculator = new ReportCalculator({
    statuses,
    requests,
    tickets: {
      createdBetween: (productId, _from, _to, limit) => read(tickets, productId, limit),
      ticketsOf: (ids) => Promise.resolve(new Map([...tickets.values()].flat().filter((one) => ids.includes(one.ticketId)).map((one) => [one.ticketId, one]))),
      importedOpenBetween: (productId, _from, _to, limit) => read(imported, productId, limit),
    },
    escalations: {
      openedBetween: (productId, _from, _to, limit) => read(escalations, productId, limit),
      closedBetween: (productId, _from, _to, limit) => read(escalations, productId, limit),
    },
    catalog,
    calendars: {
      calendarOf: (product) => Promise.resolve(product === GONE ? None : Some(expectOk(BusinessCalendar.defaultIn(product === SUPPORT ? 'America/Santiago' : 'Europe/Madrid')))),
    },
    clock: new FakeClock(at('31', 15)),
    ...(limits === undefined ? {} : { limits }),
  });
  const calculate = (over: Partial<ReportCardDefinition> = {}, productIds: readonly string[] = [SUPPORT, BILLING]) => calculator.calculate(severalProducts(productIds), card(over), DECEMBER);
  const entered = (n: number, version: number, when: Date, productId: string, category: StatusCategory = StatusCategory.OPEN) =>
    statuses.recordMark(ticketId(n), { version, at: when, kind: 'STATUS', productId, statusId: STATUS, statusCategory: category, final: false });
  const figures = async (over: Partial<ReportCardDefinition> = {}, productIds?: readonly string[]) => {
    const made = expectOk(await calculate(over, productIds)).figures;
    if (made === null) throw new Error('The card has no figures');
    return made;
  };
  return { reads, tickets, imported, escalations, requests, calculate, figures, entered };
}

const byProduct = { groupings: [{ by: 'OWN_PRODUCT' as const }] };
const countsOf = (groups: readonly { readonly keys: readonly unknown[]; readonly figures: { readonly count: number } }[]) => new Map(groups.map(({ keys, figures }) => [keys[0], figures.count]));

describe('a card over several products (ADR-0192 §8)', () => {
  it('counts the tickets of each one, and says whose they are', async () => {
    const { tickets, figures } = world();
    tickets.get(SUPPORT)?.push(ticket(1), ticket(2));
    tickets.get(BILLING)?.push(ticket(3, { priority: 'HIGH' }));

    const made = await figures(byProduct);
    expect(made.total).toEqual({ count: 3 });
    expect(countsOf(made.groups)).toEqual(new Map([[SUPPORT, 2], [BILLING, 1]]));
    expect((await figures({ filters: [{ by: 'PRIORITY', values: ['HIGH'] }] })).total).toEqual({ count: 1 });
    const ofBilling = await figures({ filters: [{ by: 'OWN_PRODUCT', values: [BILLING] }] });
    expect(ofBilling.total).toEqual({ count: 1 });
    expect(ofBilling.ticketsOf()).toEqual([ticketId(3)]);
  });

  it('reads the days in the zone of the first product of the list', async () => {
    const { calculate } = world();
    expect(expectOk(await calculate()).timeZone).toBe('America/Santiago');
    expect(expectOk(await calculate({}, [BILLING, SUPPORT])).timeZone).toBe('Europe/Madrid');
  });

  it('measures business hours with the calendar of the product of each ticket', async () => {
    const { tickets, figures } = world();
    // From 06:00 to 12:00 in Santiago, which is from 10:00 to 16:00 in Madrid, on a Thursday.
    const answered = { createdAt: at('10', 6), firstResponseAt: at('10', 12) };
    tickets.get(SUPPORT)?.push(ticket(1, answered));
    tickets.get(BILLING)?.push(ticket(2, answered));

    const made = await figures({ measure: 'FIRST_RESPONSE_TIME', hours: 'BUSINESS', ...byProduct });
    const seconds = new Map(made.groups.map((group) => [group.keys[0], group.figures.medianSeconds]));
    expect(seconds.get(SUPPORT)).toBe(3 * 3600);
    expect(seconds.get(BILLING)).toBe(6 * 3600);
  });

  it('gives each product the time of its own tickets in each status', async () => {
    const { tickets, entered, figures } = world();
    tickets.get(SUPPORT)?.push(ticket(1));
    tickets.get(BILLING)?.push(ticket(2));
    await entered(1, 1, at('10'), SUPPORT);
    await entered(1, 2, at('12'), SUPPORT, StatusCategory.SOLVED);
    await entered(2, 1, at('12'), BILLING);
    await entered(2, 2, at('13'), BILLING, StatusCategory.SOLVED);

    const open = { filters: [{ by: 'STATUS_CATEGORY' as const, values: [StatusCategory.OPEN] }] };
    const made = await figures({ measure: 'TIME_IN_STATUS', hours: 'ELAPSED', ...byProduct, ...open });
    expect(new Map(made.groups.map((group) => [group.keys[0], group.figures.medianSeconds]))).toEqual(new Map([[SUPPORT, 48 * 3600], [BILLING, 24 * 3600]]));
    expect(made.total).toMatchObject({ count: 2, averageSeconds: 36 * 3600 });
    expect([...made.ticketsOf()].sort()).toEqual([ticketId(1), ticketId(2)]);
  });

  it('counts a ticket that moved only where it is now: moving it discards the one it was (ADR-0095)', async () => {
    const { tickets, figures } = world();
    tickets.get(SUPPORT)?.push(ticket(1, { discarded: true }));
    tickets.get(BILLING)?.push(ticket(2));

    const made = await figures(byProduct);
    expect(made.total).toEqual({ count: 1 });
    expect(countsOf(made.groups)).toEqual(new Map([[BILLING, 1]]));
  });

  it('joins the escalations, and the requests from the side of each product', async () => {
    const { escalations, requests, figures } = world();
    escalations.set(SUPPORT, [{ escalationId: id('02', 1), ticketIds: [ticketId(1)], teamId: TEAM, openedAt: at('10'), closure: null }]);
    await requests.record(
      { dependencyId: id('03', 1), originTicketId: ticketId(1), originProductId: SUPPORT, dependentTicketId: ticketId(2), dependentProductId: BILLING },
      { kind: 'OPENED', at: at('10'), version: 1 },
    );

    expect(countsOf((await figures({ measure: 'ESCALATIONS_OPENED', ...byProduct })).groups)).toEqual(new Map([[SUPPORT, 1]]));
    const sent = await figures({ measure: 'REQUESTS_SENT', groupings: [{ by: 'OWN_PRODUCT' }, { by: 'PRODUCT' }] });
    expect(sent.total).toEqual({ count: 1 });
    expect(sent.groups.map(({ keys }) => keys)).toEqual([[SUPPORT, BILLING]]);
    expect(sent.ticketsOf()).toEqual([ticketId(1)]);
    const received = await figures({ measure: 'REQUESTS_RECEIVED', groupings: [{ by: 'OWN_PRODUCT' }, { by: 'PRODUCT' }] });
    expect(received.groups.map(({ keys }) => keys)).toEqual([[BILLING, SUPPORT]]);
    expect(received.ticketsOf()).toEqual([ticketId(2)]);
  });

  it('says when any of them has imported tickets that are left out', async () => {
    const { imported, figures } = world();
    expect((await figures({ measure: 'TICKETS_RESOLVED' })).importedLeftOut).toBe(false);
    imported.set(BILLING, [{ ticket: ticket(9, { imported: true }), leftAt: null }]);
    expect((await figures({ measure: 'TICKETS_RESOLVED' })).importedLeftOut).toBe(true);
  });

  it('has one cap for all of them, and reads no more than what is left of it', async () => {
    const { reads, tickets, calculate } = world({ subjects: 3, slowSubjects: 3 });
    tickets.get(SUPPORT)?.push(ticket(1), ticket(2));
    tickets.get(BILLING)?.push(ticket(3));
    expectOk(await calculate());
    expect(reads).toEqual([{ productId: SUPPORT, limit: 4 }, { productId: BILLING, limit: 2 }]);

    tickets.get(BILLING)?.push(ticket(4));
    expectErr(await calculate(), ReportPeriodTooLargeError);
  });

  it('shows no figure when a filter names a product that is no longer in the list', async () => {
    const { reads, calculate } = world();
    const made = expectOk(await calculate({ filters: [{ by: 'OWN_PRODUCT', values: [SUPPORT, GONE] }] }));
    expect(made).toMatchObject({ missing: [{ part: 'FILTER', by: 'OWN_PRODUCT' }], figures: null });
    expect(reads).toEqual([]);
  });

  it('answers that a product of the list does not exist, and reads nothing', async () => {
    const { reads, calculate } = world();
    expectErr(await calculate({}, [SUPPORT, GONE]), ProductNotFoundError);
    expect(reads).toEqual([]);
  });
});
