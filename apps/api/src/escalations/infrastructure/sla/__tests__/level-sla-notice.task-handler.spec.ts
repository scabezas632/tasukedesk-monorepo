import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { NotifyAgents, NotifyAgentsCommand } from '../../../../notifications/application/notify-agents.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { Ok } from '../../../../shared/kernel/result.js';
import type { CheckLevelSlaNotice, LevelSlaNoticeDecision } from '../../../application/check-level-sla-notice.js';
import { LEVEL_SLA_NOTICE_TASK } from '../../../application/level-sla-notices.js';
import { perTicketKeyOf } from '../../messaging/escalation-notifications.handler.js';
import { LevelSlaNoticeTaskHandler } from '../level-sla-notice.task-handler.js';

const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const TICKET_2 = '00000000-0000-7000-8000-0000000000b2';
const LEAD = '00000000-0000-7000-8000-00000000a003';
const TEAM = '00000000-0000-7000-8000-0000000000c2';

const run = (payload: Record<string, unknown>) => ({ id: 't-1', type: LEVEL_SLA_NOTICE_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });
const payload = { escalationId: ESCALATION, leg: 1, clock: 'TAKE', kind: 'AT_RISK' };

function handlerOf(decision: LevelSlaNoticeDecision) {
  const checked: unknown[] = [];
  const notified: NotifyAgentsCommand[] = [];
  const check = { execute: (notice: unknown) => (checked.push(notice), Promise.resolve(decision)) } as unknown as CheckLevelSlaNotice;
  const notify = { execute: (command: NotifyAgentsCommand) => (notified.push(command), Promise.resolve(Ok({ recipients: 1 }))) } as unknown as NotifyAgents;
  return { handler: new LevelSlaNoticeTaskHandler(check, notify), checked, notified };
}

describe('LevelSlaNoticeTaskHandler (ADR-0058 §5, §6)', () => {
  it('records the notice of each ticket of the escalation as the system, keyed by escalation, leg, clock, kind and ticket, and completes', async () => {
    const { handler, checked, notified } = handlerOf({ kind: 'NOTIFY', ticketIds: [TICKET, TICKET_2], takerId: null, teamId: TEAM, round: 0 });
    expect(handler.type).toBe(LEVEL_SLA_NOTICE_TASK);
    expect(await handler.handle(run({ ...payload, escalationId: ESCALATION.toUpperCase() }))).toEqual({ kind: 'COMPLETED' });
    expect(checked).toEqual([payload]);
    const source = `${LEVEL_SLA_NOTICE_TASK}:${ESCALATION}:1:TAKE:AT_RISK`;
    expect(notified).toEqual([
      { actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'escalation-sla-notices' }, sourceEventId: perTicketKeyOf(source, TICKET), trigger: { kind: 'ESCALATION_SLA_AT_RISK', ticketId: TICKET, clock: 'TAKE', takerId: null, teamId: TEAM } },
      { actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'escalation-sla-notices' }, sourceEventId: perTicketKeyOf(source, TICKET_2), trigger: { kind: 'ESCALATION_SLA_AT_RISK', ticketId: TICKET_2, clock: 'TAKE', takerId: null, teamId: TEAM } },
    ]);
  });

  it('keys a notice of a later due stretch apart, so it is told again, once', async () => {
    const { handler, notified } = handlerOf({ kind: 'NOTIFY', ticketIds: [TICKET], takerId: LEAD, teamId: TEAM, round: 2 });
    await handler.handle(run(payload));
    expect(notified.map((command) => command.sourceEventId)).toEqual([perTicketKeyOf(`${LEVEL_SLA_NOTICE_TASK}:${ESCALATION}:1:TAKE:AT_RISK:2`, TICKET)]);
  });

  it('names the breach notice as its own kind', async () => {
    const { handler, notified } = handlerOf({ kind: 'NOTIFY', ticketIds: [TICKET], takerId: LEAD, teamId: TEAM, round: 0 });
    await handler.handle(run({ ...payload, clock: 'RESOLVE', kind: 'BREACHED' }));
    expect(notified.map((command) => command.trigger)).toEqual([{ kind: 'ESCALATION_SLA_BREACHED', ticketId: TICKET, clock: 'RESOLVE', takerId: LEAD, teamId: TEAM }]);
  });

  it('runs again at the new instant of a clock that moved ahead, and completes without a notice when stale', async () => {
    const later = new Date('2026-10-15T12:00:00.000Z');
    const moved = handlerOf({ kind: 'LATER', runAt: later });
    expect(await moved.handler.handle(run(payload))).toEqual({ kind: 'RESCHEDULED', runAt: later });
    const stale = handlerOf({ kind: 'STALE' });
    expect(await stale.handler.handle(run(payload))).toEqual({ kind: 'COMPLETED' });
    expect([...moved.notified, ...stale.notified]).toEqual([]);
  });

  it('fails for good on a payload it never schedules', async () => {
    const { handler } = handlerOf({ kind: 'STALE' });
    for (const bad of [{}, { ...payload, escalationId: 'nope' }, { ...payload, leg: -1 }, { ...payload, leg: 1.5 }, { ...payload, clock: 'WAIT' }, { ...payload, kind: 'LATE' }, { ...payload, extra: 1 }]) {
      await expect(handler.handle(run(bad))).rejects.toBeInstanceOf(PermanentHandlerError);
    }
  });
});
