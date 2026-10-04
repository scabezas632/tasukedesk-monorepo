import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { HelpDeskAlreadyExistsError } from '../domain/team.errors.js';
import type { InvalidTeamDataError } from '../domain/team.errors.js';
import { HELP_DESK_LEVEL, Team } from '../domain/team.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { TeamAdministrationPolicy } from './team-administration.policy.js';

export interface CreateTeamCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly name: string;
  /** 1 is the help desk, 2 or higher the specialists (ADR-0019). */
  readonly level: number;
  readonly correlationId?: string;
}

export type CreateTeamError = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidTeamDataError | HelpDeskAlreadyExistsError | ConcurrencyError;

/**
 * ADR-0017: PRODUCT_ADMIN of the product. ADR-0025: a second level-1 team is refused with `HelpDeskAlreadyExistsError`.
 * The check below is the fast, readable path; under a race the repository's unique index returns the same error.
 */
export class CreateTeam {
  constructor(
    private readonly products: ProductRepository,
    private readonly teams: TeamRepository,
    private readonly policy: TeamAdministrationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: CreateTeamCommand): Promise<Result<{ teamId: string }, CreateTeamError>> {
    const allowed = this.policy.check(command.actor, command.productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregate (id, state, pending events) is built per attempt.
    return this.unitOfWork.run(async (): Promise<Result<{ teamId: string }, CreateTeamError>> => {
      if ((await this.products.findById(command.productId)).isNone()) return Err(new ProductNotFoundError(command.productId));
      if (command.level === HELP_DESK_LEVEL && (await this.teams.findHelpDesk(command.productId)).isSome()) {
        return Err(new HelpDeskAlreadyExistsError(command.productId));
      }
      const created = Team.create({ productId: command.productId, name: command.name, level: command.level }, ctx);
      if (created.isErr()) return created;
      const team = created.unwrap();
      const saved = await this.teams.save(team);
      if (saved.isErr()) return saved;
      return Ok({ teamId: team.id });
    });
  }
}
