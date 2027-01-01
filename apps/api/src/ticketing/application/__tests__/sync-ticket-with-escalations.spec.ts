import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { EscalationWindow } from '../escalation-window.js';
import { SyncTicketWithEscalations } from '../sync-ticket-with-escalations.js';
import type { TicketSlaKeeper } from '../ticket-sla-keeper.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const TECH = '00000000-0000-7000-8000-0000000000b2';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c2';
const REVIEW = '00000000-0000-7000-8000-0000000000c3';
const PENDING = '00000000-0000-7000-8000-0000000000c4';
const SOLVED = '00000000-0000-7000-8000-0000000000c5';
const ASKED = '00000000-0000-7000-8000-0000000000c6';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const WINDOW = '00000000-0000-7000-8000-0000000000e9';

const agent = (teamIds: string[], role: 'AGENT' | 'SUPERVISOR' = 'AGENT'): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000a001',
  tenantAdmin: false,
  memberships: [{ productId: PRODUCT, role }],
  teamIds,
});

describe('SyncTicketWithEscalations (ADR-0053 §4, ADR-0055 §5: the ticket follows its escalation window)', () => {
  let tickets: InMemoryTicketRepository;
  let workflows: FakeWorkflowDirectory;
  let logger: FakeAppLogger;
  let sync: SyncTicketWithEscalations;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const helper = (): DomainContext => contexts.create({ actor: agent([HELP_DESK]) });

  const syncOf = (statuses: FakeStatusDirectory, sla: TicketSlaKeeper): SyncTicketWithEscalations => {
    const unitOfWork = new InMemoryUnitOfWork();
    const window = new EscalationWindow({ statuses, workflows, dependencies: new InMemoryTicketDependencyRepository(), tickets, escalations: new FakeOpenEscalationsReader(), unitOfWork, logger, sla });
    return new SyncTicketWithEscalations({ tickets, access: new TicketAccessPolicy(), unitOfWork, window });
  };
  const current = async (): Promise<TicketSnapshot> => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const putIn = async (statusId: string, statusCategory: StatusCategory): Promise<void> => {
    const ticket = (await tickets.findById(ticketId)).unwrap();
    tickets.clear();
    const snapshot = ticket.toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...snapshot, version: 0, state: { type: 'PRODUCT', statusId, statusCategory, workflowVersion: 1 } })));
    tickets.outbox.length = 0;
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW, StatusCategory.NEW);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    statuses.setReopen(PRODUCT, IN_PROGRESS);
    statuses.setEscalationSync(PRODUCT, REVIEW, PENDING);
    statuses.setInformationRequested(PRODUCT, ASKED);
    workflows = new FakeWorkflowDirectory();
    for (const [from, to] of [[NEW, REVIEW], [IN_PROGRESS, REVIEW], [REVIEW, PENDING], [REVIEW, IN_PROGRESS]] as const) {
      workflows.add({ productId: PRODUCT, version: 1, from, to, toCategory: StatusCategory.OPEN, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
    }
    logger = new FakeAppLogger();
    sync = syncOf(statuses, slaKeeper());
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: NEW,
          workflowVersion: 1,
          source: 'EMAIL',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: '00000000-0000-7000-8000-0000000000d1',
          firstMessageBody: 'Help',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    tickets.outbox.length = 0;
  });

  describe('findFor', () => {
    it('answers the ticket and where it is to an agent who sees it, and nothing to anyone else', async () => {
      expect((await sync.findFor(agent([HELP_DESK]), ticketId)).unwrap()).toEqual({ id: ticketId, productId: PRODUCT, ownerTeamId: HELP_DESK, place: 'NEW', frozen: false });
      expect((await sync.findFor(agent([], 'SUPERVISOR'), ticketId.toUpperCase())).isSome()).toBe(true);
      expect((await sync.findFor(agent([TECH]), ticketId)).isNone()).toBe(true);
      expect((await sync.findFor({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false }, ticketId)).isNone()).toBe(true);
      expect((await sync.findFor(agent([HELP_DESK]), 'IBU-1')).isNone()).toBe(true);
    });

    it('says when the data of its person are frozen, also by the id alone (ADR-0191 §5)', async () => {
      expect(await sync.isFrozen(ticketId)).toBe(false);
      const stored = (await tickets.findById(ticketId)).unwrap().toSnapshot();
      expectOk(await tickets.save(Ticket.fromSnapshot({ ...stored, frozenAt: new Date('2026-05-31T12:00:00.000Z') })));
      expect((await sync.findFor(agent([HELP_DESK]), ticketId)).unwrap().frozen).toBe(true);
      expect(await sync.isFrozen(ticketId)).toBe(true);
      expect(await sync.isFrozen('00000000-0000-7000-8000-0000000000ff')).toBe(false);
    });
  });

  describe('escalationOpened', () => {
    it('opens the window: moves the ticket to the INTERNAL_REVIEW status as the system; the window\'s event alone stands for the notice (its pre-created rule sends it, ADR-0085 §9)', async () => {
      expectOk(await sync.escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper()));
      expect((await current()).state).toEqual({ type: 'PRODUCT', statusId: REVIEW, statusCategory: 'ON_HOLD', workflowVersion: 1 });
      expect(tickets.outbox.map((event) => [event.type, event.actor, event.payload['toStatusId']])).toEqual([
        ['ticketing.ticket-status-changed', { type: 'SYSTEM', id: 'escalation-sync' }, REVIEW],
        ['ticketing.escalation-window-opened', { type: 'SYSTEM', id: 'escalation-sync' }, undefined],
      ]);
      expect(logger.warnings).toEqual([]);
    });

    it('announces the window it opened, by the escalation that opened it, in the chain of the escalation (ADR-0085 §1: «una derivación se creó»)', async () => {
      const ctx = helper();
      expectOk(await sync.escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, ctx));
      const opened = tickets.outbox.find((event) => event.type === 'ticketing.escalation-window-opened');
      expect(opened?.payload).toEqual({ ticketId, productId: PRODUCT, escalationId: WINDOW });
      expect(opened?.correlationId).toBe(ctx.correlationId);
    });

    it('announces the window of a ticket already in its review status too, which does not move', async () => {
      await putIn(REVIEW, StatusCategory.ON_HOLD);
      expectOk(await sync.escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper()));
      expect(tickets.outbox.map((event) => event.type)).toEqual(['ticketing.escalation-window-opened']);
    });

    it('takes the ticket id in any spelling of its UUID, and announces the window under its canonical id', async () => {
      expectOk(await sync.escalationOpened({ ticketId: ticketId.toUpperCase(), windowKey: WINDOW, opensWindow: true }, helper()));

      expect((await current()).state).toMatchObject({ statusId: REVIEW });
      expect(tickets.outbox.find((event) => event.type === 'ticketing.escalation-window-opened')?.payload).toMatchObject({ ticketId });
    });

    it('answers a conflicting write as such, so the escalation command runs again', async () => {
      tickets.save = () => Promise.resolve(Err(new ConcurrencyError('Ticket', ticketId)));

      expect((await sync.escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper())).isErr()).toBe(true);
    });

    it('joins an open window without moving or announcing anything, but still writes the ticket (concurrent openings and closings conflict on it)', async () => {
      const before = (await current()).version;
      expectOk(await sync.escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: false }, helper()));
      expect((await current()).state).toMatchObject({ statusId: NEW });
      expect((await current()).version).toBe(before + 1);
      expect(tickets.outbox).toEqual([]);
    });

    it('moves the ticket even when its workflow version lacks the transition, and leaves a warning with ids only', async () => {
      await putIn(PENDING, StatusCategory.OPEN); // no edge PENDING -> REVIEW in this version
      expectOk(await sync.escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper()));
      expect((await current()).state).toMatchObject({ statusId: REVIEW });
      expect(logger.warnings).toEqual([{ event: 'ticket_moved_outside_its_workflow', fields: { ticketId, productId: PRODUCT, workflowVersion: 1 } }]);
      expect(JSON.stringify(logger.warnings)).not.toMatch(/Jane|jane/);
    });
  });

  describe('escalationClosed', () => {
    beforeEach(async () => {
      expectOk(await sync.escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper()));
      tickets.outbox.length = 0;
    });

    it('closes the window with something resolved: the PENDING_COMMUNICATION status', async () => {
      expectOk(await sync.escalationClosed({ ticketId, closesWindow: true, anyResolved: true }, helper()));
      expect((await current()).state).toMatchObject({ statusId: PENDING, statusCategory: 'OPEN' });
      expect(tickets.outbox.map((event) => [event.type, event.actor.type, event.payload['from'], event.payload['to']])).toEqual([['ticketing.ticket-status-changed', 'SYSTEM', 'ON_HOLD', 'OPEN']]);
    });

    it('closes the window with everything returned: the REOPEN status', async () => {
      expectOk(await sync.escalationClosed({ ticketId, closesWindow: true, anyResolved: false }, helper()));
      expect((await current()).state).toMatchObject({ statusId: IN_PROGRESS, statusCategory: 'OPEN' });
    });

    it('moves nothing while another escalation keeps the window open, and still writes the ticket', async () => {
      const before = (await current()).version;
      expectOk(await sync.escalationClosed({ ticketId, closesWindow: false, anyResolved: true }, helper()));
      expect((await current()).state).toMatchObject({ statusId: REVIEW });
      expect((await current()).version).toBe(before + 1);
      expect(tickets.outbox).toEqual([]);
    });

    it('never moves a ticket that cannot be in a window (golden rule 6)', async () => {
      await putIn(SOLVED, StatusCategory.SOLVED);
      expectOk(await sync.escalationClosed({ ticketId, closesWindow: true, anyResolved: true }, helper()));
      expect((await current()).state).toMatchObject({ statusId: SOLVED });
    });
  });

  describe('SLA clocks (ADR-0058 §3: the customer still waits while the ticket is escalated)', () => {
    const syncWith = (pauseOnHold: boolean) => {
      const statuses = new FakeStatusDirectory();
      statuses.set(PRODUCT, NEW, StatusCategory.NEW);
      statuses.setReopen(PRODUCT, IN_PROGRESS);
      statuses.setEscalationSync(PRODUCT, REVIEW, PENDING);
      statuses.setInformationRequested(PRODUCT, ASKED);
      const terms = new FakeSlaTermsDirectory();
      terms.configure(PRODUCT, slaOn({ pauseOnHold }));
      return syncOf(statuses, slaKeeper(terms));
    };
    const clocks = async () => (await tickets.findById(ticketId)).unwrap().slaClocks;

    it('keeps the clocks running when the window opens (ON_HOLD does not pause by default), and pauses them when the product says so', async () => {
      await startClocksOf(tickets, ticketId, helper());
      expectOk(await syncWith(false).escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper()));
      expect((await clocks())?.resolution.state).toBe('RUNNING');
      await putIn(NEW, StatusCategory.NEW);
      expectOk(await syncWith(true).escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper()));
      expect((await clocks())?.resolution.state).toBe('PAUSED');
    });

    it('ends the pause of a marked reply when the window closes, in the unit of work of the move', async () => {
      await startClocksOf(tickets, ticketId, helper());
      expectOk(await syncWith(false).escalationOpened({ ticketId, windowKey: WINDOW, opensWindow: true }, helper()));
      const marked = (await tickets.findById(ticketId)).unwrap();
      marked.pauseSlaUntilCustomerWrites();
      marked.keepSlaClocks(slaOn(), helper());
      expectOk(await tickets.save(marked));
      clock.advance({ minutes: 60 });
      expectOk(await syncWith(false).escalationClosed({ ticketId, closesWindow: true, anyResolved: true }, helper()));
      expect(await clocks()).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING', since: clock.now(), elapsedMinutes: 0 } });
    });

    it('keeps the pause of a marked reply while another escalation of the window stays open', async () => {
      await startClocksOf(tickets, ticketId, helper());
      const marked = (await tickets.findById(ticketId)).unwrap();
      marked.pauseSlaUntilCustomerWrites();
      expectOk(await tickets.save(marked));
      expectOk(await syncWith(false).escalationClosed({ ticketId, closesWindow: false, anyResolved: true }, helper()));
      expect(await clocks()).toMatchObject({ pausedForCustomerReply: true, resolution: { state: 'PAUSED' } });
    });
  });
});
