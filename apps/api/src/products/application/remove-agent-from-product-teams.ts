import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { HelpDeskAlreadyExistsError, TeamMemberNotFoundError } from '../domain/team.errors.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { AgentProductAccessQuery } from './ports/agent-product-access.query.js';

export interface RemoveAgentFromProductTeamsCommand {
  /** A reaction to a fact, never an administrator's action: only the system runs it (golden rule 3). */
  readonly actor: Extract<ActorRef, { type: 'SYSTEM' }>;
  readonly agentId: string;
  readonly productId: string;
  readonly correlationId?: string;
  /** The event that caused it. */
  readonly causationId?: string;
}

export type RemoveAgentFromProductTeamsError = ConcurrencyError | HelpDeskAlreadyExistsError | TeamMemberNotFoundError;

/**
 * Keeps the invariant "a team member holds at least AGENT in the team's product" (ADR-0017) when identity revokes a
 * product role: the agent leaves every team of that product. It runs from `identity.product-role-revoked`, which is
 * delivered at least once and not in order, so it decides from the CURRENT state: an agent that holds a role in the
 * product again (re-granted before the event was processed) stays. Removing is idempotent: nothing to remove, nothing
 * recorded. A conflict is returned, so the consumer retries instead of losing the event.
 */
export class RemoveAgentFromProductTeams {
  constructor(
    private readonly teams: TeamRepository,
    private readonly agents: AgentProductAccessQuery,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RemoveAgentFromProductTeamsCommand): Promise<Result<{ removedFrom: number }, RemoveAgentFromProductTeamsError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
    return this.unitOfWork.run(async (): Promise<Result<{ removedFrom: number }, RemoveAgentFromProductTeamsError>> => {
      if ((await this.agents.roleIn(command.agentId, command.productId)).isSome()) return Ok({ removedFrom: 0 });
      let removedFrom = 0;
      for (const teamId of await this.teams.findIdsByMember(command.agentId)) {
        const found = await this.teams.findById(teamId);
        if (found.isNone() || found.unwrap().productId !== command.productId) continue; // a team of another product keeps its member
        const team = found.unwrap();
        if (!team.hasMember(command.agentId)) continue; // already gone (the index was ahead of the document): the goal is reached
        const removed = team.removeMember(command.agentId, ctx);
        if (removed.isErr()) return removed; // any other failure is a fault to surface, never a silent skip
        const saved = await this.teams.save(team);
        if (saved.isErr()) return saved;
        removedFrom += 1;
      }
      return Ok({ removedFrom });
    });
  }
}
