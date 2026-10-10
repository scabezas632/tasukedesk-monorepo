import type { TeamRepository } from '../../src/products/domain/team.repository.js';
import { TEAM_REPOSITORY } from '../../src/products/products.tokens.js';
import type { TestApp } from './app.js';

/** The id of the level-1 help desk a product was created with (ADR-0030 section 4: `CreateProduct` seeds «Mesa de ayuda»). */
export async function helpDeskOf(app: TestApp, productId: string): Promise<string> {
  const found = await app.get<TeamRepository>(TEAM_REPOSITORY).findHelpDesk(productId);
  if (found.isNone()) throw new Error(`the product ${productId} has no help desk`);
  return found.unwrap().id;
}
