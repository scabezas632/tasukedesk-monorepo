import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TeamNotFoundError } from '../domain/team.errors.js';
import type { Team } from '../domain/team.js';
import type { TeamRepository } from '../domain/team.repository.js';

/**
 * `Option` to `Result`: for the use cases, a missing team is the expected failure "not found". The id arrives from a request: UUID text in any letter case is the team, and a
 * value that is not an id is no team (the store converts ids to BSON UUIDs and would throw), which the error does not repeat.
 */
export async function loadTeam(teams: TeamRepository, teamId: string): Promise<Result<Team, TeamNotFoundError>> {
  const id = canonicalUuid(teamId);
  const found = id === undefined ? undefined : await teams.findById(id);
  return found?.isSome() === true ? Ok(found.unwrap()) : Err(new TeamNotFoundError(id ?? 'unknown'));
}
