import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { hasAtLeast } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import { MemberNotInProductError } from '../domain/team.errors.js';
import type { HelpDeskAlreadyExistsError, InvalidTeamDataError, TeamMemberAlreadyExistsError, TeamNotFoundError } from '../domain/team.errors.js';
import type { TeamRepository } from '../domain/team.repository.js';
import { loadTeam } from './load-team.js';
import type { AgentProductAccessQuery } from './ports/agent-product-access.query.js';
import type { TeamAdministrationPolicy } from './team-administration.policy.js';

export interface AddTeamMemberCommand {
  readonly actor: ActorRef;
  readonly teamId: string;
  readonly agentId: string;
  readonly correlationId?: string;
}

export type AddTeamMemberError =
  | ProductAdministrationNotAllowedError | TeamNotFoundError | InvalidTeamDataError | TeamMemberAlreadyExistsError | MemberNotInProductError | HelpDeskAlreadyExistsError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the team's product adds agents that hold at least AGENT in that product. Agents are asked through a port. */
export class AddTeamMember {
  constructor(
    private readonly teams: TeamRepository,
    private readonly agents: AgentProductAccessQuery,
    private readonly policy: TeamAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddTeamMemberCommand): Promise<Result<void, AddTeamMemberError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, AddTeamMemberError>> => {
      const loaded = await loadTeam(this.teams, command.teamId);
      if (loaded.isErr()) return loaded;
      const team = loaded.unwrap();
      const allowed = this.policy.check(command.actor, team.productId);
      if (allowed.isErr()) return allowed;

      // First, so that the agent id is a well-formed UUID before any adapter is asked about it (and a duplicate is a duplicate).
      const agentId = canonicalUuid(command.agentId) ?? command.agentId; // any spelling of an id is that agent; what is not an id is refused by the team
      const added = team.addMember(agentId, ctx);
      if (added.isErr()) return added;
      const role = await this.agents.roleIn(agentId, team.productId);
      if (role.isNone() || !hasAtLeast(role.unwrap(), 'AGENT')) return Err(new MemberNotInProductError(team.productId));
      return this.teams.save(team);
    });
  }
}
