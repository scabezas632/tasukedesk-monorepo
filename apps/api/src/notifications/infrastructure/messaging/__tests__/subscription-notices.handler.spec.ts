import { ticketingEventSchemas } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryCustomerSubscriptionRepository } from '../../../../../test/fakes/in-memory-customer-subscription.repository.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentActors } from '../../../../shared/application/agent-actors.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import { NotifySubscribers } from '../../../application/notify-subscribers.js';
import { SubscriptionNoticesHandler } from '../subscription-notices.handler.js';

const ADA = '00000000-0000-7000-8000-0000000000a1'; // follows the company
const SAM = '00000000-0000-7000-8000-0000000000a2'; // follows the contact
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000f1';
const MESSAGE = '00000000-0000-7000-8000-0000000000f9';
const CONTACT = '00000000-0000-7000-8000-00000000c001';
const COMPANY = '00000000-0000-7000-8000-00000000c101';
const OTHER_COMPANY = '00000000-0000-7000-8000-00000000c102';
const STATUS = '00000000-0000-7000-8000-0000000000d1';
const EVENT = '00000000-0000-7000-8000-0000000000c1';

const envelope = (type: string, payload: Record<string, unknown>, actor: EventEnvelope['actor'] = { type: 'CONTACT', id: CONTACT }): EventEnvelope => ({
  id: EVENT,
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-12-03T10:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor,
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

const opened = {
  ticketId: TICKET,
  productId: PRODUCT,
  ownerTeamId: HELP_DESK,
  statusId: STATUS,
  workflowVersion: 1,
  priority: 'NORMAL',
  source: 'EMAIL',
  contactId: CONTACT,
  topicId: null,
  messageId: MESSAGE,
  originKind: null,
  originTicketId: null,
  originMessageId: null,
};
const companyChanged = { ticketId: TICKET, productId: PRODUCT, from: null, to: COMPANY };
const triaged = { ticketId: TICKET, productId: PRODUCT, ownerTeamId: HELP_DESK, statusId: STATUS, workflowVersion: 1 };
const CLASSIFIER = '00000000-0000-7000-8000-0000000000a9';

const agent = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [HELP_DESK] });
class FakeAgentActors implements AgentActors {
  actorOf(_tenantId: string, agentId: string): Promise<Option<Extract<ActorRef, { type: 'AGENT' }>>> {
    const actor = agent(agentId);
    return Promise.resolve(actor.type === 'AGENT' ? Some(actor) : None);
  }
}

describe('SubscriptionNoticesHandler (ADR-0140 §2)', () => {
  let store: InMemoryAgentNotifications;
  let tickets: FakeNotifiedTickets;
  let handler: SubscriptionNoticesHandler;

  beforeEach(async () => {
    const clock = new FakeClock();
    store = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null, contactId: CONTACT, companyId: COMPANY });
    const subscriptions = new InMemoryCustomerSubscriptionRepository();
    await subscriptions.add({ id: '00000000-0000-7000-8000-000000000a01', agentId: ADA, target: 'COMPANY', targetId: COMPANY, createdAt: clock.now() });
    await subscriptions.add({ id: '00000000-0000-7000-8000-000000000a02', agentId: SAM, target: 'CONTACT', targetId: CONTACT, createdAt: clock.now() });
    await subscriptions.add({ id: '00000000-0000-7000-8000-000000000a03', agentId: SAM, target: 'COMPANY', targetId: OTHER_COMPANY, createdAt: clock.now() });
    handler = new SubscriptionNoticesHandler(new NotifySubscribers({ notifications: store, tickets, subscriptions, agents: new FakeAgentActors(), clock, ids: new FakeIdGenerator() }));
  });

  it('has a stable inbox name and listens to ticket-opened, ticket-triaged and ticket-company-changed only (an imported ticket is another event)', () => {
    expect(handler.consumer).toBe('notifications-subscriptions');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-opened', 'ticketing.ticket-triaged', 'ticketing.ticket-company-changed']);
    expect(handler.eventTypes).not.toContain('ticketing.ticket-imported');
  });

  it('the payloads of these tests are valid under the contracts', () => {
    expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse(opened).success).toBe(true);
    expect(ticketingEventSchemas['ticketing.ticket-company-changed'].safeParse(companyChanged).success).toBe(true);
    expect(ticketingEventSchemas['ticketing.ticket-triaged'].safeParse(triaged).success).toBe(true);
  });

  it('turns ticket-opened into an OPENED notice for each follower of the ticket\'s contact and company', async () => {
    await handler.handle(envelope('ticketing.ticket-opened', opened));
    expect(store.all().map((n) => [n.recipientId, n.kind, n.ticketId, n.subscription, n.sourceEventId]).sort()).toEqual(
      [
        [ADA, 'SUBSCRIPTION_TICKET', TICKET, { target: 'COMPANY', targetId: COMPANY, reason: 'OPENED' }, EVENT],
        [SAM, 'SUBSCRIPTION_TICKET', TICKET, { target: 'CONTACT', targetId: CONTACT, reason: 'OPENED' }, EVENT],
      ].sort(),
    );
  });

  it('turns ticket-triaged into an OPENED notice for each follower of the contact and the company, as a ticket that opens in its product', async () => {
    await handler.handle(envelope('ticketing.ticket-triaged', triaged, { type: 'AGENT', id: CLASSIFIER }));
    expect(store.all().map((n) => [n.recipientId, n.kind, n.ticketId, n.subscription, n.sourceEventId]).sort()).toEqual(
      [
        [ADA, 'SUBSCRIPTION_TICKET', TICKET, { target: 'COMPANY', targetId: COMPANY, reason: 'OPENED' }, EVENT],
        [SAM, 'SUBSCRIPTION_TICKET', TICKET, { target: 'CONTACT', targetId: CONTACT, reason: 'OPENED' }, EVENT],
      ].sort(),
    );
  });

  it('does not tell the agent who classified the ticket out of triage', async () => {
    await handler.handle(envelope('ticketing.ticket-triaged', triaged, { type: 'AGENT', id: SAM }));
    expect(store.all().map((n) => n.recipientId)).toEqual([ADA]);
  });

  it('turns ticket-company-changed into a LINKED notice for the followers of the company it took, and not for those of the one it left', async () => {
    await handler.handle(envelope('ticketing.ticket-company-changed', { ...companyChanged, from: OTHER_COMPANY }, { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000a9' }));
    expect(store.all().map((n) => [n.recipientId, n.subscription])).toEqual([[ADA, { target: 'COMPANY', targetId: COMPANY, reason: 'LINKED' }]]);
  });

  it('tells nobody when a ticket loses its company: `to` is null, and the followers of `from` get nothing', async () => {
    await handler.handle(envelope('ticketing.ticket-company-changed', { ...companyChanged, from: COMPANY, to: null }));
    expect(store.all()).toEqual([]);
  });

  it('does not tell the agent who caused the event, and makes one notice of a redelivered event', async () => {
    await handler.handle(envelope('ticketing.ticket-company-changed', companyChanged, { type: 'AGENT', id: ADA }));
    expect(store.all()).toEqual([]);
    await handler.handle(envelope('ticketing.ticket-opened', opened));
    await handler.handle(envelope('ticketing.ticket-opened', opened));
    expect(store.all()).toHaveLength(2);
  });

  it('fails for good on a payload that breaks its contract, never echoing it', async () => {
    const error = await handler.handle(envelope('ticketing.ticket-opened', { ...opened, contactEmail: 'jane@acme.example.com' })).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PermanentHandlerError);
    expect(String(error)).not.toContain('jane@');
    await expect(handler.handle(envelope('ticketing.ticket-company-changed', { ticketId: TICKET }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler.handle(envelope('ticketing.ticket-triaged', { ticketId: TICKET }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
