import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryEscalationRepository } from '../../../../test/in-memory/in-memory-escalation.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Escalation } from '../../domain/escalation.js';
import type { EscalationFirstTicketFacts, EscalationFirstTicketReader } from '../ports/escalation-first-ticket-facts.js';
import { RefreshEscalationQueueOrder } from '../refresh-escalation-queue-order.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = { id: '00000000-0000-7000-8000-0000000000c2', productId: PRODUCT, level: 2 };
const T = (n: number): string => `00000000-0000-7000-8000-0000000000e${n}`;
const HELPER: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000a001', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] };

class FakeFirstTickets implements EscalationFirstTicketReader {
  readonly facts = new Map<string, EscalationFirstTicketFacts>();
  readonly asked: string[] = [];
  factsOf(ticketId: string): Promise<EscalationFirstTicketFacts | undefined> {
    this.asked.push(ticketId);
    return Promise.resolve(this.facts.get(ticketId));
  }
}

// ADR-0161 §9: the copy of the first ticket, refreshed by one use case for every trigger.
describe('RefreshEscalationQueueOrder', () => {
  let escalations: InMemoryEscalationRepository;
  let tickets: FakeFirstTickets;
  let refresh: RefreshEscalationQueueOrder;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeEach(() => {
    escalations = new InMemoryEscalationRepository();
    tickets = new FakeFirstTickets();
    refresh = new RefreshEscalationQueueOrder({ escalations, copies: escalations, tickets });
  });

  const open = async (ticketId: string): Promise<string> => {
    const escalation = expectOk(Escalation.open({ productId: PRODUCT, ownerTeamId: HELP_DESK, ticketId, windowKey: null, target: TECH, reason: 'Login fails', summary: 'Jane cannot log in' }, contextOfCurrentTenant(contexts.create({ actor: HELPER }))));
    expectOk(await escalations.save(escalation));
    return escalation.id;
  };

  it('writes the rank of the priority and the subject of the first ticket of an escalation that opened', async () => {
    const id = await open(T(1));
    tickets.facts.set(T(1), { version: 3, priority: 'HIGH', subject: 'Invoice' });
    expect(await refresh.forEscalation(id)).toEqual({ refreshed: 1 });
    expect(escalations.copyOf(id)).toEqual({ id, ticketId: T(1), version: 3, priorityRank: 1, subject: 'Invoice' });
  });

  it('refreshes every escalation whose first ticket is the ticket, open or closed, and no other', async () => {
    const [a, b, other] = [await open(T(1)), await open(T(1)), await open(T(2))];
    const closed = (await escalations.findById(b)).unwrap();
    expectOk(closed.returnToHelpDesk('Not ours', contextOfCurrentTenant(contexts.create({ actor: { ...HELPER, teamIds: [TECH.id] } }))));
    expectOk(await escalations.save(closed));
    tickets.facts.set(T(1), { version: 2, priority: 'URGENT', subject: null });
    tickets.facts.set(T(2), { version: 2, priority: 'LOW', subject: 'Other' });
    expect(await refresh.forTicket(T(1).toUpperCase())).toEqual({ refreshed: 2 });
    expect(escalations.copyOf(a)?.priorityRank).toBe(0);
    expect(escalations.copyOf(b)?.priorityRank).toBe(0);
    expect(escalations.copyOf(other)).toBeUndefined();
  });

  it('is idempotent, and a late event never writes an older value: the ticket is read again', async () => {
    const id = await open(T(1));
    tickets.facts.set(T(1), { version: 5, priority: 'LOW', subject: 'New' });
    expect(await refresh.forTicket(T(1))).toEqual({ refreshed: 1 });
    expect(await refresh.forTicket(T(1))).toEqual({ refreshed: 0 }); // the same event again
    await escalations.writeFirstTicket(id, { ticketId: T(1), version: 6, priorityRank: 0, subject: 'Newer' });
    expect(await refresh.forTicket(T(1))).toEqual({ refreshed: 0 }); // a late event of version 5
    expect(escalations.copyOf(id)).toMatchObject({ version: 6, subject: 'Newer' });
  });

  it('does nothing for a ticket or escalation it cannot read, or an id that is not one', async () => {
    const id = await open(T(1));
    expect(await refresh.forEscalation(id)).toEqual({ refreshed: 0 }); // ticketing cannot answer the ticket
    expect(await refresh.forTicket(T(1))).toEqual({ refreshed: 0 });
    expect(await refresh.forEscalation('00000000-0000-7000-8000-0000000000ff')).toEqual({ refreshed: 0 });
    expect(await refresh.forEscalation('not-an-id')).toEqual({ refreshed: 0 });
    expect(await refresh.forTicket('not-an-id')).toEqual({ refreshed: 0 });
    expect(escalations.copyOf(id)).toBeUndefined();
  });

  it('walks more escalations than one page of the walk holds', async () => {
    for (let n = 0; n < 105; n += 1) await open(T(1));
    tickets.facts.set(T(1), { version: 1, priority: 'NORMAL', subject: 'S' });
    expect(await refresh.forTicket(T(1))).toEqual({ refreshed: 105 });
  });
});
