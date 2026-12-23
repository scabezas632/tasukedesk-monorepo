import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryTicketDependencyFactStore } from '../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientScopeError } from '../../../identity/domain/api-key.errors.js';
import type { ActorRef, Scope } from '../../../shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { GetResolutionIndicators } from '../get-resolution-indicators.js';
import type { GetResolutionIndicatorsQuery } from '../get-resolution-indicators.js';
import type { ResolutionTicket } from '../ports/resolution-tickets.reader.js';
import { ResolutionTagNotFoundError } from '../resolution-indicators.errors.js';
import { SupportDayNotFinishedError, SupportDayTooLargeError } from '../support-indicators.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const hex = (prefix: string, n: number): string => `00000000-0000-7000-8000-0000000${prefix}${n.toString(16).padStart(3, '0')}`;
const id = (n: number): string => hex('0a', n);
const TAG_A = hex('0d', 1);
const TAG_B = hex('0d', 2);
const TOPIC_A = hex('0e', 1);
const TOPIC_B = hex('0e', 2);
const GONE_TOPIC = hex('0e', 9);
const FROM = new Date('2026-12-21T03:00:00.000Z');
const TO = new Date('2026-12-22T03:00:00.000Z');
const at = (hours: number): Date => new Date(FROM.getTime() + hours * 3_600_000);

const service = (scopes: readonly Scope[] = ['analytics:read'], productId = PRODUCT): ActorRef => ({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId, apiKeyId: id(999), scopes: [...scopes] });

describe('GetResolutionIndicators: the tickets first resolved in a finished day (ADR-0165)', () => {
  let clock: FakeClock;
  let statuses: InMemoryTicketStatusFactStore;
  let requests: InMemoryTicketDependencyFactStore;
  let tickets: Map<string, ResolutionTicket>;
  const calendar = expectOk(BusinessCalendar.defaultIn('America/Santiago'));
  const tagNames = new Map([[TAG_A, 'Billing'], [TAG_B, 'Access']]);
  const topicNames = new Map([[TOPIC_A, 'Invoices'], [TOPIC_B, 'Login']]);

  const useCase = (maxFacts?: number) =>
    new GetResolutionIndicators(
      statuses,
      requests,
      { ticketsOf: (ids) => Promise.resolve(new Map(ids.flatMap((ticketId) => (tickets.has(ticketId) ? [[ticketId, tickets.get(ticketId) as ResolutionTicket] as const] : [])))) },
      { tagNamesOf: (product) => Promise.resolve(product === PRODUCT ? tagNames : new Map()), topicNamesOf: (product) => Promise.resolve(product === PRODUCT ? topicNames : new Map()) },
      { calendarOf: (product) => Promise.resolve(product === GHOST ? None : Some(calendar)) },
      clock,
      maxFacts,
    );
  const execute = (query: Partial<GetResolutionIndicatorsQuery> = {}) => useCase().execute({ actor: service(), date: '2026-12-21', ...query });
  const read = async (query: Partial<GetResolutionIndicatorsQuery> = {}) => expectOk(await execute(query));

  const entered = (n: number, version: number, hours: number, category: StatusCategory, productId = PRODUCT) =>
    statuses.recordMark(id(n), { version, at: at(hours), kind: 'STATUS', productId, statusId: STATUS, statusCategory: category, final: false });
  const ticket = (n: number, fields: Partial<ResolutionTicket> = {}) => tickets.set(id(n), { discarded: false, tagIds: [], topicId: null, resolutionClock: null, ...fields });
  /** A ticket created at `from` hours and solved at `to` hours. */
  const solved = async (n: number, fields: Partial<ResolutionTicket> = {}, from = 1, to = 2) => {
    ticket(n, fields);
    await entered(n, 1, from, StatusCategory.NEW);
    await entered(n, 2, to, StatusCategory.SOLVED);
  };
  const clockOf = (metAt: Date | null, breachedAt: Date | null, suspended = false) => ({ metAt, breachedAt, suspended });
  const requested = (n: number, ticketNumber: number, dependentProductId: string, hours: number) =>
    requests.record({ dependencyId: id(500 + n), originTicketId: id(ticketNumber), originProductId: PRODUCT, dependentTicketId: id(600 + n), dependentProductId }, { kind: 'OPENED', at: at(hours), version: 1 });

  beforeEach(() => {
    clock = new FakeClock(at(48));
    statuses = new InMemoryTicketStatusFactStore();
    requests = new InMemoryTicketDependencyFactStore();
    tickets = new Map();
  });

  it('answers the day in the time zone of the product, empty without resolutions', async () => {
    expect(await read()).toEqual({
      productId: PRODUCT,
      date: '2026-12-21',
      timeZone: 'America/Santiago',
      from: FROM.toISOString(),
      to: TO.toISOString(),
      total: { resolvedCount: 0, sla: { onTimeCount: 0, breachedCount: 0 }, timeInStatus: [] },
      byTopic: [],
    });
  });

  it('counts a ticket once, on the day and in the product of its first resolution, without the ones discarded now', async () => {
    await solved(1);
    await entered(1, 3, 3, StatusCategory.OPEN);
    await entered(1, 4, 4, StatusCategory.SOLVED);
    await solved(2, {}, -30, -20); // first resolved the day before
    await entered(2, 3, 1, StatusCategory.OPEN);
    await entered(2, 4, 2, StatusCategory.SOLVED);
    await solved(3, { discarded: true });
    ticket(4);
    await entered(4, 1, 1, StatusCategory.NEW, OTHER);
    await entered(4, 2, 2, StatusCategory.SOLVED, OTHER);
    expect((await read()).total.resolvedCount).toBe(1);
  });

  describe('tags', () => {
    beforeEach(async () => {
      await solved(1, { tagIds: [TAG_A] });
      await solved(2, { tagIds: [TAG_B] });
      await solved(3, { tagIds: [TAG_A, TAG_B] });
      await solved(4);
    });

    it.each([
      [['Billing'], 2],
      [['Billing', 'Access'], 3],
    ])('counts only the tickets with any of %s', async (tag, resolvedCount) => {
      expect((await read({ tag })).total.resolvedCount).toBe(resolvedCount);
    });

    it.each([[['Unknown']], [['Billing', 'billing']]])('refuses %s, a name the product does not have, without repeating it', async (tag) => {
      const error = expectErr(await execute({ tag }), ResolutionTagNotFoundError);
      expect(error.message.toLowerCase()).not.toContain(tag.at(-1)!.toLowerCase());
    });
  });

  it('leaves out the tickets with a request to the product named, whenever it was opened, and nothing for another id', async () => {
    await solved(1);
    await solved(2);
    await solved(3);
    await requested(1, 1, OTHER, 30); // opened after the day
    await requested(2, 2, GHOST, 1);
    expect((await read({ excludeRequestsTo: OTHER })).total.resolvedCount).toBe(2);
    expect((await read({ excludeRequestsTo: OTHER.toUpperCase() })).total.resolvedCount).toBe(2);
    expect((await read({ excludeRequestsTo: hex('0f', 1) })).total.resolvedCount).toBe(3);
  });

  it('counts the resolution clock: breached, met on time, and neither without a clock, suspended or reopened unbreached', async () => {
    await solved(1, { resolutionClock: clockOf(at(2), null) });
    await solved(2, { resolutionClock: clockOf(null, at(2)) });
    await solved(3, { resolutionClock: clockOf(at(2), at(2)) });
    await solved(4);
    await solved(5, { resolutionClock: clockOf(at(2), null, true) });
    await solved(6, { resolutionClock: clockOf(null, at(2), true) });
    await solved(7, { resolutionClock: clockOf(null, null) });
    expect((await read()).total).toMatchObject({ resolvedCount: 7, sla: { onTimeCount: 1, breachedCount: 2 } });
  });

  it('sums the seconds in each work category of the product before the first resolution, in a fixed order', async () => {
    ticket(1);
    await entered(1, 1, -5, StatusCategory.ON_HOLD, OTHER); // another product's time
    await entered(1, 2, 0, StatusCategory.ON_HOLD);
    await entered(1, 3, 1, StatusCategory.OPEN);
    await entered(1, 4, 3, StatusCategory.WAITING_CUSTOMER);
    await entered(1, 5, 4, StatusCategory.OPEN);
    await entered(1, 6, 5, StatusCategory.SOLVED);
    await entered(1, 7, 6, StatusCategory.OPEN); // after the first resolution
    await entered(1, 8, 20, StatusCategory.SOLVED);
    await solved(2, {}, 1, 2);
    expect((await read()).total.timeInStatus).toEqual([
      { category: 'NEW', ticketCount: 1, seconds: 3600 },
      { category: 'OPEN', ticketCount: 1, seconds: 3 * 3600 },
      { category: 'WAITING_CUSTOMER', ticketCount: 1, seconds: 3600 },
      { category: 'ON_HOLD', ticketCount: 1, seconds: 3600 },
    ]);
  });

  it('counts a ticket in a category it passed through in no time', async () => {
    ticket(1);
    await entered(1, 1, 1, StatusCategory.NEW);
    await entered(1, 2, 2, StatusCategory.OPEN);
    await entered(1, 3, 2, StatusCategory.SOLVED);
    expect((await read()).total.timeInStatus).toContainEqual({ category: 'OPEN', ticketCount: 1, seconds: 0 });
  });

  it('splits the total by the topic of the ticket now, rows adding up, most resolved first', async () => {
    await solved(1, { resolutionClock: clockOf(at(2), null) });
    await solved(2, { topicId: TOPIC_B });
    await solved(3, { topicId: TOPIC_B });
    await solved(4, { topicId: TOPIC_A });
    await solved(5, { topicId: GONE_TOPIC });
    const { byTopic, total } = await read();
    const tally = (resolvedCount: number, onTimeCount = 0) => ({ resolvedCount, sla: { onTimeCount, breachedCount: 0 }, timeInStatus: [{ category: 'NEW', ticketCount: resolvedCount, seconds: resolvedCount * 3600 }] });
    expect(byTopic).toEqual([
      { topicId: TOPIC_B, name: 'Login', ...tally(2) },
      { topicId: TOPIC_A, name: 'Invoices', ...tally(1) },
      { topicId: GONE_TOPIC, name: null, ...tally(1) },
      { topicId: null, name: null, ...tally(1, 1) },
    ]);
    expect(total).toEqual(tally(5, 1));
  });

  it('refuses a day that has not ended', async () => {
    clock = new FakeClock(at(23));
    expectErr(await execute(), SupportDayNotFinishedError);
  });

  it('refuses a day with more status facts than one request reads', async () => {
    await solved(1);
    await solved(2);
    expectOk(await useCase(2).execute({ actor: service(), date: '2026-12-21' }));
    expectErr(await useCase(1).execute({ actor: service(), date: '2026-12-21' }), SupportDayTooLargeError);
  });

  it('refuses an actor that is not a key with the scope, and an unknown product', async () => {
    expectErr(await execute({ actor: service(['tickets:read']) }), InsufficientScopeError);
    expectErr(await execute({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID } as unknown as ActorRef }), InsufficientScopeError);
    expectErr(await execute({ actor: service(['analytics:read'], GHOST) }), ProductNotFoundError);
  });
});
