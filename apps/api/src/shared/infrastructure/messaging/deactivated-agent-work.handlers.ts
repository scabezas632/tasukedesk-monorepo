import { identityEventSchemas } from '@tasuke/contracts';
import { deactivatedAgentFollowUpOf, deactivatedAgentTaskOf, deactivatedAgentWorkOf } from '../../application/deactivated-agent-work.js';
import type { DeactivatedAgentWork, DeactivatedAgentWorkRunner, DeactivatedAgentWorkTypes } from '../../application/deactivated-agent-work.js';
import type { EventEnvelope } from '../../application/event-envelope.js';
import type { EventHandler } from '../../application/event-handler.js';
import { PermanentHandlerError } from '../../application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../application/scheduled-task-handler.js';
import { TaskOutcome } from '../../application/scheduled-task-handler.js';
import type { Scheduler } from '../../application/scheduler.js';
import type { Clock } from '../../kernel/clock.js';
import { canonicalUuid } from '../../kernel/uuid.js';

const DEACTIVATED = 'identity.agent-deactivated';

/**
 * ADR-0065 §3: a context's reaction to `identity.agent-deactivated`. It only schedules the task of the agent (the work runs later, item by item, as the system),
 * at the instant of the event and with the event as its cause. Scheduling joins the inbox transaction of this consumer, so a redelivered event schedules it once.
 * A payload outside the event's contract fails for good and is never echoed.
 */
export class AgentDeactivatedWorkScheduler implements EventHandler {
  readonly eventTypes = [DEACTIVATED] as const;

  constructor(
    /** Part of the inbox key. Never rename it. */
    readonly consumer: string,
    private readonly types: DeactivatedAgentWorkTypes,
    private readonly scheduler: Scheduler,
  ) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = identityEventSchemas[DEACTIVATED].safeParse(event.payload);
    const agentId = parsed.success ? canonicalUuid(parsed.data.agentId) : undefined;
    if (agentId === undefined) throw new PermanentHandlerError(`The payload of ${DEACTIVATED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const work: DeactivatedAgentWork = { agentId, eventId: event.id, correlationId: event.correlationId };
    const scheduled = await this.scheduler.schedule(deactivatedAgentTaskOf(this.types, work, event.occurredAt));
    // The task of the agent was already there, maybe running past items it read while the agent was active again: a follow-up covers this deactivation.
    if (!scheduled.created) await this.scheduler.schedule(deactivatedAgentFollowUpOf(this.types, work, event.occurredAt));
  }
}

/**
 * The scheduler's handler of a context's task: it runs the context's use case for the agent of the task, in the task's tenant. A failed run (an item another
 * write kept changing) is retried with the default policy; what it already did stays done (idempotent). A run that stopped at its page budget runs again at
 * once, as the same task (its per-agent key stays).
 */
export class DeactivatedAgentTaskHandler implements ScheduledTaskHandler {
  readonly type: string;

  constructor(
    types: DeactivatedAgentWorkTypes,
    private readonly runner: DeactivatedAgentWorkRunner,
    private readonly clock: Clock,
  ) {
    this.type = types.task;
  }

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const work = workOf(run);
    const { complete } = await this.runner.execute({ tenantId: run.tenantId, agentId: work.agentId, causationId: work.eventId, correlationId: work.correlationId });
    return complete ? TaskOutcome.completed() : TaskOutcome.rescheduled(this.clock.now());
  }
}

/** How long a follow-up waits before it looks again for the task it must outlive. A wait spends no attempt. */
export const FOLLOW_UP_WAIT_MS = 5000;

/** The follow-up's handler: it never does the work. While the task of the agent is pending or running it waits; once that is gone it schedules a fresh one. */
export class DeactivatedAgentFollowUpTaskHandler implements ScheduledTaskHandler {
  readonly type: string;

  constructor(
    private readonly types: DeactivatedAgentWorkTypes,
    private readonly scheduler: Scheduler,
    private readonly clock: Clock,
  ) {
    this.type = types.followUp;
  }

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const now = this.clock.now();
    const { created } = await this.scheduler.schedule(deactivatedAgentTaskOf(this.types, workOf(run), now));
    return created ? TaskOutcome.completed() : TaskOutcome.deferred(new Date(now.getTime() + FOLLOW_UP_WAIT_MS));
  }
}

function workOf(run: ScheduledTaskRun): DeactivatedAgentWork {
  const work = deactivatedAgentWorkOf(run.payload);
  if (work === undefined) throw new PermanentHandlerError('A deactivated agent task without its agent and cause', 'INVALID_PAYLOAD'); // never echoes it
  return work;
}
