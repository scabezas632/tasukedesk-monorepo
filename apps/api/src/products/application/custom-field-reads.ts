import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { FileCategory } from '../../shared/kernel/file-category.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomFieldFill, CustomFieldSource, MAX_ACTIVE_CUSTOM_FIELDS } from '../domain/custom-field-catalog.js';
import type { CustomFieldCondition, CustomFieldDefinitionSnapshot, CustomFieldRule, CustomFieldType } from '../domain/custom-field-catalog.js';
import type { HostOption } from '../domain/custom-field-form.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import { CustomerFormAliasNotAvailableError, CustomerFormNotAllowedError, CustomerFormRequiresAliasError } from '../domain/custom-field.errors.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { TopicTree } from '../domain/topic-tree.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';

export interface GetCustomFieldCatalogQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
}

export interface TopicFieldRuleView {
  readonly topicId: string;
  readonly fieldId: string;
  readonly rule: CustomFieldRule;
}

/** What a member of the product reads of its custom fields (ADR-0118 §9): every field in form order, archived included, and every rule its topics fix. No version. */
export interface CustomFieldCatalogView {
  readonly productId: string;
  readonly maxActiveFields: number;
  readonly fields: readonly CustomFieldDefinitionSnapshot[];
  readonly topicRules: readonly TopicFieldRuleView[];
}

export type GetCustomFieldCatalogError = ProductAdministrationNotAllowedError | ProductNotFoundError;

/**
 * The custom fields of a product as anybody with a role in it reads them (ADR-0038, like the statuses and the topics): agents see the fields on tickets, and the admin page
 * edits them. The policy answers before any store is asked, so a 403 says nothing about whether the product exists. A product without a catalog yet reads an empty one.
 */
export class GetCustomFieldCatalog {
  constructor(
    private readonly products: ProductRepository,
    private readonly catalogs: CustomFieldCatalogRepository,
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductMemberReadPolicy,
    /** ADR-0120 §2: the label, help and options of the adopted fields. */
    private readonly organizations: Pick<OrganizationCustomFieldCatalogRepository, 'currentDefinitions'>,
  ) {}

  async execute(query: GetCustomFieldCatalogQuery): Promise<Result<CustomFieldCatalogView, GetCustomFieldCatalogError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    if (!isCanonicalUuid(productId) || (await this.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(isCanonicalUuid(productId) ? productId : 'unknown'));
    const [catalog, tree, organization] = await Promise.all([this.catalogs.findByProduct(productId), this.trees.findByProduct(productId), this.organizations.currentDefinitions()]);
    const fields = catalog.isSome() ? catalog.unwrap().fields(organization) : [];
    const topicRules = tree.isSome() ? tree.unwrap().topics().flatMap((t) => (t.fieldRules ?? []).map((r) => ({ topicId: t.id, fieldId: r.fieldId, rule: r.rule }))) : [];
    return Ok({ productId, maxActiveFields: MAX_ACTIVE_CUSTOM_FIELDS, fields, topicRules });
  }
}

export interface GetCustomerFormQuery {
  /** A customer: the token their product or their group signed. The product is the token's, or the alias's for a group; never a parameter. */
  readonly actor: ActorRef;
  /** The caller's text (a query): the alias a group's customer chose (ADR-0116 §9). Required by a group's widget, refused by a product's. */
  readonly aliasId?: string | undefined;
  /**
   * ADR-0118 §7: the options the verified token of THIS request signed for its HOST fields, by key (flat, also for a group: Q3). Data, never authorization (golden
   * rule 9): it only fills the options of HOST fields the product declares. Absent: the token brought none.
   */
  readonly hostOptions?: Readonly<Record<string, readonly HostOption[]>> | undefined;
}

export type GetCustomerFormError = CustomerFormNotAllowedError | CustomerFormRequiresAliasError | CustomerFormAliasNotAvailableError;

/** Where a customer's form comes from: a product, and for a group's alias the level-1 topic whose subtree is all the customer may choose under it. */
interface FormSource {
  readonly productId: string;
  readonly aliasTopicId?: string;
}

/** One field of the customer's form: what the widget shows and evaluates (ADR-0118 §10), never whether it is shared with integrations. */
export interface CustomerFormFieldView {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly help: string | null;
  readonly type: CustomFieldType;
  /** `MANUAL` or `SUGGESTED` (§7: the page may preload a SUGGESTED one); a CONTEXT field never reaches the customer. */
  readonly fill: typeof CustomFieldFill.MANUAL | typeof CustomFieldFill.SUGGESTED;
  /** `HOST` when the options are the token's (§7). */
  readonly source: CustomFieldSource;
  /** A STATIC SELECT's options, or a HOST one's from the token of the request. */
  readonly options: readonly HostOption[];
  /** ADR-0143 §2: only a `FILE` field: how many files it admits and the categories it accepts (none: any type the installation allows). */
  readonly maxFiles?: number;
  readonly accepts?: FileCategory[];
  readonly defaultRule: CustomFieldRule;
  readonly visibleToCustomer: boolean;
  readonly condition: CustomFieldCondition | null;
}

export interface CustomerFormTopicView {
  readonly topicId: string;
  readonly parentTopicId: string | null;
  readonly fieldRules: readonly { readonly fieldId: string; readonly rule: CustomFieldRule }[];
}

export interface CustomerFormView {
  readonly fields: readonly CustomerFormFieldView[];
  readonly topics: readonly CustomerFormTopicView[];
}

/**
 * `GET /v1/me/form` (ADR-0118 §4-§5, §7, §10): everything the widget needs to evaluate the form of a new ticket locally with the same resolver as the API: the ACTIVE
 * MANUAL and SUGGESTED fields of the product of the customer's token in form order (a HOST one with the options the token of this request signed for its key, and
 * left out when it signed none: §7; never a CONTEXT field: §8), and every ACTIVE topic with where it hangs and the rules it fixes for those fields. Nothing archived, and
 * nothing the customer does not need (whether a field is shared with integrations). A group's widget (ADR-0116) names the alias the customer chose: the form is that of
 * the alias's product, with only the topics under the alias's level-1 topic, and the product is never named, as in `GET /v1/me/aliases`.
 */
export class GetCustomerForm {
  constructor(
    private readonly catalogs: CustomFieldCatalogRepository,
    private readonly trees: TopicTreeRepository,
    private readonly groups: ProductGroupRepository,
    private readonly products: ProductRepository,
    /** ADR-0120 §2: the label, help and options of the adopted fields; one the organization archived is not in the form. */
    private readonly organizations: Pick<OrganizationCustomFieldCatalogRepository, 'currentDefinitions'>,
  ) {}

  async execute(query: GetCustomerFormQuery): Promise<Result<CustomerFormView, GetCustomerFormError>> {
    const source = await this.sourceOf(query);
    if (source.isErr()) return source;
    const { productId, aliasTopicId } = source.unwrap();
    const [catalog, tree, organization] = await Promise.all([this.catalogs.findByProduct(productId), this.trees.findByProduct(productId), this.organizations.currentDefinitions()]);
    const fields = (catalog.isSome() ? catalog.unwrap().fields(organization) : []).flatMap((f) => customerFormFieldOf(f, query.hostOptions ?? {}));
    const ids = new Set(fields.map((f) => f.id));
    const topics = tree.isSome()
      ? topicsUnder(tree.unwrap(), aliasTopicId)
          .filter((t) => !t.archived)
          .map((t) => ({ topicId: t.id, parentTopicId: t.parentTopicId, fieldRules: (t.fieldRules ?? []).filter((r) => ids.has(r.fieldId)) }))
      : [];
    return Ok({ fields, topics });
  }

  /**
   * Golden rule 9: who reads which product's form is decided here, not in the guard. A product's customer reads their product's, and an alias sent with them is refused,
   * as `POST /v1/tickets` refuses it. A group's customer names an alias the group offers now (ADR-0116 §10: its product active, its level-1 topic active); the alias
   * being in the group is what makes its product a member (removing a product from a group removes its aliases).
   */
  private async sourceOf(query: GetCustomerFormQuery): Promise<Result<FormSource, GetCustomerFormError>> {
    const { actor } = query;
    if (actor.type !== 'CONTACT') return Err(new CustomerFormNotAllowedError());
    if (!isGroupContact(actor)) return query.aliasId === undefined ? Ok({ productId: actor.productId }) : Err(new CustomerFormAliasNotAvailableError());
    if (query.aliasId === undefined) return Err(new CustomerFormRequiresAliasError());
    const [groupId, aliasId] = [canonicalUuid(actor.groupId), canonicalUuid(query.aliasId)];
    if (groupId === undefined || aliasId === undefined) return Err(new CustomerFormAliasNotAvailableError());
    const group = await this.groups.findById(groupId);
    const alias = group.isSome() ? group.unwrap().aliases.find((candidate) => candidate.id === aliasId) : undefined;
    if (alias === undefined) return Err(new CustomerFormAliasNotAvailableError());
    const [product, tree] = await Promise.all([this.products.findById(alias.productId), this.trees.findByProduct(alias.productId)]);
    const offered = product.isSome() && product.unwrap().active && tree.isSome() && tree.unwrap().isActive(alias.topicId) && tree.unwrap().depthOf(alias.topicId) === 1;
    return offered ? Ok({ productId: alias.productId, aliasTopicId: alias.topicId }) : Err(new CustomerFormAliasNotAvailableError());
  }
}

/** A field as the customer's form shows it, or nothing: archived, CONTEXT, or HOST without options in the token (§7: not shown, not required). */
function customerFormFieldOf(field: CustomFieldDefinitionSnapshot, hostOptions: Readonly<Record<string, readonly HostOption[]>>): CustomerFormFieldView[] {
  if (field.archived || field.fill === CustomFieldFill.CONTEXT) return [];
  const options = field.source === CustomFieldSource.HOST ? (Object.hasOwn(hostOptions, field.key) ? (hostOptions[field.key] ?? []) : []) : field.options;
  if (field.source === CustomFieldSource.HOST && options.length === 0) return [];
  const { id, key, label, help, type, fill, source, defaultRule, visibleToCustomer, condition } = field;
  const files = { ...(field.maxFiles === undefined ? {} : { maxFiles: field.maxFiles }), ...(field.accepts === undefined ? {} : { accepts: [...field.accepts] }) };
  return [{ id, key, label, help, type, fill, source, options: options.map((o) => ({ value: o.value, label: o.label })), ...files, defaultRule, visibleToCustomer, condition }];
}

/** Every topic of the tree, or only `rootId` and the topics under it. */
function topicsUnder(tree: TopicTree, rootId: string | undefined): ReturnType<TopicTree['topics']> {
  if (rootId === undefined) return tree.topics();
  const under = new Set(tree.subtreeOf(rootId));
  return tree.topics().filter((topic) => under.has(topic.id));
}
