import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import { TeamNotFoundError } from '../domain/team.errors.js';
import type { TeamReader, TeamRow } from './ports/team.reader.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';

export interface GetTeamQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly teamId: string;
}

export type GetTeamError = ProductAdministrationNotAllowedError | TeamNotFoundError;

/**
 * One team, as anybody who holds a role in its product reads it (ADR-0038). The product comes from the team, so the team is read first and the policy runs on its product, as in every other
 * use case on a team (a limit of the design: an outsider tells an existing team from a missing one, which are two unguessable ids apart). The id is the caller's text, so
 * any spelling of a valid id finds the team, a value that is not an id never reaches the store, and the error never repeats what was typed.
 */
export class GetTeam {
  constructor(
    private readonly reader: TeamReader,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: GetTeamQuery): Promise<Result<TeamRow, GetTeamError>> {
    const id = canonicalUuid(query.teamId);
    const found = id === undefined ? undefined : await this.reader.findById(id);
    if (found === undefined || found.isNone()) return Err(new TeamNotFoundError(id ?? 'unknown'));
    const team = found.unwrap();
    const allowed = this.policy.check(query.actor, team.productId);
    return allowed.isErr() ? allowed : Ok(team);
  }
}
