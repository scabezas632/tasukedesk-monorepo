import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { NotificationsNotAllowedError } from '../../domain/notification.errors.js';
import { NotificationPolicy } from '../notification.policy.js';
import { NotifyAgents } from '../notify-agents.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000f1';
const EVENT = '00000000-0000-7000-8000-0000000000c1';
const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } as const;

describe('NotifyAgents', () => {
  let clock: FakeClock;
  let store: InMemoryAgentNotifications;
  let tickets: FakeNotifiedTickets;
  let notify: NotifyAgents;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-13T10:00:00.000Z'));
    store = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: ADA });
    notify = new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock, ids: new FakeIdGenerator() });
  });

  it('tells the assignee that a supervisor gave them the ticket: one unread notice with the ticket number and product', async () => {
    const result = expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'TICKET_ASSIGNED', ticketId: TICKET, assigneeId: ADA, by: { type: 'AGENT', id: SAM } } }));
    expect(result).toEqual({ recipients: 1 });
    expect(store.all()).toEqual([
      expect.objectContaining({ recipientId: ADA, kind: 'TICKET_ASSIGNED', ticketId: TICKET, ticketNumber: 'IBU-7', productId: PRODUCT, sourceEventId: EVENT, readAt: null, createdAt: clock.now() }),
    ]);
  });

  it('tells nobody when the agent took the ticket for themselves', async () => {
    expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'TICKET_ASSIGNED', ticketId: TICKET, assigneeId: ADA, by: { type: 'AGENT', id: ADA } } }));
    expect(store.all()).toEqual([]);
  });

  it('tells the assignee of the ticket that the customer wrote, and nobody when the ticket has no assignee', async () => {
    expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: TICKET } }));
    expect(store.all().map((n) => [n.recipientId, n.kind])).toEqual([[ADA, 'CUSTOMER_MESSAGE']]);
    const other = '00000000-0000-7000-8000-0000000000f2';
    tickets.add({ id: other, number: 'IBU-8', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
    expect(expectOk(await notify.execute({ actor: system, sourceEventId: '00000000-0000-7000-8000-0000000000c2', trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: other } }))).toEqual({ recipients: 0 });
  });

  // Phase 3 feeds this trigger from the escalations context (no such event exists yet): it reads the ACTIVE members of the target team and hands them over.
  it('tells every active member of the team an escalation was opened to, once each', async () => {
    const grace = '00000000-0000-7000-8000-0000000000a3';
    const trigger = { kind: 'ESCALATION_OPENED', ticketId: TICKET, activeTeamMemberIds: [grace, SAM, grace], by: { type: 'AGENT', id: ADA } } as const;
    expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger }))).toEqual({ recipients: 2 });
    expect(store.all().map((n) => [n.recipientId, n.kind]).sort()).toEqual([[grace, 'ESCALATION_OPENED'], [SAM, 'ESCALATION_OPENED']].sort());
  });

  it.each(['ESCALATION_INFORMATION_REQUESTED', 'ESCALATION_RESOLVED', 'ESCALATION_RETURNED'] as const)('tells the assignee of the ticket of %s (ADR-0056 §2)', async (kind) => {
    expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind, ticketId: TICKET, by: { type: 'AGENT', id: SAM } } }))).toEqual({ recipients: 1 });
    expect(store.all().map((n) => [n.recipientId, n.kind, n.ticketNumber])).toEqual([[ADA, kind, 'IBU-7']]);
  });

  it('is idempotent: the same event twice leaves one notice per recipient', async () => {
    const command = { actor: system, sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: TICKET } } as const;
    expectOk(await notify.execute(command));
    expectOk(await notify.execute(command));
    expect(store.all()).toHaveLength(1);
  });

  it('records nothing for a ticket in triage (no product: nobody could open it from the notice) or one that does not exist', async () => {
    const triage = '00000000-0000-7000-8000-0000000000f3';
    tickets.add({ id: triage, number: 'TRI-1', productId: null, ownerTeamId: null, assigneeId: ADA });
    expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: triage } }))).toEqual({ recipients: 0 });
    expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: '00000000-0000-7000-8000-0000000000ff' } }))).toEqual({ recipients: 0 });
    expect(store.all()).toEqual([]);
  });

  it('is the system\'s: an agent cannot make notices for others', async () => {
    const agent = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: SAM, tenantAdmin: true, memberships: [], teamIds: [] } as const;
    expectErr(await notify.execute({ actor: agent, sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: TICKET } }), NotificationsNotAllowedError);
    expect(store.all()).toEqual([]);
  });
});
