import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory, FakeTopicDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketNotFoundError, TicketNotModifiableError, TopicChangeNotAllowedError, TopicNotAvailableError } from '../../domain/ticketing.errors.js';
import { ChangeTicketTopic } from '../change-ticket-topic.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const ROOT = '00000000-0000-7000-8000-0000000000d1';
const SUBTOPIC = '00000000-0000-7000-8000-00000000abd2'; // letters: its upper case is another spelling of the same id

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  agentId,
  platformAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer: ActorRef = { type: 'CONTACT', contactId: JANE, productId: PRODUCT, companyScope: false };

describe('ChangeTicketTopic (ADR-0042, docs/04: the members of the owner team put any topic of the tree on a ticket)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let topics: FakeTopicDirectory;
  let change: ChangeTicketTopic;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  let sequence = 1041;

  const store = async (override: Partial<TicketSnapshot> = {}): Promise<string> => {
    const contexts = new DefaultDomainContextFactory(new FakeClock(), ids);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My login fails',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return override.id ?? opened.id;
  };
  const stored = async () => (await tickets.findById(ticketId)).unwrap().toSnapshot();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    topics = new FakeTopicDirectory();
    topics.allow(PRODUCT, ROOT);
    topics.allow(PRODUCT, SUBTOPIC);
    change = new ChangeTicketTopic(tickets, statuses, topics, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), ids));
    ticketId = await store();
  });

  it('puts a topic on the ticket and records the change with ids only', async () => {
    expectOk(await change.execute({ actor: ada, ticketId, topicId: ROOT, correlationId: 'corr-1' }));
    expect(await stored()).toMatchObject({ version: 2, topicId: ROOT });
    expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['ticketing.ticket-topic-changed', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, from: null, to: ROOT }],
    ]);
  });

  it('takes a subtopic in any spelling of its id (any node of the tree is valid), and takes the topic out with null', async () => {
    expectOk(await change.execute({ actor: ada, ticketId, topicId: SUBTOPIC.toUpperCase() }));
    expect(topics.asked).toEqual([SUBTOPIC]); // the directory is asked for the canonical id
    expectOk(await change.execute({ actor: ada, ticketId, topicId: null }));
    expect(await stored()).toMatchObject({ version: 3, topicId: null });
    expect(tickets.outbox.map((e) => e.payload)).toEqual([
      { ticketId, productId: PRODUCT, from: null, to: SUBTOPIC },
      { ticketId, productId: PRODUCT, from: SUBTOPIC, to: null },
    ]);
  });

  it('writes nothing for the topic the ticket already has', async () => {
    ticketId = await store({ topicId: ROOT });
    expectOk(await change.execute({ actor: ada, ticketId, topicId: ROOT }));
    expectOk(await change.execute({ actor: ada, ticketId: await store(), topicId: null }));
    expect(tickets.outbox).toEqual([]);
  });

  it('refuses a topic that is not an active topic of the product (archived, another product\'s, unknown or not an id), asking no store for what is not an id', async () => {
    for (const topicId of ['00000000-0000-7000-8000-0000000000ef', 'Facturación']) {
      expectErr(await change.execute({ actor: ada, ticketId, topicId }), TopicNotAvailableError);
    }
    expect(topics.asked).toEqual(['00000000-0000-7000-8000-0000000000ef']);
    expect(await stored()).toMatchObject({ version: 1, topicId: null });
  });

  it.each<[string, ActorRef]>([
    ['a SUPERVISOR outside the owner team: they see it, and it is not theirs', agent(GRACE, 'SUPERVISOR', [])],
    ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ['the customer who owns it: the topic is the help desk\'s classification', customer],
  ])('refuses %s, changing nothing and asking no directory', async (_, actor) => {
    expectErr(await change.execute({ actor, ticketId, topicId: ROOT }), TopicChangeNotAllowedError);
    expect(await stored()).toMatchObject({ version: 1, topicId: null });
    expect(topics.asked).toEqual([]);
  });

  it('answers "not found" to whoever does not see the ticket, and for a ticket that does not exist or an id that is not one', async () => {
    for (const actor of [agent(GRACE, null, [TEAM]), { type: 'CONTACT', contactId: GRACE, productId: PRODUCT, companyScope: false } as ActorRef]) {
      expectErr(await change.execute({ actor, ticketId, topicId: ROOT }), TicketNotFoundError);
    }
    for (const id of ['00000000-0000-7000-8000-0000000000ee', 'IBU-1042']) expectErr(await change.execute({ actor: ada, ticketId: id, topicId: ROOT }), TicketNotFoundError);
  });

  it('refuses a CLOSED ticket and a DISCARDED one', async () => {
    statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
    expect(expectErr(await change.execute({ actor: ada, ticketId, topicId: ROOT }), TicketNotModifiableError).reason).toBe('CLOSED');
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const discarded = await store({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
    expect(expectErr(await change.execute({ actor: ada, ticketId: discarded, topicId: ROOT }), TicketNotModifiableError).reason).toBe('DISCARDED');
  });

  it('finds the ticket by another spelling of its id', async () => {
    const lettered = await store({ id: '00000000-0000-7000-8000-00000000abcd' });
    const lookup = vi.spyOn(tickets, 'findById');
    expectOk(await change.execute({ actor: ada, ticketId: lettered.toUpperCase(), topicId: ROOT }));
    expect(lookup.mock.calls).toEqual([[lettered]]);
  });
});
