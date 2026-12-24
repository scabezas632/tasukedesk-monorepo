import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketActivity } from '../../../../test/in-memory/in-memory-ticket-activity.js';
import { InMemoryTicketStatusHistoryReader } from '../../../../test/in-memory/in-memory-ticket-status-history.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { RecomputeSlaDueInstants } from '../recompute-sla-due-instants.js';
import { SLA_NOTICE_TASK, SlaNoticeTasks } from '../sla-notice-tasks.js';
import type { TicketActivityFact } from '../ticket-activity.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const at = (time: string): Date => new Date(`2026-10-15T${time}:00Z`);
const move = (from: StatusCategory, to: StatusCategory): TicketActivityFact => ({ type: 'STATUS_CHANGED', fromStatusId: '00000000-0000-7000-8000-0000000000c1', toStatusId: '00000000-0000-7000-8000-0000000000c2', fromCategory: from, toCategory: to });
const toHold = move(StatusCategory.NEW, StatusCategory.ON_HOLD);

/** ADR-0168: turning the on-hold pause on or off reaches the open tickets of the product. Every minute is business time. */
describe('RecomputeSlaDueInstants: the on-hold pause (ADR-0168)', () => {
  let clock: FakeClock;
  let ids: FakeIdGenerator;
  let tickets: InMemoryTicketRepository;
  let terms: FakeSlaTermsDirectory;
  let activity: InMemoryTicketActivity;
  let scheduler: InMemoryScheduler;
  let logger: FakeAppLogger;
  let recompute: RecomputeSlaDueInstants;
  let sequence: number;

  beforeEach(() => {
    clock = new FakeClock(at('09:00'));
    ids = new FakeIdGenerator();
    tickets = new InMemoryTicketRepository();
    terms = new FakeSlaTermsDirectory();
    for (const product of [PRODUCT, OTHER_PRODUCT]) terms.configure(product, slaOn());
    activity = new InMemoryTicketActivity();
    scheduler = new InMemoryScheduler(ids);
    logger = new FakeAppLogger();
    sequence = 0;
    recompute = new RecomputeSlaDueInstants({ tickets, terms, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids), logger, notices: new SlaNoticeTasks(scheduler), history: new InMemoryTicketStatusHistoryReader(activity), pageSize: 2 });
  });

  const record = (ticketId: string, time: string, fact: TicketActivityFact) => activity.append([{ ticketId, eventId: ids.next(), occurredAt: at(time), actor: { type: 'SYSTEM', id: null }, fact }]);

  /** A ticket opened at 09:00, moved to `category` at `since`, with its history unless told otherwise. */
  const aTicket = async (category: StatusCategory, since: string, options: { productId?: string; history?: boolean } = {}): Promise<string> => {
    const ctx = new DefaultDomainContextFactory(new FakeClock(at('09:00')), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const ticket = expectOk(
      Ticket.open(
        { number: expectOk(TicketNumber.of('IBU', (sequence += 1))), productId: options.productId ?? PRODUCT, ownerTeamId: '00000000-0000-7000-8000-0000000000b1', statusId: '00000000-0000-7000-8000-0000000000c1', workflowVersion: 1, source: 'WEB', contactId: '00000000-0000-7000-8000-0000000000cc', contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ids.next(), firstMessageBody: 'Help' },
        ctx,
      ),
    );
    expectOk(await tickets.save(ticket));
    await startClocksOf(tickets, ticket.id, ctx);
    const snapshot = (await tickets.findById(ticket.id)).unwrap().toSnapshot();
    const state = { ...(snapshot.state as Extract<TicketSnapshot['state'], { type: 'PRODUCT' }>), statusCategory: category };
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...snapshot, state, statusChangedAt: at(since) })));
    if (options.history !== false) {
      await record(ticket.id, '09:00', { type: 'TICKET_OPENED', source: 'WEB', contactId: '00000000-0000-7000-8000-0000000000cc', originKind: null, originTicketId: null });
      if (category !== StatusCategory.NEW) await record(ticket.id, since, move(StatusCategory.NEW, category));
    }
    return ticket.id;
  };
  const load = async (id: string) => (await tickets.findById(id)).unwrap();
  const run = () => recompute.execute({ tenantId: TEST_TENANT_ID, productId: PRODUCT });
  const noticesOf = (id: string) => scheduler.pending().filter((task) => task.dedupeKey?.startsWith(`${SLA_NOTICE_TASK}:${id}`));
  const turn = (pauseOnHold: boolean, time: string) => {
    for (const product of [PRODUCT, OTHER_PRODUCT]) terms.configure(product, slaOn({ pauseOnHold }));
    clock.advance({ milliseconds: at(time).getTime() - clock.now().getTime() });
  };

  it('pauses the tickets on hold, gives the hold back to the ones already in work, page after page, and leaves the rest alone', async () => {
    const held = await aTicket(StatusCategory.ON_HOLD, '10:00');
    const resumed = await aTicket(StatusCategory.OPEN, '11:00', { history: false });
    await record(resumed, '09:00', { type: 'TICKET_OPENED', source: 'WEB', contactId: '00000000-0000-7000-8000-0000000000cc', originKind: null, originTicketId: null });
    await record(resumed, '10:00', toHold);
    await record(resumed, '11:00', move(StatusCategory.ON_HOLD, StatusCategory.OPEN));
    const solved = await aTicket(StatusCategory.SOLVED, '10:00');
    const elsewhere = await aTicket(StatusCategory.ON_HOLD, '10:00', { productId: OTHER_PRODUCT });
    const untouched = [(await load(solved)).version, (await load(elsewhere)).version];
    turn(true, '12:00');

    expect(await run()).toEqual({ rescheduled: 2, complete: true });

    expect((await load(held)).slaClocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 60 });
    expect(noticesOf(held)).toEqual([]);
    expect((await load(resumed)).slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 120, dueAt: new Date('2026-10-16T13:00:00Z') });
    expect(noticesOf(resumed).find((task) => task.dedupeKey === `${SLA_NOTICE_TASK}:${resumed}:RESOLUTION:BREACHED`)?.runAt).toEqual(new Date('2026-10-16T13:00:00Z'));
    expect([(await load(solved)).version, (await load(elsewhere)).version]).toEqual(untouched);
  });

  it('only pauses from now on a ticket whose history does not reach its opening, and says so by ids', async () => {
    const id = await aTicket(StatusCategory.ON_HOLD, '10:00', { history: false });
    await record(id, '10:00', toHold);
    turn(true, '12:00');
    await run();
    expect((await load(id)).slaClocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 180 });
    expect(logger.warnings).toEqual([{ event: 'sla_hold_refund_skipped', fields: { ticketId: id, productId: PRODUCT } }]);
  });

  it('asks to run again later while a history has not caught up, without touching the ticket', async () => {
    const id = await aTicket(StatusCategory.ON_HOLD, '11:59', { history: false });
    const version = (await load(id)).version;
    turn(true, '12:00');
    expect(await run()).toEqual({ rescheduled: 0, complete: false, retryAfterMs: 30_000 });
    expect((await load(id)).version).toBe(version);
    await record(id, '09:00', { type: 'TICKET_OPENED', source: 'WEB', contactId: '00000000-0000-7000-8000-0000000000cc', originKind: null, originTicketId: null });
    await record(id, '11:59', toHold);
    expect(await run()).toEqual({ rescheduled: 1, complete: true });
    expect((await load(id)).slaClocks?.resolution.elapsedMinutes).toBe(179);
  });

  it('writes nothing the second time, and turned off resumes the paused clocks from then, taking nothing back (S12)', async () => {
    const id = await aTicket(StatusCategory.ON_HOLD, '10:00');
    turn(true, '12:00');
    await run();
    const version = (await load(id)).version;
    expect(await run()).toEqual({ rescheduled: 0, complete: true });
    expect((await load(id)).version).toBe(version);
    turn(false, '13:00');
    expect(await run()).toEqual({ rescheduled: 1, complete: true });
    expect((await load(id)).slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 60, since: at('13:00') });
    expect(noticesOf(id)).toHaveLength(4);
    expect(await run()).toEqual({ rescheduled: 0, complete: true });
  });
});
