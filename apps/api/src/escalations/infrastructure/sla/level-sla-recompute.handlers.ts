import { productsEventSchemas, ticketingEventSchemas } from '@tasuke/contracts';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import {
  RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK,
  RECOMPUTE_LEVEL_SLA_DUE_TASK,
  recomputeLevelSlaDueFollowUpOf,
  recomputeLevelSlaDueTaskOf,
} from '../../application/level-sla-tasks.js';
import type { RecalculateEscalationLevelSla, RecomputeLevelSlaDueInstants, RetargetEscalationLevelSlaForCompany } from '../../application/recompute-level-sla.js';

const SLA_CONFIGURED = 'products.sla-configured';
const PRIORITY_CHANGED = 'ticketing.ticket-priority-changed';
const COMPANY_CHANGED = 'ticketing.ticket-company-changed';

/**
 * ADR-0059 §3 for the level clocks: `products.sla-configured` schedules the recompute of the product's running level clocks, the escalations' own task (ticketing
 * schedules its own for the ticket clocks), which also makes the open escalations follow the SLA switch (ADR-0058 §8: their due key in the queues). The task
 * does nothing when neither the calendar nor the switch changed. Scheduling joins the inbox transaction of this consumer.
 */
export class LevelSlaCalendarHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'escalations-sla-calendar';
  readonly eventTypes = [SLA_CONFIGURED] as const;

  constructor(private readonly scheduler: Scheduler) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = productsEventSchemas[SLA_CONFIGURED].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${SLA_CONFIGURED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const scheduled = await this.scheduler.schedule(recomputeLevelSlaDueTaskOf(parsed.data.productId, event.occurredAt));
    // The task of the product was already there, maybe running past its last read of the calendar: a follow-up covers this change (R3 review).
    if (!scheduled.created) await this.scheduler.schedule(recomputeLevelSlaDueFollowUpOf(parsed.data.productId, event.occurredAt));
  }
}

/**
 * ADR-0059 §2 (exception), ADR-0058 §8: `ticketing.ticket-priority-changed`, read from the outbox once the change committed, recalculates the level clocks of the
 * ticket's open escalations with the targets in force now for the priority of their governing ticket (ADR-0066 §3). A conflict with another change of an escalation is retried by the dispatcher.
 */
export class LevelSlaPriorityHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'escalations-level-sla-priority';
  readonly eventTypes = [PRIORITY_CHANGED] as const;

  constructor(private readonly recalculate: RecalculateEscalationLevelSla) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = ticketingEventSchemas[PRIORITY_CHANGED].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${PRIORITY_CHANGED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    await this.recalculate.execute({ tenantId: event.tenantId, ticketId: parsed.data.ticketId }); // the priority is read again (ADR-0066 §3)
  }
}

/**
 * ADR-0060 §5: `ticketing.ticket-company-changed`, read from the outbox once the change committed, retargets the level clocks of the ticket's open escalations with
 * the policy of the company the ticket has now. Idempotent twice over: the inbox drops a redelivery, and clocks that already have that policy do not change. A
 * conflict with another change of an escalation is retried by the dispatcher.
 */
export class LevelSlaCompanyHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'escalations-level-sla-company';
  readonly eventTypes = [COMPANY_CHANGED] as const;

  constructor(private readonly retarget: RetargetEscalationLevelSlaForCompany) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = ticketingEventSchemas[COMPANY_CHANGED].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${COMPANY_CHANGED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    await this.retarget.execute({ tenantId: event.tenantId, ticketId: parsed.data.ticketId });
  }
}

/**
 * The scheduler's handler of `escalations.recompute-level-sla-due` (ADR-0059 §3): it runs `RecomputeLevelSlaDueInstants` for the product of the task, in the
 * task's tenant. A failed run is retried with the default policy (idempotent); a run that did not finish (the calendar kept changing) runs again at once as the
 * same task. A payload that is not exactly `{ productId }` fails for good and is never echoed.
 */
export class RecomputeLevelSlaDueTaskHandler implements ScheduledTaskHandler {
  readonly type = RECOMPUTE_LEVEL_SLA_DUE_TASK;

  constructor(
    private readonly recompute: RecomputeLevelSlaDueInstants,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const productId = productIdOf(run);
    const { complete } = await this.recompute.execute({ tenantId: run.tenantId, productId });
    return complete ? TaskOutcome.completed() : TaskOutcome.rescheduled(this.clock.now());
  }
}

/** How long a follow-up waits before it looks again for the product task it must outlive. A wait spends no attempt. */
export const FOLLOW_UP_WAIT_MS = 5000;

/**
 * The scheduler's handler of `escalations.recompute-level-sla-due-follow-up` (B4): it never recomputes. While the product task is pending or running it waits
 * (deferred, no attempt spent), so it never runs side by side with it; once that one is gone it schedules a fresh product task and completes. Every run ends
 * either waiting (it runs again) or with a pending product task, so a change deduplicated against both tasks is never lost.
 */
export class RecomputeLevelSlaDueFollowUpTaskHandler implements ScheduledTaskHandler {
  readonly type = RECOMPUTE_LEVEL_SLA_DUE_FOLLOW_UP_TASK;

  constructor(
    private readonly scheduler: Scheduler,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const now = this.clock.now();
    const { created } = await this.scheduler.schedule(recomputeLevelSlaDueTaskOf(productIdOf(run), now));
    return created ? TaskOutcome.completed() : TaskOutcome.deferred(new Date(now.getTime() + FOLLOW_UP_WAIT_MS));
  }
}

/** The product of a recompute task. A payload that is not exactly `{ productId }` fails for good and is never echoed. */
function productIdOf(run: ScheduledTaskRun): string {
  const productId = typeof run.payload['productId'] === 'string' ? canonicalUuid(run.payload['productId']) : undefined;
  if (Object.keys(run.payload).length !== 1 || productId === undefined) throw new PermanentHandlerError('A level SLA recompute task without a product id', 'INVALID_PAYLOAD');
  return productId;
}
