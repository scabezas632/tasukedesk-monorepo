import type { EscalationTeam, EscalationTeamDirectory } from '../../escalations/application/ports/escalation-team.directory.js';
import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TeamRepository } from '../domain/team.repository.js';

/** Implements the escalations port `EscalationTeamDirectory` (ADR-0019, ADR-0025): a team's product, level and members, never its name. */
export class ProductsEscalationTeamDirectory implements EscalationTeamDirectory {
  constructor(private readonly teams: TeamRepository) {}

  async find(teamId: string): Promise<Option<EscalationTeam>> {
    const id = canonicalUuid(teamId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.teams.findById(id)).map((team) => {
      const { productId, level, members } = team.toSnapshot();
      return { id, productId, level, memberIds: members };
    });
  }
}
