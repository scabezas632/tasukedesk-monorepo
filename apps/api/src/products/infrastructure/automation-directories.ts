import type { AutomationProductDirectory } from '../../automations/application/ports/automation-product.directory.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';

/**
 * Implements the automations port (ADR-0085 §2, §3): the topics, statuses and teams of THE product a rule names, from the aggregates of this context. An id
 * that is not an id never reaches a store (the BSON conversion would throw on it): it is "not found".
 */
export class ProductsAutomationDirectory implements AutomationProductDirectory {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly catalogs: StatusCatalogRepository,
    private readonly teams: TeamRepository,
    private readonly products: ProductRepository,
  ) {}

  async productExists(productId: string): Promise<boolean> {
    const product = canonicalUuid(productId);
    return product !== undefined && (await this.products.findById(product)).isSome();
  }

  async topicOf(productId: string, topicId: string): Promise<Option<{ readonly active: boolean }>> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(topicId)];
    if (product === undefined || id === undefined) return None;
    const tree = await this.trees.findByProduct(product);
    const topic = tree.isSome() ? tree.unwrap().topic(id) : undefined;
    return topic === undefined ? None : Some({ active: !topic.archived });
  }

  async statusCategoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || id === undefined) return None;
    const catalog = await this.catalogs.findByProduct(product);
    const category = catalog.isSome() ? catalog.unwrap().categoryOf(id) : undefined;
    return category === undefined ? None : Some(category);
  }

  async isTeamOf(productId: string, teamId: string): Promise<boolean> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(teamId)];
    if (product === undefined || id === undefined) return false;
    return (await this.teams.findById(id)).map((team) => team.toSnapshot().productId === product).unwrapOr(false);
  }
}
