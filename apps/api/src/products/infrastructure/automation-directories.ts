import type { AutomationCustomField, AutomationProductDirectory, AutomationProductList, AutomationProductNotices } from '../../automations/application/ports/automation-product.directory.js';
import type { ProductCustomerNotices } from '../../automations/domain/automation-notice-rules.js';
import type { AutomationFlow } from '../../automations/domain/automation-status-flow.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductReader } from '../application/ports/product.reader.js';
import { workflowOutlineOf } from '../application/workflow-outline.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';
import type { TagCatalogRepository } from '../domain/tag-catalog.repository.js';
import type { TeamRepository } from '../domain/team.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import type { WorkflowRepository } from '../domain/workflow.repository.js';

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
    /** ADR-0118 §13: the custom field catalogs, for the fields a rule's conditions and templates name. */
    private readonly customFields: Pick<CustomFieldCatalogRepository, 'findByProduct'>,
    /** ADR-0120 §8: the organization's definitions, for the options of an adopted field a condition compares. */
    private readonly organizations: Pick<OrganizationCustomFieldCatalogRepository, 'currentDefinitions'>,
    /** ADR-0144 §3: the current version of the flow, to say where the status action of a rule works. */
    private readonly workflows: Pick<WorkflowRepository, 'findCurrent'>,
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

  /** ADR-0118 §13: every field of the product's catalog, archived ones included; a STATIC SELECT's or MULTI_SELECT's option values, `null` for any other. */
  async customFieldsOf(productId: string): Promise<readonly AutomationCustomField[]> {
    const product = canonicalUuid(productId);
    const catalog = product === undefined ? None : await this.customFields.findByProduct(product);
    if (catalog.isNone()) return [];
    return catalog.unwrap().fields(await this.organizations.currentDefinitions()).map((field) => ({
      fieldId: field.id,
      key: field.key,
      type: field.type,
      fill: field.fill,
      trust: field.trust,
      visibleToCustomer: field.visibleToCustomer,
      archived: field.archived,
      optionValues: field.source === 'STATIC' && (field.type === 'SELECT' || field.type === 'MULTI_SELECT') ? field.options.map((option) => option.value) : null,
    }));
  }

  async topicOf(productId: string, topicId: string): Promise<Option<{ readonly active: boolean }>> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(topicId)];
    if (product === undefined || id === undefined) return None;
    const tree = await this.trees.findByProduct(product);
    const topic = tree.isSome() ? tree.unwrap().topic(id) : undefined;
    return topic === undefined ? None : Some({ active: !topic.archived });
  }

  async statusOf(productId: string, statusId: string): Promise<Option<{ readonly category: StatusCategory; readonly active: boolean }>> {
    const [product, id] = [canonicalUuid(productId), canonicalUuid(statusId)];
    if (product === undefined || id === undefined) return None;
    const catalog = await this.catalogs.findByProduct(product);
    const category = catalog.isSome() ? catalog.unwrap().categoryOf(id) : undefined;
    return category === undefined ? None : Some({ category, active: catalog.unwrap().activeCategoryOf(id) !== undefined });
  }

  /** ADR-0144 §3: the current version of the product's flow with its statuses, by id and category. */
  async flowOf(productId: string): Promise<Option<AutomationFlow>> {
    const product = canonicalUuid(productId);
    if (product === undefined) return None;
    const [catalog, workflow] = [await this.catalogs.findByProduct(product), await this.workflows.findCurrent(product)];
    return catalog.isSome() && workflow.isSome() ? Some(workflowOutlineOf(catalog.unwrap(), workflow.unwrap())) : None;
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

  /** ADR-0116 §14: checks every alias as `isAliasOf`, then writes each group that holds one, unchanged (a version bump, no event), in the caller's unit of work. */
  async holdAliases(productId: string, aliasIds: readonly string[]): Promise<Result<boolean, ConcurrencyError>> {
    const product = canonicalUuid(productId);
    const ids = aliasIds.map((id) => canonicalUuid(id));
    if (product === undefined || ids.some((id) => id === undefined)) return Ok(false);
    const groups = await this.groups.findAll();
    const holders = groups.filter((group) => group.aliases.some((alias) => alias.productId === product && ids.includes(alias.id)));
    const found = ids.every((id) => holders.some((group) => group.aliases.some((alias) => alias.id === id && alias.productId === product)));
    if (!found) return Ok(false);
    for (const group of holders) {
      const saved = await this.groups.save(group);
      if (saved.isErr()) {
        const error = saved.unwrapErr();
        if (error instanceof ConcurrencyError) return Err(error); // another writer changed the group meanwhile: the caller retries
        // An unchanged group keeps its issuer: any other refusal is not a conflict, and retrying it would only repeat it.
        throw new Error(`Holding the aliases of group ${group.id} was refused with ${error.name}`, { cause: error });
      }
    }
    return Ok(true);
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
