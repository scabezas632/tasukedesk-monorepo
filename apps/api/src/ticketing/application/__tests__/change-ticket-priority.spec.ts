import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidTicketDataError, PriorityChangeNotAllowedError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { ChangeTicketPriority } from '../change-ticket-priority.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[]): ActorRef => ({
  type: 'AGENT',
  agentId,
  platformAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const ada = agent(ADA, 'AGENT', [TEAM]);
const customer: ActorRef = { type: 'CONTACT', contactId: JANE, productId: PRODUCT, companyScope: false };

describe('ChangeTicketPriority (A7: the members of the owner team set how urgent a ticket is; it is internal)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let change: ChangeTicketPriority;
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
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(Ticket.fromSnapshot({ ...opened.toSnapshot(), ...override, version: 0 })));
    tickets.outbox.length = 0;
    return opened.id;
  };
  const stored = async () => (await tickets.findById(ticketId)).unwrap().toSnapshot();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    change = new ChangeTicketPriority(tickets, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), ids));
    ticketId = await store();
  });

  it('sets the priority and records the change, with the two priorities and ids only', async () => {
    expectOk(await change.execute({ actor: ada, ticketId, priority: 'URGENT', correlationId: 'corr-1' }));
    expect(await stored()).toMatchObject({ version: 2, priority: 'URGENT' });
    expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['ticketing.ticket-priority-changed', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, from: 'NORMAL', to: 'URGENT' }],
    ]);
  });

  it('writes nothing for the priority the ticket already has', async () => {
    expectOk(await change.execute({ actor: ada, ticketId, priority: 'NORMAL' }));
    expect(await stored()).toMatchObject({ version: 1 });
    expect(tickets.outbox).toEqual([]);
  });

  it('finds the ticket by any spelling of its id', async () => {
    expectOk(await change.execute({ actor: ada, ticketId: ticketId.toUpperCase(), priority: 'LOW' }));
  });

  it.each<[string, ActorRef]>([
    ['a SUPERVISOR outside the owner team: they see it, and it is not theirs', agent(GRACE, 'SUPERVISOR', [])],
    ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ['the customer who owns it: how urgent a ticket is for the help desk is internal', customer],
  ])('refuses %s, changing nothing', async (_, actor) => {
    expectErr(await change.execute({ actor, ticketId, priority: 'HIGH' }), PriorityChangeNotAllowedError);
    expect(await stored()).toMatchObject({ version: 1, priority: 'NORMAL' });
  });

  it('answers "not found" to whoever does not see the ticket, and for a ticket that does not exist or an id that is not one', async () => {
    for (const actor of [agent(GRACE, null, [TEAM]), { type: 'CONTACT', contactId: GRACE, productId: PRODUCT, companyScope: false } as ActorRef]) expectErr(await change.execute({ actor, ticketId, priority: 'HIGH' }), TicketNotFoundError);
    for (const id of ['00000000-0000-7000-8000-0000000000ee', 'IBU-1042']) expectErr(await change.execute({ actor: ada, ticketId: id, priority: 'HIGH' }), TicketNotFoundError);
  });

  it.each([[''], ['urgent'], ['CRITICAL']])('refuses the priority %j as invalid ticket data naming the field only', async (priority) => {
    expect(expectErr(await change.execute({ actor: ada, ticketId, priority }), InvalidTicketDataError).field).toBe('priority');
    expect(await stored()).toMatchObject({ version: 1, priority: 'NORMAL' });
  });

  it('refuses a CLOSED ticket and a DISCARDED one', async () => {
    statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
    expect(expectErr(await change.execute({ actor: ada, ticketId, priority: 'HIGH' }), TicketNotModifiableError).reason).toBe('CLOSED');
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    const discarded = await store({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date('2026-06-01T12:00:00.000Z'), previous: { statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 } } });
    expect(expectErr(await change.execute({ actor: ada, ticketId: discarded, priority: 'HIGH' }), TicketNotModifiableError).reason).toBe('DISCARDED');
  });
});
