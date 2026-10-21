import { PermanentHandlerError } from '../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { LINK_RELATED_TICKETS_TASK } from '../application/link-related-tickets.js';
import type { LinkRelatedTickets, LinkRelatedTicketsPayload } from '../application/link-related-tickets.js';

const KEYS = ['agentId', 'escalationId', 'ticketId'] as const;

function payloadOf(raw: Readonly<Record<string, unknown>>): LinkRelatedTicketsPayload | undefined {
  if (Object.keys(raw).sort().join() !== KEYS.join()) return undefined;
  const [agentId, escalationId, ticketId] = KEYS.map((key) => (typeof raw[key] === 'string' ? canonicalUuid(raw[key]) : undefined));
  if (agentId === undefined || escalationId === undefined || ticketId === undefined) return undefined;
  return { escalationId, ticketId, agentId };
}

/**
 * The scheduler's handler of `escalations.link-related-tickets` (ADR-0076 §2): it reads the ids of the task and runs `LinkRelatedTickets` in the task's tenant.
 * The run is idempotent, so a retry after a failure (a concurrent write, the store down) links nothing twice. A payload that is not exactly the three ids is a
 * task this code never schedules: it fails for good, and is never echoed.
 */
export class LinkRelatedTicketsTaskHandler implements ScheduledTaskHandler {
  readonly type = LINK_RELATED_TICKETS_TASK;

  constructor(private readonly linkRelated: Pick<LinkRelatedTickets, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const payload = payloadOf(run.payload);
    if (payload === undefined) throw new PermanentHandlerError('A related tickets link task outside its contract', 'INVALID_PAYLOAD');
    await this.linkRelated.execute({ tenantId: run.tenantId, ...payload });
    return TaskOutcome.completed();
  }
}
