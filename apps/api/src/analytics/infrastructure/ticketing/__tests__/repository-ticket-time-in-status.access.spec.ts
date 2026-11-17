import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TicketAccessPolicy } from '../../../../ticketing/application/ticket-access.policy.js';
import { Ticket } from '../../../../ticketing/domain/ticket.js';
import type { TicketSnapshot } from '../../../../ticketing/domain/ticket.js';
import { TicketNumber } from '../../../../ticketing/domain/ticket-number.js';
import type { ActorRef, ProductRole } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { RepositoryTicketTimeInStatusAccess } from '../repository-ticket-time-in-status.access.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const ticket = (override: Partial<TicketSnapshot> = {}): Ticket =>
  Ticket.fromSnapshot({
    ...expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    ).toSnapshot(),
    version: 0,
    ...override,
  });

const agent = (role: ProductRole | null, teamIds: readonly string[], productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: ADA,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});

describe('RepositoryTicketTimeInStatusAccess (ADR-0063 over the ticketing store: the view reads whoever may read the ticket)', () => {
  let tickets: InMemoryTicketRepository;
  let access: RepositoryTicketTimeInStatusAccess;
  let stored: Ticket;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    access = new RepositoryTicketTimeInStatusAccess(tickets, new TicketAccessPolicy());
    stored = ticket();
    expectOk(await tickets.save(stored));
  });

  it.each([
    ['an AGENT of the owner team', agent('AGENT', [TEAM]), true],
    ['an AGENT of the product outside the ticket teams (ADR-0063 §1: any role in the product reads)', agent('AGENT', [OTHER_TEAM]), true],
    ['a SUPERVISOR', agent('SUPERVISOR', []), true],
    ['an agent with no role in the product', agent(null, [TEAM]), false],
    ['an agent with a role only in another product', agent('AGENT', [TEAM], OTHER_PRODUCT), false],
  ])('%s: readable = %s', async (_who, actor, readable) => {
    expect((await access.readable(actor, stored.id)).isSome()).toBe(readable);
  });

  it('answers the canonical id and the product of a readable ticket', async () => {
    const found = (await access.readable(agent('AGENT', [TEAM]), stored.id.toUpperCase())).unwrap();
    expect(found).toEqual({ ticketId: stored.id, productId: PRODUCT });
  });

  it('answers None for an unknown ticket and for a value that is not an id', async () => {
    expect((await access.readable(agent('AGENT', [TEAM]), '00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    expect((await access.readable(agent('AGENT', [TEAM]), 'IBU-1')).isNone()).toBe(true);
  });

  it('answers None for a ticket in triage, as GetTicket does: it has no product, and triage is read through its own use case', async () => {
    const triage = ticket({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' }, number: 'TRI-1', id: ctx.nextId() });
    expectOk(await tickets.save(triage));
    const saved = (await tickets.findByNumber('TRI-1')).unwrap();
    expect((await access.readable(agent('PRODUCT_ADMIN', [TEAM]), saved.id)).isNone()).toBe(true);
  });

  it('answers the number and product of a ticket with no access check, and None when it is gone or has no product', async () => {
    expect((await access.summaryOf(stored.id)).unwrap()).toEqual({ number: 'IBU-1', productId: PRODUCT });
    expect((await access.summaryOf('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    expect((await access.summaryOf('not-an-id')).isNone()).toBe(true);
  });
});
