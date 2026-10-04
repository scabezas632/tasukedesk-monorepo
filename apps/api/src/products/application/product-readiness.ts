import { None } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { TeamRepository } from '../domain/team.repository.js';

/**
 * Read side for the ticketing slices (ADR-0020, ADR-0025): whether a product takes tickets, and which team is its help
 * desk. `OpenTicket` and `TriageTicket` ask here, so the rule lives in one place. It takes no actor: it decides nothing
 * about who may ask, only about the product.
 */
export class ProductReadiness {
  constructor(
    private readonly products: ProductRepository,
    private readonly teams: TeamRepository,
  ) {}

  /** The product exists, is active and has its level-1 team. */
  async canOpenTickets(productId: string): Promise<boolean> {
    const product = await this.products.findById(productId);
    if (product.isNone()) return false;
    return product.unwrap().canOpenTickets((await this.teams.findHelpDesk(productId)).isSome());
  }

  /**
   * The id of the product's level-1 team: the `ownerTeamId` of its tickets. `None` whenever `canOpenTickets` is false
   * (no such product, inactive, no help desk): the two answers never disagree, so no ticket gets an owner from a product
   * that would have refused it.
   */
  async helpDeskTeamId(productId: string): Promise<Option<string>> {
    const product = await this.products.findById(productId);
    if (product.isNone() || !product.unwrap().canOpenTickets(true)) return None; // `true`: the team is looked up next
    return (await this.teams.findHelpDesk(productId)).map((team) => team.id);
  }
}
