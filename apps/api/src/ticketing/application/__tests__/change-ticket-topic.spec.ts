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
import { InvalidTicketDataError, TicketNotFoundError, TicketNotModifiableError, TopicChangeNotAllowedError, TopicNotAvailableError } from '../../domain/ticketing.errors.js';
import { ChangeTicketTopic } from '../change-ticket-topic.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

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
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

describe('ChangeTicketTopic (ADR-0042, ADR-0063: every agent of the product puts any topic of the tree on a ticket)', () => {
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
    expect(expectOk(await change.execute({ actor: ada, ticketId, topicId: ROOT, correlationId: 'corr-1' }))).toEqual({ changed: true });
    expect(await stored()).toMatchObject({ version: 2, topicId: ROOT });
    expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['ticketing.ticket-topic-changed', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, from: null, to: ROOT }],
    ]);
  });

  it('takes a subtopic in any spelling of its id (any node of the tree is valid)', async () => {
    expectOk(await change.execute({ actor: ada, ticketId, topicId: SUBTOPIC.toUpperCase() }));
    expect(topics.asked).toEqual([SUBTOPIC]); // the directory is asked for the canonical id
    expect(await stored()).toMatchObject({ version: 2, topicId: SUBTOPIC });
    expect(tickets.outbox.map((e) => e.payload)).toEqual([{ ticketId, productId: PRODUCT, from: null, to: SUBTOPIC }]);
  });

  // Product decision (2026-10-09): a ticket may open without a topic, but a change never takes the topic out.
  it('refuses to take the topic out, changing nothing and asking no directory', async () => {
    ticketId = await store({ topicId: ROOT });
    expect(expectErr(await change.execute({ actor: ada, ticketId, topicId: null as unknown as string }), InvalidTicketDataError).field).toBe('topicId');
    expect(await stored()).toMatchObject({ version: 1, topicId: ROOT });
    expect(topics.asked).toEqual([]);
  });

  // Review R3: the state of the ticket and the no-op come before the availability of the topic.
  it('writes nothing for the topic the ticket already has, even when that topic was archived meanwhile, without asking the directory', async () => {
    const ARCHIVED = '00000000-0000-7000-8000-0000000000d9'; // not allowed by the directory: archived after the ticket took it
    ticketId = await store({ topicId: ARCHIVED });
    expect(expectOk(await change.execute({ actor: ada, ticketId, topicId: ARCHIVED.toUpperCase() }))).toEqual({ changed: false }); // a bulk action reports it as unchanged (ADR-0084 §4)
    expect(tickets.outbox).toEqual([]);
    expect(await stored()).toMatchObject({ version: 1, topicId: ARCHIVED });
    expect(topics.asked).toEqual([]);
  });

  it('answers that a CLOSED or discarded ticket does not change before saying whether the topic is available', async () => {
    const UNAVAILABLE = '00000000-0000-7000-8000-0000000000ef';
    statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
    expect(expectErr(await change.execute({ actor: ada, ticketId, topicId: UNAVAILABLE }), TicketNotModifiableError).reason).toBe('CLOSED');
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const discarded = await store({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
    expect(expectErr(await change.execute({ actor: ada, ticketId: discarded, topicId: UNAVAILABLE }), TicketNotModifiableError).reason).toBe('DISCARDED');
    expect(topics.asked).toEqual([]);
  });

  it('refuses a topic that is not an active topic of the product (archived, another product\'s, unknown), and a value that is not an id as invalid data, asking no store for it', async () => {
    expectErr(await change.execute({ actor: ada, ticketId, topicId: '00000000-0000-7000-8000-0000000000ef' }), TopicNotAvailableError);
    expect(expectErr(await change.execute({ actor: ada, ticketId, topicId: 'Facturación' }), InvalidTicketDataError).field).toBe('topicId');
    expect(topics.asked).toEqual(['00000000-0000-7000-8000-0000000000ef']);
    expect(await stored()).toMatchObject({ version: 1, topicId: null });
  });

  // ADR-0063 §2: every agent with a role in the product classifies the ticket, whatever their team.
  it.each<[string, ActorRef]>([
    ['a SUPERVISOR outside the owner team', agent(GRACE, 'SUPERVISOR', [])],
    ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ['an AGENT of another team of the product, who only reads the ticket', agent(GRACE, 'AGENT', ['00000000-0000-7000-8000-0000000000b2'])],
  ])('lets %s change it', async (_, actor) => {
    expectOk(await change.execute({ actor, ticketId, topicId: ROOT }));
    expect(await stored()).toMatchObject({ version: 2, topicId: ROOT });
  });

  it.each<[string, ActorRef]>([
    ['the customer who owns it: the topic is the help desk\'s classification', customer],
  ])('refuses %s, changing nothing and asking no directory', async (_, actor) => {
    expectErr(await change.execute({ actor, ticketId, topicId: ROOT }), TopicChangeNotAllowedError);
    expect(await stored()).toMatchObject({ version: 1, topicId: null });
    expect(topics.asked).toEqual([]);
  });

  it('answers "not found" to whoever does not see the ticket, and for a ticket that does not exist or an id that is not one', async () => {
    for (const actor of [agent(GRACE, null, [TEAM]), { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: GRACE, productId: PRODUCT, companyScope: false } as ActorRef]) {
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
