import type { TenantId } from '../kernel/tenant-id.js';
import { canonicalUuid } from '../kernel/uuid.js';
import type { ScheduleTask, TaskPayload } from './scheduler.js';

/**
 * ADR-0065 §3: the work a context does over the items of a deactivated agent (ticketing unassigns their tickets, escalations releases the escalations they
 * took), run by a scheduler task per agent that `identity.agent-deactivated` schedules. Each context names its own task and follow-up types.
 */
export interface DeactivatedAgentWorkTypes {
  /** The task that does the work (`<context>.<task-in-kebab>`): one per agent pending or running at a time, its dedupe key is the agent. */
  readonly task: string;
  /** The follow-up scheduled when that task is already there: it hands over to a fresh task once the running one is gone. */
  readonly followUp: string;
}

/** What a task carries: the agent and the deactivation event that caused it, by id (golden rule 7). */
export interface DeactivatedAgentWork {
  readonly agentId: string;
  readonly eventId: string;
  readonly correlationId: string;
}

/** What the use case of a context runs: the agent, in the tenant of the task, caused by the deactivation event and in its causal chain. */
export interface DeactivatedAgentWorkCommand {
  readonly tenantId: TenantId;
  readonly agentId: string;
  readonly causationId: string;
  readonly correlationId: string;
}

/** The use case of a context. `complete` is false when it stopped before the last item (its page budget): the task runs again at once. */
export interface DeactivatedAgentWorkRunner {
  execute(command: DeactivatedAgentWorkCommand): Promise<{ readonly complete: boolean }>;
}

const MAX_CORRELATION_ID = 200;

const payloadOf = (work: DeactivatedAgentWork): TaskPayload => ({ agentId: work.agentId, eventId: work.eventId, correlationId: work.correlationId });

/** The task of the agent. Another deactivation while it waits is covered by it (it reads the agent's items when it runs); one while it runs, by the follow-up. */
export const deactivatedAgentTaskOf = (types: DeactivatedAgentWorkTypes, work: DeactivatedAgentWork, runAt: Date): ScheduleTask => ({
  type: types.task,
  payload: payloadOf(work),
  runAt,
  dedupeKey: `${types.task}:${work.agentId}`,
});

/**
 * Scheduled when the task of the agent is already there. That one may be RUNNING past items it already read (the agent was active again when it passed them,
 * and is deactivated again now): this deactivation would be deduplicated against it and lost. The follow-up never does the work: while the task is there it
 * waits, and once it is gone it schedules a fresh one. At most one per agent.
 */
export const deactivatedAgentFollowUpOf = (types: DeactivatedAgentWorkTypes, work: DeactivatedAgentWork, runAt: Date): ScheduleTask => ({
  type: types.followUp,
  payload: payloadOf(work),
  runAt,
  dedupeKey: `${types.task}:${work.agentId}:follow-up`,
});

/** The work of a task, with canonical ids; `undefined` for a payload this code never schedules (exactly the three fields, ids that are ids). */
export function deactivatedAgentWorkOf(payload: TaskPayload): DeactivatedAgentWork | undefined {
  const { agentId, eventId, correlationId } = payload;
  if (Object.keys(payload).length !== 3 || typeof agentId !== 'string' || typeof eventId !== 'string' || typeof correlationId !== 'string') return undefined;
  const [agent, event] = [canonicalUuid(agentId), canonicalUuid(eventId)];
  if (agent === undefined || event === undefined || correlationId.length === 0 || correlationId.length > MAX_CORRELATION_ID) return undefined;
  return { agentId: agent, eventId: event, correlationId };
}
