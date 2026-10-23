import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory, slaKeeper, FakeSlaTermsDirectory, slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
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
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { startClocksOf } from '../../../../test/support/sla-clocks.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';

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

describe('ChangeTicketPriority (A7, ADR-0063: every agent of the product sets how urgent a ticket is; it is internal)', () => {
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
    return override.id ?? opened.id;
  };
  const stored = async () => (await tickets.findById(ticketId)).unwrap().toSnapshot();

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    change = new ChangeTicketPriority(tickets, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), new DefaultDomainContextFactory(new FakeClock(), ids), slaKeeper());
    ticketId = await store();
  });

  it('sets the priority and records the change, with the two priorities and ids only', async () => {
    expect(expectOk(await change.execute({ actor: ada, ticketId, priority: 'URGENT', correlationId: 'corr-1' }))).toEqual({ changed: true });
    expect(await stored()).toMatchObject({ version: 2, priority: 'URGENT' });
    expect(tickets.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
      ['ticketing.ticket-priority-changed', { type: 'AGENT', id: ADA }, 'corr-1', { ticketId, productId: PRODUCT, from: 'NORMAL', to: 'URGENT' }],
    ]);
  });

  it('writes nothing for the priority the ticket already has', async () => {
    expect(expectOk(await change.execute({ actor: ada, ticketId, priority: 'NORMAL' }))).toEqual({ changed: false }); // a bulk action reports it as unchanged (ADR-0084 §4)
    expect(await stored()).toMatchObject({ version: 1 });
    expect(tickets.outbox).toEqual([]);
  });

  // The id of the ticket arrives as the caller's text. The ids of the other tests are digits only, whose upper case is the same text: this one has letters, so the spelling really differs.
  it('finds the ticket by another spelling of its id, and changes that very ticket', async () => {
    const lettered = await store({ id: '00000000-0000-7000-8000-00000000abcd' });
    expect(lettered.toUpperCase()).not.toBe(lettered);
    const lookup = vi.spyOn(tickets, 'findById');
    expectOk(await change.execute({ actor: ada, ticketId: lettered.toUpperCase(), priority: 'LOW' }));
    expect(lookup.mock.calls).toEqual([[lettered]]); // the store is asked for the canonical id, whatever spelling was typed (a store keyed by text would not find the other)
    lookup.mockRestore();
    expect((await tickets.findById(lettered)).unwrap().toSnapshot()).toMatchObject({ version: 2, priority: 'LOW' });
    expect(tickets.outbox.map((e) => e.payload)).toEqual([{ ticketId: lettered, productId: PRODUCT, from: 'NORMAL', to: 'LOW' }]); // the canonical id, not the spelling typed
    expect(await stored()).toMatchObject({ version: 1, priority: 'NORMAL' }); // the other ticket was not touched
  });

  // ADR-0063 §2: every agent with a role in the product sets the priority, whatever their team.
  it.each<[string, ActorRef]>([
    ['a SUPERVISOR outside the owner team', agent(GRACE, 'SUPERVISOR', [])],
    ['a PRODUCT_ADMIN outside the owner team', agent(GRACE, 'PRODUCT_ADMIN', [])],
    ['an AGENT of another team of the product, who only reads the ticket', agent(GRACE, 'AGENT', ['00000000-0000-7000-8000-0000000000b2'])],
  ])('lets %s set it', async (_, actor) => {
    expectOk(await change.execute({ actor, ticketId, priority: 'HIGH' }));
    expect(await stored()).toMatchObject({ version: 2, priority: 'HIGH' });
  });

  it.each<[string, ActorRef]>([
    ['the customer who owns it: how urgent a ticket is for the help desk is internal', customer],
  ])('refuses %s, changing nothing', async (_, actor) => {
    expectErr(await change.execute({ actor, ticketId, priority: 'HIGH' }), PriorityChangeNotAllowedError);
    expect(await stored()).toMatchObject({ version: 1, priority: 'NORMAL' });
  });

  it('answers "not found" to whoever does not see the ticket, and for a ticket that does not exist or an id that is not one', async () => {
    for (const actor of [agent(GRACE, null, [TEAM]), { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: GRACE, productId: PRODUCT, companyScope: false } as ActorRef]) expectErr(await change.execute({ actor, ticketId, priority: 'HIGH' }), TicketNotFoundError);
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

  it('recalculates the SLA targets from the start of the clocks with the new priority; the elapsed time stays (ADR-0058 §8)', async () => {
    const terms = new FakeSlaTermsDirectory();
    terms.configure(PRODUCT, slaOn());
    const clock = new FakeClock();
    const contexts = new DefaultDomainContextFactory(clock, ids);
    await startClocksOf(tickets, ticketId, contexts.create({ actor: ada }));
    clock.advance({ minutes: 30 });
    const withSla = new ChangeTicketPriority(tickets, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, slaKeeper(terms));
    expectOk(await withSla.execute({ actor: ada, ticketId, priority: 'URGENT' }));
    const created = (await stored()).createdAt.getTime();
    expect((await tickets.findById(ticketId)).unwrap().slaClocks).toMatchObject({
      firstResponse: { targetMinutes: 60, elapsedMinutes: 30, dueAt: new Date(created + 60 * 60_000) },
      resolution: { targetMinutes: 480, elapsedMinutes: 30, dueAt: new Date(created + 480 * 60_000) },
    });
  });

  it('takes the targets in force at the moment of the change, not the ones the clocks started with (ADR-0059 §2)', async () => {
    const terms = new FakeSlaTermsDirectory();
    const clock = new FakeClock();
    const contexts = new DefaultDomainContextFactory(clock, ids);
    await startClocksOf(tickets, ticketId, contexts.create({ actor: ada }));
    terms.configure(PRODUCT, slaOn({ targets: { ...slaOn().targets, URGENT: { firstResponseMinutes: 15, resolutionMinutes: 120 } } }));
    const withSla = new ChangeTicketPriority(tickets, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, slaKeeper(terms));
    expectOk(await withSla.execute({ actor: ada, ticketId, priority: 'URGENT' }));
    expect((await tickets.findById(ticketId)).unwrap().slaClocks).toMatchObject({ firstResponse: { targetMinutes: 15 }, resolution: { targetMinutes: 120 } });
  });
});
