import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketDependency } from '../../domain/ticket-dependency.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { EscalationWindow } from '../escalation-window.js';
import { SyncTicketWithEscalations } from '../sync-ticket-with-escalations.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { FollowEscalationTurn } from '../follow-escalation-turn.js';
import { TrackTicketDependency } from '../track-ticket-dependency.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const TI_TEAM = '00000000-0000-7000-8000-0000000000b2';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c2';
const REVIEW = '00000000-0000-7000-8000-0000000000c3';
const PENDING = '00000000-0000-7000-8000-0000000000c4';
const SOLVED = '00000000-0000-7000-8000-0000000000c5';
const WAITING = '00000000-0000-7000-8000-0000000000c6';
const ASKED = '00000000-0000-7000-8000-0000000000c7';
const TI_OPEN = '00000000-0000-7000-8000-0000000000d2';
const TI_SOLVED = '00000000-0000-7000-8000-0000000000d3';
const TI_CLOSED = '00000000-0000-7000-8000-0000000000d4';
const TI_WAITING = '00000000-0000-7000-8000-0000000000d5';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const WINDOW = '00000000-0000-7000-8000-0000000000e9';

type State = TicketSnapshot['state'];
const product = (statusId: string, statusCategory: StatusCategory): State => ({ type: 'PRODUCT', statusId, statusCategory, workflowVersion: 1 });
const tiOpen = product(TI_OPEN, StatusCategory.OPEN);
const tiSolved = product(TI_SOLVED, StatusCategory.SOLVED);
const tiClosed = product(TI_CLOSED, StatusCategory.CLOSED);
const tiWaiting = product(TI_WAITING, StatusCategory.WAITING_CUSTOMER);
const tiDiscarded: State = { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-11-01T00:00:00.000Z'), previous: { statusId: TI_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } };

const lifecycle: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'ticket-dependency-lifecycle' };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] };

describe('EscalationWindow (ADR-0125 §2: escalations and internal requests share the escalation window of their origin ticket)', () => {
  let tickets: InMemoryTicketRepository;
  let dependencies: InMemoryTicketDependencyRepository;
  let escalations: FakeOpenEscalationsReader;
  let workflows: FakeWorkflowDirectory;
  let logger: FakeAppLogger;
  let sync: SyncTicketWithEscalations;
  let track: TrackTicketDependency;
  let turn: FollowEscalationTurn;
  let originId: string;
  let sequence = 0;
  const clock = new FakeClock(new Date('2026-11-30T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const helpDesk = (): DomainContext => contexts.create({ actor: agent });

  const store = async (productId: string, state: State): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of(productId === TI ? 'TI' : 'IBU', (sequence += 1))),
          productId,
          ownerTeamId: productId === TI ? TI_TEAM : HELP_DESK,
          statusId: productId === TI ? TI_OPEN : NEW,
          workflowVersion: 1,
          source: productId === TI ? 'INTERNAL' : 'API',
          contactId: JANE,
          contact: { displayName: 'Jane', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Please check the invoice',
        },
        contexts.create({ actor: lifecycle }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), state, version: 0 })));
    return opened.id;
  };
  /** Puts a stored ticket in `state`, as an agent or the dependent's own lifecycle would, without any event of ours. */
  const putIn = async (ticketId: string, state: State): Promise<void> => {
    const snapshot = (await tickets.findById(ticketId)).unwrap().toSnapshot();
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...snapshot, state })));
  };
  /** An internal request from the origin ticket to TI, its dependent ticket open; nothing tracked yet. */
  const request = async (): Promise<string> => {
    const dependentId = await store(TI, tiOpen);
    const opened = expectOk(TicketDependency.open({ originTicketId: originId, originProductId: PRODUCT, dependentTicketId: dependentId, dependentProductId: TI, openedBy: ADA }, contexts.create({ actor: agent })));
    expectOk(await dependencies.save(opened));
    return dependentId;
  };
  const tracked = async (dependentId: string) => expectOk(await track.execute({ actor: lifecycle, dependentTicketId: dependentId, occurredAt: clock.now(), correlationId: 'corr', causationId: 'cause' }));
  const origin = async (): Promise<Ticket> => (await tickets.findById(originId)).unwrap();
  const statusOfOrigin = async (): Promise<string | undefined> => {
    const state = (await origin()).ticketState;
    return state.type === 'PRODUCT' ? state.statusId : undefined;
  };
  const originMoves = () => tickets.outbox.filter((event) => event.type === 'ticketing.ticket-status-changed' && event.payload['ticketId'] === originId);

  const escalationOpened = async (opensWindow: boolean) => {
    escalations.open(originId, WINDOW);
    expectOk(await sync.escalationOpened({ ticketId: originId, windowKey: WINDOW, opensWindow }, helpDesk()));
  };
  /** The escalation asks the help desk (`true`) or gets its answer (`false`), and its event reaches ticketing (ADR-0055 §8). */
  const escalationAsks = async (waits: boolean) => {
    escalations.awaitInformation(originId, waits);
    expectOk(await turn.execute({ actor: lifecycle, ticketIds: [originId], correlationId: 'corr', causationId: 'cause' }));
  };
  const lastEscalationClosed = async (anyResolved: boolean) => {
    escalations.close(originId);
    expectOk(await sync.escalationClosed({ ticketId: originId, closesWindow: true, anyResolved }, helpDesk()));
  };

  const statusesOf = (): FakeStatusDirectory => {
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, NEW, StatusCategory.NEW);
    statuses.set(PRODUCT, SOLVED, StatusCategory.SOLVED);
    statuses.set(PRODUCT, WAITING, StatusCategory.WAITING_CUSTOMER);
    statuses.setReopen(PRODUCT, IN_PROGRESS);
    statuses.setEscalationSync(PRODUCT, REVIEW, PENDING);
    statuses.setInformationRequested(PRODUCT, ASKED);
    return statuses;
  };

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    dependencies = new InMemoryTicketDependencyRepository();
    escalations = new FakeOpenEscalationsReader();
    const statuses = statusesOf();
    workflows = new FakeWorkflowDirectory();
    for (const [from, to] of [[NEW, REVIEW], [IN_PROGRESS, REVIEW], [REVIEW, PENDING], [REVIEW, IN_PROGRESS], [REVIEW, ASKED], [ASKED, REVIEW], [ASKED, IN_PROGRESS]] as const) {
      workflows.add({ productId: PRODUCT, version: 1, from, to, toCategory: StatusCategory.OPEN, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [] } });
    }
    logger = new FakeAppLogger();
    const unitOfWork = new InMemoryUnitOfWork();
    const window = new EscalationWindow({ statuses, workflows, dependencies, tickets, escalations, unitOfWork, logger, sla: slaKeeper() });
    sync = new SyncTicketWithEscalations({ tickets, access: new TicketAccessPolicy(), unitOfWork, window });
    track = new TrackTicketDependency(dependencies, tickets, unitOfWork, contexts, escalations, window);
    turn = new FollowEscalationTurn(tickets, unitOfWork, contexts, escalations, window);
    originId = await store(PRODUCT, product(NEW, StatusCategory.NEW));
    tickets.outbox.length = 0;
  });

  describe('internal requests alone', () => {
    it('opens the window when the first request opens: the origin ticket moves to the INTERNAL_REVIEW status as the system', async () => {
      const dependentId = await request();
      expect(await tracked(dependentId)).toEqual({ changed: false });
      expect(await statusOfOrigin()).toBe(REVIEW);
      expect(originMoves().map((event) => [event.actor, event.payload['fromStatusId'], event.payload['toStatusId']])).toEqual([[{ type: 'SYSTEM', id: 'escalation-sync' }, NEW, REVIEW]]);
      expect((await origin()).escalationWindow).toEqual({ anyResolved: false });
      expect(logger.warnings).toEqual([]);
    });

    it('moves nothing for a second request nor for a repeated event, and never overwrites where an agent put the ticket since', async () => {
      await tracked(await request());
      await putIn(originId, product(WAITING, StatusCategory.WAITING_CUSTOMER)); // the help desk asked the customer meanwhile
      tickets.outbox.length = 0;
      const second = await request();
      await tracked(second);
      await tracked(second);
      expect(await statusOfOrigin()).toBe(WAITING);
      expect(originMoves()).toEqual([]);
    });

    it.each([
      ['SOLVED', tiSolved, PENDING],
      ['CLOSED', tiClosed, PENDING],
      ['DISCARDED', tiDiscarded, IN_PROGRESS],
    ])('closes the window when the last dependent ticket ends %s: to the PENDING_COMMUNICATION status when it was resolved, else to the REOPEN one', async (_, state, expected) => {
      const dependentId = await request();
      await tracked(dependentId);
      await putIn(dependentId, state);
      expect(await tracked(dependentId)).toEqual({ changed: true });
      expect(await statusOfOrigin()).toBe(expected);
      expect(originMoves().at(-1)?.actor).toEqual({ type: 'SYSTEM', id: 'escalation-sync' });
      expect((await origin()).escalationWindow).toBeNull();
    });

    it('remembers a dependency that ended SOLVED while another kept the window open, when the last one is discarded', async () => {
      const [first, second] = [await request(), await request()];
      await tracked(first);
      await putIn(first, tiSolved);
      await tracked(first);
      expect(await statusOfOrigin()).toBe(REVIEW);
      await putIn(second, tiDiscarded);
      await tracked(second);
      expect(await statusOfOrigin()).toBe(PENDING);
    });

    it('converges under repeated and late events: a closed window is not closed again, and a dependency reopened opens a new one', async () => {
      const dependentId = await request();
      await tracked(dependentId);
      await putIn(dependentId, tiDiscarded);
      await tracked(dependentId);
      await putIn(originId, product(WAITING, StatusCategory.WAITING_CUSTOMER));
      tickets.outbox.length = 0;
      await tracked(dependentId); // redelivered
      expect(originMoves()).toEqual([]);
      await putIn(dependentId, tiOpen); // restored
      expect(await tracked(dependentId)).toEqual({ changed: true });
      expect(await statusOfOrigin()).toBe(REVIEW);
    });

    it('applies the close to a dependency that was open before the window was tracked (no backfill, ADR-0125 §5)', async () => {
      const dependentId = await request(); // its request opened before the deploy: never tracked
      await putIn(dependentId, tiSolved);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(PENDING);
    });

    it('never moves an origin ticket in SOLVED (golden rule 6), opening or closing', async () => {
      await putIn(originId, product(SOLVED, StatusCategory.SOLVED));
      tickets.outbox.length = 0;
      const dependentId = await request();
      await tracked(dependentId);
      await putIn(dependentId, tiDiscarded);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(SOLVED);
      expect(originMoves()).toEqual([]);
    });

    it('moves the origin ticket even when its workflow version lacks the transition, and leaves a warning with ids only', async () => {
      await putIn(originId, product(PENDING, StatusCategory.OPEN)); // no edge PENDING -> REVIEW in this version
      await tracked(await request());
      expect(await statusOfOrigin()).toBe(REVIEW);
      expect(logger.warnings).toEqual([{ event: 'ticket_moved_outside_its_workflow', fields: { ticketId: originId, productId: PRODUCT, workflowVersion: 1 } }]);
    });

    it('answers the ConcurrencyError of a stale write of the origin ticket, so the event is retried', async () => {
      const dependentId = await request();
      tickets.save = () => Promise.resolve(Err(new ConcurrencyError('Ticket', originId)));
      expectErr(await track.execute({ actor: lifecycle, dependentTicketId: dependentId, occurredAt: clock.now() }), ConcurrencyError);
    });
  });

  describe('escalations and internal requests in one window', () => {
    it('does not move again when an escalation opens in a window a request opened, and keeps it open when the escalation closes', async () => {
      const dependentId = await request();
      await tracked(dependentId);
      tickets.outbox.length = 0;
      await escalationOpened(true);
      expect(originMoves()).toEqual([]);
      expect(tickets.outbox.map((event) => event.type)).toEqual(['ticketing.escalation-window-opened']); // the escalations' own announcement (ADR-0053 §4)
      await lastEscalationClosed(false);
      expect(await statusOfOrigin()).toBe(REVIEW);
      await putIn(dependentId, tiDiscarded);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(IN_PROGRESS);
    });

    it('remembers an escalation resolved while a request kept the window open: the request discarded later closes it to PENDING_COMMUNICATION', async () => {
      await escalationOpened(true);
      const dependentId = await request();
      await tracked(dependentId);
      await lastEscalationClosed(true);
      expect(await statusOfOrigin()).toBe(REVIEW);
      await putIn(dependentId, tiDiscarded);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(PENDING);
    });

    it('remembers a request SOLVED while an escalation kept the window open: the escalation returned later closes it to PENDING_COMMUNICATION', async () => {
      await escalationOpened(true);
      const dependentId = await request();
      await tracked(dependentId);
      await putIn(dependentId, tiSolved);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(REVIEW);
      await lastEscalationClosed(false);
      expect(await statusOfOrigin()).toBe(PENDING);
    });

    it('does not open the window again for a request opened while an escalation holds it', async () => {
      await escalationOpened(true);
      await putIn(originId, product(IN_PROGRESS, StatusCategory.OPEN)); // an agent took it back to work
      tickets.outbox.length = 0;
      await tracked(await request());
      expect(originMoves()).toEqual([]);
    });

    it('closes everything returned or discarded to the REOPEN status', async () => {
      await escalationOpened(true);
      const dependentId = await request();
      await tracked(dependentId);
      await putIn(dependentId, tiDiscarded);
      await tracked(dependentId);
      await lastEscalationClosed(false);
      expect(await statusOfOrigin()).toBe(IN_PROGRESS);
    });

    it('opens a fresh window for an escalation when nothing else is open, whatever an earlier window left', async () => {
      const stale = (await origin());
      stale.keepEscalationWindowOpen(true);
      expectOk(await tickets.save(stale));
      await escalationOpened(true);
      expect(await statusOfOrigin()).toBe(REVIEW);
      await lastEscalationClosed(false);
      expect(await statusOfOrigin()).toBe(IN_PROGRESS);
    });
  });
  describe('the turn (ADR-0125 §3: when the other side waits for the help desk)', () => {
    it('moves the origin to INFORMATION_REQUESTED when the escalation asks the help desk, and back to INTERNAL_REVIEW when it is answered', async () => {
      await escalationOpened(true);
      await escalationAsks(true);
      expect(await statusOfOrigin()).toBe(ASKED);
      await escalationAsks(false);
      expect(await statusOfOrigin()).toBe(REVIEW);
      expect(originMoves().map((event) => [event.actor, event.payload['fromStatusId'], event.payload['toStatusId']])).toEqual([
        [{ type: 'SYSTEM', id: 'escalation-sync' }, NEW, REVIEW],
        [{ type: 'SYSTEM', id: 'escalation-sync' }, REVIEW, ASKED],
        [{ type: 'SYSTEM', id: 'escalation-sync' }, ASKED, REVIEW],
      ]);
    });

    it('moves the origin by the dependent ticket: WAITING_CUSTOMER is the help desk\'s turn, its reply gives the turn back', async () => {
      const dependentId = await request();
      await tracked(dependentId);
      await putIn(dependentId, tiWaiting);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(ASKED);
      await putIn(dependentId, tiOpen);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(REVIEW);
    });

    it('opens a window whose first item already waits straight in INFORMATION_REQUESTED', async () => {
      const dependentId = await request();
      await putIn(dependentId, tiWaiting);
      await tracked(dependentId);
      expect(originMoves().map((event) => event.payload['toStatusId'])).toEqual([ASKED]);
    });

    it('recomputes the turn over the whole window: it stays with the help desk while any item waits', async () => {
      await escalationOpened(true);
      const dependentId = await request();
      await tracked(dependentId);
      await escalationAsks(true);
      await putIn(dependentId, tiWaiting);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(ASKED);
      await escalationAsks(false);
      expect(await statusOfOrigin()).toBe(ASKED); // the request still waits
      await putIn(dependentId, tiOpen);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(REVIEW);
    });

    it('converges under repeated events: a turn already given moves nothing', async () => {
      await escalationOpened(true);
      await escalationAsks(true);
      await escalationAsks(true);
      await escalationAsks(false);
      await escalationAsks(false);
      expect(originMoves().map((event) => event.payload['toStatusId'])).toEqual([REVIEW, ASKED, REVIEW]);
    });

    it('moves only from the status the system set: a ticket an agent moved elsewhere stays where it is', async () => {
      await escalationOpened(true);
      await putIn(originId, product(WAITING, StatusCategory.WAITING_CUSTOMER)); // the help desk asked the customer meanwhile
      tickets.outbox.length = 0;
      await escalationAsks(true);
      expect(await statusOfOrigin()).toBe(WAITING);
      await putIn(originId, product(IN_PROGRESS, StatusCategory.OPEN));
      tickets.outbox.length = 0;
      await escalationAsks(false);
      expect(await statusOfOrigin()).toBe(IN_PROGRESS);
      expect(originMoves()).toEqual([]);
    });

    it('never moves an origin ticket in SOLVED, and never into SOLVED', async () => {
      await escalationOpened(true);
      await putIn(originId, product(SOLVED, StatusCategory.SOLVED));
      tickets.outbox.length = 0;
      await escalationAsks(true);
      await escalationAsks(false);
      expect(await statusOfOrigin()).toBe(SOLVED);
      expect(originMoves()).toEqual([]);
    });

    it('applies the close of §2 when the window closes during the help desk\'s turn', async () => {
      await escalationOpened(true);
      await escalationAsks(true);
      await lastEscalationClosed(false); // returned without waiting for the answer
      expect(await statusOfOrigin()).toBe(IN_PROGRESS);
      const dependentId = await request();
      await putIn(dependentId, tiWaiting);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(ASKED);
      await putIn(dependentId, tiSolved);
      await tracked(dependentId);
      expect(await statusOfOrigin()).toBe(PENDING);
    });

    it('moves even when the workflow version lacks the transition, with a warning by ids only', async () => {
      await escalationOpened(true);
      await putIn(originId, product(REVIEW, StatusCategory.ON_HOLD));
      workflows = new FakeWorkflowDirectory(); // not used by the window built in beforeEach: build one without edges
      const bare = new EscalationWindow({ statuses: statusesOf(), workflows, dependencies, tickets, escalations, unitOfWork: new InMemoryUnitOfWork(), logger, sla: slaKeeper() });
      escalations.awaitInformation(originId);
      expectOk(await new FollowEscalationTurn(tickets, new InMemoryUnitOfWork(), contexts, escalations, bare).execute({ actor: lifecycle, ticketIds: [originId] }));
      expect(await statusOfOrigin()).toBe(ASKED);
      expect(logger.warnings).toEqual([{ event: 'ticket_moved_outside_its_workflow', fields: { ticketId: originId, productId: PRODUCT, workflowVersion: 1 } }]);
    });

    it('skips a ticket that does not exist or is not an id, and answers a stale write so the event is retried', async () => {
      expectOk(await turn.execute({ actor: lifecycle, ticketIds: ['not-an-id', '00000000-0000-7000-8000-0000000000fe'] }));
      await escalationOpened(true);
      escalations.awaitInformation(originId);
      tickets.save = () => Promise.resolve(Err(new ConcurrencyError('Ticket', originId)));
      expectErr(await turn.execute({ actor: lifecycle, ticketIds: [originId] }), ConcurrencyError);
    });
  });
});
