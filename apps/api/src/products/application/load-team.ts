import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { TeamNotFoundError } from '../domain/team.errors.js';
import type { Team } from '../domain/team.js';
import type { TeamRepository } from '../domain/team.repository.js';

/** `Option` to `Result`: for the use cases, a missing team is the expected failure "not found". */
export async function loadTeam(teams: TeamRepository, teamId: string): Promise<Result<Team, TeamNotFoundError>> {
  const found = await teams.findById(teamId);
  return found.isSome() ? Ok(found.unwrap()) : Err(new TeamNotFoundError(teamId));
}
