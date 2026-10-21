import type { TeamRepository } from '../../../products/domain/team.repository.js';
import type { HomeTeam, HomeTeams } from '../../application/compose-slack-home.js';

/** `HomeTeams` over the products context's team store: the name, level and product of a team of the organization, never its members. */
export class RepositoryHomeTeams implements HomeTeams {
  constructor(private readonly teams: Pick<TeamRepository, 'findById'>) {}

  async teamOf(teamId: string): Promise<HomeTeam | undefined> {
    const found = await this.teams.findById(teamId);
    if (found.isNone()) return undefined;
    const { name, level, productId } = found.unwrap().toSnapshot();
    return { name, level, productId };
  }
}
