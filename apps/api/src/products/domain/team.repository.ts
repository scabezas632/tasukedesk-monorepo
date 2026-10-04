import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { HelpDeskAlreadyExistsError } from './team.errors.js';
import type { Team } from './team.js';

export interface TeamRepository {
  findById(id: string): Promise<Option<Team>>;
  /** The product's level-1 team, if it has one (ADR-0025). */
  findHelpDesk(productId: string): Promise<Option<Team>>;
  /** Ids of the teams the agent belongs to, in any product. */
  findIdsByMember(agentId: string): Promise<readonly string[]>;
  /**
   * Aggregate + outbox rows, one transaction. `Err(HelpDeskAlreadyExistsError)` when it would leave the product with two
   * level-1 teams (a new one, or a level change to 1): a unique index decides, so concurrent writers cannot both succeed.
   */
  save(team: Team): Promise<Result<void, ConcurrencyError | HelpDeskAlreadyExistsError>>;
}
