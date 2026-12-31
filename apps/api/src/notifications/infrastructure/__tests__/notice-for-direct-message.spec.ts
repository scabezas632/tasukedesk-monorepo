import { beforeEach, describe, expect, it } from 'vitest';
import { FakeNotifiedTickets } from '../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActors } from '../../../shared/application/agent-actors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { AgentNotification, NotificationKind } from '../../domain/agent-notification.js';
import { NotificationsNoticeForDirectMessage } from '../notice-for-direct-message.js';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const id = (n: number): string => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const [ADA, GRACE, NOTICE, TICKET, PRODUCT, TEAM] = [id(0xa1), id(0xa2), id(0xb1), id(0xc1), id(0xd1), id(0xe1)];
type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;
const actorOf = (agentId: string, role: 'AGENT' | 'VIEWER'): AgentActor => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds: [TEAM] });

/** ADR-0140 §3, §4: the notice as the Slack context may read it, and what the agent still sees. */
describe('NotificationsNoticeForDirectMessage', () => {
  let notifications: InMemoryAgentNotifications;
  let tickets: FakeNotifiedTickets;
  let actors: Map<string, AgentActor>;
  let adapter: NotificationsNoticeForDirectMessage;

  beforeEach(async () => {
    notifications = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-1', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
    actors = new Map([[ADA, actorOf(ADA, 'AGENT')]]);
    const agents: AgentActors = { actorOf: (_tenant, agentId) => Promise.resolve(actors.has(agentId) ? Some(actors.get(agentId) as AgentActor) : None) };
    adapter = new NotificationsNoticeForDirectMessage(notifications, agents, tickets);
    await notifications.add(
      AgentNotification.create(
        { id: NOTICE, recipientId: ADA, kind: NotificationKind.AUTOMATION_NOTICE, ticketId: TICKET, ticketNumber: 'IBU-1', productId: PRODUCT, slaClock: null, bounceCode: 'REJECTED', sourceEventId: id(0xf1), automation: { ruleId: id(0x99), ruleName: 'VIP', text: 'Call them' }, satisfactionRating: 1 },
        NOW,
      ),
    );
  });

  it('reads the notice of its recipient reduced to the facts a message may carry', async () => {
    expect(await adapter.noticeOf(ADA, NOTICE)).toEqual({
      id: NOTICE, kind: 'AUTOMATION_NOTICE', ticketId: TICKET, ticketNumber: 'IBU-1', productId: PRODUCT, slaClock: null, slaDueAt: null, automation: { ruleName: 'VIP', text: 'Call them' }, subscription: null, maintenance: null, incident: null, personalData: null,
    });
  });

  // Golden rule 7: the title of a bulletin is a text written by people, so Slack is not given it.
  it('says which maintenance is due and its moment, never its title', async () => {
    const maintenance = { bulletinId: id(0x401), title: 'Mantención de documentos', moment: 'END' } as const;
    await notifications.add(AgentNotification.create({ id: id(0x402), recipientId: ADA, kind: NotificationKind.MAINTENANCE_DUE, ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, maintenance, sourceEventId: id(0x403) }, NOW));
    const read = await adapter.noticeOf(ADA, id(0x402));
    expect(read).toMatchObject({ kind: 'MAINTENANCE_DUE', ticketId: null, maintenance: { bulletinId: id(0x401), moment: 'END' } });
    expect(JSON.stringify(read)).not.toContain('documentos');
  });

  it('says which draft an alert left, never what fails', async () => {
    const incident = { bulletinId: id(0x401), components: { names: ['Ingreso'], more: 0 }, groups: { names: ['iBuilder'], more: 0 }, since: NOW };
    await notifications.add(AgentNotification.create({ id: id(0x404), recipientId: ADA, kind: NotificationKind.INCIDENT_DRAFTED, ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, incident, sourceEventId: id(0x405) }, NOW));
    const read = await adapter.noticeOf(ADA, id(0x404));
    expect(read).toMatchObject({ kind: 'INCIDENT_DRAFTED', ticketId: null, maintenance: null, incident: { bulletinId: id(0x401) } });
    expect(JSON.stringify(read)).not.toMatch(/Ingreso|iBuilder/);
  });

  // Golden rule 7: Slack is told which request to open, never its number, its deadline nor how its erasure goes.
  it.each([
    [NotificationKind.PERSONAL_DATA_REQUEST_DUE, { personalDataRequest: { requestId: id(0x501), number: 'PRI-12', dueOn: '2027-04-09' } }],
    [NotificationKind.PERSONAL_DATA_ERASURE, { personalDataErasure: { requestId: id(0x501), number: 'PRI-12', outcome: 'STOPPED' } }],
  ] as const)('says which request a %s notice is about, and nothing else of it', async (kind, facts) => {
    await notifications.add(AgentNotification.create({ id: id(0x502), recipientId: ADA, kind, ticketId: null, ticketNumber: null, productId: null, slaClock: null, bounceCode: null, ...facts, sourceEventId: id(0x503) }, NOW));
    const read = await adapter.noticeOf(ADA, id(0x502));
    expect(read).toMatchObject({ kind, ticketId: null, maintenance: null, incident: null, personalData: { requestId: id(0x501) } });
    expect(JSON.stringify(read)).not.toMatch(/PRI-12|2027-04-09|STOPPED/);
  });

  it('says when the customer clock of an SLA notice is due, from the ticket now', async () => {
    const due = new Date('2026-12-04T15:30:00.000Z');
    tickets.add({ id: TICKET, number: 'IBU-1', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null, slaDueAt: { FIRST_RESPONSE: null, RESOLUTION: due } });
    const sla = (n: number, kind: NotificationKind, slaClock: 'RESOLUTION' | 'TAKE') =>
      AgentNotification.create({ id: id(n), recipientId: ADA, kind, ticketId: TICKET, ticketNumber: 'IBU-1', productId: PRODUCT, slaClock, bounceCode: null, sourceEventId: id(n + 1) }, NOW);
    await notifications.add(sla(0x201, NotificationKind.SLA_AT_RISK, 'RESOLUTION'));
    await notifications.add(sla(0x203, NotificationKind.ESCALATION_SLA_AT_RISK, 'TAKE'));
    expect(await adapter.noticeOf(ADA, id(0x201))).toMatchObject({ slaClock: 'RESOLUTION', slaDueAt: due });
    expect(await adapter.noticeOf(ADA, id(0x203))).toMatchObject({ slaClock: 'TAKE', slaDueAt: null }); // an old notice without its due instant, and the ticket's due time is not its clock
  });

  it('says when an escalation clock is due from the instant its notice stored, never from the ticket (ADR-0140 §4)', async () => {
    const [stored, ticketDue] = [new Date('2026-12-04T13:00:00.000Z'), new Date('2026-12-05T09:00:00.000Z')];
    tickets.add({ id: TICKET, number: 'IBU-1', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null, slaDueAt: { FIRST_RESPONSE: ticketDue, RESOLUTION: ticketDue } });
    const level = (n: number, kind: NotificationKind, slaClock: 'TAKE' | 'RESOLVE') =>
      AgentNotification.create({ id: id(n), recipientId: ADA, kind, ticketId: TICKET, ticketNumber: 'IBU-1', productId: PRODUCT, slaClock, slaDueAt: stored, bounceCode: null, sourceEventId: id(n + 1) }, NOW);
    await notifications.add(level(0x211, NotificationKind.ESCALATION_SLA_AT_RISK, 'TAKE'));
    await notifications.add(level(0x213, NotificationKind.ESCALATION_SLA_BREACHED, 'RESOLVE'));
    expect(await adapter.noticeOf(ADA, id(0x211))).toMatchObject({ slaClock: 'TAKE', slaDueAt: stored });
    expect(await adapter.noticeOf(ADA, id(0x213))).toMatchObject({ slaClock: 'RESOLVE', slaDueAt: stored });
  });

  it('says whether the ticket still has the followed contact or company', async () => {
    const [CONTACT, COMPANY, OTHER] = [id(0x301), id(0x302), id(0x303)];
    tickets.add({ id: TICKET, number: 'IBU-1', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null, contactId: CONTACT, companyId: OTHER });
    const followed = (n: number, target: 'CONTACT' | 'COMPANY', targetId: string) =>
      AgentNotification.create(
        { id: id(n), recipientId: ADA, kind: NotificationKind.SUBSCRIPTION_TICKET, ticketId: TICKET, ticketNumber: 'IBU-1', productId: PRODUCT, slaClock: null, bounceCode: null, sourceEventId: id(n + 1), subscription: { target, targetId, reason: 'LINKED' } },
        NOW,
      );
    await notifications.add(followed(0x311, 'CONTACT', CONTACT));
    await notifications.add(followed(0x313, 'COMPANY', COMPANY));
    await notifications.add(followed(0x315, 'COMPANY', OTHER));
    expect((await adapter.noticeOf(ADA, id(0x311)))?.subscription).toEqual({ target: 'CONTACT', targetId: CONTACT, reason: 'LINKED', current: true });
    expect((await adapter.noticeOf(ADA, id(0x313)))?.subscription).toMatchObject({ target: 'COMPANY', current: false });
    expect((await adapter.noticeOf(ADA, id(0x315)))?.subscription).toMatchObject({ target: 'COMPANY', current: true });
  });

  it('says the ticket no longer has the followed company once the ticket is gone', async () => {
    await notifications.add(
      AgentNotification.create(
        { id: id(0x321), recipientId: ADA, kind: NotificationKind.SUBSCRIPTION_TICKET, ticketId: TICKET, ticketNumber: 'IBU-1', productId: PRODUCT, slaClock: null, bounceCode: null, sourceEventId: id(0x322), subscription: { target: 'COMPANY', targetId: id(0x302), reason: 'OPENED' } },
        NOW,
      ),
    );
    expect((await adapter.noticeOf(ADA, id(0x321)))?.subscription).toMatchObject({ target: 'COMPANY', current: false });
  });

  it('knows nothing of the notice of another agent', async () => {
    expect(await adapter.noticeOf(GRACE, NOTICE)).toBeUndefined();
  });

  it('says whether the agent sees the ticket now: yes for a member of the owner team, no for an unknown agent or a ticket outside their reach', async () => {
    expect(await adapter.agentSeesTicket(TEST_TENANT_ID, ADA, TICKET)).toBe(true);
    expect(await adapter.agentSeesTicket(TEST_TENANT_ID, GRACE, TICKET)).toBe(false);
    actors.set(ADA, { ...actorOf(ADA, 'AGENT'), teamIds: [] });
    expect(await adapter.agentSeesTicket(TEST_TENANT_ID, ADA, TICKET)).toBe(false);
  });
});
