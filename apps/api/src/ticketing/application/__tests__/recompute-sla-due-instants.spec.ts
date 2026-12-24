import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { RecomputeSlaDueInstants } from '../recompute-sla-due-instants.js';
import { InMemoryTicketActivity } from '../../../../test/in-memory/in-memory-ticket-activity.js';
import { InMemoryTicketStatusHistoryReader } from '../../../../test/in-memory/in-memory-ticket-status-history.reader.js';
import { SLA_NOTICE_TASK, SlaNoticeTasks } from '../sla-notice-tasks.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const at = (iso: string): Date => new Date(iso);

/**
 * ADR-0059 §3: after a change of the product's calendar, a background process moves the due instant of every clock that runs since before the change: the
 * time still to run takes the new calendar, the time counted never changes. Idempotent and per product.
 */
describe('RecomputeSlaDueInstants (ADR-0059 §3)', () => {
  const clock = new FakeClock(at('2026-10-15T09:00:00Z')); // Thursday
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let tickets: InMemoryTicketRepository;
  let terms: FakeSlaTermsDirectory;
  let recompute: RecomputeSlaDueInstants;
  let logger: FakeAppLogger;
  let scheduler: InMemoryScheduler;
  let sequence = 0;

  const aTicketWithClocks = async (productId = PRODUCT, withTerms = slaOn()): Promise<string> => {
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId,
          ownerTeamId: '00000000-0000-7000-8000-0000000000b1',
          statusId: '00000000-0000-7000-8000-0000000000c1',
          workflowVersion: 1,
          source: 'WEB',
          contactId: '00000000-0000-7000-8000-0000000000cc',
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Help',
        },
        system(),
      ),
    );
    expectOk(await tickets.save(ticket));
    await startClocksOf(tickets, ticket.id, system(), withTerms); // every minute counts (slaOn): NORMAL resolution due Friday 12:00
    return ticket.id;
  };
  const clocksOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().slaClocks;
  const office = BusinessCalendar.defaultIn('UTC').unwrap();
  const changeAt = (iso: string) => terms.configure(PRODUCT, slaOn({ calendar: office, calendarHistory: [{ calendar: slaOn().calendar, until: at(iso) }] }));

  beforeEach(() => {
    clock.advance({ milliseconds: at('2026-10-15T09:00:00Z').getTime() - clock.now().getTime() });
    tickets = new InMemoryTicketRepository();
    terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    logger = new FakeAppLogger();
    scheduler = new InMemoryScheduler(ids);
    recompute = new RecomputeSlaDueInstants({ tickets, terms, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, notices: new SlaNoticeTasks(scheduler), history: new InMemoryTicketStatusHistoryReader(new InMemoryTicketActivity()), pageSize: 2 });
  });

  it('moves the due instant of every running clock of the product with the new calendar from now, page after page, keeping the time counted', async () => {
    const running = [await aTicketWithClocks(), await aTicketWithClocks(), await aTicketWithClocks()];
    clock.advance({ minutes: 180 }); // 12:00
    changeAt('2026-10-15T12:00:00Z');
    clock.advance({ minutes: 60 }); // 13:00: the task runs a little after the change
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 3, complete: true });
    for (const ticketId of running) {
      // 180 minutes on the old calendar (09-12), 60 on the new one (12-13); 1380 left of 1620: 13-18 today, 9 h on Friday, 9 h on Monday.
      expect((await clocksOf(ticketId))?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 240, since: at('2026-10-15T13:00:00Z'), dueAt: at('2026-10-19T18:00:00Z') });
    }
  });

  it('moves the at-risk and breach notices of a rebased clock to its new instants (ADR-0059 §3, ADR-0058 §5)', async () => {
    const ticketId = await aTicketWithClocks();
    clock.advance({ minutes: 180 });
    changeAt('2026-10-15T12:00:00Z');
    clock.advance({ minutes: 60 });
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    const breach = scheduler.pending().find((task) => task.dedupeKey === `${SLA_NOTICE_TASK}:${ticketId}:RESOLUTION:BREACHED`);
    expect(breach?.runAt).toEqual(at('2026-10-19T18:00:00Z'));
    expect(scheduler.pending().filter((task) => task.dedupeKey?.includes(ticketId))).toHaveLength(4);
  });

  it('suspends the clocks of every ticket of a product whose SLA was turned off, and lifts it when it is on again, moving their notices (ADR-0058 §8)', async () => {
    const [a, b] = [await aTicketWithClocks(), await aTicketWithClocks()];
    const other = await aTicketWithClocks('00000000-0000-7000-8000-0000000000bb');
    terms.configure('00000000-0000-7000-8000-0000000000bb', slaOn());
    terms.configure(PRODUCT, slaOn({ enabled: false, enabledAt: null }));
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toMatchObject({ complete: true });
    for (const id of [a, b]) expect((await clocksOf(id))?.suspended).toBe(true);
    expect((await clocksOf(other))?.suspended).toBe(false);
    expect(scheduler.pending().filter((task) => task.dedupeKey?.includes(a))).toEqual([]);
    const version = (await tickets.findById(a)).unwrap().version;
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT }); // idempotent
    expect((await tickets.findById(a)).unwrap().version).toBe(version);
    terms.configure(PRODUCT, slaOn());
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    expect((await clocksOf(a))?.suspended).toBe(false);
    expect(scheduler.pending().filter((task) => task.dedupeKey?.includes(a))).toHaveLength(4);
  });

  it('suspends the first-response clock of the running tickets of a product that stops measuring it, and lifts it when it measures again, moving their notices (ADR-0135 §3)', async () => {
    const [a, b] = [await aTicketWithClocks(), await aTicketWithClocks()];
    const other = await aTicketWithClocks('00000000-0000-7000-8000-0000000000bb');
    terms.configure('00000000-0000-7000-8000-0000000000bb', slaOn());
    const noticesOf = (id: string) => scheduler.pending().filter((task) => task.dedupeKey?.includes(id));
    terms.configure(PRODUCT, slaOn({ enabled: false, enabledAt: null }));
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    terms.configure(PRODUCT, slaOn()); // the whole SLA is back: the walk scheduled every notice of both clocks
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    expect(noticesOf(a)).toHaveLength(4);
    terms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toMatchObject({ complete: true });
    for (const id of [a, b]) expect(await clocksOf(id)).toMatchObject({ suspended: false, firstResponseSuspended: true, firstResponse: { state: 'RUNNING' } });
    expect((await clocksOf(other))?.firstResponseSuspended).toBe(false);
    expect(noticesOf(a)).toHaveLength(2); // only the resolution's at-risk and breach notices are left
    const version = (await tickets.findById(a)).unwrap().version;
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT }); // idempotent
    expect((await tickets.findById(a)).unwrap().version).toBe(version);
    terms.configure(PRODUCT, slaOn());
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    expect((await clocksOf(a))?.firstResponseSuspended).toBe(false);
    expect(noticesOf(a)).toHaveLength(4);
  });

  it('leaves alone the ticket created while the first response was not measured, and the whole-SLA suspension of the others (ADR-0135 §3)', async () => {
    terms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
    const without = await aTicketWithClocks(PRODUCT, slaOn({ measureFirstResponse: false }));
    expect((await clocksOf(without))?.firstResponse).toBeNull();
    const version = (await tickets.findById(without)).unwrap().version;
    terms.configure(PRODUCT, slaOn());
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    expect((await clocksOf(without))?.firstResponse).toBeNull();
    expect((await tickets.findById(without)).unwrap().version).toBe(version); // never visited by the walk
  });

  it('is idempotent: running it again writes nothing', async () => {
    const ticketId = await aTicketWithClocks();
    clock.advance({ minutes: 180 });
    changeAt('2026-10-15T12:00:00Z');
    await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
    const version = (await tickets.findById(ticketId)).unwrap().version;
    clock.advance({ minutes: 30 });
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 0, complete: true });
    expect((await tickets.findById(ticketId)).unwrap().version).toBe(version);
  });

  it('leaves paused clocks, clocks of other products and products whose calendar never changed alone', async () => {
    const paused = await aTicketWithClocks();
    const ticket = (await tickets.findById(paused)).unwrap();
    expectOk(ticket.transitionTo({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, system()));
    ticket.keepSlaClocks(slaOn(), system());
    expectOk(await tickets.save(ticket));
    const other = await aTicketWithClocks('00000000-0000-7000-8000-0000000000bb');
    const before = [await clocksOf(paused), await clocksOf(other)];
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 0, complete: true }); // no change yet
    clock.advance({ minutes: 60 });
    changeAt('2026-10-15T09:30:00Z');
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 0, complete: true });
    expect([await clocksOf(paused), await clocksOf(other)]).toEqual(before);
  });

  it('skips a ticket it cannot rebase (gone from the store) and finishes the product, warning with ids only', async () => {
    const ids = [await aTicketWithClocks(), await aTicketWithClocks(), await aTicketWithClocks()].sort();
    clock.advance({ minutes: 180 });
    changeAt('2026-10-15T12:00:00Z');
    const gone = ids[0] as string;
    const findById = tickets.findById.bind(tickets);
    tickets.findById = (id: string) => (id === gone ? Promise.resolve(None) : findById(id));
    expect(await recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 2, complete: true });
    expect(logger.warnings).toEqual([{ event: 'sla_recompute_ticket_skipped', fields: { ticketId: gone, productId: PRODUCT } }]);
  });

  it('starts over when the calendar changed again while it ran, and says it did not finish after its rounds when it keeps changing', async () => {
    const ticketId = await aTicketWithClocks();
    clock.advance({ minutes: 240 }); // 13:00: every change it is told of happened just after 12:00
    let changes = 0;
    const moving = {
      policyNamesOf: () => Promise.resolve(new Map<string, string>()),
      termsOf: () => {
        changes += 1; // every question sees a newer change: a calendar edited while the task runs
        return Promise.resolve(Some(slaOn({ calendar: office, calendarHistory: [{ calendar: slaOn().calendar, until: new Date(at('2026-10-15T12:00:00Z').getTime() + changes) }] })));
      },
    };
    const restless = new RecomputeSlaDueInstants({ tickets, terms: moving, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, notices: new SlaNoticeTasks(scheduler), history: new InMemoryTicketStatusHistoryReader(new InMemoryTicketActivity()), pageSize: 2 });
    expect(await restless.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).toEqual({ rescheduled: 1, complete: false });
    expect(changes).toBeGreaterThan(2); // it started over
    expect((await clocksOf(ticketId))?.resolution.since).toEqual(clock.now());

    let asked = 0;
    const settling = {
      policyNamesOf: () => Promise.resolve(new Map<string, string>()),
      termsOf: () => {
        asked += 1; // a newer change the first time it checks, then none
        return Promise.resolve(Some(slaOn({ calendar: office, calendarHistory: [{ calendar: slaOn().calendar, until: at(asked <= 2 ? '2026-10-15T12:00:00Z' : '2026-10-15T12:00:01Z') }] })));
      },
    };
    const settled = new RecomputeSlaDueInstants({ tickets, terms: settling, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, notices: new SlaNoticeTasks(scheduler), history: new InMemoryTicketStatusHistoryReader(new InMemoryTicketActivity()), pageSize: 2 });
    expect((await settled.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT })).complete).toBe(true);
  });
});
