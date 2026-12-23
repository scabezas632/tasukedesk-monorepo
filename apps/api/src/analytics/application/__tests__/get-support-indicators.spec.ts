import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryCsatSurveyFactStore } from '../../../../test/in-memory/in-memory-csat-survey-fact.store.js';
import { InMemoryTicketDependencyFactStore } from '../../../../test/in-memory/in-memory-ticket-dependency-fact.store.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientScopeError } from '../../../identity/domain/api-key.errors.js';
import type { ActorRef, Scope } from '../../../shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { ProductNotFoundError } from '../../../shared/kernel/product-access.errors.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { GetSupportIndicators, MAX_SUPPORT_DAY_FACTS } from '../get-support-indicators.js';
import type { ResolvedEscalation } from '../ports/support-escalations.reader.js';
import { SupportDayNotFinishedError, SupportDayTooLargeError } from '../support-indicators.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const TI = '00000000-0000-7000-8000-0000000000b3';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const id = (n: number): string => `00000000-0000-7000-8000-00000000a${n.toString(16).padStart(3, '0')}`;
const FROM = new Date('2026-12-21T03:00:00.000Z');
const TO = new Date('2026-12-22T03:00:00.000Z');
const at = (hours: number): Date => new Date(FROM.getTime() + hours * 3_600_000);

const service = (scopes: readonly Scope[] = ['analytics:read'], productId = PRODUCT): ActorRef => ({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId, apiKeyId: id(999), scopes: [...scopes] });

describe('GetSupportIndicators: the support counts of a finished day (ADR-0164)', () => {
  let clock: FakeClock;
  let statuses: InMemoryTicketStatusFactStore;
  let requests: InMemoryTicketDependencyFactStore;
  let surveys: InMemoryCsatSurveyFactStore;
  let escalated: Map<string, Date>;
  let resolvedEscalations: ResolvedEscalation[];
  let asked: { created: unknown[]; imported: unknown[]; escalations: unknown[] };
  let imported: { openCount: number; olderCount: number };
  const calendar = expectOk(BusinessCalendar.defaultIn('America/Santiago'));

  const indicators = (maxFacts?: number) =>
    new GetSupportIndicators(
      statuses,
      requests,
      surveys,
      {
        createdBetween: (...args) => {
          asked.created.push(args);
          return Promise.resolve(7);
        },
        importedOpenAt: (...args) => {
          asked.imported.push(args);
          return Promise.resolve(imported);
        },
      },
      {
        resolvedBetween: (...args) => {
          asked.escalations.push(args);
          return Promise.resolve(resolvedEscalations);
        },
        escalatedBefore: (resolutions) =>
          Promise.resolve(new Set(resolutions.filter(({ ticketId, resolvedAt }) => (escalated.get(ticketId) ?? resolvedAt) < resolvedAt).map(({ ticketId }) => ticketId))),
      },
      { calendarOf: (productId) => Promise.resolve(productId === GHOST ? None : Some(calendar)) },
      { namesOf: (ids) => Promise.resolve(new Map(ids.filter((product) => product === TI).map((product) => [product, 'TI']))) },
      clock,
      maxFacts,
    );
  const DEFAULTS = { targetHours: 24, olderThanDays: 7 };
  const read = (actor: ActorRef = service(), date = '2026-12-21', limits = DEFAULTS) => indicators().execute({ actor, date, ...limits });

  const entered = (n: number, version: number, hours: number, category: StatusCategory) =>
    statuses.recordMark(id(n), { version, at: at(hours), kind: 'STATUS', productId: PRODUCT, statusId: STATUS, statusCategory: category, final: false });
  const solved = async (n: number, from: number, to: number) => {
    await entered(n, 1, from, StatusCategory.NEW);
    await entered(n, 2, to, StatusCategory.SOLVED);
  };
  const requested = (n: number, ticket: number, hours: number, kind: 'OPENED' | 'RESOLVED' = 'OPENED', version = 1) =>
    requests.record({ dependencyId: id(500 + n), originTicketId: id(ticket), originProductId: PRODUCT, dependentTicketId: id(600 + n), dependentProductId: TI }, { kind, at: at(hours), version });

  beforeEach(() => {
    clock = new FakeClock(at(48));
    statuses = new InMemoryTicketStatusFactStore();
    requests = new InMemoryTicketDependencyFactStore();
    surveys = new InMemoryCsatSurveyFactStore();
    escalated = new Map();
    resolvedEscalations = [];
    asked = { created: [], imported: [], escalations: [] };
    imported = { openCount: 0, olderCount: 0 };
  });

  describe('who reads them', () => {
    it.each<[string, ActorRef]>([
      ['a key without the scope', service(['tickets:create', 'tickets:read'])],
      ['an agent, whatever their role', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: id(1), tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }],
    ])('refuses %s and reads nothing', async (_, actor) => {
      expectErr(await read(actor), InsufficientScopeError);
      expect(asked).toEqual({ created: [], imported: [], escalations: [] });
    });

    it('answers the product of the key', async () => {
      expect(expectOk(await read()).productId).toBe(PRODUCT);
      expect(asked.created).toEqual([[PRODUCT, FROM, TO]]);
    });

    it('refuses the key of a product that no longer exists', async () => {
      expectErr(await read(service(['analytics:read'], GHOST)), ProductNotFoundError);
    });
  });

  describe('the day', () => {
    it('is the local one of the product, and the answer says which', async () => {
      expect(expectOk(await read())).toMatchObject({ date: '2026-12-21', timeZone: 'America/Santiago', from: FROM.toISOString(), to: TO.toISOString() });
    });

    it('has to be over: refused until its last instant, answered from it', async () => {
      clock = new FakeClock(new Date(TO.getTime() - 1));
      expect(expectErr(await read(), SupportDayNotFinishedError).problemField).toEqual({ field: 'date' });
      clock = new FakeClock(TO);
      expectOk(await read());
      expectErr(await read(service(), '2027-01-15'), SupportDayNotFinishedError);
    });

    it('is refused, never answered in part, when it holds more facts than the read takes', async () => {
      await solved(1, 1, 2);
      await solved(2, 1, 2);
      expectErr(await indicators(1).execute({ actor: service(), date: '2026-12-21', ...DEFAULTS }), SupportDayTooLargeError);
      await solved(3, -200, -100); // resolved before the day and never closed: it does not take room in the read
      expectOk(await indicators(2).execute({ actor: service(), date: '2026-12-21', ...DEFAULTS }));
      expect(MAX_SUPPORT_DAY_FACTS).toBeGreaterThan(1_000);
    });
  });

  it('answers zeros for a day with nothing', async () => {
    const none = { resolvedCount: 0, resolvedWithinTargetCount: 0 };
    expect(expectOk(await read())).toMatchObject({
      backlog: { openCount: 0, olderCount: 0 },
      satisfaction: { sentCount: 0, respondedCount: 0, positiveCount: 0 },
      helpDesk: none,
      escalations: none,
      internalRequests: { ...none, openedCount: 0, pendingCount: 0, waitingSeconds: 0, byProduct: [] },
    });
  });

  it('counts the created tickets and adds the imported ones to the backlog of the end of the day', async () => {
    imported = { openCount: 10, olderCount: 4 };
    await entered(1, 1, 1, StatusCategory.OPEN);
    await entered(2, 1, -145, StatusCategory.OPEN);
    expect(expectOk(await read())).toMatchObject({ createdCount: 7, backlog: { openCount: 12, olderCount: 5 } });
    expect(asked.imported).toEqual([[PRODUCT, TO, at(-144)]]); // 7 days before the end of the day
  });

  it('takes the target of the resolutions and the age of the old backlog from the consumer, and says which it used', async () => {
    await solved(1, -28, 2); // 30 hours
    resolvedEscalations = [{ openedAt: at(-30), resolvedAt: at(1) }];
    await requested(1, 2, -30);
    await requested(1, 2, 2, 'RESOLVED', 2);
    await entered(3, 1, -40, StatusCategory.OPEN); // 2.7 days old when the day ends
    const countsWith = async (targetHours: number, olderThanDays: number) => {
      const view = expectOk(await read(service(), '2026-12-21', { targetHours, olderThanDays }));
      const { helpDesk, escalations, internalRequests } = view;
      const within = [helpDesk, escalations, internalRequests, internalRequests.byProduct[0]].map((row) => row?.resolvedWithinTargetCount);
      return { targetHours: view.targetHours, olderThanDays: view.olderThanDays, within, olderCount: view.backlog.olderCount };
    };
    expect(await countsWith(24, 7)).toEqual({ targetHours: 24, olderThanDays: 7, within: [0, 0, 0, 0], olderCount: 0 });
    expect(await countsWith(48, 2)).toEqual({ targetHours: 48, olderThanDays: 2, within: [1, 1, 1, 1], olderCount: 1 });
    expect(asked.imported.at(-1)).toEqual([PRODUCT, TO, at(-24)]);
  });

  it('counts in N1 only what the help desk resolved alone: no escalation and no internal request before the resolution', async () => {
    await solved(1, 1, 2); // alone, in time
    await solved(2, -40, 2); // alone, late
    await solved(3, 1, 2);
    escalated.set(id(3), at(1.5));
    await solved(4, 1, 2);
    await requested(1, 4, 1.5);
    await requested(1, 4, 1.8, 'RESOLVED', 2);
    await solved(5, 1, 2); // escalated and requested after its resolution (reopened): the day it was resolved does not change
    escalated.set(id(5), at(30));
    await requested(2, 5, 31);
    expect(expectOk(await read()).helpDesk).toEqual({ resolvedCount: 3, resolvedWithinTargetCount: 2 });
  });

  it('leaves out of N1 a ticket whose internal request was resolved days before', async () => {
    await solved(1, -100, 2);
    await requested(1, 1, -90);
    await requested(1, 1, -80, 'RESOLVED', 2);
    expect(expectOk(await read()).helpDesk).toEqual({ resolvedCount: 0, resolvedWithinTargetCount: 0 });
  });

  it('counts a ticket escalated and requested in both rows, each with its own clock', async () => {
    await solved(1, -48, 5);
    escalated.set(id(1), at(-47));
    resolvedEscalations = [{ openedAt: at(-47), resolvedAt: at(1) }];
    await requested(1, 1, 2);
    await requested(1, 1, 4, 'RESOLVED', 2);
    const view = expectOk(await read());
    expect(view.escalations).toEqual({ resolvedCount: 1, resolvedWithinTargetCount: 0 });
    expect(view.internalRequests).toMatchObject({ resolvedCount: 1, resolvedWithinTargetCount: 1 });
    expect(view.helpDesk.resolvedCount).toBe(0);
    expect(asked.escalations).toEqual([[PRODUCT, FROM, TO]]);
  });

  it('names the destination of an internal request, and null once the product is gone', async () => {
    await requested(1, 1, 1);
    await requests.record({ dependencyId: id(800), originTicketId: id(2), originProductId: PRODUCT, dependentTicketId: id(801), dependentProductId: GHOST }, { kind: 'OPENED', at: at(2), version: 1 });
    const { byProduct } = expectOk(await read()).internalRequests;
    expect(byProduct.map(({ productId, name }) => [productId, name])).toEqual([[TI, 'TI'], [GHOST, null]]);
  });

  it('counts the surveys sent that day, with the answers whenever they came', async () => {
    const survey = (n: number) => ({ surveyId: id(n), productId: PRODUCT, ticketId: id(100 + n), resolutionCycle: 1, assigneeId: null, ownerTeamId: undefined, scale: SatisfactionScale.ONE_TO_FIVE, source: undefined, topicId: null, groupId: null, aliasId: null });
    await surveys.recordSent({ ...survey(1), sentAt: at(1) });
    await surveys.recordSent({ ...survey(2), sentAt: at(2) });
    await surveys.recordSent({ ...survey(3), sentAt: at(3) });
    await surveys.recordSent({ ...survey(4), sentAt: at(25) });
    await surveys.recordRating({ ...survey(1), rating: 5, ratedAt: at(30), reasonIds: [], version: 2 });
    await surveys.recordRating({ ...survey(2), rating: 1, ratedAt: at(3), reasonIds: [], version: 2 });
    expect(expectOk(await read()).satisfaction).toEqual({ sentCount: 3, respondedCount: 2, positiveCount: 1 });
  });
});
