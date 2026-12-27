import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeBulletinDirectory, FakeOpenEscalationsReader, FakeProductAgentDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeTopicDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRelationRepository } from '../../../../test/in-memory/in-memory-ticket-relation.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketDataError, TicketsOfSeveralProductsError } from '../../domain/ticketing.errors.js';
import { ApplyTicketBulkAction } from '../apply-ticket-bulk-action.js';
import type { ApplyTicketBulkActionCommand, TicketBulkAction, TicketBulkActionDeps } from '../apply-ticket-bulk-action.js';
import { AssignTicket } from '../assign-ticket.js';
import { ChangeTicketBulletin } from '../change-ticket-bulletin.js';
import { ChangeTicketPriority } from '../change-ticket-priority.js';
import { ChangeTicketTopic } from '../change-ticket-topic.js';
import { DiscardTicket } from '../discard-ticket.js';
import { RelateTickets } from '../relate-tickets.js';
import { RestoreDiscardedTicket } from '../restore-discarded-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TicketDependency } from '../../domain/ticket-dependency.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { TransitionTicket } from '../transition-ticket.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const OPEN = '00000000-0000-7000-8000-0000000000c2';
const SOLVED = '00000000-0000-7000-8000-0000000000c3';
const RESOLVED_BY_CUSTOMER = '00000000-0000-7000-8000-0000000000c4'; // a second SOLVED status
const ARCHIVED_SOLVED = '00000000-0000-7000-8000-0000000000c5';
const CLOSED = '00000000-0000-7000-8000-0000000000c6';
const OTHER_NEW = '00000000-0000-7000-8000-0000000000c7';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const LINUS = '00000000-0000-7000-8000-0000000000e3';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';
const INCIDENT = '00000000-0000-7000-8000-00000000b001';

const agent = (agentId: string, memberships: readonly { productId: string; role: ProductRole }[], teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships,
  teamIds,
});
const ada = agent(ADA, [{ productId: PRODUCT, role: 'AGENT' }], [TEAM]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const anyAgent = { minimumRole: null, assigneeOnly: false, teamIds: [] };
/** What a test sets on a stored ticket; a ticket here always has a product. */
type Override = Partial<Omit<TicketSnapshot, 'productId'>> & { readonly productId?: string };

describe('ApplyTicketBulkAction (ADR-0084: one action on the selected tickets of one product, each ticket through its own use case)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let relations: InMemoryTicketRelationRepository;
  let workflows: FakeWorkflowDirectory;
  let escalations: FakeOpenEscalationsReader;
  let dependencies: InMemoryTicketDependencyRepository;
  let bulk: ApplyTicketBulkAction;
  let deps: TicketBulkActionDeps;
  let logger: FakeAppLogger;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  let sequence = 100;

  const store = async (override: Override = {}): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: override.productId ?? PRODUCT,
          ownerTeamId: TEAM,
          statusId: NEW,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const inStatus = (statusId: string, statusCategory: StatusCategory, workflowVersion = 1): Override => ({ state: { type: 'PRODUCT', statusId, statusCategory, workflowVersion } });
  const stored = async (id: string) => (await tickets.findById(id)).unwrap().toSnapshot();
  const run = (ticketIds: readonly string[], action: TicketBulkAction, actor: ActorRef = ada) => bulk.execute({ actor, ticketIds, action, correlationId: 'corr-bulk' } satisfies ApplyTicketBulkActionCommand);

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    relations = new InMemoryTicketRelationRepository();
    statuses = new FakeStatusDirectory();
    for (const [status, category] of [
      [NEW, StatusCategory.NEW],
      [OPEN, StatusCategory.OPEN],
      [SOLVED, StatusCategory.SOLVED],
      [RESOLVED_BY_CUSTOMER, StatusCategory.SOLVED],
      [ARCHIVED_SOLVED, StatusCategory.SOLVED],
      [CLOSED, StatusCategory.CLOSED],
    ] as const)
      statuses.set(PRODUCT, status, category);
    statuses.archive(PRODUCT, ARCHIVED_SOLVED);
    statuses.set(OTHER_PRODUCT, OTHER_NEW, StatusCategory.NEW);
    workflows = new FakeWorkflowDirectory();
    workflows.add({ productId: PRODUCT, version: 1, from: NEW, to: OPEN, toCategory: StatusCategory.OPEN, conditions: anyAgent });
    workflows.add({ productId: PRODUCT, version: 1, from: OPEN, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: anyAgent, validators: ['NO_OPEN_ESCALATIONS'] });
    workflows.add({ productId: PRODUCT, version: 1, from: OPEN, to: ARCHIVED_SOLVED, toCategory: StatusCategory.SOLVED, conditions: anyAgent, toArchived: true });
    // Version 2 offers two ways from OPEN to a SOLVED status: none is chosen.
    workflows.add({ productId: PRODUCT, version: 2, from: OPEN, to: SOLVED, toCategory: StatusCategory.SOLVED, conditions: anyAgent });
    workflows.add({ productId: PRODUCT, version: 2, from: OPEN, to: RESOLVED_BY_CUSTOMER, toCategory: StatusCategory.SOLVED, conditions: anyAgent });
    escalations = new FakeOpenEscalationsReader();
    dependencies = new InMemoryTicketDependencyRepository();
    const agents = new FakeProductAgentDirectory();
    agents.add(PRODUCT, LINUS, 'AGENT');
    const topics = new FakeTopicDirectory();
    topics.allow(PRODUCT, TOPIC);
    const bulletins = new FakeBulletinDirectory();
    bulletins.publish(INCIDENT);
    const intake = new FakeProductIntakeDirectory();
    const access = new TicketAccessPolicy();
    const uow = new InMemoryUnitOfWork();
    const sla = slaKeeper();
    logger = new FakeAppLogger();
    deps = {
      tickets,
      logger,
      statuses,
      workflows,
      access,
      assign: new AssignTicket(tickets, statuses, agents, access, uow, contexts),
      changePriority: new ChangeTicketPriority(tickets, statuses, access, uow, contexts, sla),
      changeTopic: new ChangeTicketTopic(tickets, statuses, topics, access, uow, contexts),
      changeBulletin: new ChangeTicketBulletin(tickets, statuses, bulletins, access, uow, contexts),
      transition: new TransitionTicket(tickets, workflows, escalations, access, uow, contexts, sla, dependencies),
      relate: new RelateTickets({ tickets, relations, statuses, access, unitOfWork: uow, contexts }),
      discard: new DiscardTicket(tickets, new InMemoryMessageRepository(), access, uow, contexts, sla),
      restore: new RestoreDiscardedTicket(tickets, statuses, intake, access, uow, contexts, sla),
    };
    bulk = new ApplyTicketBulkAction(deps);
  });

  describe('the request as a whole (§2, §8)', () => {
    it.each([
      ['no ticket', []],
      ['more than 100 tickets', Array.from({ length: 101 }, (_, i) => `00000000-0000-7000-8000-${String(i).padStart(12, '0')}`)],
      ['the same ticket twice, in another letter case', ['00000000-0000-7000-8000-0000000000ab', '00000000-0000-7000-8000-0000000000AB']],
      ['a value that is not an id', ['not-an-id']],
    ])('refuses %s as invalid data naming ticketIds, writing nothing', async (_, ticketIds) => {
      expect(expectErr(await run(ticketIds, { type: 'SET_PRIORITY', priority: 'HIGH' }), InvalidTicketDataError).field).toBe('ticketIds');
      expect(tickets.outbox).toEqual([]);
    });

    it('refuses the tickets the actor sees from two products, writing nothing', async () => {
      const both = agent(ADA, [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER_PRODUCT, role: 'AGENT' }], [TEAM]);
      const mine = await store();
      const other = await store({ productId: OTHER_PRODUCT, ...inStatus(OTHER_NEW, StatusCategory.NEW) });
      expectErr(await run([mine, other], { type: 'SET_PRIORITY', priority: 'HIGH' }, both), TicketsOfSeveralProductsError);
      expect(tickets.outbox).toEqual([]);
      expect(await stored(mine)).toMatchObject({ priority: 'NORMAL', version: 1 });
    });

    // ADR-0173 §5: «Un incidente puede traer tickets de varios productos».
    it('links the tickets of several products to one bulletin, each refused with its own code', async () => {
      const both = agent(ADA, [{ productId: PRODUCT, role: 'AGENT' }, { productId: OTHER_PRODUCT, role: 'AGENT' }], [TEAM]);
      const [mine, linked] = [await store(), await store({ bulletinId: INCIDENT })];
      const other = await store({ productId: OTHER_PRODUCT, ...inStatus(OTHER_NEW, StatusCategory.NEW) });
      const [closed, ofOthers] = [await store(inStatus(CLOSED, StatusCategory.CLOSED)), await store({ ownerTeamId: OTHER_TEAM })];
      expect(expectOk(await run([mine, linked, other, closed, ofOthers, UNKNOWN], { type: 'LINK_BULLETIN', bulletinId: INCIDENT }, both))).toEqual([
        { ticketId: mine, outcome: 'CHANGED' },
        { ticketId: linked, outcome: 'UNCHANGED' },
        { ticketId: other, outcome: 'CHANGED' },
        { ticketId: closed, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_MODIFIABLE' } },
        { ticketId: ofOthers, outcome: 'REFUSED', refusal: { code: 'TICKET_BULLETIN_NOT_ALLOWED' } },
        { ticketId: UNKNOWN, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } },
      ]);
      expect([await stored(mine), await stored(other)]).toMatchObject([{ bulletinId: INCIDENT }, { bulletinId: INCIDENT }]);
      expect(tickets.outbox.map((e) => [e.type, e.correlationId])).toEqual([
        ['ticketing.ticket-bulletin-changed', 'corr-bulk'],
        ['ticketing.ticket-bulletin-changed', 'corr-bulk'],
      ]);
      const free = await store();
      expect(expectOk(await run([free], { type: 'LINK_BULLETIN', bulletinId: UNKNOWN }))).toEqual([{ ticketId: free, outcome: 'REFUSED', refusal: { code: 'BULLETIN_NOT_AVAILABLE' } }]);
    });

    it('reports a ticket of another product the actor does not see as not found, exactly as an id that does not exist, and changes the rest', async () => {
      const mine = await store();
      const hidden = await store({ productId: OTHER_PRODUCT, ...inStatus(OTHER_NEW, StatusCategory.NEW) });
      const results = expectOk(await run([hidden, mine, UNKNOWN], { type: 'SET_PRIORITY', priority: 'HIGH' }));
      expect(results).toEqual([
        { ticketId: hidden, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } },
        { ticketId: mine, outcome: 'CHANGED' },
        { ticketId: UNKNOWN, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } },
      ]);
      expect(await stored(hidden)).toMatchObject({ priority: 'NORMAL', version: 1 });
    });

    it('answers each ticket by its canonical id, in the order asked', async () => {
      const first = await store();
      const second = await store();
      const results = expectOk(await run([second.toUpperCase(), first], { type: 'SET_PRIORITY', priority: 'HIGH' }));
      expect(results.map((r) => r.ticketId)).toEqual([second, first]);
    });
  });

  describe('each ticket through the use case of a single change (§4)', () => {
    it('assigns, reporting a ticket that already had that agent as unchanged and one that refuses with its code; one event per changed ticket', async () => {
      const unassigned = await store();
      const already = await store({ assigneeId: LINUS });
      const closed = await store(inStatus(CLOSED, StatusCategory.CLOSED));
      const results = expectOk(await run([unassigned, already, closed], { type: 'ASSIGN', agentId: LINUS }));
      expect(results).toEqual([
        { ticketId: unassigned, outcome: 'CHANGED' },
        { ticketId: already, outcome: 'UNCHANGED' },
        { ticketId: closed, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_MODIFIABLE' } },
      ]);
      expect(tickets.outbox.map((e) => [e.type, e.payload, e.correlationId])).toEqual([['ticketing.ticket-assigned', { ticketId: unassigned, productId: PRODUCT, from: null, to: LINUS }, 'corr-bulk']]);
    });

    it('refuses an assignee who is not an agent of the product on every ticket, with the code of the single change', async () => {
      const ticket = await store();
      expect(expectOk(await run([ticket], { type: 'ASSIGN', agentId: UNKNOWN }))).toEqual([{ ticketId: ticket, outcome: 'REFUSED', refusal: { code: 'ASSIGNEE_NOT_IN_PRODUCT' } }]);
    });

    it('sets the priority and the topic, unchanged where the ticket already had them', async () => {
      const normal = await store();
      const high = await store({ priority: 'HIGH' });
      expect(expectOk(await run([normal, high], { type: 'SET_PRIORITY', priority: 'HIGH' })).map((r) => r.outcome)).toEqual(['CHANGED', 'UNCHANGED']);
      const withTopic = await store({ topicId: TOPIC });
      expect(expectOk(await run([normal, withTopic], { type: 'SET_TOPIC', topicId: TOPIC })).map((r) => r.outcome)).toEqual(['CHANGED', 'UNCHANGED']);
    });

    it('relates every other selected ticket with the main one, directly, and reports the main one as changed', async () => {
      const main = await store();
      const first = await store();
      const related = await store();
      expectOk(await new RelateTickets({ tickets, relations, statuses, access: new TicketAccessPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts }).execute({ actor: ada, ticketId: related, relatedTicketId: main }));
      const results = expectOk(await run([first, main, related, UNKNOWN], { type: 'RELATE', mainTicketId: main.toUpperCase() }));
      expect(results).toEqual([
        { ticketId: first, outcome: 'CHANGED' },
        { ticketId: main, outcome: 'CHANGED' },
        { ticketId: related, outcome: 'UNCHANGED' },
        { ticketId: UNKNOWN, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } },
      ]);
      expect(await relations.exists(first, main)).toBe(true);
      expect(await relations.exists(first, related)).toBe(false); // direct relations only, all with the main ticket
    });

    it('reports the main ticket as unchanged when nothing was related, and refuses a main ticket outside the selection as invalid data', async () => {
      const main = await store();
      const discarded = await store({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: { statusId: NEW, statusCategory: StatusCategory.NEW, workflowVersion: 1 } } });
      const results = expectOk(await run([main, discarded], { type: 'RELATE', mainTicketId: main }));
      expect(results[0]).toEqual({ ticketId: main, outcome: 'UNCHANGED' });
      expect(expectErr(await run([discarded], { type: 'RELATE', mainTicketId: main }), InvalidTicketDataError).field).toBe('mainTicketId');
    });

    it('refuses the main ticket to an actor who may not relate it, and each other ticket as the single relate would', async () => {
      const main = await store();
      const mine = await store();
      const outsider = agent(ADA, [{ productId: PRODUCT, role: 'AGENT' }], [OTHER_TEAM]); // reads both (an agent of the product), works neither
      const results = expectOk(await run([mine, main], { type: 'RELATE', mainTicketId: main }, outsider));
      expect(results).toEqual([
        { ticketId: mine, outcome: 'REFUSED', refusal: { code: 'TICKET_RELATION_NOT_ALLOWED' } },
        { ticketId: main, outcome: 'REFUSED', refusal: { code: 'TICKET_RELATION_NOT_ALLOWED' } },
      ]);
    });

    it('discards with one reason and restores, refusing what the single change refuses', async () => {
      const fresh = await store();
      const open = await store(inStatus(OPEN, StatusCategory.OPEN));
      expect(expectOk(await run([fresh, open], { type: 'DISCARD', reason: 'SPAM' }))).toEqual([
        { ticketId: fresh, outcome: 'CHANGED' },
        { ticketId: open, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_DISCARDABLE', reason: 'NOT_NEW' } },
      ]);
      expect(await stored(fresh)).toMatchObject({ state: { type: 'DISCARDED', reason: 'SPAM' } });
      expect(expectOk(await run([fresh, open], { type: 'RESTORE' }))).toEqual([
        { ticketId: fresh, outcome: 'CHANGED' },
        { ticketId: open, outcome: 'UNCHANGED' }, // not discarded: already where a restore puts it (product decision, 2026-10-23)
      ]);
    });

    // Product decision (2026-10-23): a discard of a discarded ticket and a restore of one that is not discarded change nothing, and say so; only to who may act.
    it('reports a discarded ticket as unchanged by a discard, and keeps every other refusal, in the order of the single change', async () => {
      const discardedAt = new Date(clock.now().getTime() - 31 * 86_400_000);
      const discarded = (at: Date, productId = PRODUCT) => store({ productId, state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: at, previous: { statusId: productId === PRODUCT ? NEW : OTHER_NEW, statusCategory: StatusCategory.NEW, workflowVersion: 1 } } });
      const [recent, old, hidden] = [await discarded(clock.now()), await discarded(discardedAt), await discarded(clock.now(), OTHER_PRODUCT)];
      expect(expectOk(await run([recent, hidden], { type: 'DISCARD', reason: 'AUTOMATED' }))).toEqual([
        { ticketId: recent, outcome: 'UNCHANGED' },
        { ticketId: hidden, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } },
      ]);
      expect(await stored(recent)).toMatchObject({ state: { reason: 'SPAM' }, version: 1 }); // the first reason stays
      const outsider = agent(ADA, [{ productId: PRODUCT, role: 'SUPERVISOR' }], [OTHER_TEAM]); // sees it, does not discard it
      expect(expectOk(await run([recent], { type: 'DISCARD', reason: 'SPAM' }, outsider))).toEqual([{ ticketId: recent, outcome: 'REFUSED', refusal: { code: 'TICKET_DISCARD_NOT_ALLOWED' } }]);
      const open = await store(inStatus(OPEN, StatusCategory.OPEN));
      expect(expectOk(await run([open], { type: 'RESTORE' }, outsider))).toEqual([{ ticketId: open, outcome: 'REFUSED', refusal: { code: 'TICKET_DISCARD_NOT_ALLOWED' } }]);
      expect(expectOk(await run([old], { type: 'RESTORE' }))).toEqual([{ ticketId: old, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_RESTORABLE', reason: 'WINDOW_EXPIRED' } }]); // past the 30 days
      expect(tickets.outbox).toEqual([]);
    });
  });

  describe('a fault of one ticket (resilience)', () => {
    it('reports a ticket whose change throws as refused with INTERNAL_ERROR, logs it by ids, and goes on with the next ones', async () => {
      const [first, broken, last] = [await store(), await store(), await store()];
      const real = deps.changePriority;
      const faulty = new ApplyTicketBulkAction({
        ...deps,
        changePriority: { execute: (command) => (command.ticketId === broken ? Promise.reject(new Error('connection to jane@acme.example.com lost')) : real.execute(command)) },
      });
      const results = expectOk(await faulty.execute({ actor: ada, ticketIds: [first, broken, last], action: { type: 'SET_PRIORITY', priority: 'HIGH' } }));
      expect(results).toEqual([
        { ticketId: first, outcome: 'CHANGED' },
        { ticketId: broken, outcome: 'REFUSED', refusal: { code: 'INTERNAL_ERROR' } },
        { ticketId: last, outcome: 'CHANGED' },
      ]);
      expect(logger.errors).toEqual([{ event: 'ticket_bulk_action_ticket_failed', fields: { ticketId: broken, action: 'SET_PRIORITY', fault: 'Error' } }]);
      expect(JSON.stringify(logger.errors)).not.toContain('jane@');
    });

    it('reads the workflow again for the next ticket after a failed read: one fault does not refuse the rest of the version', async () => {
      const [first, second] = [await store(inStatus(OPEN, StatusCategory.OPEN)), await store(inStatus(OPEN, StatusCategory.OPEN))];
      const real = statuses.statusIdsOf.bind(statuses);
      let failures = 1;
      const flaky = new ApplyTicketBulkAction({
        ...deps,
        statuses: Object.assign(Object.create(statuses) as FakeStatusDirectory, {
          statusIdsOf: (productId: string) => (failures-- > 0 ? Promise.reject(new Error('directory unavailable')) : real(productId)),
        }),
      });
      expect(expectOk(await flaky.execute({ actor: ada, ticketIds: [first, second], action: { type: 'SET_STATUS_CATEGORY', category: StatusCategory.SOLVED } }))).toEqual([
        { ticketId: first, outcome: 'REFUSED', refusal: { code: 'INTERNAL_ERROR' } },
        { ticketId: second, outcome: 'CHANGED' },
      ]);
    });

    it('reports a concurrent write with the code of the single change, CONCURRENT_MODIFICATION', async () => {
      const ticket = await store();
      const racing = new ApplyTicketBulkAction({ ...deps, changePriority: { execute: () => Promise.resolve(Err(new ConcurrencyError('Ticket', ticket))) } });
      expect(expectOk(await racing.execute({ actor: ada, ticketIds: [ticket], action: { type: 'SET_PRIORITY', priority: 'HIGH' } }))).toEqual([{ ticketId: ticket, outcome: 'REFUSED', refusal: { code: 'CONCURRENT_MODIFICATION' } }]);
    });
  });

  describe('the status by category (§3)', () => {
    it('moves each ticket along the one edge of its own version to an active status of the category, skipping archived targets', async () => {
      const open = await store(inStatus(OPEN, StatusCategory.OPEN));
      const results = expectOk(await run([open], { type: 'SET_STATUS_CATEGORY', category: StatusCategory.SOLVED }));
      expect(results).toEqual([{ ticketId: open, outcome: 'CHANGED' }]);
      expect(await stored(open)).toMatchObject({ state: { statusId: SOLVED, statusCategory: StatusCategory.SOLVED } });
      expect(tickets.outbox.map((e) => [e.type, e.correlationId])).toEqual([['ticketing.ticket-status-changed', 'corr-bulk']]);
    });

    it('reports a ticket already in the category as unchanged, one with no edge to it or with several as refused with its own code', async () => {
      const solved = await store(inStatus(SOLVED, StatusCategory.SOLVED));
      const fresh = await store(); // NEW has no edge to a SOLVED status in version 1
      const onVersionTwo = await store(inStatus(OPEN, StatusCategory.OPEN, 2));
      expect(expectOk(await run([solved, fresh, onVersionTwo], { type: 'SET_STATUS_CATEGORY', category: StatusCategory.SOLVED }))).toEqual([
        { ticketId: solved, outcome: 'UNCHANGED' },
        { ticketId: fresh, outcome: 'REFUSED', refusal: { code: 'NO_TRANSITION_TO_CATEGORY' } },
        { ticketId: onVersionTwo, outcome: 'REFUSED', refusal: { code: 'SEVERAL_TRANSITIONS_TO_CATEGORY' } },
      ]);
      expect(tickets.outbox).toEqual([]);
    });

    it('keeps the order of refusals of the single change: not found, not allowed and not modifiable come before the workflow, and the validators still run', async () => {
      const hidden = await store({ productId: OTHER_PRODUCT, ...inStatus(OTHER_NEW, StatusCategory.NEW) });
      const closed = await store(inStatus(CLOSED, StatusCategory.CLOSED));
      const escalated = await store(inStatus(OPEN, StatusCategory.OPEN));
      escalations.open(escalated);
      expect(expectOk(await run([hidden, closed, escalated], { type: 'SET_STATUS_CATEGORY', category: StatusCategory.SOLVED }))).toEqual([
        { ticketId: hidden, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } },
        { ticketId: closed, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_MODIFIABLE' } },
        { ticketId: escalated, outcome: 'REFUSED', refusal: { code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' } }, // golden rule 6
      ]);
      const specialist = agent(ADA, [{ productId: PRODUCT, role: 'AGENT' }], [OTHER_TEAM]); // reads the ticket, does not work it
      expect(expectOk(await run([escalated], { type: 'SET_STATUS_CATEGORY', category: StatusCategory.SOLVED }, specialist))).toEqual([
        { ticketId: escalated, outcome: 'REFUSED', refusal: { code: 'TICKET_NOT_FOUND' } },
      ]);
    });

    // ADR-0110 §3: the bulk action confirms for nobody, so a ticket with an open dependency stays as it is and the result says why.
    it('leaves a ticket with an open dependency on another product unchanged, reporting TICKET_HAS_OPEN_DEPENDENCIES, and moves the rest', async () => {
      const waiting = await store(inStatus(OPEN, StatusCategory.OPEN));
      const free = await store(inStatus(OPEN, StatusCategory.OPEN));
      const dependent = await store({ productId: OTHER_PRODUCT, ...inStatus(OTHER_NEW, StatusCategory.NEW) });
      const ctx = contexts.create({ actor: ada });
      expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: waiting, originProductId: PRODUCT, dependentTicketId: dependent, dependentProductId: OTHER_PRODUCT, openedBy: ADA }, ctx))));
      expect(expectOk(await run([waiting, free], { type: 'SET_STATUS_CATEGORY', category: StatusCategory.SOLVED }))).toEqual([
        { ticketId: waiting, outcome: 'REFUSED', refusal: { code: 'TICKET_HAS_OPEN_DEPENDENCIES' } },
        { ticketId: free, outcome: 'CHANGED' },
      ]);
      expect(await stored(waiting)).toMatchObject({ version: 1, state: { statusId: OPEN } });
      expect(tickets.outbox.map((e) => e.aggregateId)).toEqual([free]);
    });
  });
});
