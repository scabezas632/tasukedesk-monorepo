import type { TeamRepository } from '../../products/domain/team.repository.js';
import type { TeamProductDirectory } from '../application/ports/slack-channels.js';

/** `TeamProductDirectory` over the products context's teams: the product of a team of the organization in context. */
export class ProductsTeamProductDirectory implements TeamProductDirectory {
  constructor(private readonly teams: TeamRepository) {}

  async productOf(teamId: string): Promise<string | undefined> {
    const team = await this.teams.findById(teamId);
    return team.isSome() ? team.unwrap().productId : undefined;
  }
}
