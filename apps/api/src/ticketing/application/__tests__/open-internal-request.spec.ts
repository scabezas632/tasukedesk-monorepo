import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeContactDirectory, FakeProductIntakeDirectory, FakeStatusDirectory, FakeTopicDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketDependencyRepository } from '../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketNumberSequence } from '../../../../test/in-memory/in-memory-ticket-number-sequence.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { INTERNAL_REQUEST_OPENED } from '../../domain/ticket-dependency.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import {
  InternalRequestTargetNotAvailableError,
  InvalidTicketDataError,
  OpenTicketNotAllowedError,
  RequesterConflictError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TopicNotAvailableError,
} from '../../domain/ticketing.errors.js';
import { OpenInternalRequest } from '../open-internal-request.js';
import type { OpenInternalRequestCommand } from '../open-internal-request.js';
import type { RequesterClaims } from '../ports/contact.directory.js';
import type { InternalRequestTargetDirectory } from '../ports/internal-request-target.directory.js';
import type { RequesterAgentDirectory } from '../ports/requester-agent.directory.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const NOT_RECEIVING = '00000000-0000-7000-8000-0000000000cc';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const TI_DESK = '00000000-0000-7000-8000-0000000000b2';
const OPEN_STATUS = '00000000-0000-7000-8000-0000000000c1';
const CLOSED_STATUS = '00000000-0000-7000-8000-0000000000c2';
const TI_NEW = '00000000-0000-7000-8000-0000000000c3';
const TI_TOPIC = '00000000-0000-7000-8000-0000000000d1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const OUTSIDER = '00000000-0000-7000-8000-0000000000e3';
const ADA_EMAIL = 'ada@org.example.com';
const CUSTOMER_EMAIL = 'jane.canary@acme.example.com';
const CUSTOMER_BODY = 'Canary: my card ends in 4242, call me on +56 9 8765 4321';
const CUSTOMER_NOTE = 'Canary internal note: possible duplicated charge';
const DESCRIPTION = 'The VPN of the billing office is down since 9:00';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: ORIGIN_PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [HELP_DESK]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: ORIGIN_PRODUCT, companyScope: false };

class FakeTargets implements InternalRequestTargetDirectory {
  readonly receiving = new Set<string>([TI]);
  receivesInternalRequests(productId: string): Promise<boolean> {
    return Promise.resolve(this.receiving.has(productId));
  }
}

class FakeRequesters implements RequesterAgentDirectory {
  readonly agents = new Map<string, RequesterClaims>([[ADA, { email: ADA_EMAIL, displayName: 'Ada Lovelace' }]]);
  requesterOf(agentId: string): Promise<Option<RequesterClaims>> {
    const found = this.agents.get(agentId);
    return Promise.resolve(found === undefined ? None : Some(found));
  }
}

/** A unit of work that says whether a callback runs inside it: the contact must be resolved before the transaction (ADR-0032). */
class WatchedUnitOfWork implements UnitOfWork {
  inside = false;
  private readonly inner = new InMemoryUnitOfWork();
  async run<T, E>(work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    this.inside = true;
    try {
      return await this.inner.run(work);
    } finally {
      this.inside = false;
    }
  }
  afterCommit(callback: () => void): void {
    this.inner.afterCommit(callback);
  }
}

describe('OpenInternalRequest (ADR-0110 §2: a ticket in another product, opened from a ticket and depending on it)', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let dependencies: InMemoryTicketDependencyRepository;
  let statuses: FakeStatusDirectory;
  let targets: FakeTargets;
  let intake: FakeProductIntakeDirectory;
  let topics: FakeTopicDirectory;
  let requesters: FakeRequesters;
  let contacts: FakeContactDirectory;
  let numbers: InMemoryTicketNumberSequence;
  let unitOfWork: WatchedUnitOfWork;
  let resolvedInside: boolean[];
  let contexts: DefaultDomainContextFactory;
  let ids: FakeIdGenerator;
  let useCase: OpenInternalRequest;
  let originId: string;

  beforeEach(async () => {
    const clock = new FakeClock(new Date('2026-11-12T12:00:00.000Z'));
    ids = new FakeIdGenerator();
    contexts = new DefaultDomainContextFactory(clock, ids);
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    dependencies = new InMemoryTicketDependencyRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(ORIGIN_PRODUCT, OPEN_STATUS, StatusCategory.OPEN);
    statuses.set(ORIGIN_PRODUCT, CLOSED_STATUS, StatusCategory.CLOSED);
    statuses.set(TI, TI_NEW, StatusCategory.NEW);
    targets = new FakeTargets();
    intake = new FakeProductIntakeDirectory();
    intake.offer({ productId: TI, prefix: 'TI', ownerTeamId: TI_DESK, statusId: TI_NEW, workflowVersion: 2 });
    intake.offer({ productId: NOT_RECEIVING, prefix: 'NRC', ownerTeamId: TI_DESK, statusId: TI_NEW, workflowVersion: 1 });
    topics = new FakeTopicDirectory();
    topics.allow(TI, TI_TOPIC);
    requesters = new FakeRequesters();
    contacts = new FakeContactDirectory(ids);
    contacts.add({ contactId: JANE, displayName: 'Jane Canary', email: CUSTOMER_EMAIL, companyId: null });
    unitOfWork = new WatchedUnitOfWork();
    resolvedInside = [];
    const resolve = contacts.resolve.bind(contacts);
    contacts.resolve = (command) => {
      resolvedInside.push(unitOfWork.inside);
      return resolve(command);
    };
    numbers = new InMemoryTicketNumberSequence();
    useCase = new OpenInternalRequest({ tickets, messages, dependencies, access: new TicketAccessPolicy(), statuses, targets, intake, topics, requesters, contacts, numbers, unitOfWork, contexts, sla: slaKeeper() });

    // The origin ticket: a customer's, with a public message and an internal note that must never travel.
    const ctx = contexts.create({ actor: customer });
    const firstMessageId = ids.next();
    const origin = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IMP', 214)),
          productId: ORIGIN_PRODUCT,
          ownerTeamId: HELP_DESK,
          statusId: OPEN_STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Canary', email: CUSTOMER_EMAIL, companyId: null },
          firstMessageId,
          firstMessageBody: CUSTOMER_BODY,
          subject: 'Canary subject of the customer',
        },
        ctx,
      ),
    );
    originId = origin.id;
    expectOk(await tickets.save(origin));
    expectOk(await messages.save(expectOk(Message.openingMessage({ id: firstMessageId, ticketId: originId, contactId: JANE, body: CUSTOMER_BODY }, ctx))));
    expectOk(await messages.save(expectOk(Message.internalNote({ ticketId: originId, productId: ORIGIN_PRODUCT, agentId: ADA, body: CUSTOMER_NOTE }, contexts.create({ actor: ada })))));
    tickets.outbox.length = 0;
    messages.outbox.length = 0;
  });

  const command = (overrides: Partial<OpenInternalRequestCommand> = {}): OpenInternalRequestCommand => ({
    actor: ada,
    originTicketId: originId,
    targetProductId: TI,
    subject: 'VPN down',
    description: DESCRIPTION,
    ...overrides,
  });
  const writesNothing = (): void => {
    expect(tickets.outbox).toEqual([]);
    expect(messages.outbox).toEqual([]);
    expect(dependencies.all()).toEqual([]);
    expect(dependencies.outbox).toEqual([]);
  };

  it('opens an INTERNAL ticket in the target product as any of its tickets, with the description as its first public message, and the dependency', async () => {
    const made = expectOk(await useCase.execute(command({ topicId: TI_TOPIC.toUpperCase() })));
    expect(made.number).toBe('TI-1');
    const ticket = (await tickets.findById(made.ticketId)).unwrap().toSnapshot();
    expect(ticket).toMatchObject({
      number: 'TI-1',
      productId: TI,
      ownerTeamId: TI_DESK,
      state: { type: 'PRODUCT', statusId: TI_NEW, statusCategory: 'NEW', workflowVersion: 2 },
      source: 'INTERNAL',
      topicId: TI_TOPIC,
      subject: 'VPN down',
      origin: null,
      messageCount: 1,
      assigneeId: null,
    });
    const thread = (await messages.findByTicket(made.ticketId)).map((m) => m.toSnapshot());
    expect(thread.map((m) => [m.visibility, m.author.type, m.body, m.writtenByAgentId])).toEqual([['PUBLIC', 'CONTACT', DESCRIPTION, ADA]]); // ADR-0110 §5: signed by the opener

    expect(dependencies.all().map(({ originTicketId, originProductId, dependentTicketId, dependentProductId, openedBy, resolvedAt }) => ({ originTicketId, originProductId, dependentTicketId, dependentProductId, openedBy, resolvedAt }))).toEqual([
      { originTicketId: originId, originProductId: ORIGIN_PRODUCT, dependentTicketId: made.ticketId, dependentProductId: TI, openedBy: ADA, resolvedAt: null },
    ]);
    expect(tickets.outbox.map((e) => e.type)).toContain('ticketing.ticket-opened');
    expect(dependencies.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([
      [INTERNAL_REQUEST_OPENED, { originTicketId: originId, originProductId: ORIGIN_PRODUCT, dependentTicketId: made.ticketId, dependentProductId: TI }, { type: 'AGENT', id: ADA }],
    ]);
  });

  it("makes the opener's contact the requester: resolved by the agent's address BEFORE the unit of work, created when missing", async () => {
    const made = expectOk(await useCase.execute(command()));
    expect(contacts.resolveCalls.map((c) => [c.actor, c.requester])).toEqual([[ada, { email: ADA_EMAIL, displayName: 'Ada Lovelace' }]]);
    expect(resolvedInside).toEqual([false]);
    const ticket = (await tickets.findById(made.ticketId)).unwrap();
    expect(ticket.contactId).not.toBe(JANE);
    expect(ticket.toSnapshot().contact).toMatchObject({ email: ADA_EMAIL, displayName: 'Ada Lovelace' });
    const again = expectOk(await useCase.execute(command()));
    expect((await tickets.findById(again.ticketId)).unwrap().contactId).toBe(ticket.contactId); // the same contact the second time
  });

  it('copies nothing of the origin ticket (golden rule 7): no message, note, file, subject or customer; and leaves the origin ticket untouched', async () => {
    const before = (await tickets.findById(originId)).unwrap().toSnapshot();
    const made = expectOk(await useCase.execute(command()));
    const written = JSON.stringify({
      ticket: (await tickets.findById(made.ticketId)).unwrap().toSnapshot(),
      messages: (await messages.findByTicket(made.ticketId)).map((m) => m.toSnapshot()),
      dependencies: dependencies.all(),
      events: [...tickets.outbox, ...messages.outbox, ...dependencies.outbox],
    });
    for (const secret of [CUSTOMER_BODY, CUSTOMER_NOTE, CUSTOMER_EMAIL, 'Jane Canary', 'Canary subject of the customer', JANE, 'IMP-214']) expect(written).not.toContain(secret);
    expect((await messages.findByTicket(made.ticketId)).flatMap((m) => m.attachmentIds)).toEqual([]);
    expect((await tickets.findById(originId)).unwrap().toSnapshot()).toEqual(before);
    expect(tickets.outbox.every((e) => e.aggregateId !== originId)).toBe(true);
  });

  it('lets an agent who reads the ticket without being of its help desk open one: a SUPERVISOR of the product', async () => {
    requesters.agents.set(OUTSIDER, { email: 'sam@org.example.com' });
    expectOk(await useCase.execute(command({ actor: agent(OUTSIDER, 'SUPERVISOR', []) })));
  });

  it.each([
    ['an agent with no role in the product', agent(OUTSIDER, null, []), new TicketNotFoundError().code],
    ['the customer of the ticket', customer, new OpenTicketNotAllowedError().code],
    ['a VIEWER of the product, who reads the ticket and writes nothing of it (ADR-0121 §3)', agent(OUTSIDER, 'VIEWER', []), new OpenTicketNotAllowedError().code],
  ] as const)('refuses %s, and writes nothing', async (_, actor, code) => {
    requesters.agents.set(OUTSIDER, { email: 'outsider@org.example.com' });
    const refused = await useCase.execute(command({ actor }));
    expect(refused.isErr() && refused.unwrapErr().code).toBe(code);
    writesNothing();
    expect(contacts.resolveCalls).toEqual([]);
  });

  it('answers an origin ticket that does not exist, or is not an id, as not found', async () => {
    expectErr(await useCase.execute(command({ originTicketId: '00000000-0000-7000-8000-0000000000ff' })), TicketNotFoundError);
    expectErr(await useCase.execute(command({ originTicketId: 'IMP-214' })), TicketNotFoundError);
    writesNothing();
  });

  it.each([
    ['CLOSED', (ticket: Ticket) => expectOk(ticket.transitionTo({ statusId: CLOSED_STATUS, statusCategory: StatusCategory.CLOSED }, contexts.create({ actor: ada })))],
    ['DISCARDED', (ticket: Ticket) => expectOk(ticket.discard('SPAM', contexts.create({ actor: ada })))],
  ] as const)('refuses an origin ticket that is %s (TICKET_NOT_MODIFIABLE), and writes nothing', async (reason, move) => {
    const ticket = (await tickets.findById(originId)).unwrap();
    move(ticket);
    expectOk(await tickets.save(ticket));
    tickets.outbox.length = 0;
    expect(expectErr(await useCase.execute(command()), TicketNotModifiableError).reason).toBe(reason);
    writesNothing();
  });

  it.each([
    ['does not receive internal requests', NOT_RECEIVING],
    ['is the origin ticket’s own product', ORIGIN_PRODUCT],
    ['does not exist', '00000000-0000-7000-8000-0000000000fe'],
    ['is not an id', 'TI'],
  ])('refuses a target that %s (INTERNAL_REQUEST_TARGET_NOT_AVAILABLE), and writes nothing', async (_, targetProductId) => {
    targets.receiving.add(ORIGIN_PRODUCT); // its own product is refused even when it receives requests
    expectErr(await useCase.execute(command({ targetProductId })), InternalRequestTargetNotAvailableError);
    writesNothing();
    expect(contacts.resolveCalls).toEqual([]);
  });

  it('refuses a target that receives requests and takes no tickets (inactive, not set up), and writes nothing', async () => {
    intake.withdraw(TI);
    expectErr(await useCase.execute(command()), InternalRequestTargetNotAvailableError);
    writesNothing();
  });

  it.each([
    ['archived or of another product', '00000000-0000-7000-8000-0000000000d9'],
  ])('refuses a topic that is %s (TOPIC_NOT_AVAILABLE), as on intake', async (_, topicId) => {
    topics.allow(ORIGIN_PRODUCT, topicId);
    expectErr(await useCase.execute(command({ topicId })), TopicNotAvailableError);
    expect(expectErr(await useCase.execute(command({ topicId: 'billing' })), InvalidTicketDataError).field).toBe('topicId');
    writesNothing();
  });

  it.each([
    ['an empty subject', { subject: '   ' }, 'INVALID_TICKET_DATA'],
    ['an empty description', { description: '' }, 'INVALID_MESSAGE_DATA'],
  ] as const)('refuses %s before anything is asked or written', async (_, overrides, code) => {
    const refused = await useCase.execute(command(overrides));
    expect(refused.isErr() && refused.unwrapErr().code).toBe(code);
    writesNothing();
    expect(contacts.resolveCalls).toEqual([]);
  });

  it('refuses an opener without an address (no contact to be the requester), and a resolution that keeps losing a race; neither writes', async () => {
    requesters.agents.delete(ADA);
    expect(expectErr(await useCase.execute(command()), InvalidTicketDataError).field).toBe('contact');
    requesters.agents.set(ADA, { email: ADA_EMAIL });
    contacts.failWith(new RequesterConflictError());
    expectErr(await useCase.execute(command()), RequesterConflictError);
    writesNothing();
  });
});
