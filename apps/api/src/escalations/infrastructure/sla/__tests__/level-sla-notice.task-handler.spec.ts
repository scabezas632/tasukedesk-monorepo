import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { NotifyAgents, NotifyAgentsCommand } from '../../../../notifications/application/notify-agents.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { Ok } from '../../../../shared/kernel/result.js';
import type { CheckLevelSlaNotice, LevelSlaNoticeDecision } from '../../../application/check-level-sla-notice.js';
import { LEVEL_SLA_NOTICE_TASK, levelSlaNoticeKeyOf } from '../../../application/level-sla-notices.js';
import { perTicketKeyOf } from '../../messaging/escalation-notifications.handler.js';
import { LevelSlaNoticeTaskHandler } from '../level-sla-notice.task-handler.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { NotificationPolicy } from '../../../../notifications/application/notification.policy.js';
import { NotifyAgents as RealNotifyAgents } from '../../../../notifications/application/notify-agents.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';

const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const TICKET_2 = '00000000-0000-7000-8000-0000000000b2';
const LEAD = '00000000-0000-7000-8000-00000000a003';
const TEAM = '00000000-0000-7000-8000-0000000000c2';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const run = (payload: Record<string, unknown>) => ({ id: 't-1', type: LEVEL_SLA_NOTICE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });
const payload = { escalationId: ESCALATION, leg: 1, clock: 'TAKE', kind: 'AT_RISK' };

const DUE = new Date('2026-10-20T12:30:00.000Z');
const NOTIFY = { kind: 'NOTIFY', productId: PRODUCT, level: 2, dueAt: DUE } as const;
const contextsOf = () => new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-20T12:00:00.000Z')), new FakeIdGenerator());

/** Records what the outbox would get; `failures` refusals first, as a store that is down. */
function recorderOf(failures = 0) {
  const recorded: DomainEvent[] = [];
  let left = failures;
  return { recorded, record: (events: readonly DomainEvent[]) => (left-- > 0 ? Promise.reject(new Error('outbox unavailable')) : (recorded.push(...events), Promise.resolve())) };
}

function handlerOf(decision: LevelSlaNoticeDecision) {
  const checked: unknown[] = [];
  const notified: NotifyAgentsCommand[] = [];
  const check = { execute: (notice: unknown) => (checked.push(notice), Promise.resolve(decision)) } as unknown as CheckLevelSlaNotice;
  const notify = { execute: (command: NotifyAgentsCommand) => (notified.push(command), Promise.resolve(Ok({ recipients: 1 }))) } as unknown as NotifyAgents;
  const events = recorderOf();
  return { handler: new LevelSlaNoticeTaskHandler(check, notify, events, contextsOf()), checked, notified, recorded: events.recorded };
}

describe('LevelSlaNoticeTaskHandler (ADR-0058 §5, §6)', () => {
  it('records the notice of each ticket of the escalation as the system, keyed by escalation, leg, clock, kind and ticket, and completes', async () => {
    const { handler, checked, notified } = handlerOf({ ...NOTIFY, ticketIds: [TICKET, TICKET_2], takerId: null, teamId: TEAM, round: 0 });
    expect(handler.type).toBe(LEVEL_SLA_NOTICE_TASK);
    expect(await handler.handle(run({ ...payload, escalationId: ESCALATION.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(checked).toEqual([payload]);
    const source = `${LEVEL_SLA_NOTICE_TASK}:${ESCALATION}:1:TAKE:AT_RISK`;
    expect(notified).toEqual([
      { actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'escalation-sla-notices' }, sourceEventId: perTicketKeyOf(source, TICKET), trigger: { kind: 'ESCALATION_SLA_AT_RISK', ticketId: TICKET, clock: 'TAKE', takerId: null, teamId: TEAM, dueAt: DUE } },
      { actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'escalation-sla-notices' }, sourceEventId: perTicketKeyOf(source, TICKET_2), trigger: { kind: 'ESCALATION_SLA_AT_RISK', ticketId: TICKET_2, clock: 'TAKE', takerId: null, teamId: TEAM, dueAt: DUE } },
    ]);
  });

  it('keys a notice of a later due stretch apart, so it is told again, once', async () => {
    const { handler, notified } = handlerOf({ ...NOTIFY, ticketIds: [TICKET], takerId: LEAD, teamId: TEAM, round: 2 });
    await handler.handle(run(payload));
    expect(notified.map((command) => command.sourceEventId)).toEqual([perTicketKeyOf(`${LEVEL_SLA_NOTICE_TASK}:${ESCALATION}:1:TAKE:AT_RISK:2`, TICKET)]);
  });

  it('names the breach notice as its own kind', async () => {
    const { handler, notified } = handlerOf({ ...NOTIFY, ticketIds: [TICKET], takerId: LEAD, teamId: TEAM, round: 0 });
    await handler.handle(run({ ...payload, clock: 'RESOLVE', kind: 'BREACHED' }));
    expect(notified.map((command) => command.trigger)).toEqual([{ kind: 'ESCALATION_SLA_BREACHED', ticketId: TICKET, clock: 'RESOLVE', takerId: LEAD, teamId: TEAM, dueAt: DUE }]);
  });

  // ADR-0074 §5: whose Home the notice changes is read from the outbox, so the notice is also recorded as a fact, by ids and closed words only.
  it('records the notice as an escalations fact once it told every ticket, as the system', async () => {
    const { handler, recorded } = handlerOf({ ...NOTIFY, ticketIds: [TICKET, TICKET_2], takerId: LEAD, teamId: TEAM, round: 1 });
    await handler.handle(run(payload));
    await handler.handle(run({ ...payload, clock: 'RESOLVE', kind: 'BREACHED' }));
    expect(recorded.map(({ type, aggregateType, aggregateId, productId, tenantId, actor, payload: facts }) => ({ type, aggregateType, aggregateId, productId, tenantId, actor, facts }))).toEqual([
      {
        type: 'escalations.level-sla-at-risk', aggregateType: 'Escalation', aggregateId: ESCALATION, productId: PRODUCT, tenantId: TEST_TENANT_ID, actor: { type: 'SYSTEM', id: 'escalation-sla-notices' },
        facts: { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, TICKET_2], teamId: TEAM, level: 2, clock: 'TAKE' },
      },
      {
        type: 'escalations.level-sla-breached', aggregateType: 'Escalation', aggregateId: ESCALATION, productId: PRODUCT, tenantId: TEST_TENANT_ID, actor: { type: 'SYSTEM', id: 'escalation-sla-notices' },
        facts: { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET, TICKET_2], teamId: TEAM, level: 2, clock: 'RESOLVE' },
      },
    ]);
  });

  it('records no fact for a notice it did not tell, and records the fact before telling anyone, so an outbox that is down loses neither (T15)', async () => {
    const quiet = handlerOf({ kind: 'STALE' });
    await quiet.handler.handle(run(payload));
    expect(quiet.recorded).toEqual([]);

    const notified: NotifyAgentsCommand[] = [];
    const notify = { execute: (command: NotifyAgentsCommand) => (notified.push(command), Promise.resolve(Ok({ recipients: 1 }))) } as unknown as NotifyAgents;
    const check = { execute: () => Promise.resolve({ ...NOTIFY, ticketIds: [TICKET], takerId: null, teamId: TEAM, round: 0 }) } as unknown as CheckLevelSlaNotice;
    // The outbox stays down for as many runs as the scheduler would make: no run tells anybody, so no notice is stored without its fact.
    const events = recorderOf(3);
    const handler = new LevelSlaNoticeTaskHandler(check, notify, events, contextsOf());
    for (let attempt = 0; attempt < 3; attempt += 1) await expect(handler.handle(run(payload))).rejects.toThrow('outbox unavailable');
    expect(notified).toEqual([]);
    expect(await handler.handle(run(payload))).toEqual({ kind: 'COMPLETED' });
    expect(events.recorded.map((event) => event.type)).toEqual(['escalations.level-sla-at-risk']);
    expect(notified.map((command) => command.sourceEventId)).toEqual([perTicketKeyOf(levelSlaNoticeKeyOf({ escalationId: ESCALATION, leg: 1, clock: 'TAKE', kind: 'AT_RISK' }), TICKET)]);
  });

  it('runs again at the new instant of a clock that moved ahead, and completes without a notice when stale', async () => {
    const later = new Date('2026-10-15T12:00:00.000Z');
    const moved = handlerOf({ kind: 'LATER', runAt: later });
    expect(await moved.handler.handle(run(payload))).toEqual({ kind: 'RESCHEDULED', runAt: later });
    const stale = handlerOf({ kind: 'STALE' });
    expect(await stale.handler.handle(run(payload))).toEqual({ kind: 'COMPLETED' });
    expect([...moved.notified, ...stale.notified]).toEqual([]);
  });

  it('tells nobody twice when a run that notified some tickets fails and the task runs again (R3 review)', async () => {
    const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
    const SAM = '00000000-0000-7000-8000-00000000a005';
    const store = new InMemoryAgentNotifications();
    const tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-1', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
    tickets.add({ id: TICKET_2, number: 'IBU-2', productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null });
    let failures = 1;
    const flaky = {
      find: (ticketId: string) => (ticketId === TICKET_2 && failures-- > 0 ? Promise.reject(new Error('tickets store unavailable')) : tickets.find(ticketId)),
      visibleTo: tickets.visibleTo.bind(tickets),
    };
    const notify = new RealNotifyAgents({ notifications: store, tickets: flaky, policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator(), supervisors: { supervisorsOf: () => Promise.resolve([LEAD, SAM]) } });
    const check = { execute: () => Promise.resolve({ ...NOTIFY, ticketIds: [TICKET, TICKET_2], takerId: null, teamId: TEAM, round: 0 }) } as unknown as CheckLevelSlaNotice;
    const events = new InMemoryEventRecorder();
    const handler = new LevelSlaNoticeTaskHandler(check, notify, events, contextsOf());
    await expect(handler.handle(run(payload))).rejects.toThrow(); // the first ticket was told, the second failed: the scheduler retries the task
    expect(store.all().map((n) => [n.recipientId, n.ticketId])).toEqual([[LEAD, TICKET], [SAM, TICKET]]);
    expect(events.events.map((event) => event.type)).toEqual(['escalations.level-sla-at-risk']); // T15: the fact is already durable
    expect(await handler.handle(run(payload))).toEqual({ kind: 'COMPLETED' });
    expect(store.all().map((n) => [n.recipientId, n.ticketId]).sort()).toEqual([[LEAD, TICKET], [SAM, TICKET], [LEAD, TICKET_2], [SAM, TICKET_2]].sort());
    // T15b (ADR-0075): the retry records the fact under the same key as the notices, so it stays one fact (one audit row), not one per attempt.
    expect(events.events.map((event) => event.type)).toEqual(['escalations.level-sla-at-risk']);
  });

  it('records the fact under the identity of its notices, so a later due stretch is a fact of its own, once (ADR-0075)', async () => {
    const keys: (string | undefined)[] = [];
    const notify = { execute: () => Promise.resolve(Ok({ recipients: 1 })) } as unknown as NotifyAgents;
    let round = 0;
    const check = { execute: () => Promise.resolve({ ...NOTIFY, ticketIds: [TICKET], takerId: null, teamId: TEAM, round }) } as unknown as CheckLevelSlaNotice;
    const recorder = new InMemoryEventRecorder();
    const events = { record: (recorded: readonly DomainEvent[], options?: { dedupeKey?: string }) => (keys.push(options?.dedupeKey), recorder.record(recorded, options)) };
    const handler = new LevelSlaNoticeTaskHandler(check, notify, events, contextsOf());
    await handler.handle(run(payload));
    await handler.handle(run(payload));
    round = 1;
    await handler.handle(run(payload));
    await handler.handle(run(payload));
    const source = levelSlaNoticeKeyOf({ escalationId: ESCALATION, leg: 1, clock: 'TAKE', kind: 'AT_RISK' });
    expect(keys).toEqual([source, source, `${source}:1`, `${source}:1`]);
    expect(recorder.events).toHaveLength(2);
  });

  it('fails for good on a payload it never schedules', async () => {
    const { handler } = handlerOf({ kind: 'STALE' });
    for (const bad of [{}, { ...payload, escalationId: 'nope' }, { ...payload, leg: -1 }, { ...payload, leg: 1.5 }, { ...payload, clock: 'WAIT' }, { ...payload, kind: 'LATE' }, { ...payload, extra: 1 }]) {
      await expect(handler.handle(run(bad))).rejects.toBeInstanceOf(PermanentHandlerError);
    }
  });
});
