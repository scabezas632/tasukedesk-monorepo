import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeProductAgentDirectory, FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { AssigneeNotInProductError, AssignmentNotAllowedError, InvalidTicketDataError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
import { AssignTicket } from '../assign-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const LINUS = '00000000-0000-7000-8000-0000000000e3'; // an agent of the product, in the owner team
const MARGARET = '00000000-0000-7000-8000-0000000000e4'; // an agent of the product, in another team
const ALAN = '00000000-0000-7000-8000-0000000000e5'; // an agent of ANOTHER product only, or an inactive one
const VIEWER_AGENT = '00000000-0000-7000-8000-0000000000e6'; // a VIEWER of the product (ADR-0121): reads, never assigns, never assignable

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };

describe('AssignTicket (ADR-0063: every agent with a role in the product assigns, to any active agent of the product, or unassigns)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let agents: FakeProductAgentDirectory;
  let assign: AssignTicket;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    agents = new FakeProductAgentDirectory();
    for (const member of [ADA, LINUS, MARGARET, GRACE]) agents.add(PRODUCT, member, 'AGENT');
    agents.add(OTHER_PRODUCT, ALAN, 'SUPERVISOR');
    agents.add(PRODUCT, VIEWER_AGENT, 'VIEWER');
    assign = new AssignTicket(tickets, statuses, agents, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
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
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
    tickets.outbox.length = 0;
  });

  const snapshot = async () => (await tickets.findById(ticketId)).unwrap().toSnapshot();
  const events = () => tickets.outbox.map((e) => [e.type, e.actor, e.payload]);

  it('lets a member of the owner team take an unassigned ticket, recording who did it and that it had nobody', async () => {
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA, correlationId: 'corr-5' }));
    expect(await snapshot()).toMatchObject({ assigneeId: ADA, version: 2 });
    expect(events()).toEqual([['ticketing.ticket-assigned', { type: 'AGENT', id: ADA }, { ticketId, productId: PRODUCT, from: null, to: ADA }]]);
    expect(tickets.outbox[0]?.correlationId).toBe('corr-5');
  });

  // What the HTTP route answers is what the use case says: the id it found the agent by, in its canonical spelling, never the text the caller typed.
  it('answers who the ticket is assigned to, in the canonical spelling, whatever the spelling of the id it was asked with', async () => {
    expect(expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA.toUpperCase() }))).toEqual({ assigneeId: ADA, changed: true });
    expect(expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA.toUpperCase() }))).toEqual({ assigneeId: ADA, changed: false }); // already the assignee: nothing written, the same answer
  });

  it('is idempotent: taking a ticket one already has writes nothing', async () => {
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }));
    tickets.outbox.length = 0;
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA.toUpperCase() }));
    expect(tickets.outbox).toEqual([]);
    expect((await snapshot()).version).toBe(2);
  });

  // ADR-0063 §3: taking, reassigning and taking it off someone are one action; no SUPERVISOR is needed, and the assignee need not be in the owner team.
  it.each<[string, ActorRef, string]>([
    ['an AGENT of the owner team puts it on another agent of the team', agent(ADA, 'AGENT', [TEAM]), LINUS],
    ['an AGENT of the owner team puts it on an agent of another team of the product', agent(ADA, 'AGENT', [TEAM]), MARGARET],
    ['an AGENT of another team of the product takes it for themself', agent(MARGARET, 'AGENT', [SPECIALISTS]), MARGARET],
    ['an AGENT of another team of the product puts it on a member of the owner team', agent(MARGARET, 'AGENT', [SPECIALISTS]), LINUS],
    ['a SUPERVISOR outside the owner team takes it for themself', agent(GRACE, 'SUPERVISOR', []), GRACE],
  ])('lets %s', async (_, actor, assigneeId) => {
    expectOk(await assign.execute({ actor, ticketId, assigneeId }));
    expect((await snapshot()).assigneeId).toBe(assigneeId);
  });

  it('reassigns a ticket another agent has, naming the previous assignee, whoever of the product asks', async () => {
    expectOk(await assign.execute({ actor: agent(LINUS, 'AGENT', [TEAM]), ticketId, assigneeId: LINUS }));
    tickets.outbox.length = 0;
    expectOk(await assign.execute({ actor: agent(MARGARET, 'AGENT', [SPECIALISTS]), ticketId, assigneeId: ADA }));
    expect(await snapshot()).toMatchObject({ assigneeId: ADA });
    expect(events()).toEqual([['ticketing.ticket-assigned', { type: 'AGENT', id: MARGARET }, { ticketId, productId: PRODUCT, from: LINUS, to: ADA }]]);
  });

  describe('unassigning (ADR-0063 §3: `null`)', () => {
    it('takes the assignee off the ticket, recording its own event and who it was', async () => {
      expectOk(await assign.execute({ actor: agent(LINUS, 'AGENT', [TEAM]), ticketId, assigneeId: LINUS }));
      tickets.outbox.length = 0;
      expect(expectOk(await assign.execute({ actor: agent(MARGARET, 'AGENT', [SPECIALISTS]), ticketId, assigneeId: null, correlationId: 'corr-6' }))).toEqual({ assigneeId: null, changed: true });
      expect(await snapshot()).toMatchObject({ assigneeId: null, version: 3 });
      expect(events()).toEqual([['ticketing.ticket-unassigned', { type: 'AGENT', id: MARGARET }, { ticketId, productId: PRODUCT, from: LINUS }]]);
      expect(tickets.outbox[0]?.correlationId).toBe('corr-6');
    });

    it('writes nothing for a ticket that has no assignee, and answers the same', async () => {
      expect(expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: null }))).toEqual({ assigneeId: null, changed: false });
      expect(tickets.outbox).toEqual([]);
      expect((await snapshot()).version).toBe(1);
    });

    it('asks nobody about agents', async () => {
      const asked = vi.spyOn(agents, 'roleIn');
      expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: null }));
      expect(asked).not.toHaveBeenCalled();
    });

    it('refuses a CLOSED ticket: it is immutable', async () => {
      expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }));
      tickets.outbox.length = 0;
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expect(expectErr(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: null }), TicketNotModifiableError).reason).toBe('CLOSED');
      expect((await snapshot()).assigneeId).toBe(ADA);
      expect(tickets.outbox).toEqual([]);
    });

    it.each<[string, ActorRef, string]>([
      ['an AGENT of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT }), 'TICKET_NOT_FOUND'],
      ['the contact who owns the ticket', customer, 'ASSIGNMENT_NOT_ALLOWED'],
    ])('refuses %s', async (_, actor, code) => {
      const result = await assign.execute({ actor, ticketId, assigneeId: null });
      expect(result.isErr() && result.unwrapErr().code).toBe(code);
      expect(tickets.outbox).toEqual([]);
    });
  });

  describe('refusals, writing nothing', () => {
    const unchanged = async (): Promise<void> => {
      expect(tickets.outbox).toEqual([]);
      expect(await snapshot()).toMatchObject({ assigneeId: null, version: 1 });
    };

    it.each<[string, ActorRef]>([
      ['a member of the owner team without a role in the product', agent(GRACE, null, [TEAM])],
      ['a platform admin without a membership', agent(GRACE, null, [], { tenantAdmin: true })],
      ['an AGENT of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a SUPERVISOR of another product', agent(GRACE, 'SUPERVISOR', [], { productId: OTHER_PRODUCT })],
      ['an integration of the product (ADR-0126 §2: it assigns nothing)', { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: PRODUCT, connectionId: '00000000-0000-7000-8000-00000000c0c1' }],
      ['the system', system],
    ])('tells %s that the ticket does not exist', async (_, actor) => {
      expectErr(await assign.execute({ actor, ticketId, assigneeId: ADA }), TicketNotFoundError);
      await unchanged();
    });

    // ADR-0121 §3: a VIEWER reads the ticket (so it is not "not found") and assigns nothing, not even to itself.
    it.each<[string, string | null]>([
      ['to itself', VIEWER_AGENT],
      ['to another agent', ADA],
      ['to nobody', null],
    ])('refuses a VIEWER of the product assigning %s', async (_, assigneeId) => {
      expectErr(await assign.execute({ actor: agent(VIEWER_AGENT, 'VIEWER', []), ticketId, assigneeId }), AssignmentNotAllowedError);
      await unchanged();
    });

    it('refuses the contact who owns the ticket: they know it exists, and it is not theirs to assign', async () => {
      expectErr(await assign.execute({ actor: customer, ticketId, assigneeId: ADA }), AssignmentNotAllowedError);
      await unchanged();
    });

    // ADR-0063 §3: the assignee is an active agent with a role in the ticket's product; the directory answers none for an inactive or unknown one.
    it.each([
      ['an agent of another product only', ALAN],
      ['an agent the organization does not have, or an inactive one', '00000000-0000-7000-8000-0000000000e9'],
      ['a VIEWER of the product: never assignable (ADR-0121 §4)', VIEWER_AGENT],
    ])('refuses as assignee %s, and says nothing about the agent', async (_, assigneeId) => {
      const error = expectErr(await assign.execute({ actor: agent(GRACE, 'PRODUCT_ADMIN', []), ticketId, assigneeId }), AssigneeNotInProductError);
      expect(error.code).toBe('ASSIGNEE_NOT_IN_PRODUCT');
      expect(error.message).not.toContain(assigneeId);
      await unchanged();
    });

    it('does not tell an actor who may not assign anything whether the assignee is an agent of the product', async () => {
      const asked = vi.spyOn(agents, 'roleIn');
      expectErr(await assign.execute({ actor: customer, ticketId, assigneeId: ALAN }), AssignmentNotAllowedError); // not the product error
      expect(asked).not.toHaveBeenCalled();
      await unchanged();
    });

    it('refuses an assignee that is not an id, without asking about agents', async () => {
      const asked = vi.spyOn(agents, 'roleIn');
      expect(expectErr(await assign.execute({ actor: agent(GRACE, 'SUPERVISOR', []), ticketId, assigneeId: 'ada' }), InvalidTicketDataError).field).toBe('assigneeId');
      expect(asked).not.toHaveBeenCalled();
      await unchanged();
    });

    it('refuses a CLOSED ticket: it is immutable', async () => {
      statuses.set(PRODUCT, STATUS, StatusCategory.CLOSED);
      expect(expectErr(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }), TicketNotModifiableError).reason).toBe('CLOSED');
      await unchanged();
    });

    it.each([['an unknown ticket', '00000000-0000-7000-8000-0000000000ff'], ['an id that is not a UUID', 'IBU-1']])('does not find %s', async (_, id) => {
      expectErr(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId: id, assigneeId: ADA }), TicketNotFoundError);
    });

    it('hands a concurrent modification back', async () => {
      vi.spyOn(tickets, 'save').mockResolvedValueOnce(Err(new ConcurrencyError('Ticket', ticketId)));
      expectErr(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }), ConcurrencyError);
    });
  });

  it('never puts a name or an address in an event', async () => {
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }));
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: null }));
    const text = JSON.stringify(tickets.outbox);
    for (const secret of ['Jane', 'jane@', 'acme']) expect(text).not.toContain(secret);
  });
});
