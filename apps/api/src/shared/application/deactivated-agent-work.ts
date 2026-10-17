import type { DomainContext, DomainContextFactory } from '../kernel/domain-context.js';
import type { ConcurrencyError } from '../kernel/domain-error.js';
import type { Result } from '../kernel/result.js';
import type { TenantId } from '../kernel/tenant-id.js';
import { canonicalUuid } from '../kernel/uuid.js';
import type { ScheduleTask, TaskPayload } from './scheduler.js';
import type { UnitOfWork } from './unit-of-work.js';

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
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
/** Attempts per item when another write of it wins in between (somebody acted on it): each attempt loads it again. */
const MAX_ATTEMPTS = 3;
const REASON = 'agent-deactivated';

/** What a context supplies to walk a deactivated agent's items: how to read them (by a position of its own) and what to do with one. */
export interface DeactivatedAgentWalk<Position> {
  /** At most `limit` of the agent's items after `after` (from the first without it), in an order the positions keep. */
  readonly page: (limit: number, after: Position | undefined) => Promise<readonly Position[]>;
  /**
   * One item, run in its own unit of work and decided from its CURRENT state: Ok(true) when it did the work, Ok(false) when it passed the item by (a pass-by
   * writes nothing: the unit of work commits it). Err(ConcurrencyError) when another write won in between: the walk rolls back and runs it again.
   */
  readonly step: (position: Position, ctx: DomainContext) => Promise<Result<boolean, ConcurrencyError>>;
}

export interface DeactivatedAgentWalkDeps {
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
  /** How many items are read at a time; 100 by default. */
  readonly pageSize?: number;
  /** How many pages one run reads before it hands over to the next run of the task; 20 by default. */
  readonly maxPages?: number;
}

/**
 * ADR-0065 §3: walks the items of a deactivated agent, page after page up to the page budget, each item in its own unit of work (a page never holds a lock on
 * many) as the system (reason `agent-deactivated`), caused by the deactivation and in its causal chain. `done` counts the items it did the work of; `complete`
 * is false when it stopped at its budget with items still to read (one more is probed past the last page), so the task runs again rather than report a success
 * it did not reach. A conflict past the last attempt of an item is thrown: the scheduler runs the task again, and what is done stays done.
 */
export async function walkDeactivatedAgentWork<Position>(
  deps: DeactivatedAgentWalkDeps,
  command: DeactivatedAgentWorkCommand,
  walk: DeactivatedAgentWalk<Position>,
): Promise<{ readonly done: number; readonly complete: boolean }> {
  const pageSize = deps.pageSize ?? PAGE_SIZE;
  let done = 0;
  let after: Position | undefined;
  for (let page = 0; page < (deps.maxPages ?? MAX_PAGES); page += 1) {
    const positions = await walk.page(pageSize, after);
    for (const position of positions) if (await stepOne(deps, command, walk, position)) done += 1;
    if (positions.length < pageSize) return { done, complete: true };
    after = positions.at(-1);
  }
  const more = await walk.page(1, after);
  return { done, complete: more.length === 0 };
}

async function stepOne<Position>(deps: DeactivatedAgentWalkDeps, command: DeactivatedAgentWorkCommand, walk: DeactivatedAgentWalk<Position>, position: Position): Promise<boolean> {
  for (let attempt = 1; ; attempt += 1) {
    const ctx = deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: REASON }, correlationId: command.correlationId, causationId: command.causationId });
    const outcome = await deps.unitOfWork.run(() => walk.step(position, ctx));
    if (outcome.isOk()) return outcome.unwrap();
    if (attempt >= MAX_ATTEMPTS) throw outcome.unwrapErr();
  }
}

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
