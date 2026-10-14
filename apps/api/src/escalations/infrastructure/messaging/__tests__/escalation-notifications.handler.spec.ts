import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeEscalationTeamDirectory } from '../../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { NotificationPolicy } from '../../../../notifications/application/notification.policy.js';
import { NotifyAgents } from '../../../../notifications/application/notify-agents.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { EscalationNotificationsHandler } from '../escalation-notifications.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const DEV = '00000000-0000-7000-8000-0000000000c4';
const ADA = '00000000-0000-7000-8000-00000000a001';
const GRACE = '00000000-0000-7000-8000-00000000a002';
const LINUS = '00000000-0000-7000-8000-00000000a003';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';

const envelope = (type: string, payload: Record<string, unknown>, actorId = ADA): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000f1',
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-10-13T10:00:00.000Z'),
  aggregateType: 'Escalation',
  aggregateId: ESCALATION,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: actorId },
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});

describe('EscalationNotificationsHandler (SP-17, ADR-0056 §2: the team an escalation reaches, and the assignee of its ticket, hear of it)', () => {
  let store: InMemoryAgentNotifications;
  let tickets: FakeNotifiedTickets;
  let handler: EscalationNotificationsHandler;

  beforeEach(() => {
    store = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null });
    const teams = new FakeEscalationTeamDirectory();
    teams.put({ id: TECH, productId: PRODUCT, level: 2, memberIds: [GRACE, LINUS] });
    teams.put({ id: DEV, productId: PRODUCT, level: 3, memberIds: [LINUS] });
    handler = new EscalationNotificationsHandler(new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator() }), teams);
  });

  it('has a stable inbox name and listens to openings, redirects, information requests, resolutions and returns', () => {
    expect(handler.consumer).toBe('escalations-agent-notifications');
    expect(handler.eventTypes).toEqual([
      'escalations.escalation-opened',
      'escalations.escalation-redirected',
      'escalations.information-requested',
      'escalations.escalation-resolved',
      'escalations.escalation-returned',
    ]);
  });

  describe('the assignee of the ticket (ADR-0056 §2)', () => {
    const steps = [
      ['escalations.information-requested', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], ownerTeamId: HELP_DESK, teamId: TECH, level: 2, requestId: '00000000-0000-7000-8000-0000000000d1' }, 'ESCALATION_INFORMATION_REQUESTED'],
      ['escalations.escalation-resolved', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH, level: 2 }, 'ESCALATION_RESOLVED'],
      ['escalations.escalation-returned', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH, level: 2 }, 'ESCALATION_RETURNED'],
    ] as const;

    it.each(steps)('is told of %s', async (type, payload, kind) => {
      tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: ADA });
      await handler.handle(envelope(type, payload, GRACE));
      expect(store.all().map((n) => [n.recipientId, n.kind, n.ticketId])).toEqual([[ADA, kind, TICKET]]);
    });

    it.each(steps)('tells nobody of %s when the ticket has no assignee', async (type, payload) => {
      await handler.handle(envelope(type, payload, GRACE));
      expect(store.all()).toEqual([]);
    });

    it('is not told of their own act', async () => {
      tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: GRACE });
      await handler.handle(envelope('escalations.escalation-resolved', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], teamId: TECH, level: 2 }, GRACE));
      expect(store.all()).toEqual([]);
    });
  });

  it('tells every member of the target team that an escalation of the ticket was opened to it', async () => {
    await handler.handle(envelope('escalations.escalation-opened', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], ownerTeamId: HELP_DESK, teamId: TECH, level: 2 }));
    expect(store.all().map((n) => [n.recipientId, n.kind, n.ticketId]).sort()).toEqual([[GRACE, 'ESCALATION_OPENED', TICKET], [LINUS, 'ESCALATION_OPENED', TICKET]].sort());
  });

  it('tells every member of each ticket of an escalation that groups several, once per ticket, also when the event comes again', async () => {
    const TICKET_2 = '00000000-0000-7000-8000-0000000000b2';
    tickets.add({ id: TICKET_2, number: 'IBU-8', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null });
    const opened = envelope('escalations.escalation-opened', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, TICKET_2], ownerTeamId: HELP_DESK, teamId: TECH, level: 2 });

    await handler.handle(opened);
    await handler.handle(opened);

    expect(store.all().map((n) => [n.recipientId, n.ticketId]).sort()).toEqual([[GRACE, TICKET], [GRACE, TICKET_2], [LINUS, TICKET], [LINUS, TICKET_2]].sort());
  });

  it('tells the new team of a redirect, but not the member who redirected it to their own team', async () => {
    await handler.handle(envelope('escalations.escalation-redirected', { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET], fromTeamId: TECH, teamId: DEV, level: 3, redirectCount: 1 }, LINUS));
    expect(store.all()).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract', async () => {
    await expect(handler.handle(envelope('escalations.escalation-opened', { escalationId: ESCALATION, reason: 'secret' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
