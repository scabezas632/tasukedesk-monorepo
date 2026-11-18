import type { AutomationProductDirectory, AutomationProductList, AutomationProductNotices } from '../../automations/application/ports/automation-product.directory.js';
import type { ProductCustomerNotices } from '../../automations/domain/automation-notice-rules.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductReader } from '../application/ports/product.reader.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { TagCatalogRepository } from '../domain/tag-catalog.repository.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';

const PAGE = 100;

/**
 * Implements the automations ports (ADR-0085 §2, §3, §9; ADR-0091 §5): the topics, statuses, teams, tags and group aliases (ADR-0116 §14) of THE product a rule names, and the customer notices its pre-created
 * rules start from, from the aggregates of this context. An id that is not an id never reaches a store (the BSON conversion would throw on it): it is "not found".
 */
export class ProductsAutomationDirectory implements AutomationProductDirectory, AutomationProductNotices, AutomationProductList {
  constructor(
    private readonly trees: TopicTreeRepository,
    private readonly catalogs: StatusCatalogRepository,
    private readonly teams: TeamRepository,
    private readonly products: ProductRepository,
    private readonly reader: ProductReader,
    private readonly tags: TagCatalogRepository,
    private readonly groups: ProductGroupRepository,
    /** The rows of each page `productIds` reads; smaller only in tests, to cross pages with few products. */
    private readonly pageSize: number = PAGE,
  ) {}

  /**
   * ADR-0085 §9: every product of the organization, active or not, read page by page through the products' listing (its projection, no aggregate loaded):
   * the listing is keyed by the id, newest first, so the next page starts after the last id of the previous one and each product is read once.
   */
  async productIds(): Promise<readonly string[]> {
    const ids: string[] = [];
    for (;;) {
      const page = await this.reader.page({ limit: this.pageSize, ...(ids.length === 0 ? {} : { after: ids[ids.length - 1] }) });
      ids.push(...page.map((row) => row.id));
      if (page.length < this.pageSize) return ids;
    }
  }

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

  /** ADR-0091 §5: a tag of the product's catalog, archived or not, with whether it is active; another product's or an unknown one is "not found". */
  async tagOf(productId: string, tagId: string): Promise<Option<{ readonly active: boolean }>> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(tagId)];
    if (product === undefined || id === undefined) return None;
    const catalog = await this.tags.findByProduct(product);
    const tag = catalog.isSome() ? catalog.unwrap().tag(id) : undefined;
    return tag === undefined ? None : Some({ active: !tag.archived });
  }

  /** ADR-0116 §14: an alias of any group of the organization that points at the product, available or not (§10). Groups are few per organization. */
  async isAliasOf(productId: string, aliasId: string): Promise<boolean> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(aliasId)];
    if (product === undefined || id === undefined) return false;
    return (await this.groups.findAll()).some((group) => group.aliases.some((alias) => alias.id === id && alias.productId === product));
  }

  async isTeamOf(productId: string, teamId: string): Promise<boolean> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(teamId)];
    if (product === undefined || id === undefined) return false;
    return (await this.teams.findById(id)).map((team) => team.toSnapshot().productId === product).unwrapOr(false);
  }

  /** As the product keeps them: `null` for a notice never configured (off), and the language of its customer, the default one until its replies are configured. */
  async customerNoticesOf(productId: string): Promise<Option<ProductCustomerNotices>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    return (await this.products.findById(product)).map((found) => {
      const snapshot = found.toSnapshot();
      return { customerLanguage: found.replySettings.customerLanguage, acknowledgement: snapshot.acknowledgement, escalationNotice: snapshot.escalationNotice };
    });
  }
}
