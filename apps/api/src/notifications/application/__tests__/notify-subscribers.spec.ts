import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryCustomerSubscriptionRepository } from '../../../../test/fakes/in-memory-customer-subscription.repository.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryEventRecorder } from '../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActors } from '../../../shared/application/agent-actors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { NotificationsNotAllowedError } from '../../domain/notification.errors.js';
import { NotifySubscribers } from '../notify-subscribers.js';

const ADA = '00000000-0000-7000-8000-0000000000a1'; // follows the company
const SAM = '00000000-0000-7000-8000-0000000000a2'; // follows the contact
const CAL = '00000000-0000-7000-8000-0000000000a3'; // follows both
const DEE = '00000000-0000-7000-8000-0000000000a4'; // follows the company, but another team's agent: does not see the ticket
const OLD = '00000000-0000-7000-8000-0000000000a5'; // follows the company, deactivated
const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM = '00000000-0000-7000-8000-0000000000b2';
const TICKET = '00000000-0000-7000-8000-0000000000f1';
const CONTACT = '00000000-0000-7000-8000-00000000c001';
const COMPANY = '00000000-0000-7000-8000-00000000c101';
const OTHER_COMPANY = '00000000-0000-7000-8000-00000000c102';
const EVENT = '00000000-0000-7000-8000-0000000000c1';
const system = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } as const;
const by = (id: string) => ({ type: 'AGENT', id }) as const;

const agent = (agentId: string, teamIds: readonly string[] = [HELP_DESK]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds });

class FakeAgentActors implements AgentActors {
  readonly actors = new Map<string, ActorRef>();
  actorOf(_tenantId: string, agentId: string): Promise<Option<Extract<ActorRef, { type: 'AGENT' }>>> {
    const actor = this.actors.get(agentId);
    return Promise.resolve(actor?.type === 'AGENT' ? Some(actor) : None);
  }
}

describe('NotifySubscribers (ADR-0140 §2)', () => {
  let store: InMemoryAgentNotifications;
  let events: InMemoryEventRecorder;
  let tickets: FakeNotifiedTickets;
  let subscriptions: InMemoryCustomerSubscriptionRepository;
  let actors: FakeAgentActors;
  let clock: FakeClock;
  let notify: NotifySubscribers;

  const follow = async (agentId: string, target: 'CONTACT' | 'COMPANY', targetId: string): Promise<void> => {
    await subscriptions.add({ id: `00000000-0000-7000-8000-0000000009${String(agentId.slice(-2))}`, agentId, target, targetId, createdAt: clock.now() });
  };
  const opened = { kind: 'TICKET_OPENED', ticketId: TICKET } as const;
  const linked = (companyId: string) => ({ kind: 'TICKET_COMPANY_LINKED', ticketId: TICKET, companyId }) as const;
  const run = (trigger: Parameters<NotifySubscribers['execute']>[0]['trigger'], causedBy: Parameters<NotifySubscribers['execute']>[0]['causedBy'] = { type: 'CONTACT', id: CONTACT }) =>
    notify.execute({ actor: system, sourceEventId: EVENT, trigger, causedBy });

  beforeEach(async () => {
    clock = new FakeClock(new Date('2026-12-03T10:00:00.000Z'));
    store = new InMemoryAgentNotifications();
    events = new InMemoryEventRecorder();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null, contactId: CONTACT, companyId: COMPANY });
    subscriptions = new InMemoryCustomerSubscriptionRepository();
    actors = new FakeAgentActors();
    for (const id of [ADA, SAM, CAL, OLD]) actors.actors.set(id, agent(id));
    actors.actors.set(DEE, agent(DEE, [OTHER_TEAM]));
    actors.actors.delete(OLD); // deactivated
    const ids = new FakeIdGenerator();
    notify = new NotifySubscribers({
      notifications: store,
      tickets,
      subscriptions,
      agents: actors,
      clock,
      ids,
      announcing: { events, unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids) },
    });
    await follow(ADA, 'COMPANY', COMPANY);
    await follow(SAM, 'CONTACT', CONTACT);
    await follow(CAL, 'CONTACT', CONTACT);
    await follow(CAL, 'COMPANY', COMPANY);
    await follow(DEE, 'COMPANY', COMPANY);
    await follow(OLD, 'COMPANY', COMPANY);
  });

  describe('a ticket that opens', () => {
    it('tells the followers of its contact and of its company, one OPENED notice each, with the ticket number, product and what they follow', async () => {
      expect(expectOk(await run(opened))).toEqual({ recipients: 3 });
      const notices = store.all();
      expect(notices.map((n) => [n.recipientId, n.subscription]).sort()).toEqual(
        [
          [ADA, { target: 'COMPANY', targetId: COMPANY, reason: 'OPENED' }],
          [CAL, { target: 'CONTACT', targetId: CONTACT, reason: 'OPENED' }],
          [SAM, { target: 'CONTACT', targetId: CONTACT, reason: 'OPENED' }],
        ].sort(),
      );
      for (const notice of notices) {
        expect(notice).toMatchObject({ kind: 'SUBSCRIPTION_TICKET', ticketId: TICKET, ticketNumber: 'IBU-7', productId: PRODUCT, slaClock: null, bounceCode: null, sourceEventId: EVENT, readAt: null, createdAt: clock.now() });
      }
    });

    it('gives who follows the contact AND the company one notice, as a contact subscription', async () => {
      expectOk(await run(opened));
      expect(store.all().filter((n) => n.recipientId === CAL)).toEqual([expect.objectContaining({ subscription: { target: 'CONTACT', targetId: CONTACT, reason: 'OPENED' } })]);
    });

    it('tells the followers of the contact alone when the ticket has no company', async () => {
      tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null, contactId: CONTACT, companyId: null });
      expectOk(await run(opened));
      expect(store.all().map((n) => n.recipientId).sort()).toEqual([CAL, SAM].sort());
    });

    it('tells the followers of the company the ticket has NOW, not of one it had before', async () => {
      tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null, contactId: CONTACT, companyId: OTHER_COMPANY });
      await follow(ADA, 'COMPANY', OTHER_COMPANY);
      expectOk(await run(opened));
      expect(store.all().find((n) => n.recipientId === ADA)?.subscription).toEqual({ target: 'COMPANY', targetId: OTHER_COMPANY, reason: 'OPENED' });
    });
  });

  describe('a ticket that is linked to a company', () => {
    it('tells the followers of that company with the LINKED reason, and not those who follow the ticket\'s contact only', async () => {
      expect(expectOk(await run(linked(COMPANY), by('00000000-0000-7000-8000-0000000000a9')))).toEqual({ recipients: 2 });
      expect(store.all().map((n) => [n.recipientId, n.subscription]).sort()).toEqual(
        [
          [ADA, { target: 'COMPANY', targetId: COMPANY, reason: 'LINKED' }],
          [CAL, { target: 'COMPANY', targetId: COMPANY, reason: 'LINKED' }],
        ].sort(),
      );
    });

    it('tells the followers of the company it moved to, not those of the one it left', async () => {
      await follow(SAM, 'COMPANY', OTHER_COMPANY);
      expectOk(await run(linked(OTHER_COMPANY), by('00000000-0000-7000-8000-0000000000a9')));
      expect(store.all().map((n) => n.recipientId)).toEqual([SAM]);
    });
  });

  describe('who is never told', () => {
    it('the agent who caused it: a person who links a ticket to a company they follow does not tell themself', async () => {
      expectOk(await run(linked(COMPANY), by(ADA)));
      expect(store.all().map((n) => n.recipientId)).toEqual([CAL]);
    });

    it('an agent who opens the ticket for the contact is not told of it, and a customer\'s or the system\'s opening excludes nobody', async () => {
      expectOk(await run(opened, by(CAL)));
      expect(store.all().map((n) => n.recipientId).sort()).toEqual([ADA, SAM].sort());
    });

    it('an agent who does not see the ticket when the notice is created, and a deactivated one', async () => {
      expectOk(await run(opened));
      const told = store.all().map((n) => n.recipientId);
      expect(told).not.toContain(DEE);
      expect(told).not.toContain(OLD);
    });

    it('anybody when the ticket is in triage (it has no product), is unknown, or has no followers', async () => {
      tickets.add({ id: TICKET, number: 'IBU-7', productId: null, ownerTeamId: null, assigneeId: null, contactId: CONTACT, companyId: COMPANY });
      expect(expectOk(await run(opened))).toEqual({ recipients: 0 });
      expect(expectOk(await run({ kind: 'TICKET_OPENED', ticketId: '00000000-0000-7000-8000-0000000000ff' }))).toEqual({ recipients: 0 });
      tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null, contactId: CONTACT, companyId: OTHER_COMPANY });
      expect(expectOk(await run(opened))).toEqual({ recipients: 2 }); // SAM and CAL, by the contact; nobody follows OTHER_COMPANY
      expect(store.all()).toHaveLength(2);
    });
  });

  describe('notices and events', () => {
    it('announces every new notice with notifications.agent-notified, and a redelivered event stores and announces nothing more', async () => {
      expectOk(await run(opened));
      expectOk(await run(opened));
      expect(store.all()).toHaveLength(3);
      expect(events.events.map((e) => e.type)).toEqual(['notifications.agent-notified', 'notifications.agent-notified', 'notifications.agent-notified']);
      expect(events.events.map((e) => e.payload).sort((a, b) => String(a['recipientId']).localeCompare(String(b['recipientId'])))).toEqual(
        store
          .all()
          .map((n) => ({ noticeId: n.id, recipientId: n.recipientId, kind: 'SUBSCRIPTION_TICKET' }))
          .sort((a, b) => a.recipientId.localeCompare(b.recipientId)),
      );
    });

    it('is the system\'s to send: any other actor is refused and nothing is stored', async () => {
      expectErr(await notify.execute({ actor: agent(ADA), sourceEventId: EVENT, trigger: opened, causedBy: by(ADA) }), NotificationsNotAllowedError);
      expect(store.all()).toEqual([]);
      expect(events.events).toEqual([]);
    });
  });
});
