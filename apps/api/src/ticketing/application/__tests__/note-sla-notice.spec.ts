import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { freezeTicket } from '../../../../test/support/frozen-data.js';
import { expectOk } from '../../../../test/support/result.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';
import { leaveFirstResponseClock } from '../../../../test/fakes/first-response-clock.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { NoteSlaNotice } from '../note-sla-notice.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const at = (iso: string): Date => new Date(iso);
const FIRST_AT_RISK = { clock: 'FIRST_RESPONSE', kind: 'AT_RISK' } as const;

/**
 * ADR-0058 §5: the scheduler's at-risk or breach task reached its instant. The ticket decides again from its clock as it is NOW, so a task that outlived a
 * pause, a met target or a discard does nothing, and a due one records the event the bell follows, once.
 */
describe('NoteSlaNotice (ADR-0058 §5)', () => {
  const clock = new FakeClock(at('2026-10-15T09:00:00Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let tickets: InMemoryTicketRepository;
  let terms: FakeSlaTermsDirectory;
  let note: NoteSlaNotice;
  let ticketId: string;

  beforeEach(async () => {
    clock.advance({ milliseconds: at('2026-10-15T09:00:00Z').getTime() - clock.now().getTime() });
    tickets = new InMemoryTicketRepository();
    terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn()); // every minute counts: NORMAL first response 480 min, at risk from 15:00
    note = new NoteSlaNotice({ tickets, terms, unitOfWork: new InMemoryUnitOfWork(), contexts });
    const ticket = expectOk(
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
          firstMessageId: ids.next(),
          firstMessageBody: 'Help',
        },
        system(),
      ),
    );
    expectOk(await tickets.save(ticket));
    await startClocksOf(tickets, ticket.id, system());
    ticketId = ticket.id;
    tickets.outbox.length = 0;
  });

  it('records the at-risk event of a due notice, as the system, and saves the ticket', async () => {
    clock.advance({ minutes: 360 });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'SENT' });
    expect(tickets.outbox).toMatchObject([{ type: 'ticketing.sla-at-risk', actor: { type: 'SYSTEM' }, payload: { ticketId, productId: PRODUCT, clock: 'FIRST_RESPONSE' } }]);
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    expect(tickets.outbox).toHaveLength(1);
  });

  it('answers when a notice that ran early is due, and writes nothing', async () => {
    clock.advance({ minutes: 60 });
    const version = (await tickets.findById(ticketId)).unwrap().version;
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NOT_DUE', dueAt: at('2026-10-15T15:00:00Z') });
    expect((await tickets.findById(ticketId)).unwrap().version).toBe(version);
    expect(tickets.outbox).toEqual([]);
  });

  it('does nothing for a stale task: a paused clock, an unknown ticket, a product whose SLA is now off', async () => {
    const ticket = (await tickets.findById(ticketId)).unwrap();
    expectOk(ticket.transitionTo({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, system()));
    ticket.keepSlaClocks(slaOn(), system());
    expectOk(await tickets.save(ticket));
    tickets.outbox.length = 0;
    clock.advance({ minutes: 600 });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId: '00000000-0000-7000-8000-00000000dead', notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    expect(tickets.outbox).toEqual([]);
  });

  it.each(['NONE', 'SUSPENDED'] as const)('sends nothing for a first-response notice already scheduled when the clock is %s, and keeps the resolution notices (ADR-0135 §4)', async (state) => {
    await leaveFirstResponseClock(tickets, ticketId, state);
    tickets.outbox.length = 0;
    clock.advance({ minutes: 600 }); // past the target of the first response and in the last quarter of the resolution (NORMAL: 1620 min)
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: { clock: 'FIRST_RESPONSE', kind: 'BREACHED' } })).toEqual({ outcome: 'NONE' });
    expect(tickets.outbox).toEqual([]);
    clock.advance({ minutes: 1100 });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: { clock: 'RESOLUTION', kind: 'BREACHED' } })).toEqual({ outcome: 'SENT' });
  });

  it('sends nothing for a first-response notice while the product now says it does not measure it, before the walk suspends the ticket clock, and keeps the resolution notices (ADR-0135 §4)', async () => {
    terms.configure(PRODUCT, slaOn({ measureFirstResponse: false }));
    clock.advance({ minutes: 600 });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: { clock: 'FIRST_RESPONSE', kind: 'BREACHED' } })).toEqual({ outcome: 'NONE' });
    expect(tickets.outbox).toEqual([]);
    clock.advance({ minutes: 1100 });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: { clock: 'RESOLUTION', kind: 'BREACHED' } })).toEqual({ outcome: 'SENT' });
  });

  it('sends nothing of a ticket whose data were frozen since it was scheduled, and keeps no notice on it (ADR-0191 §5)', async () => {
    await freezeTicket(tickets, ticketId);
    const { version } = (await tickets.findById(ticketId)).unwrap();
    tickets.outbox.length = 0;
    clock.advance({ minutes: 360 });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    expect((await tickets.findById(ticketId)).unwrap().version).toBe(version);
    expect(tickets.outbox).toEqual([]);
  });

  it('sends nothing while the product has its SLA off: there is no badge either (ADR-0058 §8)', async () => {
    terms.configure(PRODUCT, slaOn({ enabled: false, enabledAt: null }));
    clock.advance({ minutes: 600 });
    expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    expect(tickets.outbox).toEqual([]);
  });

  describe('when another write of the ticket wins in between (the retry path)', () => {
    /** Before each of the next `times` saves, somebody else moves the ticket to WAITING_CUSTOMER (its clocks pause), so that save loses on the version. */
    const racing = (times: number) => {
      let left = times;
      const save = tickets.save.bind(tickets);
      tickets.save = async (ticket) => {
        if (left > 0) {
          left -= 1;
          const other = (await tickets.findById(ticket.id)).unwrap();
          expectOk(other.transitionTo({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, system()));
          other.keepSlaClocks(slaOn(), system());
          expectOk(await save(other));
        }
        return save(ticket);
      };
    };

    it('loads the ticket again and decides again with what the other write left: its clocks paused, so nothing is sent', async () => {
      clock.advance({ minutes: 360 }); // NORMAL: at risk from 15:00
      racing(1);
      tickets.outbox.length = 0;
      expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
      expect((await tickets.findById(ticketId)).unwrap().slaClocks?.noticesSent).toEqual([]);
      expect(tickets.outbox.filter((e) => e.type.startsWith('ticketing.sla-'))).toEqual([]); // the lost attempt recorded nothing
    });

    /** Before each of the next `times` saves of the use case, somebody else renames the subject (the clocks do not move), so that save loses on the version. Counts the use case's saves. */
    const renaming = (times: number): { readonly saves: () => number } => {
      let left = times;
      let saves = 0;
      const save = tickets.save.bind(tickets);
      tickets.save = async (ticket) => {
        saves += 1;
        if (left > 0) {
          left -= 1;
          const other = (await tickets.findById(ticket.id)).unwrap();
          expectOk(other.changeSubject('Renamed', StatusCategory.NEW, system()));
          expectOk(await save(other));
        }
        return save(ticket);
      };
      return { saves: () => saves };
    };

    it('saves a SUPPRESSED notice, so the task never repeats it', async () => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(ticket.changePriority('URGENT', StatusCategory.NEW, system()));
      expectOk(await tickets.save(ticket));
      clock.advance({ minutes: 600 });
      expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'SUPPRESSED' });
      expect((await tickets.findById(ticketId)).unwrap().slaClocks?.noticesSent).toEqual(['FIRST_RESPONSE.AT_RISK']);
      expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    });

    it('saves a SUPPRESSED notice on the attempt after a lost save, so the task never repeats it', async () => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(ticket.changePriority('URGENT', StatusCategory.NEW, system()));
      expectOk(await tickets.save(ticket));
      clock.advance({ minutes: 600 });
      const race = renaming(1);
      tickets.outbox.length = 0;
      expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'SUPPRESSED' });
      expect(race.saves()).toBe(2);
      const saved = (await tickets.findById(ticketId)).unwrap();
      expect(saved.toSnapshot().subject).toBe('Renamed'); // saved over the rival write, not instead of it
      expect(saved.slaClocks?.noticesSent).toEqual(['FIRST_RESPONSE.AT_RISK']);
      expect(tickets.outbox.filter((e) => e.type.startsWith('ticketing.sla-'))).toEqual([]); // a suppressed notice records no event
      expect(await note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).toEqual({ outcome: 'NONE' });
    });

    it('throws the conflict after its last attempt, writing nothing, so the scheduler runs the task again', async () => {
      clock.advance({ minutes: 360 });
      // Each rival write renames the subject (the clocks do not move), so every attempt still finds the notice due and loses its save.
      const race = renaming(4);
      tickets.outbox.length = 0;
      await expect(note.execute({ tenantId: TEST_TENANT_ID, ticketId, notice: FIRST_AT_RISK })).rejects.toBeInstanceOf(ConcurrencyError);
      expect(race.saves()).toBe(3); // three attempts, then the scheduler's retry
      expect(tickets.outbox.filter((e) => e.type.startsWith('ticketing.sla-'))).toEqual([]);
      expect((await tickets.findById(ticketId)).unwrap().slaClocks?.noticesSent).toEqual([]);
    });
  });
});
