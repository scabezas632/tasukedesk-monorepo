import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { HelpDeskAlreadyExistsError, InvalidTeamDataError, TeamNotFoundError } from '../domain/team.errors.js';
import type { TeamRepository } from '../domain/team.repository.js';
import { loadTeam } from './load-team.js';
import type { TeamAdministrationPolicy } from './team-administration.policy.js';

export interface RenameTeamCommand {
  readonly actor: ActorRef;
  readonly teamId: string;
  readonly name: string;
  readonly correlationId?: string;
}

export type RenameTeamError =
  | ProductAdministrationNotAllowedError | TeamNotFoundError | InvalidTeamDataError | ConcurrencyError | HelpDeskAlreadyExistsError; // the last one is in the repository's contract and cannot happen here

/** ADR-0017: the PRODUCT_ADMIN of the team's product renames it, as statuses and topics are renamed. Members, level and tickets keep the same team id. */
export class RenameTeam {
  constructor(
    private readonly teams: TeamRepository,
    private readonly policy: TeamAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: RenameTeamCommand): Promise<Result<void, RenameTeamError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, RenameTeamError>> => {
      const loaded = await loadTeam(this.teams, command.teamId);
      if (loaded.isErr()) return loaded;
      const team = loaded.unwrap();
      const allowed = this.policy.check(command.actor, team.productId); // the product comes from the team, so the team is read first
      if (allowed.isErr()) return allowed;
      const renamed = team.rename(command.name, ctx);
      if (renamed.isErr()) return renamed;
      if (team.peekEvents().length === 0) return Ok(undefined);
      return this.teams.save(team);
    });
  }
}
