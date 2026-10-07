import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { HelpDeskAlreadyExistsError, TeamMemberNotFoundError, TeamNotFoundError } from '../domain/team.errors.js';
import type { TeamRepository } from '../domain/team.repository.js';
import { loadTeam } from './load-team.js';
import type { TeamAdministrationPolicy } from './team-administration.policy.js';

export interface RemoveTeamMemberCommand {
  readonly actor: ActorRef;
  readonly teamId: string;
  readonly agentId: string;
  readonly correlationId?: string;
}

export type RemoveTeamMemberError = ProductAdministrationNotAllowedError | TeamNotFoundError | TeamMemberNotFoundError | HelpDeskAlreadyExistsError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the team's product. Leaving a team never asks about the agent's role: a revoked role must not trap someone in a team. */
export class RemoveTeamMember {
  constructor(
    private readonly teams: TeamRepository,
    private readonly policy: TeamAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RemoveTeamMemberCommand): Promise<Result<void, RemoveTeamMemberError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RemoveTeamMemberError>> => {
      const loaded = await loadTeam(this.teams, command.teamId);
      if (loaded.isErr()) return loaded;
      const team = loaded.unwrap();
      const allowed = this.policy.check(command.actor, team.productId);
      if (allowed.isErr()) return allowed;
      const removed = team.removeMember(canonicalUuid(command.agentId) ?? command.agentId, ctx);
      if (removed.isErr()) return removed;
      return this.teams.save(team);
    });
  }
}
