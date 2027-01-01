import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { InMemoryTimeInStatusReportAccessReader } from '../../../../test/in-memory/in-memory-time-in-status-report-access.reader.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { Product } from '../../../products/domain/product.js';
import type { ActorRef, ProductRole, WorkingProductRole } from '../../../shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { GetTimeInStatusMetrics, MAX_TIME_IN_STATUS_FACTS } from '../get-time-in-status-metrics.js';
import type { ProductCalendarReader } from '../ports/product-calendar.reader.js';
import type { TicketStatusMark } from '../ports/ticket-status-fact.store.js';
import { SatisfactionReportPolicy } from '../satisfaction-report.policy.js';
import { TimeInStatusPeriodTooLargeError } from '../time-in-status.errors.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const STATUS_A = '00000000-0000-7000-8000-0000000000c1';
const STATUS_B = '00000000-0000-7000-8000-0000000000c2';
const TICKET_1 = '00000000-0000-7000-8000-0000000000a1';
const TICKET_2 = '00000000-0000-7000-8000-0000000000a2';
const TICKET_3 = '00000000-0000-7000-8000-0000000000a3';
const HOUR = 3600;

// 2026-11-16 is a Monday: Monday to Friday 09:00-18:00 UTC are business hours.
const at = (day: number, hour: number): Date => new Date(Date.UTC(2026, 10, day, hour));
const FROM = at(16, 0);
const TO = at(23, 0);
const NOW = at(30, 0);

const agent = (memberships: readonly { productId: string; role: ProductRole }[], tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin,
  memberships,
  teamIds: [],
});

class FakeCalendars implements ProductCalendarReader {
  readonly reads: string[] = [];
  constructor(private readonly calendar: BusinessCalendar) {}

  calendarOf(productId: string): Promise<Option<BusinessCalendar>> {
    this.reads.push(productId);
    return Promise.resolve(productId === GHOST ? None : Some(this.calendar));
  }
}

describe('GetTimeInStatusMetrics: the time the tickets of a product spent in each status (ADR-0114)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  let products: InMemoryProductRepository;
  let facts: InMemoryTicketStatusFactStore;
  let calendars: FakeCalendars;
  let metrics: GetTimeInStatusMetrics;
  let productId: string;

  const status = (version: number, when: Date, statusId: string, category: StatusCategory = StatusCategory.OPEN): TicketStatusMark => ({
    version,
    at: when,
    kind: 'STATUS',
    productId,
    statusId,
    statusCategory: category,
    final: false,
  });
  const read = (actor: ActorRef, id = productId) => metrics.execute({ actor, productId: id, from: FROM, to: TO });

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    facts = new InMemoryTicketStatusFactStore();
    calendars = new FakeCalendars(BusinessCalendar.defaultIn('UTC').unwrap());
    metrics = new GetTimeInStatusMetrics(facts, new InMemoryTimeInStatusReportAccessReader(products), calendars, new SatisfactionReportPolicy(), new FakeClock(NOW));
    const product = expectOk(Product.create({ name: 'Soporte', prefix: 'SOP', timeZone: 'UTC' }, system()));
    expectOk(await products.save(product));
    productId = product.id;
  });

  const setMinimum = async (minimumRole: WorkingProductRole) => {
    const product = (await products.findById(productId)).unwrap();
    expectOk(await products.save(Product.fromSnapshot({ ...product.toSnapshot(), timeInStatusReport: { minimumRole } })));
  };

  describe('access: a role in the product that reaches the minimum of this report', () => {
    const MINIMUMS: readonly WorkingProductRole[] = ['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'];
    const ROLES: readonly ProductRole[] = ['VIEWER', ...MINIMUMS];
    const RANK = { VIEWER: -1, AGENT: 0, SUPERVISOR: 1, PRODUCT_ADMIN: 2 } as const;

    // ADR-0121: the minimum is never VIEWER, so a VIEWER never reads this report; under an AGENT minimum it is told AGENT.
    it.each(MINIMUMS.flatMap((minimum) => ROLES.map((role) => [minimum, role] as const)))('with minimum %s a %s of the product %s', async (minimum, role) => {
      await setMinimum(minimum);
      const result = await read(agent([{ productId, role }]));
      if (RANK[role] >= RANK[minimum]) expectOk(result);
      else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe(minimum);
    });

    it('defaults to PRODUCT_ADMIN and ignores the CSAT report minimum role', async () => {
      const product = (await products.findById(productId)).unwrap();
      expect(product.satisfactionSurvey.reportMinimumRole).toBe('PRODUCT_ADMIN');
      expect(expectErr(await read(agent([{ productId, role: 'SUPERVISOR' }])), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_ADMIN');
      expectOk(await read(agent([{ productId, role: 'PRODUCT_ADMIN' }])));
    });

    it('refuses an organization admin without a role, whatever the minimum, and a service', async () => {
      await setMinimum('AGENT');
      expectErr(await read(agent([], true)), ProductAdministrationNotAllowedError);
      expectErr(await read({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId, apiKeyId: GHOST, scopes: [] }), ProductAdministrationNotAllowedError);
    });

    it('refuses an outsider before telling whether the product exists, and answers 404 to a member of a product that does not', async () => {
      expectErr(await read(agent([]), GHOST), ProductAdministrationNotAllowedError);
      expectErr(await read(agent([{ productId: GHOST, role: 'PRODUCT_ADMIN' }]), GHOST), ProductNotFoundError);
    });

    it('reads nothing of the projection before the access is decided', async () => {
      await facts.recordMark(TICKET_1, status(1, at(16, 10), STATUS_A));
      expectErr(await read(agent([{ productId, role: 'SUPERVISOR' }])), ProductAdministrationNotAllowedError);
      expect(calendars.reads).toEqual([]);
    });
  });

  describe('figures', () => {
    const admin = () => agent([{ productId, role: 'PRODUCT_ADMIN' }]);

    it('groups by category with the drill-down by status, in wall-clock and business seconds, and echoes the period', async () => {
      await facts.recordMark(TICKET_1, status(1, at(16, 10), STATUS_A));
      await facts.recordMark(TICKET_1, status(2, at(16, 12), STATUS_B));
      await facts.recordMark(TICKET_1, status(3, at(16, 13), STATUS_B, StatusCategory.CLOSED));
      await facts.recordMark(TICKET_2, status(1, at(17, 9), STATUS_A));
      await facts.recordMark(TICKET_2, status(2, at(17, 13), STATUS_A, StatusCategory.CLOSED));

      const view = expectOk(await read(admin(), productId.toUpperCase()));

      expect(view.from).toBe(FROM.toISOString());
      expect(view.to).toBe(TO.toISOString());
      expect(view.categories).toEqual([
        {
          category: 'OPEN',
          ticketCount: 2,
          totalSeconds: 7 * HOUR,
          averageSeconds: 3.5 * HOUR,
          totalBusinessSeconds: 7 * HOUR,
          averageBusinessSeconds: 3.5 * HOUR,
          statuses: [
            { statusId: STATUS_A, ticketCount: 2, totalSeconds: 6 * HOUR, averageSeconds: 3 * HOUR, totalBusinessSeconds: 6 * HOUR, averageBusinessSeconds: 3 * HOUR },
            { statusId: STATUS_B, ticketCount: 1, totalSeconds: HOUR, averageSeconds: HOUR, totalBusinessSeconds: HOUR, averageBusinessSeconds: HOUR },
          ],
        },
      ]);
    });

    it('computes business hours with the calendar read now, once for the request, and leaves wall-clock alone', async () => {
      await facts.recordMark(TICKET_1, status(1, at(16, 7), STATUS_A));
      await facts.recordMark(TICKET_1, status(2, at(16, 11), STATUS_A, StatusCategory.CLOSED));
      const [category] = expectOk(await read(admin())).categories;
      expect(category).toMatchObject({ totalSeconds: 4 * HOUR, totalBusinessSeconds: 2 * HOUR });
      expect(calendars.reads).toEqual([productId]);
    });

    it('measures an open interval until now and clips every interval to the period', async () => {
      await facts.recordMark(TICKET_1, status(1, at(15, 12), STATUS_A));
      const view = await metrics.execute({ actor: admin(), productId, from: at(16, 0), to: at(40, 0) });
      const [category] = expectOk(view).categories;
      expect(category?.totalSeconds).toBe(14 * 24 * HOUR);
    });

    it('leaves out imported tickets and tickets of another product', async () => {
      await facts.recordMark(TICKET_1, status(1, at(16, 10), STATUS_A));
      await facts.markImported(TICKET_2);
      await facts.recordMark(TICKET_2, status(1, at(16, 10), STATUS_A));
      await facts.recordMark(TICKET_3, { ...status(1, at(16, 10), STATUS_A), productId: GHOST });
      const [category] = expectOk(await read(admin())).categories;
      expect(category?.ticketCount).toBe(1);
    });

    it('measures only the tickets that entered through the group or the alias of the query (ADR-0116 §15)', async () => {
      const GROUP = '00000000-0000-7000-8000-0000000000f1';
      const ALIAS = '00000000-0000-7000-8000-0000000000f2';
      const OTHER_ALIAS = '00000000-0000-7000-8000-0000000000f3';
      await facts.recordEntry(TICKET_1, { groupId: GROUP, aliasId: ALIAS });
      await facts.recordMark(TICKET_1, status(1, at(16, 10), STATUS_A));
      await facts.recordEntry(TICKET_2, { groupId: GROUP, aliasId: OTHER_ALIAS });
      await facts.recordMark(TICKET_2, status(1, at(16, 10), STATUS_A));
      await facts.recordMark(TICKET_3, status(1, at(16, 10), STATUS_A));
      const count = async (filter: { groupId?: string; aliasId?: string }) =>
        expectOk(await metrics.execute({ actor: admin(), productId, from: FROM, to: TO, ...filter })).categories[0]?.ticketCount ?? 0;
      expect(await count({})).toBe(3);
      expect(await count({ groupId: GROUP })).toBe(2);
      expect(await count({ aliasId: ALIAS })).toBe(1);
      expect(await count({ groupId: GROUP, aliasId: OTHER_ALIAS })).toBe(1);
      expect(await count({ groupId: ALIAS })).toBe(0);
    });

    it('answers no category for a product without measured time', async () => {
      expect(expectOk(await read(admin())).categories).toEqual([]);
    });

    it('answers ids and figures only: no name, subject or contact', async () => {
      await facts.recordMark(TICKET_1, status(1, at(16, 10), STATUS_A));
      const json = JSON.stringify(expectOk(await read(admin())));
      expect(Object.keys(JSON.parse(json) as object).sort()).toEqual(['categories', 'from', 'to']);
      expect(json).not.toContain(TICKET_1);
    });
  });

  describe('the cap of the read', () => {
    const admin = () => agent([{ productId, role: 'PRODUCT_ADMIN' }]);

    it('uses the cap the benchmark settled: 4 000 documents', () => {
      expect(MAX_TIME_IN_STATUS_FACTS).toBe(4_000);
    });

    it('answers at the cap, and refuses above it with TIME_IN_STATUS_PERIOD_TOO_LARGE on from', async () => {
      const capped = new GetTimeInStatusMetrics(facts, new InMemoryTimeInStatusReportAccessReader(products), calendars, new SatisfactionReportPolicy(), new FakeClock(NOW), 2);
      await facts.recordMark(TICKET_1, status(1, at(16, 10), STATUS_A));
      await facts.recordMark(TICKET_2, status(1, at(16, 10), STATUS_A));
      expect(expectOk(await capped.execute({ actor: admin(), productId, from: FROM, to: TO })).categories[0]?.ticketCount).toBe(2);

      await facts.recordMark(TICKET_3, status(1, at(16, 10), STATUS_A));
      const error = expectErr(await capped.execute({ actor: admin(), productId, from: FROM, to: TO }), TimeInStatusPeriodTooLargeError);
      expect(error.code).toBe('TIME_IN_STATUS_PERIOD_TOO_LARGE');
      expect(error.problemField).toEqual({ field: 'from' });
    });
  });
});
