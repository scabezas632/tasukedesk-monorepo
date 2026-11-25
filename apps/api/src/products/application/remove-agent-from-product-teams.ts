import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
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
  /**
   * The product whose teams are examined (a role revoked in it, or changed to VIEWER, ADR-0121 §4). Left out, the agent's teams in EVERY product are
   * examined: the agent was deactivated, which takes every role away at once.
   */
  readonly productId?: string;
  readonly correlationId?: string;
  /** The event that caused it. */
  readonly causationId?: string;
}

export type RemoveAgentFromProductTeamsError = ConcurrencyError | HelpDeskAlreadyExistsError | TeamMemberNotFoundError;

/**
 * Keeps the invariant "a team member holds at least AGENT in the team's product" (ADR-0017) when identity takes access
 * away: it revokes a product role (`identity.product-role-revoked`, the teams of that product), changes it to VIEWER
 * (`identity.product-role-changed`, ADR-0121 §4, the teams of that product) or deactivates the agent
 * (`identity.agent-deactivated`, every team). Both events are delivered at least once and not in order, so it decides
 * from the CURRENT state, team by team: an agent that holds at least AGENT in a team's product (re-granted or reactivated
 * before the event was processed) stays there. Removing is idempotent: nothing to remove, nothing recorded. A conflict is
 * returned, so the consumer retries instead of losing the event.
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
      let removedFrom = 0;
      for (const teamId of await this.teams.findIdsByMember(command.agentId)) {
        const found = await this.teams.findById(teamId);
        if (found.isNone()) continue;
        const team = found.unwrap();
        if (command.productId !== undefined && team.productId !== command.productId) continue; // a team of another product keeps its member
        if ((await this.agents.roleIn(command.agentId, team.productId)).map((role) => hasAtLeast(role, 'AGENT')).unwrapOr(false)) continue; // still entitled to be there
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
