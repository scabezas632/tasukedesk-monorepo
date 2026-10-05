import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import { HelpDeskAlreadyExistsError, TeamOwnsTicketsError } from '../domain/team.errors.js';
import type { InvalidTeamDataError, TeamNotFoundError } from '../domain/team.errors.js';
import { HELP_DESK_LEVEL } from '../domain/team.js';
import type { TeamRepository } from '../domain/team.repository.js';
import { loadTeam } from './load-team.js';
import type { TeamTicketOwnershipReader } from './ports/team-ticket-ownership.reader.js';
import type { TeamAdministrationPolicy } from './team-administration.policy.js';

export interface ChangeTeamLevelCommand {
  readonly actor: ActorRef;
  readonly teamId: string;
  readonly level: number;
  readonly correlationId?: string;
}

export type ChangeTeamLevelError =
  | ProductAdministrationNotAllowedError | TeamNotFoundError | InvalidTeamDataError | HelpDeskAlreadyExistsError | TeamOwnsTicketsError | ConcurrencyError;

/**
 * ADR-0025: moving a team to level 1 while the product has a help desk is `HelpDeskAlreadyExistsError`, and a help desk
 * that owns tickets cannot leave level 1 (`TeamOwnsTicketsError`; the ticketing context answers whether it does, through the
 * ownership port). Under a race the repository's unique index returns the same `HelpDeskAlreadyExistsError`.
 */
export class ChangeTeamLevel {
  constructor(
    private readonly teams: TeamRepository,
    private readonly ownership: TeamTicketOwnershipReader,
    private readonly policy: TeamAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ChangeTeamLevelCommand): Promise<Result<void, ChangeTeamLevelError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ChangeTeamLevelError>> => {
      const loaded = await loadTeam(this.teams, command.teamId);
      if (loaded.isErr()) return loaded;
      const team = loaded.unwrap();
      const allowed = this.policy.check(command.actor, team.productId); // the product comes from the team, so the team is read first
      if (allowed.isErr()) return allowed;

      const from = team.toSnapshot().level;
      const changed = team.changeLevel(command.level, ctx); // validates the level; nothing is saved unless every rule below passes
      if (changed.isErr()) return changed;
      if (from === command.level) return Ok(undefined);
      if (from === HELP_DESK_LEVEL && (await this.ownership.ownsTickets(team.id))) return Err(new TeamOwnsTicketsError(team.id));
      if (command.level === HELP_DESK_LEVEL && (await this.teams.findHelpDesk(team.productId)).isSome()) {
        return Err(new HelpDeskAlreadyExistsError(team.productId));
      }
      return this.teams.save(team);
    });
  }
}
