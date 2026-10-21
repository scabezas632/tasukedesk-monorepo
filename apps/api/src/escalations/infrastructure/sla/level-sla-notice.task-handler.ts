import type { NotifyAgents } from '../../../notifications/application/notify-agents.js';
import type { EventRecorder } from '../../../shared/application/event-recorder.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CheckLevelSlaNotice } from '../../application/check-level-sla-notice.js';
import { LEVEL_SLA_NOTICE_KINDS, LEVEL_SLA_NOTICE_TASK, levelSlaNoticeEventOf, levelSlaNoticeKeyOf } from '../../application/level-sla-notices.js';
import type { LevelSlaNoticeKind, LevelSlaNoticePayload } from '../../application/level-sla-notices.js';
import { LEVEL_CLOCKS } from '../../domain/level-sla.js';
import type { LevelClock } from '../../domain/level-sla.js';
import { perTicketKeyOf } from '../messaging/escalation-notifications.handler.js';

const REASON = 'escalation-sla-notices';
const KIND_OF = { AT_RISK: 'ESCALATION_SLA_AT_RISK', BREACHED: 'ESCALATION_SLA_BREACHED' } as const;

function payloadOf(raw: Readonly<Record<string, unknown>>): LevelSlaNoticePayload | undefined {
  const { escalationId, leg, clock, kind } = raw;
  const id = typeof escalationId === 'string' ? canonicalUuid(escalationId) : undefined;
  if (Object.keys(raw).length !== 4 || id === undefined || typeof leg !== 'number' || !Number.isSafeInteger(leg) || leg < 0) return undefined;
  if (!LEVEL_CLOCKS.includes(clock as LevelClock) || !LEVEL_SLA_NOTICE_KINDS.includes(kind as LevelSlaNoticeKind)) return undefined;
  return { escalationId: id, leg, clock: clock as LevelClock, kind: kind as LevelSlaNoticeKind };
}

/**
 * The scheduler's handler of `escalations.level-sla-notice` (ADR-0058 §5, §6): it checks the escalation again (`CheckLevelSlaNotice`) and, when the instant
 * came, records the bell notice of each ticket of the escalation through the notifications context, as the system. The source key of a notice is derived from
 * the escalation, the leg, the clock, the kind, its due stretch and the ticket, so a task that runs twice, or a notice rescheduled after a pause, never tells
 * anybody twice for the same stretch; a priority change that took the clock out of risk starts a new stretch, told again when it re-enters.
 * The notice is recorded as an outbox fact (`escalations.level-sla-at-risk` / `-breached`, ADR-0074 §5) BEFORE any ticket is told, so the fact cannot be lost
 * once notices are stored: an outbox that is down throws before anybody is told (the scheduler retries, and if it gives up nothing was told either), and a
 * notification failing after the fact throws and the retry records the fact again, then tells nobody twice (same keys). Recording both in one unit of work is
 * not possible through these ports (the notifications context writes on its own). A fact recorded twice is harmless: its consumers are the Slack Home refresher,
 * which schedules a refresh deduplicated per user, and the audit projection, which keeps every event it gets (at least once, as every fact). A clock that
 * moved ahead runs again at its new instant; a stale task completes without a notice. A payload it never schedules fails for good.
 */
export class LevelSlaNoticeTaskHandler implements ScheduledTaskHandler {
  readonly type = LEVEL_SLA_NOTICE_TASK;

  constructor(
    private readonly check: CheckLevelSlaNotice,
    private readonly notify: NotifyAgents,
    private readonly events: EventRecorder,
    private readonly contexts: DomainContextFactory,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const notice = payloadOf(run.payload);
    if (notice === undefined) throw new PermanentHandlerError('A level SLA notice task outside its contract', 'INVALID_PAYLOAD'); // never echoes it
    const decision = await this.check.execute(notice);
    if (decision.kind === 'LATER') return TaskOutcome.rescheduled(decision.runAt);
    if (decision.kind === 'STALE') return TaskOutcome.completed();
    // One notice per due stretch (product owner, 2026-10-15): the first stretch keeps the plain key, a later one is keyed apart.
    const source = decision.round === 0 ? levelSlaNoticeKeyOf(notice) : `${levelSlaNoticeKeyOf(notice)}:${decision.round}`;
    const actor = { type: 'SYSTEM', tenantId: run.tenantId, reason: REASON } as const;
    // The fact first: a duplicate on retry is harmless, a fact lost after its notices were stored is not (see the class comment).
    await this.events.record([levelSlaNoticeEventOf(notice, decision, this.contexts.create({ actor }))]);
    for (const ticketId of decision.ticketIds) {
      const result = await this.notify.execute({
        actor,
        sourceEventId: perTicketKeyOf(source, ticketId),
        trigger: { kind: KIND_OF[notice.kind], ticketId, clock: notice.clock, takerId: decision.takerId, teamId: decision.teamId },
      });
      if (result.isErr()) throw result.unwrapErr(); // the system is always allowed: an Err here is a bug, retried and then failed
    }
    return TaskOutcome.completed();
  }
}
