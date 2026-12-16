import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeEscalationTeamDirectory } from '../../../../../test/fakes/fake-escalation-ports.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { NotificationPolicy } from '../../../../notifications/application/notification.policy.js';
import { NotifyAgents } from '../../../../notifications/application/notify-agents.js';
import { EscalationTeamMembers } from '../../../../notifications/infrastructure/escalation-team-members.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ActorSummary } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { TicketDependency } from '../../../domain/ticket-dependency.js';
import { InternalRequestNotificationsHandler } from '../internal-request-notifications.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TI = '00000000-0000-7000-8000-0000000000bb';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TI_TEAM = '00000000-0000-7000-8000-0000000000c2';
const ORIGIN = '00000000-0000-7000-8000-0000000000d1';
const DEPENDENT = '00000000-0000-7000-8000-0000000000d2';
const LONE = '00000000-0000-7000-8000-0000000000d3';
const ADA = '00000000-0000-7000-8000-00000000a001';
const GRACE = '00000000-0000-7000-8000-00000000a002';
const LINUS = '00000000-0000-7000-8000-00000000a003';
const EVENT = '00000000-0000-7000-8000-0000000000f1';
const CODE = '00000000-0000-7000-8000-0000000000c3';
const MARY = '00000000-0000-7000-8000-00000000a004';
const SECRET = 'The VPN password is hunter2';

const system: ActorSummary = { type: 'SYSTEM', id: 'ticket-dependency-lifecycle' };
const envelope = (type: string, payload: Record<string, unknown>, actor: ActorSummary = system, id = EVENT): EventEnvelope => ({
  id,
  type,
  schemaVersion: 1,
  occurredAt: new Date('2026-11-13T10:00:00.000Z'),
  aggregateType: type === 'ticketing.reply-delivered' ? 'Message' : 'TicketDependency',
  aggregateId: id,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: type === 'ticketing.reply-delivered' ? TI : PRODUCT,
  actor,
  correlationId: 'corr',
  causationId: 'cause',
  payload,
});
const resolved = { originTicketId: ORIGIN, originProductId: PRODUCT, dependentTicketId: DEPENDENT, dependentProductId: TI };
const delivered = (ticketId = DEPENDENT, authorId = LINUS) => ({ ticketId, productId: TI, messageId: '00000000-0000-7000-8000-0000000000e9', authorId });

describe('InternalRequestNotificationsHandler (ADR-0110 §3, §5: the interlocutor hears that an internal request was resolved or replied)', () => {
  let store: InMemoryAgentNotifications;
  let tickets: FakeNotifiedTickets;
  let dependencies: InMemoryTicketDependencyRepository;
  let teams: FakeEscalationTeamDirectory;
  let handler: InternalRequestNotificationsHandler;
  const told = () => store.all().map((n) => [n.recipientId, n.kind, n.ticketId, n.ticketNumber, n.productId]);

  beforeEach(async () => {
    store = new InMemoryAgentNotifications();
    tickets = new FakeNotifiedTickets();
    tickets.add({ id: ORIGIN, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: GRACE });
    tickets.add({ id: DEPENDENT, number: 'TI-3', productId: TI, ownerTeamId: TI_TEAM, assigneeId: LINUS });
    teams = new FakeEscalationTeamDirectory();
    dependencies = new InMemoryTicketDependencyRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    expectOk(await dependencies.save(expectOk(TicketDependency.open({ originTicketId: ORIGIN, originProductId: PRODUCT, dependentTicketId: DEPENDENT, dependentProductId: TI, openedBy: ADA }, ctx))));
    handler = new InternalRequestNotificationsHandler(new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator(), teamMembers: new EscalationTeamMembers(teams) }), dependencies);
  });

  it('has a stable inbox name and listens to resolved dependencies, delivered replies and the end of an origin ticket', () => {
    expect(handler.consumer).toBe('ticketing-internal-request-notifications');
    expect(handler.eventTypes).toEqual(['ticketing.ticket-dependency-resolved', 'ticketing.reply-delivered', 'ticketing.origin-ticket-ended']);
  });

  describe('a resolved internal request (§3)', () => {
    it('tells the current assignee of the origin ticket, pointing at the origin ticket, with its number and product only', async () => {
      await handler.handle(envelope('ticketing.ticket-dependency-resolved', resolved));
      expect(told()).toEqual([[GRACE, 'INTERNAL_REQUEST_RESOLVED', ORIGIN, 'IBU-7', PRODUCT]]);
    });

    it('tells who opened the request when the origin ticket has nobody', async () => {
      tickets.add({ id: ORIGIN, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null });
      await handler.handle(envelope('ticketing.ticket-dependency-resolved', resolved));
      expect(told()).toEqual([[ADA, 'INTERNAL_REQUEST_RESOLVED', ORIGIN, 'IBU-7', PRODUCT]]);
    });

    it('tells once under redelivery', async () => {
      await handler.handle(envelope('ticketing.ticket-dependency-resolved', resolved));
      await handler.handle(envelope('ticketing.ticket-dependency-resolved', resolved));
      expect(store.all()).toHaveLength(1);
    });

    it('tells nobody of a dependency that is not stored', async () => {
      await handler.handle(envelope('ticketing.ticket-dependency-resolved', { ...resolved, dependentTicketId: LONE }));
      expect(store.all()).toEqual([]);
    });
  });

  describe('a reply delivered on the dependent ticket (§5, golden rule 4)', () => {
    it('tells the interlocutor, computed now, pointing at the origin ticket, and carries no text', async () => {
      await handler.handle(envelope('ticketing.reply-delivered', delivered(), { type: 'SYSTEM', id: 'reply-delivery' }));
      expect(told()).toEqual([[GRACE, 'INTERNAL_REQUEST_REPLIED', ORIGIN, 'IBU-7', PRODUCT]]);
      expect(JSON.stringify(store.all())).not.toContain(SECRET);
      tickets.add({ id: ORIGIN, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: null }); // reassigned away: the opener hears of the next one
      await handler.handle(envelope('ticketing.reply-delivered', delivered(), { type: 'SYSTEM', id: 'reply-delivery' }, '00000000-0000-7000-8000-0000000000f2'));
      expect(told()[1]).toEqual([ADA, 'INTERNAL_REQUEST_REPLIED', ORIGIN, 'IBU-7', PRODUCT]);
    });

    it('never tells the author of their own reply', async () => {
      await handler.handle(envelope('ticketing.reply-delivered', delivered(DEPENDENT, GRACE), { type: 'SYSTEM', id: 'reply-delivery' }));
      expect(store.all()).toEqual([]);
    });

    it('tells nobody of a reply on a ticket no internal request opened', async () => {
      await handler.handle(envelope('ticketing.reply-delivered', delivered(LONE), { type: 'SYSTEM', id: 'reply-delivery' }));
      expect(store.all()).toEqual([]);
    });

    it('tells once under redelivery', async () => {
      await handler.handle(envelope('ticketing.reply-delivered', delivered(), { type: 'SYSTEM', id: 'reply-delivery' }));
      await handler.handle(envelope('ticketing.reply-delivered', delivered(), { type: 'SYSTEM', id: 'reply-delivery' }));
      expect(store.all()).toHaveLength(1);
    });
  });

  describe('the origin ticket ended (ADR-0154 §2)', () => {
    const ended = { originTicketId: ORIGIN, originProductId: PRODUCT, dependentTicketId: DEPENDENT, dependentProductId: TI, state: 'SOLVED', first: true, endedBy: { type: 'AGENT', id: GRACE } };
    const handle = (payload: Record<string, unknown>, id = EVENT) => handler.handle(envelope('ticketing.origin-ticket-ended', payload, system, id));

    it('tells the assignee of the dependent ticket, pointing at the dependent ticket, with the number, product and state of the origin ticket only', async () => {
      await handle({ ...ended, state: 'CLOSED' });
      expect(told()).toEqual([[LINUS, 'INTERNAL_REQUEST_ORIGIN_ENDED', DEPENDENT, 'TI-3', TI]]);
      expect(store.all()[0]?.originEnded).toEqual({ ticketNumber: 'IBU-7', productId: PRODUCT, state: 'CLOSED' });
      expect(JSON.stringify(store.all())).not.toContain(SECRET);
    });

    it('tells every active member of the owner team of an unassigned dependent ticket, each once, and not another team', async () => {
      tickets.add({ id: DEPENDENT, number: 'TI-3', productId: TI, ownerTeamId: TI_TEAM, assigneeId: null });
      teams.put({ id: TI_TEAM, productId: TI, level: 1, memberIds: [LINUS, MARY, LINUS] });
      teams.put({ id: CODE, productId: TI, level: 1, memberIds: [ADA] });
      await handle(ended);
      expect(told()).toEqual([
        [LINUS, 'INTERNAL_REQUEST_ORIGIN_ENDED', DEPENDENT, 'TI-3', TI],
        [MARY, 'INTERNAL_REQUEST_ORIGIN_ENDED', DEPENDENT, 'TI-3', TI],
      ]);
    });

    it('never tells who ended the origin ticket, whoever the envelope actor is', async () => {
      tickets.add({ id: DEPENDENT, number: 'TI-3', productId: TI, ownerTeamId: TI_TEAM, assigneeId: null });
      teams.put({ id: TI_TEAM, productId: TI, level: 1, memberIds: [LINUS, MARY] });
      await handle({ ...ended, endedBy: { type: 'AGENT', id: MARY } });
      expect(told().map(([recipient]) => recipient)).toEqual([LINUS]);
      tickets.add({ id: DEPENDENT, number: 'TI-3', productId: TI, ownerTeamId: TI_TEAM, assigneeId: LINUS });
      await handle({ ...ended, endedBy: { type: 'AGENT', id: LINUS } }, '00000000-0000-7000-8000-0000000000f2');
      expect(told()).toHaveLength(1);
    });

    it('tells nobody when the dependent ticket has nobody and its team is gone or empty', async () => {
      tickets.add({ id: DEPENDENT, number: 'TI-3', productId: TI, ownerTeamId: TI_TEAM, assigneeId: null });
      await handle(ended);
      expect(store.all()).toEqual([]);
    });

    it('tells only the first time the origin ticket ends: a later end, SOLVED then CLOSED, tells nobody', async () => {
      await handle({ ...ended, first: false, state: 'CLOSED' });
      expect(store.all()).toEqual([]);
    });

    it('tells once under redelivery', async () => {
      await handle(ended);
      await handle(ended);
      expect(store.all()).toHaveLength(1);
    });

    it('fails for good, without echoing it, on a payload that breaks its contract', async () => {
      await expect(handle({ originTicketId: SECRET })).rejects.toThrow(PermanentHandlerError);
    });
  });

  it('fails for good, without echoing it, on a payload that breaks its contract', async () => {
    await expect(handler.handle(envelope('ticketing.ticket-dependency-resolved', { originTicketId: SECRET }))).rejects.toThrow(PermanentHandlerError);
    await expect(handler.handle(envelope('ticketing.reply-delivered', { ticketId: SECRET }))).rejects.not.toThrow(/hunter2/);
  });
});
