import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { DEFAULT_SLA_POLICY, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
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

  it('starts only the resolution clock when the product does not measure the first response (ADR-0135 §2), and both again as before when it does', async () => {
    terms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
    const off = aTicket();
    await keeper.start(off, ctx());
    expect(off.slaClocks?.firstResponse).toBeNull();
    expect(off.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', targetMinutes: 1620 });
    terms.configure(PRODUCT, slaOn());
    const on = aTicket();
    await keeper.start(on, ctx());
    expect(on.slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', targetMinutes: 480 });
  });

  it('a ticket that is touched follows the first-response switch at once, and a ticket without the clock stays without it (ADR-0135 §3)', async () => {
    terms.configure(PRODUCT, slaOn());
    const ticket = aTicket();
    await keeper.start(ticket, ctx());
    terms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.firstResponseSuspended).toBe(true);
    terms.configure(PRODUCT, slaOn());
    await keeper.recalculate(ticket, ctx());
    expect(ticket.slaClocks?.firstResponseSuspended).toBe(false);
    terms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
    const created = aTicket();
    await keeper.start(created, ctx());
    terms.configure(PRODUCT, slaOn());
    await keeper.keep(created, ctx());
    expect(created.slaClocks?.firstResponse).toBeNull();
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

  // ADR-0135 §4: no `SLA_AT_RISK` or `SLA_BREACHED` for a first response the ticket does not have or has suspended; the resolution keeps its two.
  it.each([
    ['has none', true, (sla: NonNullable<Ticket['slaClocks']>) => ({ ...sla, firstResponse: null })],
    ['has it suspended', false, (sla: NonNullable<Ticket['slaClocks']>) => ({ ...sla, firstResponseSuspended: true })], // its product does not measure it (ADR-0135 §3)
  ])('schedules only the notices of the resolution for a ticket that %s (ADR-0135 §4)', async (_name, measured, change) => {
    const started = aTicket();
    await keeper.start(started, ctx());
    terms.configure(PRODUCT, slaOn({ measureFirstResponse: measured }));
    const snapshot = started.toSnapshot();
    const ticket = Ticket.fromSnapshot({ ...snapshot, sla: change(snapshot.sla as NonNullable<typeof snapshot.sla>) });
    expectOk(ticket.changePriority('URGENT', StatusCategory.NEW, ctx()));
    await keeper.recalculate(ticket, ctx()); // the clocks changed: every notice is cancelled and the ones still owed are scheduled again
    expect(pendingOf(ticket)).toEqual({
      [keyOf(ticket, 'RESOLUTION', 'AT_RISK')]: '2026-10-15T15:00:00.000Z',
      [keyOf(ticket, 'RESOLUTION', 'BREACHED')]: '2026-10-15T17:00:00.000Z',
    });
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

/**
 * ADR-0060: the clocks of a ticket take the policy of the company in its contact snapshot when they start (§4), a priority change takes the policy of the
 * company it has now, and a change of that company (ADR-0041) recomputes them from their start with the new company's policy (§5), a SOLVED ticket's stopped
 * resolution included (§8.9). Each ticket keeps the id of the policy its targets came from.
 */
describe('TicketSlaKeeper with SLA policies by company (ADR-0060)', () => {
  const PREMIUM_COMPANY = '00000000-0000-7000-8000-00000000c0a1';
  const PREMIUM_POLICY = '00000000-0000-7000-8000-00000000f0a1';
  const SOLVED = '00000000-0000-7000-8000-0000000000c5';
  const OPEN = '00000000-0000-7000-8000-0000000000c2';
  const premium = () => slaOn({ policyId: PREMIUM_POLICY, targets: { ...slaOn().targets, NORMAL: { firstResponseMinutes: 60, resolutionMinutes: 240 } } });
  let terms: FakeSlaTermsDirectory;
  let keeper: TicketSlaKeeper;
  const aTicketOf = (companyId: string | null): Ticket => {
    const ticket = aTicket();
    if (companyId !== null) expectOk(ticket.changeContactCompany(companyId, StatusCategory.NEW, ctx()));
    ticket.pullEvents();
    return ticket;
  };
  beforeEach(() => {
    clock.advance({ milliseconds: new Date('2026-10-15T09:00:00Z').getTime() - clock.now().getTime() });
    terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn()); // the default policy: NORMAL 480 / 1620
    terms.configureCompany(PRODUCT, PREMIUM_COMPANY, premium());
    keeper = new TicketSlaKeeper(terms, new FakeAppLogger(), new SlaNoticeTasks(new InMemoryScheduler(new FakeIdGenerator())));
  });

  it('starts the clocks with the policy of the company of the ticket, and with the default policy for a ticket without company (§3, §4)', async () => {
    const ofPremium = aTicketOf(PREMIUM_COMPANY);
    await keeper.start(ofPremium, ctx());
    expect(ofPremium.slaClocks).toMatchObject({ policyId: PREMIUM_POLICY, firstResponse: { targetMinutes: 60, dueAt: new Date('2026-10-15T10:00:00Z') }, resolution: { targetMinutes: 240 } });
    const without = aTicketOf(null);
    await keeper.start(without, ctx());
    expect(without.slaClocks).toMatchObject({ policyId: DEFAULT_SLA_POLICY, firstResponse: { targetMinutes: 480 }, resolution: { targetMinutes: 1620 } });
  });

  it('recalculates a priority change with the policy the company of the ticket has NOW, and keeps its id', async () => {
    const ticket = aTicketOf(PREMIUM_COMPANY);
    terms.configureCompany(PRODUCT, PREMIUM_COMPANY, slaOn()); // not assigned yet when the ticket opened: the default
    await keeper.start(ticket, ctx());
    expect(ticket.slaClocks?.policyId).toBe(DEFAULT_SLA_POLICY);
    terms.configureCompany(PRODUCT, PREMIUM_COMPANY, premium()); // assigned since: a running clock keeps its targets (§4)...
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks).toMatchObject({ policyId: DEFAULT_SLA_POLICY, firstResponse: { targetMinutes: 480 } });
    expectOk(ticket.changePriority('URGENT', StatusCategory.NEW, ctx()));
    await keeper.recalculate(ticket, ctx()); // ...until the priority changes: the current policy, for the new priority
    expect(ticket.slaClocks).toMatchObject({ policyId: PREMIUM_POLICY, firstResponse: { targetMinutes: 60 }, resolution: { targetMinutes: 480 } });
  });

  it('recomputes the running clocks from their start with the new company policy when the company of the ticket changes, keeping the elapsed time (§5)', async () => {
    const ticket = aTicketOf(null);
    await keeper.start(ticket, ctx());
    clock.advance({ minutes: 30 });
    expectOk(ticket.changeContactCompany(PREMIUM_COMPANY, StatusCategory.NEW, ctx()));
    await keeper.retargetForCompany(ticket, ctx());
    expect(ticket.slaClocks).toMatchObject({
      policyId: PREMIUM_POLICY,
      firstResponse: { state: 'RUNNING', targetMinutes: 60, elapsedMinutes: 30, dueAt: new Date('2026-10-15T10:00:00Z') },
      resolution: { targetMinutes: 240, elapsedMinutes: 30 },
    });
    expectOk(ticket.changeContactCompany(null, StatusCategory.NEW, ctx())); // unlinking is a change too: the default policy
    await keeper.retargetForCompany(ticket, ctx());
    expect(ticket.slaClocks).toMatchObject({ policyId: DEFAULT_SLA_POLICY, firstResponse: { targetMinutes: 480 }, resolution: { targetMinutes: 1620 } });
  });

  it('recomputes the stopped resolution of a SOLVED ticket, which resumes with it when reopened; a met first response does not change (§8.9)', async () => {
    const ticket = aTicketOf(null);
    await keeper.start(ticket, ctx());
    clock.advance({ minutes: 20 });
    ticket.replyDelivered(clock.now(), StatusCategory.NEW);
    clock.advance({ minutes: 280 });
    expectOk(ticket.transitionTo({ statusId: SOLVED, statusCategory: StatusCategory.SOLVED }, ctx()));
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'STOPPED', elapsedMinutes: 300, breachedAt: null });
    const firstResponse = ticket.slaClocks?.firstResponse;
    expectOk(ticket.changeContactCompany(PREMIUM_COMPANY, StatusCategory.SOLVED, ctx()));
    await keeper.retargetForCompany(ticket, ctx());
    expect(ticket.slaClocks?.firstResponse).toEqual(firstResponse);
    expect(ticket.slaClocks).toMatchObject({ policyId: PREMIUM_POLICY, resolution: { state: 'STOPPED', targetMinutes: 240, elapsedMinutes: 300, breachedAt: clock.now() } });
    clock.advance({ minutes: 10 });
    expectOk(ticket.transitionTo({ statusId: OPEN, statusCategory: StatusCategory.OPEN }, ctx()));
    await keeper.keep(ticket, ctx());
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', targetMinutes: 240, metAt: null });
  });
});
