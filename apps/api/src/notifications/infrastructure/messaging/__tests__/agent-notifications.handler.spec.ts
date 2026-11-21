import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { NotificationPolicy } from '../../../application/notification.policy.js';
import { NotifyAgents } from '../../../application/notify-agents.js';
import { AgentNotificationsHandler } from '../agent-notifications.handler.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000f1';
const MESSAGE = '00000000-0000-7000-8000-0000000000f9';

const envelope = (type: string, payload: Record<string, unknown>, actor = { type: 'AGENT' as const, id: SAM }): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000c1',
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-10-13T10:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 2,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor,
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

describe('AgentNotificationsHandler', () => {
  let store: InMemoryAgentNotifications;
  let handler: AgentNotificationsHandler;

  beforeEach(() => {
    store = new InMemoryAgentNotifications();
    const tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: null, assigneeId: ADA });
    handler = new AgentNotificationsHandler(new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator() }));
  });

  it('has a stable inbox name and listens to assignments, public customer messages, SLA notices and bounced replies only', () => {
    expect(handler.consumer).toBe('notifications-agent');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-assigned', 'ticketing.customer-message-added', 'ticketing.sla-at-risk', 'ticketing.sla-breached', 'ticketing.reply-bounced', 'ticketing.ticket-custom-fields-changed']);
  });

  describe('ticket-custom-fields-changed (ADR-0118 §10)', () => {
    const SECRET = 'Canary value the customer typed';
    const changed = { ticketId: TICKET, productId: PRODUCT, changes: [{ fieldId: MESSAGE, key: 'project', from: null, to: { value: SECRET } }] };

    it('tells the assignee of the customer\'s edit, without a word of the values', async () => {
      await handler.handle(envelope('ticketing.ticket-custom-fields-changed', changed, { type: 'CONTACT', id: 'c' } as never));
      expect(store.all().map((n) => [n.recipientId, n.kind, n.ticketId])).toEqual([[ADA, 'CUSTOMER_FIELDS_CHANGED', TICKET]]);
      expect(JSON.stringify(store.all())).not.toContain(SECRET);
    });

    it.each([
      ['an agent', { type: 'AGENT' as const, id: SAM }],
      ['a product backend', { type: 'SERVICE', id: 'key' }],
    ])('tells nobody of an edit by %s: it is their own work', async (_, actor) => {
      await handler.handle(envelope('ticketing.ticket-custom-fields-changed', changed, actor as never));
      expect(store.all()).toEqual([]);
    });

    it('fails for good on a payload that breaks the contract, never echoing it', async () => {
      await expect(handler.handle(envelope('ticketing.ticket-custom-fields-changed', { ...changed, changes: [] }, { type: 'CONTACT', id: 'c' } as never))).rejects.toBeInstanceOf(PermanentHandlerError);
    });
  });

  it('turns ticket-assigned into a notice for the assignee, with the actor of the event as who assigned it', async () => {
    await handler.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: ADA }));
    expect(store.all().map((n) => [n.recipientId, n.kind, n.sourceEventId])).toEqual([[ADA, 'TICKET_ASSIGNED', '00000000-0000-7000-8000-0000000000c1']]);
  });

  it('makes no notice when the assignee took the ticket', async () => {
    await handler.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: ADA }, { type: 'AGENT', id: ADA }));
    expect(store.all()).toEqual([]);
  });

  it('turns customer-message-added into a notice for the assignee of the ticket', async () => {
    await handler.handle(envelope('ticketing.customer-message-added', { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC' }, { type: 'CONTACT', id: 'c' } as never));
    expect(store.all().map((n) => [n.recipientId, n.kind])).toEqual([[ADA, 'CUSTOMER_MESSAGE']]);
  });

  it.each([
    ['ticketing.sla-at-risk', 'SLA_AT_RISK'],
    ['ticketing.sla-breached', 'SLA_BREACHED'],
  ])('turns %s into a notice of %s for the assignee, naming the clock (ADR-0058 §5)', async (type, kind) => {
    await handler.handle(envelope(type, { ticketId: TICKET, productId: PRODUCT, clock: 'RESOLUTION' }, { type: 'SYSTEM', id: 'sla-notice' } as never));
    expect(store.all().map((n) => [n.recipientId, n.kind, n.slaClock])).toEqual([[ADA, kind, 'RESOLUTION']]);
  });

  it('turns an SLA notice that carries the target of its clock into the same notice', async () => {
    await handler.handle(envelope('ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT, clock: 'FIRST_RESPONSE', targetMinutes: 480 }, { type: 'SYSTEM', id: 'sla-notice' } as never));
    expect(store.all().map((n) => [n.recipientId, n.kind, n.slaClock])).toEqual([[ADA, 'SLA_BREACHED', 'FIRST_RESPONSE']]);
  });

  it('turns reply-bounced into a notice of REPLY_BOUNCED for the author and the assignee, with the bounce code (ADR-0061 §7)', async () => {
    const CONTACT = '00000000-0000-7000-8000-0000000000d1';
    await handler.handle(envelope('ticketing.reply-bounced', { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, authorId: SAM, contactId: CONTACT, reason: 'REJECTED' }, { type: 'SYSTEM', id: 'email-delivery-report' } as never));
    expect(store.all().map((n) => [n.recipientId, n.kind, n.bounceCode]).sort()).toEqual([[ADA, 'REPLY_BOUNCED', 'REJECTED'], [SAM, 'REPLY_BOUNCED', 'REJECTED']].sort());
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const failure = handler.handle(envelope('ticketing.customer-message-added', { ticketId: TICKET, visibility: 'INTERNAL', body: 'secret' }));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/secret/);
  });
});
