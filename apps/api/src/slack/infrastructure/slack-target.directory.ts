import type { ProductRepository } from '../../products/domain/product.repository.js';
import type { TeamRepository } from '../../products/domain/team.repository.js';
import type { SlackTargetDirectory } from '../application/ports/slack-channels.js';

/** `SlackTargetDirectory` over the products context's stores: the products and teams of the organization in context. */
export class ProductsSlackTargetDirectory implements SlackTargetDirectory {
  constructor(
    private readonly products: ProductRepository,
    private readonly teams: TeamRepository,
  ) {}

  async productExists(productId: string): Promise<boolean> {
    return (await this.products.findById(productId)).isSome();
  }

  async productOf(teamId: string): Promise<string | undefined> {
    const team = await this.teams.findById(teamId);
    return team.isSome() ? team.unwrap().productId : undefined;
  }
}
