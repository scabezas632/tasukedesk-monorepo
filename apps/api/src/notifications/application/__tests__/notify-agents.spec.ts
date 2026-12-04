import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { NotificationsNotAllowedError } from '../../domain/notification.errors.js';
import { NotificationPolicy } from '../notification.policy.js';
import { NotifyAgents } from '../notify-agents.js';
import type { HelpDeskSupervisorDirectory } from '../ports/help-desk-supervisor.directory.js';

/** The SUPERVISORs and above of each team in its product, as the test sets them; it remembers what it was asked. */
class FakeHelpDeskSupervisors implements HelpDeskSupervisorDirectory {
  readonly asked: Array<[string, string]> = [];
  private readonly byTeam = new Map<string, readonly string[]>();
  set(teamId: string, agentIds: readonly string[]): void {
    this.byTeam.set(teamId, agentIds);
  }
  supervisorsOf(teamId: string, productId: string): Promise<readonly string[]> {
    this.asked.push([teamId, productId]);
    return Promise.resolve(this.byTeam.get(teamId) ?? []);
  }
}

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
  let supervisors: FakeHelpDeskSupervisors;

  beforeEach(() => {
    clock = new FakeClock(new Date('2026-10-13T10:00:00.000Z'));
    store = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: ADA });
    supervisors = new FakeHelpDeskSupervisors();
    notify = new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock, ids: new FakeIdGenerator(), supervisors });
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

  // ADR-0085 §3: a rule's notify action comes with a trigger of its own; until it exists an automation makes no notices, whatever its product.
  it('is the system\'s: an automation cannot make notices either', async () => {
    const automation = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: '00000000-0000-7000-8000-0000000000aa', ruleId: '00000000-0000-7000-8000-0000000000f1' } as const;
    expectErr(await notify.execute({ actor: automation, sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: TICKET } }), NotificationsNotAllowedError);
    expect(store.all()).toEqual([]);
  });

  // ADR-0085 §5: a change an automation made is nobody's own change, so the assignee hears of it.
  it('notifies the new assignee of a ticket an automation assigned', async () => {
    const recipients = expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'TICKET_ASSIGNED', ticketId: TICKET, assigneeId: SAM, by: { type: 'AUTOMATION', id: SAM } } })).recipients;
    expect(recipients).toBe(1);
  });

  describe('SLA notices (ADR-0058 §5)', () => {
    const UNASSIGNED = '00000000-0000-7000-8000-0000000000f4';
    const GRACE = '00000000-0000-7000-8000-0000000000a3';

    it('tells the assignee which clock is at risk, with the ticket number and product only, without asking for supervisors', async () => {
      expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'SLA_AT_RISK', ticketId: TICKET, clock: 'FIRST_RESPONSE' } }))).toEqual({ recipients: 1 });
      expect(store.all()).toEqual([
        expect.objectContaining({ recipientId: ADA, kind: 'SLA_AT_RISK', slaClock: 'FIRST_RESPONSE', ticketId: TICKET, ticketNumber: 'IBU-7', productId: PRODUCT, sourceEventId: EVENT }),
      ]);
      expect(supervisors.asked).toEqual([]);
    });

    it('tells the supervisors of the help desk that owns a ticket nobody has that a clock breached', async () => {
      tickets.add({ id: UNASSIGNED, number: 'IBU-9', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
      supervisors.set(TEAM, [SAM, GRACE]);
      expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'SLA_BREACHED', ticketId: UNASSIGNED, clock: 'RESOLUTION' } }))).toEqual({ recipients: 2 });
      expect(supervisors.asked).toEqual([[TEAM, PRODUCT]]);
      expect(store.all().map((n) => [n.recipientId, n.kind, n.slaClock]).sort()).toEqual([[GRACE, 'SLA_BREACHED', 'RESOLUTION'], [SAM, 'SLA_BREACHED', 'RESOLUTION']].sort());
    });

    it('tells who took an escalation that its level target is at risk, with the clock, without asking for supervisors (ADR-0058 §6)', async () => {
      const SPECIALISTS = '00000000-0000-7000-8000-0000000000b9';
      supervisors.set(SPECIALISTS, [GRACE]);
      expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'ESCALATION_SLA_AT_RISK', ticketId: TICKET, clock: 'TAKE', takerId: SAM, teamId: SPECIALISTS, dueAt: new Date('2026-12-04T15:30:00.000Z') } }));
      expect(store.all().map((n) => [n.recipientId, n.kind, n.slaClock, n.ticketNumber])).toEqual([[SAM, 'ESCALATION_SLA_AT_RISK', 'TAKE', 'IBU-7']]);
      expect(supervisors.asked).toEqual([]);
    });

    it('stores the instant the level clock is due on the notice of an escalation SLA trigger (ADR-0140 §4)', async () => {
      const due = new Date('2026-12-04T15:30:00.000Z');
      const SPECIALISTS = '00000000-0000-7000-8000-0000000000b9';
      expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'ESCALATION_SLA_BREACHED', ticketId: TICKET, clock: 'RESOLVE', takerId: SAM, teamId: SPECIALISTS, dueAt: due } }));
      expect(store.all().map((n) => [n.recipientId, n.slaDueAt])).toEqual([[SAM, due]]);
    });

    it('tells the supervisors of the team of an escalation nobody took, with the same lookup as the customer clocks (ADR-0058 §6)', async () => {
      const SPECIALISTS = '00000000-0000-7000-8000-0000000000b9';
      supervisors.set(SPECIALISTS, [SAM, GRACE]);
      expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'ESCALATION_SLA_BREACHED', ticketId: TICKET, clock: 'RESOLVE', takerId: null, teamId: SPECIALISTS, dueAt: new Date('2026-12-04T15:30:00.000Z') } }))).toEqual({ recipients: 2 });
      expect(supervisors.asked).toEqual([[SPECIALISTS, PRODUCT]]); // the team of the leg, never the help desk of the ticket (whose assignee is ADA)
      expect(store.all().map((n) => [n.recipientId, n.slaClock]).sort()).toEqual([[GRACE, 'RESOLVE'], [SAM, 'RESOLVE']].sort());
    });

    it('other kinds carry no clock', async () => {
      expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: TICKET } }));
      expect(store.all()[0]?.slaClock).toBeNull();
      expect(store.all()[0]?.slaDueAt).toBeNull();
      expect(store.all()[0]?.bounceCode).toBeNull();
    });
  });

  describe('bounced replies (ADR-0061 §7)', () => {
    const UNASSIGNED = '00000000-0000-7000-8000-0000000000f4';
    const GRACE = '00000000-0000-7000-8000-0000000000a3';

    it('tells the author and the assignee, with the bounce code and ids only, without asking for supervisors', async () => {
      expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'REPLY_BOUNCED', ticketId: TICKET, authorId: SAM, bounceCode: 'MAILBOX_FULL' } }))).toEqual({ recipients: 2 });
      expect(store.all().map((n) => [n.recipientId, n.kind, n.bounceCode, n.slaClock, n.ticketNumber]).sort()).toEqual([[ADA, 'REPLY_BOUNCED', 'MAILBOX_FULL', null, 'IBU-7'], [SAM, 'REPLY_BOUNCED', 'MAILBOX_FULL', null, 'IBU-7']].sort());
      expect(supervisors.asked).toEqual([]);
    });

    it('tells the help desk supervisors in place of the assignee of a ticket nobody has', async () => {
      tickets.add({ id: UNASSIGNED, number: 'IBU-9', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
      supervisors.set(TEAM, [GRACE]);
      expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'REPLY_BOUNCED', ticketId: UNASSIGNED, authorId: SAM, bounceCode: 'UNKNOWN_RECIPIENT' } }))).toEqual({ recipients: 2 });
      expect(supervisors.asked).toEqual([[TEAM, PRODUCT]]);
      expect(store.all().map((n) => n.recipientId).sort()).toEqual([GRACE, SAM].sort());
    });
  });
  it('tells the assignee at send time of a low rating with the value only (ADR-0086 §7)', async () => {
    expect(expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'SATISFACTION_LOW_RATING', ticketId: TICKET, assigneeId: ADA, rating: 2, scale: 'ONE_TO_FIVE' } }))).toEqual({ recipients: 1 });
    expect(store.all()).toEqual([expect.objectContaining({ recipientId: ADA, kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 2, satisfactionScale: 'ONE_TO_FIVE', bounceCode: null })]);
  });

  describe('AUTOMATION_NOTICE (ADR-0085 §3: a rule of the product tells some agents)', () => {
    const RULE = '00000000-0000-7000-8000-0000000000d9';
    const automation = (productId = PRODUCT) => ({ type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId, ruleId: RULE }) as const;
    const trigger = { kind: 'AUTOMATION_NOTICE', ticketId: TICKET, recipientIds: [ADA, SAM, ADA], automation: { ruleId: RULE, ruleName: 'Urgentes', text: 'Revisar hoy' } } as const;

    it('tells each agent the rule names once, keeping what its admin wrote for the bell', async () => {
      expect(expectOk(await notify.execute({ actor: automation(), sourceEventId: EVENT, trigger }))).toEqual({ recipients: 2 });
      expect(store.all().map((notice) => [notice.recipientId, notice.kind, notice.automation])).toEqual([
        [ADA, 'AUTOMATION_NOTICE', { ruleId: RULE, ruleName: 'Urgentes', text: 'Revisar hoy' }],
        [SAM, 'AUTOMATION_NOTICE', { ruleId: RULE, ruleName: 'Urgentes', text: 'Revisar hoy' }],
      ]);
    });

    it('refuses a rule of another product, and any other kind from a rule', async () => {
      expectErr(await notify.execute({ actor: automation('00000000-0000-7000-8000-0000000000e2'), sourceEventId: EVENT, trigger }), NotificationsNotAllowedError);
      expectErr(await notify.execute({ actor: automation(), sourceEventId: EVENT, trigger: { kind: 'CUSTOMER_MESSAGE', ticketId: TICKET } }), NotificationsNotAllowedError);
      expect(store.all()).toEqual([]);
    });
  });

  // ADR-0140 §3: every NEW notice is announced, in the same unit of work as its store, with ids and the kind only.
  describe('notifications.agent-notified (ADR-0140 §3)', () => {
    let events: InMemoryEventRecorder;
    let announcing: NotifyAgentsAnnouncing;
    type NotifyAgentsAnnouncing = NonNullable<ConstructorParameters<typeof NotifyAgents>[0]['announcing']>;

    beforeEach(() => {
      events = new InMemoryEventRecorder();
      const ids = new FakeIdGenerator();
      announcing = { events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids) };
      notify = new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock, ids, supervisors, announcing });
    });

    it('stores the notice as before and records one event per new notice with the id of the notice, its recipient and its kind', async () => {
      const assigned = { kind: 'TICKET_ASSIGNED', ticketId: TICKET, assigneeId: ADA, by: { type: 'AGENT', id: SAM } } as const;
      expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: assigned }));
      expect(store.all()).toEqual([
        expect.objectContaining({ recipientId: ADA, kind: 'TICKET_ASSIGNED', ticketId: TICKET, ticketNumber: 'IBU-7', productId: PRODUCT, sourceEventId: EVENT, readAt: null, createdAt: clock.now() }),
      ]);
      const [notice] = store.all();
      expect(events.events).toHaveLength(1);
      expect(events.events[0]).toMatchObject({
        type: 'notifications.agent-notified',
        aggregateType: 'AgentNotification',
        aggregateId: notice?.id,
        productId: PRODUCT,
        payload: { noticeId: notice?.id, recipientId: ADA, kind: 'TICKET_ASSIGNED' },
        actor: { type: 'SYSTEM' },
      });
      expect(Object.keys(events.events[0]?.payload ?? {}).sort()).toEqual(['kind', 'noticeId', 'recipientId']);
    });

    it('records one event for each recipient of an event, and none for a redelivery of it', async () => {
      const message = { kind: 'CUSTOMER_MESSAGE', ticketId: TICKET } as const;
      expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: message }));
      expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: message }));
      expect(store.all()).toHaveLength(1);
      expect(events.events.map((event) => event.type)).toEqual(['notifications.agent-notified']);
    });

    it('records nothing when nobody is told', async () => {
      expectOk(await notify.execute({ actor: system, sourceEventId: EVENT, trigger: { kind: 'TICKET_ASSIGNED', ticketId: TICKET, assigneeId: ADA, by: { type: 'AGENT', id: ADA } } }));
      expect(events.events).toEqual([]);
    });
  });
});
