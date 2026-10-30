import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory, slaKeeper } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { AddInternalNote } from '../add-internal-note.js';
import { DiscardTicket } from '../discard-ticket.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const TRIAGE_PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TRIAGE_TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const member: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: TRIAGE_PRODUCT, role: 'AGENT' }], teamIds: [TRIAGE_TEAM] };
const supervisorOutside: ActorRef = { ...member, memberships: [{ productId: TRIAGE_PRODUCT, role: 'SUPERVISOR' }], teamIds: [] }; // in no team
const tenantAdmin: ActorRef = { ...member, tenantAdmin: true, memberships: [], teamIds: [] }; // in no team
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', productId: TRIAGE_PRODUCT, companyScope: false };

/** Working a ticket in triage (ADR-0018 as modified by ADR-0051, ADR-0024): any agent with a team adds internal notes and discards what is not support; an agent in no team does not. */
describe('the triage team works a ticket in triage', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let note: AddInternalNote;
  let discard: DiscardTicket;
  let ticketId: string;
  const clock = new FakeClock(new Date('2026-06-02T09:00:00.000Z'));

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    note = new AddInternalNote(tickets, messages, new FakeStatusDirectory(), new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts);
    discard = new DiscardTicket(tickets, messages, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts, slaKeeper());
    const snapshot = aTriageTicket();
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    ticketId = snapshot.id;
    tickets.outbox.length = 0;
  });

  describe('AddInternalNote', () => {
    it('lets a member leave an internal note: the ticket counts it and the event has no product', async () => {
      const { messageId } = expectOk(await note.execute({ bodyFormat: 'PLAIN', actor: member, ticketId, body: 'Looks like iBuilder' }));
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot()).toMatchObject({ messageCount: 2, state: { type: 'PENDING_TRIAGE' } });
      expect(messages.outbox.map((e) => [e.type, e.productId, e.payload])).toEqual([['ticketing.internal-note-added', null, { ticketId, productId: null, messageId, visibility: 'INTERNAL' }]]);
    });

    it.each([
      ['a supervisor in no team', supervisorOutside],
      ['the administrator of the organization in no team', tenantAdmin],
    ])('answers not found to %s, writing nothing', async (_, actor) => {
      expectErr(await note.execute({ bodyFormat: 'PLAIN', actor, ticketId, body: 'Hello' }), TicketNotFoundError);
      expect([messages.outbox, tickets.outbox]).toEqual([[], []]);
    });

    it('refuses the customer (a note is internal) without telling the ticket exists any more than it does', async () => {
      expectErr(await note.execute({ bodyFormat: 'PLAIN', actor: customer, ticketId, body: 'Hello' }), TicketNotFoundError);
      expect(messages.outbox).toEqual([]);
    });
  });

  describe('DiscardTicket', () => {
    it('lets a member discard it for a reason: it leaves the queue with no product, and the customer is not told', async () => {
      expect(expectOk(await discard.execute({ actor: member, ticketId, reason: 'SPAM' }))).toEqual({ reason: 'SPAM', discardedAt: clock.now() });
      expect((await tickets.findById(ticketId)).unwrap().toSnapshot().state).toEqual({ type: 'DISCARDED', reason: 'SPAM', discardedAt: clock.now(), previous: null });
      expect(tickets.outbox.map((e) => e.payload)).toEqual([{ ticketId, productId: null, reason: 'SPAM', previousStatusId: null }]);
      expect(messages.outbox).toEqual([]);
    });

    it.each([
      ['a supervisor in no team', supervisorOutside],
      ['the administrator of the organization in no team', tenantAdmin],
      ['the customer', customer],
    ])('answers not found to %s, writing nothing', async (_, actor) => {
      expectErr(await discard.execute({ actor, ticketId, reason: 'SPAM' }), TicketNotFoundError);
      expect(tickets.outbox).toEqual([]);
    });
  });
});
