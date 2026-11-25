import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProductAgentDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { UnassignDeactivatedAgentTickets } from '../unassign-deactivated-agent-tickets.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000e2';
const NEXT_STATUS = '00000000-0000-7000-8000-0000000000c2';
const EVENT = '00000000-0000-7000-8000-0000000000f1';

/**
 * ADR-0065 §1, §3: once an agent is deactivated, the system unassigns every ticket of theirs that is neither CLOSED nor discarded, each in its own unit of
 * work with its own event, deciding from the current state (an agent holding a role in the ticket's product again keeps it).
 */
describe('UnassignDeactivatedAgentTickets (ADR-0065)', () => {
  const clock = new FakeClock(new Date('2026-10-17T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let tickets: InMemoryTicketRepository;
  let agents: FakeProductAgentDirectory;
  let logger: FakeAppLogger;
  let sequence = 0;

  const make = (options: { pageSize?: number; maxPages?: number } = {}) => new UnassignDeactivatedAgentTickets({ tickets, agents, unitOfWork: new InMemoryUnitOfWork(), contexts, logger, ...options });
  const command = { tenantId: TEST_TENANT_ID, agentId: AGENT, causationId: EVENT, correlationId: 'corr-1' };

  const aTicket = async (assignee: string | null, category: StatusCategory = StatusCategory.NEW, productId = PRODUCT): Promise<string> => {
    const ctx = system();
    const ticket = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', (sequence += 1))),
          productId,
          ownerTeamId: '00000000-0000-7000-8000-0000000000b1',
          statusId: '00000000-0000-7000-8000-0000000000c1',
          workflowVersion: 1,
          source: 'WEB',
          contactId: '00000000-0000-7000-8000-0000000000cc',
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Help',
        },
        ctx,
      ),
    );
    if (assignee !== null) expectOk(ticket.assign(assignee, StatusCategory.NEW, ctx));
    if (category !== StatusCategory.NEW) expectOk(ticket.transitionTo({ statusId: NEXT_STATUS, statusCategory: category }, ctx));
    expectOk(await tickets.save(ticket));
    return ticket.id;
  };
  const assigneeOf = async (ticketId: string) => (await tickets.findById(ticketId)).unwrap().assigneeId;
  const unassignedEvents = () => tickets.outbox.filter((event) => event.type === 'ticketing.ticket-unassigned');

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    agents = new FakeProductAgentDirectory();
    logger = new FakeAppLogger();
  });

  it('unassigns every ticket of the agent that is neither CLOSED nor discarded, SOLVED included, page after page, as the system caused by the deactivation', async () => {
    const open = [await aTicket(AGENT), await aTicket(AGENT, StatusCategory.OPEN), await aTicket(AGENT, StatusCategory.SOLVED), await aTicket(AGENT, StatusCategory.WAITING_CUSTOMER, OTHER_PRODUCT)];
    const closed = await aTicket(AGENT, StatusCategory.CLOSED);
    const someoneElses = await aTicket(OTHER_AGENT);
    tickets.outbox.length = 0;

    expect(await make({ pageSize: 2 }).execute(command)).toEqual({ unassigned: 4, complete: true });

    for (const id of open) expect(await assigneeOf(id)).toBeNull();
    expect(await assigneeOf(closed)).toBe(AGENT);
    expect(await assigneeOf(someoneElses)).toBe(OTHER_AGENT);
    const events = unassignedEvents();
    expect(events.map((event) => event.aggregateId).sort()).toEqual([...open].sort());
    for (const event of events) {
      expect(event.payload).toMatchObject({ from: AGENT });
      expect(event.actor).toEqual({ type: 'SYSTEM', id: 'agent-deactivated' });
      expect(event.causationId).toBe(EVENT);
      expect(event.correlationId).toBe('corr-1');
    }
  });

  it('leaves the tickets of a product where the agent holds a role again (reactivated before the work ran), and unassigns the rest', async () => {
    const kept = await aTicket(AGENT);
    const elsewhere = await aTicket(AGENT, StatusCategory.NEW, OTHER_PRODUCT);
    agents.add(PRODUCT, AGENT, 'AGENT');
    expect(await make({ pageSize: 1 }).execute(command)).toEqual({ unassigned: 1, complete: true }); // the kept one is passed by, never read again
    expect(await assigneeOf(kept)).toBe(AGENT);
    expect(await assigneeOf(elsewhere)).toBeNull();
  });

  // ADR-0121 §4: a VIEWER is never assignable, so a role below AGENT is no entitlement to keep a ticket.
  it('unassigns the tickets of a product where the agent holds only VIEWER now', async () => {
    const id = await aTicket(AGENT);
    agents.add(PRODUCT, AGENT, 'VIEWER');
    expect(await make().execute(command)).toEqual({ unassigned: 1, complete: true });
    expect(await assigneeOf(id)).toBeNull();
  });

  describe('scoped to one product (ADR-0121 §4: the agent was downgraded to VIEWER there)', () => {
    const scoped = { ...command, productId: PRODUCT };

    it('unassigns only the tickets of that product, as the system with the reason of the downgrade', async () => {
      const here = await aTicket(AGENT);
      const elsewhere = await aTicket(AGENT, StatusCategory.NEW, OTHER_PRODUCT); // no role there either: another event's work, not this one's
      agents.add(PRODUCT, AGENT, 'VIEWER');
      tickets.outbox.length = 0;
      expect(await make({ pageSize: 1 }).execute(scoped)).toEqual({ unassigned: 1, complete: true });
      expect(await assigneeOf(here)).toBeNull();
      expect(await assigneeOf(elsewhere)).toBe(AGENT);
      expect(unassignedEvents().map((event) => [event.aggregateId, event.actor, event.causationId])).toEqual([[here, { type: 'SYSTEM', id: 'product-role-changed' }, EVENT]]);
    });

    it('keeps the tickets when the agent holds at least AGENT there again by the time the work runs', async () => {
      const id = await aTicket(AGENT);
      agents.add(PRODUCT, AGENT, 'SUPERVISOR');
      expect(await make().execute(scoped)).toEqual({ unassigned: 0, complete: true });
      expect(await assigneeOf(id)).toBe(AGENT);
    });
  });

  it('is idempotent: a second run finds nothing and writes nothing', async () => {
    await aTicket(AGENT);
    await make().execute(command);
    const written = tickets.outbox.length;
    expect(await make().execute(command)).toEqual({ unassigned: 0, complete: true });
    expect(tickets.outbox).toHaveLength(written);
  });

  it('stops at its page budget and says it did not finish, so the task runs again', async () => {
    for (let index = 0; index < 3; index += 1) await aTicket(AGENT);
    expect(await make({ pageSize: 1, maxPages: 2 }).execute(command)).toEqual({ unassigned: 2, complete: false });
    expect(await make({ pageSize: 1, maxPages: 2 }).execute(command)).toEqual({ unassigned: 1, complete: true });
  });

  it('loads a ticket again when another write wins in between, and unassigns it on the next attempt', async () => {
    const id = await aTicket(AGENT);
    const save = tickets.save.bind(tickets);
    let conflicts = 1;
    tickets.save = (ticket) => (conflicts-- > 0 ? Promise.resolve(Err(new ConcurrencyError('Ticket', ticket.id))) : save(ticket));
    expect(await make().execute(command)).toEqual({ unassigned: 1, complete: true });
    expect(await assigneeOf(id)).toBeNull();
  });

  it('throws the conflict past its last attempt, so the scheduler runs the task again (what is done stays done)', async () => {
    await aTicket(AGENT);
    tickets.save = (ticket) => Promise.resolve(Err(new ConcurrencyError('Ticket', ticket.id)));
    await expect(make().execute(command)).rejects.toBeInstanceOf(ConcurrencyError);
  });

  it('passes by a ticket that changed under it (reassigned to someone else between the read and the write) without touching it', async () => {
    const id = await aTicket(AGENT);
    const find = tickets.findById.bind(tickets);
    tickets.findById = async (ticketId) => {
      const found = await find(ticketId);
      if (found.isSome()) expectOk(found.unwrap().assign(OTHER_AGENT, StatusCategory.NEW, system()));
      return found;
    };
    expect(await make().execute(command)).toEqual({ unassigned: 0, complete: true });
    tickets.findById = find;
    expect(await assigneeOf(id)).toBe(AGENT); // as stored: nothing was written
    expect(unassignedEvents()).toHaveLength(0);
  });
});
