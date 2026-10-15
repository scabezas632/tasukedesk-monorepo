import type { TeamRepository } from '../../products/domain/team.repository.js';
import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { HelpDeskDirectory } from '../application/ports/help-desk.directory.js';

/**
 * Implements the contacts port `HelpDeskDirectory` (ADR-0025, ADR-0057) over the products' teams, the way the Slack adapters read them: the help desk of a product is its
 * level-1 team, whatever the product's state (an inactive product's help desk still reads the addresses of its customers). The contacts application never sees a `Team`.
 */
export class ProductsHelpDeskDirectory implements HelpDeskDirectory {
  constructor(private readonly teams: TeamRepository) {}

  async helpDeskTeamOf(productId: string): Promise<Option<string>> {
    const id = canonicalUuid(productId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return (await this.teams.findHelpDesk(id)).map((team) => team.id);
  }
}
