import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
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
import { AssigneeNotInTeamError, AssignmentNotAllowedError, InvalidTicketDataError, TicketNotFoundError, TicketNotModifiableError } from '../../domain/ticketing.errors.js';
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
const LINUS = '00000000-0000-7000-8000-0000000000e3'; // a member of the owner team
const MARGARET = '00000000-0000-7000-8000-0000000000e4'; // an agent that is NOT in the owner team

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; platformAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  platformAdmin: options.platformAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };

describe('AssignTicket (docs/04: members of the owner team take a ticket; reassigning needs SUPERVISOR; the assignee belongs to the owner team)', () => {
  let tickets: InMemoryTicketRepository;
  let statuses: FakeStatusDirectory;
  let teams: FakeTeamDirectory;
  let assign: AssignTicket;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.OPEN);
    teams = new FakeTeamDirectory();
    for (const member of [ADA, LINUS]) teams.add(TEAM, member);
    assign = new AssignTicket(tickets, statuses, teams, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts);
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
    expect(expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA.toUpperCase() }))).toEqual({ assigneeId: ADA });
    expect(expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA.toUpperCase() }))).toEqual({ assigneeId: ADA }); // already the assignee: nothing written, the same answer
  });

  it('is idempotent: taking a ticket one already has writes nothing', async () => {
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }));
    tickets.outbox.length = 0;
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA.toUpperCase() }));
    expect(tickets.outbox).toEqual([]);
    expect((await snapshot()).version).toBe(2);
  });

  it('lets a SUPERVISOR (even outside the owner team) put the ticket on a member of the owner team, and reassign it, naming the previous assignee', async () => {
    expectOk(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }));
    tickets.outbox.length = 0;
    expectOk(await assign.execute({ actor: agent(GRACE, 'SUPERVISOR', []), ticketId, assigneeId: LINUS }));
    expect(await snapshot()).toMatchObject({ assigneeId: LINUS });
    expect(events()).toEqual([['ticketing.ticket-assigned', { type: 'AGENT', id: GRACE }, { ticketId, productId: PRODUCT, from: ADA, to: LINUS }]]);
  });

  it('lets a PRODUCT_ADMIN assign another member too', async () => {
    expectOk(await assign.execute({ actor: agent(GRACE, 'PRODUCT_ADMIN', []), ticketId, assigneeId: LINUS }));
    expect((await snapshot()).assigneeId).toBe(LINUS);
  });

  describe('refusals, writing nothing', () => {
    const unchanged = async (): Promise<void> => {
      expect(tickets.outbox).toEqual([]);
      expect(await snapshot()).toMatchObject({ assigneeId: null, version: 1 });
    };

    it.each([
      ['an AGENT assigning ANOTHER agent', agent(ADA, 'AGENT', [TEAM]), LINUS],
    ])('refuses %s: that is a reassignment, for SUPERVISOR', async (_, actor, assigneeId) => {
      expectErr(await assign.execute({ actor, ticketId, assigneeId }), AssignmentNotAllowedError);
      await unchanged();
    });

    it('refuses an AGENT taking a ticket another agent has: that is a reassignment too', async () => {
      expectOk(await assign.execute({ actor: agent(LINUS, 'AGENT', [TEAM]), ticketId, assigneeId: LINUS }));
      tickets.outbox.length = 0;
      expectErr(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: ADA }), AssignmentNotAllowedError);
      expect((await snapshot()).assigneeId).toBe(LINUS);
      expect(tickets.outbox).toEqual([]);
    });

    it.each<[string, ActorRef]>([
      ['an AGENT of a specialist team', agent(GRACE, 'AGENT', [SPECIALISTS])],
      ['a platform admin without a membership', agent(GRACE, null, [], { platformAdmin: true })],
      ['an AGENT of another product', agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT })],
      ['a SUPERVISOR of another product', agent(GRACE, 'SUPERVISOR', [], { productId: OTHER_PRODUCT })],
      ['the system', system],
    ])('tells %s that the ticket does not exist', async (_, actor) => {
      expectErr(await assign.execute({ actor, ticketId, assigneeId: ADA }), TicketNotFoundError);
      await unchanged();
    });

    it('refuses the contact who owns the ticket: they know it exists, and it is not theirs to assign', async () => {
      expectErr(await assign.execute({ actor: customer, ticketId, assigneeId: ADA }), AssignmentNotAllowedError);
      await unchanged();
    });

    // docs/03: the assignee always belongs to the owner team. The role of the agent in the product is not enough.
    it('refuses an assignee that is not a member of the owner team, even for a PRODUCT_ADMIN, and says nothing about the agent', async () => {
      const error = expectErr(await assign.execute({ actor: agent(GRACE, 'PRODUCT_ADMIN', []), ticketId, assigneeId: MARGARET }), AssigneeNotInTeamError);
      expect(error.message).not.toContain(MARGARET);
      await unchanged();
    });

    it('does not tell an actor who may not assign anything whether the assignee is in the team', async () => {
      expectErr(await assign.execute({ actor: agent(ADA, 'AGENT', [TEAM]), ticketId, assigneeId: MARGARET }), AssignmentNotAllowedError); // not the team error
      await unchanged();
    });

    it('refuses a SUPERVISOR outside the owner team taking the ticket for themselves: they do not belong to it', async () => {
      expectErr(await assign.execute({ actor: agent(GRACE, 'SUPERVISOR', []), ticketId, assigneeId: GRACE }), AssigneeNotInTeamError);
      await unchanged();
    });

    it('refuses an assignee that is not an id, without asking the team', async () => {
      const asked = vi.spyOn(teams, 'hasMember');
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
    const text = JSON.stringify(tickets.outbox);
    for (const secret of ['Jane', 'jane@', 'acme']) expect(text).not.toContain(secret);
  });
});
