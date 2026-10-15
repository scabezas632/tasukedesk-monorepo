import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { SLA_NOTICE_TASK, SlaNoticeTasks } from '../sla-notice-tasks.js';
import { TicketSlaKeeper } from '../ticket-sla-keeper.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const clock = new FakeClock(new Date('2026-10-15T09:00:00Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const aTicket = (): Ticket =>
  expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', 1)),
        productId: PRODUCT,
        ownerTeamId: '00000000-0000-7000-8000-0000000000b1',
        statusId: '00000000-0000-7000-8000-0000000000c1',
        workflowVersion: 1,
        source: 'WEB',
        contactId: '00000000-0000-7000-8000-0000000000cc',
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
        firstMessageId: '00000000-0000-7000-8000-0000000000d1',
        firstMessageBody: 'Help',
      },
      ctx(),
    ),
  );

describe('TicketSlaKeeper (ADR-0058 §8)', () => {
  let terms: FakeSlaTermsDirectory;
  let keeper: TicketSlaKeeper;
  beforeEach(() => {
    terms = new FakeSlaTermsDirectory();
    keeper = new TicketSlaKeeper(terms, new FakeAppLogger(), new SlaNoticeTasks(new InMemoryScheduler(new FakeIdGenerator())));
  });

  it('starts the clocks of a ticket that enters a product whose SLA is on', async () => {
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', targetMinutes: 1620 });
  });

  it('starts none when the product has its SLA off, or is not known', async () => {
    terms.configure(PRODUCT, slaOn({ enabled: false }));
    const off = aTicket();
    await keeper.start(off, ctx());
    expect(off.slaClocks).toBeNull();
    const unknown = aTicket();
    await new TicketSlaKeeper(new FakeSlaTermsDirectory(), new FakeAppLogger(), new SlaNoticeTasks(new InMemoryScheduler(new FakeIdGenerator()))).start(unknown, ctx());
    expect(unknown.slaClocks).toBeNull();
  });

  it('keeps the clocks with the terms in force now, and leaves alone a ticket that has none', async () => {
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    clock.advance({ minutes: 30 });
    expectOk(ticket.transitionTo({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, ctx()));
    terms.configure(PRODUCT, slaOn({ enabled: false })); // turned off later: the clocks the ticket has go on
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 30 });
    const without = aTicket();
    await keeper.keep(without, ctx());
    expect(without.slaClocks).toBeNull();
  });

  it('starts clocks only for a ticket created while the SLA was on: created at or after enabledAt (ADR-0059 §1)', async () => {
    const created = aTicket().toSnapshot().createdAt;
    for (const [enabledAt, expected] of [
      [new Date(created.getTime() + 1), false],
      [null, false],
      [created, true],
    ] as const) {
      terms.configure(PRODUCT, slaOn({ enabledAt }));
      const ticket = aTicket();
      await keeper.start(ticket, ctx());
      expect(ticket.slaClocks !== null, `enabledAt ${String(enabledAt)}`).toBe(expected);
    }
  });

  it('recalculates the targets with the ones in force now on a priority change, and keeps the ones a clock started with otherwise (ADR-0059 §2)', async () => {
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    const changed = slaOn({ targets: { ...slaOn().targets, NORMAL: { firstResponseMinutes: 7, resolutionMinutes: 9 } } });
    terms.configure(PRODUCT, changed);
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.resolution.targetMinutes).toBe(1620);
    await keeper.recalculate(ticket, ctx());
    expect(ticket.slaClocks?.resolution.targetMinutes).toBe(9);
  });
});

describe('TicketSlaKeeper when the product answers no SLA for a ticket that has clocks', () => {
  it('leaves the clocks as they are and warns with ids only, so the change of the ticket goes on', async () => {
    const terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await new TicketSlaKeeper(terms, new FakeAppLogger(), new SlaNoticeTasks(new InMemoryScheduler(new FakeIdGenerator()))).start(ticket, ctx());
    const before = ticket.slaClocks;
    const logger = new FakeAppLogger();
    const lost = new TicketSlaKeeper(new FakeSlaTermsDirectory(), logger, new SlaNoticeTasks(new InMemoryScheduler(new FakeIdGenerator())));
    await lost.keep(ticket, ctx());
    await lost.recalculate(ticket, ctx());
    expect(ticket.slaClocks).toEqual(before);
    expect(logger.warnings).toEqual([
      { event: 'ticket_sla_terms_missing', fields: { ticketId: ticket.id, productId: PRODUCT } },
      { event: 'ticket_sla_terms_missing', fields: { ticketId: ticket.id, productId: PRODUCT } },
    ]);
  });
});

/**
 * ADR-0058 §5: every running clock has an at-risk task and a breach task in the scheduler, one per ticket, clock and kind (the dedupe key). They follow the
 * clock in the unit of work of the change that moved it: a pause cancels them, a resume, a priority change or a new due instant schedules them again, a met
 * clock cancels them.
 */
describe('TicketSlaKeeper and the SLA notice tasks (ADR-0058 §5)', () => {
  const OPEN = '00000000-0000-7000-8000-0000000000c2';
  const SOLVED = '00000000-0000-7000-8000-0000000000c5';
  let terms: FakeSlaTermsDirectory;
  let scheduler: InMemoryScheduler;
  let keeper: TicketSlaKeeper;
  const keyOf = (ticket: Ticket, clock: string, kind: string) => `${SLA_NOTICE_TASK}:${ticket.id}:${clock}:${kind}`;
  const pendingOf = (ticket: Ticket): Record<string, string> =>
    Object.fromEntries(scheduler.pending().flatMap((task) => (task.dedupeKey?.includes(ticket.id) ? [[task.dedupeKey, task.runAt.toISOString()] as const] : [])));
  beforeEach(() => {
    clock.advance({ milliseconds: new Date('2026-10-15T09:00:00Z').getTime() - clock.now().getTime() });
    terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn()); // every minute counts; NORMAL: first response 480 min, resolution 1620 min
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    keeper = new TicketSlaKeeper(terms, new FakeAppLogger(), new SlaNoticeTasks(scheduler));
  });

  it('schedules the four notices of a ticket whose clocks start, keyed by ticket, clock and kind, carrying ids only', async () => {
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    expect(pendingOf(ticket)).toEqual({
      [keyOf(ticket, 'FIRST_RESPONSE', 'AT_RISK')]: '2026-10-15T15:00:00.000Z',
      [keyOf(ticket, 'FIRST_RESPONSE', 'BREACHED')]: '2026-10-15T17:00:00.000Z',
      [keyOf(ticket, 'RESOLUTION', 'AT_RISK')]: '2026-10-16T05:15:00.000Z',
      [keyOf(ticket, 'RESOLUTION', 'BREACHED')]: '2026-10-16T12:00:00.000Z',
    });
    expect(scheduler.pending()[0]).toMatchObject({ type: SLA_NOTICE_TASK, payload: { ticketId: ticket.id, clock: 'FIRST_RESPONSE', kind: 'AT_RISK' } });
  });

  it('schedules nothing for a ticket that gets no clocks', async () => {
    terms.configure(PRODUCT, slaOn({ enabled: false }));
    await keeper.start(aTicket(), ctx());
    expect(scheduler.pending()).toEqual([]);
  });

  it('cancels the notices of paused clocks and schedules them again, later, when the clocks resume', async () => {
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    clock.advance({ minutes: 60 });
    expectOk(ticket.transitionTo({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, ctx()));
    await keeper.keep(ticket, ctx());
    expect(pendingOf(ticket)).toEqual({});
    clock.advance({ minutes: 120 });
    expectOk(ticket.transitionTo({ statusId: OPEN, statusCategory: StatusCategory.OPEN }, ctx()));
    await keeper.keep(ticket, ctx());
    expect(pendingOf(ticket)[keyOf(ticket, 'FIRST_RESPONSE', 'BREACHED')]).toBe('2026-10-15T19:00:00.000Z'); // two hours later
    expect(Object.keys(pendingOf(ticket))).toHaveLength(4);
  });

  it('cancels the notices of the resolution when the ticket is solved', async () => {
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    clock.advance({ minutes: 30 });
    expectOk(ticket.transitionTo({ statusId: SOLVED, statusCategory: StatusCategory.SOLVED }, ctx()));
    await keeper.keep(ticket, ctx());
    expect(pendingOf(ticket)).toEqual({});
  });

  it('moves the notices on a priority change, and touches nothing when the clocks did not change', async () => {
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    const before = scheduler.tasks.length;
    await keeper.keep(ticket, ctx());
    expect(scheduler.tasks).toHaveLength(before);
    expectOk(ticket.changePriority('URGENT', StatusCategory.NEW, ctx()));
    await keeper.recalculate(ticket, ctx());
    expect(pendingOf(ticket)[keyOf(ticket, 'FIRST_RESPONSE', 'BREACHED')]).toBe('2026-10-15T10:00:00.000Z');
  });

  it('suspends the clocks of a ticket whose product has the SLA off now, cancelling its notices; on again, they come back (ADR-0058 §8)', async () => {
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    terms.configure(PRODUCT, slaOn({ enabled: false, enabledAt: null }));
    clock.advance({ minutes: 1 });
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.suspended).toBe(true);
    expect(pendingOf(ticket)).toEqual({});
    terms.configure(PRODUCT, slaOn());
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.suspended).toBe(false);
    expect(Object.keys(pendingOf(ticket))).toHaveLength(4);
  });
});
