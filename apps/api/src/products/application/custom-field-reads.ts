import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomFieldFill, MAX_ACTIVE_CUSTOM_FIELDS } from '../domain/custom-field-catalog.js';
import type { CustomFieldCondition, CustomFieldDefinitionSnapshot, CustomFieldOption, CustomFieldRule, CustomFieldType } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import { CustomerFormNotAllowedError, CustomerFormRequiresProductKeyError } from '../domain/custom-field.errors.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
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
  ) {}

  async execute(query: GetCustomFieldCatalogQuery): Promise<Result<CustomFieldCatalogView, GetCustomFieldCatalogError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    if (!isCanonicalUuid(productId) || (await this.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(isCanonicalUuid(productId) ? productId : 'unknown'));
    const [catalog, tree] = await Promise.all([this.catalogs.findByProduct(productId), this.trees.findByProduct(productId)]);
    const fields = catalog.isSome() ? catalog.unwrap().fields() : [];
    const topicRules = tree.isSome() ? tree.unwrap().topics().flatMap((t) => (t.fieldRules ?? []).map((r) => ({ topicId: t.id, fieldId: r.fieldId, rule: r.rule }))) : [];
    return Ok({ productId, maxActiveFields: MAX_ACTIVE_CUSTOM_FIELDS, fields, topicRules });
  }
}

export interface GetCustomerFormQuery {
  /** A customer: the token their product signed. The product is the token's, never a parameter. */
  readonly actor: ActorRef;
}

/** One field of the customer's form: what the widget shows and evaluates (ADR-0118 §10), never whether it is shared with integrations. */
export interface CustomerFormFieldView {
  readonly id: string;
  readonly key: string;
  readonly label: string;
  readonly help: string | null;
  readonly type: CustomFieldType;
  readonly options: readonly CustomFieldOption[];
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
 * `GET /v1/me/form` (ADR-0118 §4-§5, §10): everything the widget needs to evaluate the form of a new ticket locally with the same resolver as the API: the ACTIVE MANUAL
 * fields of the product of the customer's token in form order, and every ACTIVE topic with where it hangs and the rules it fixes for those fields. Nothing archived, and
 * nothing the customer does not need (whether a field is shared with integrations). A group's widget (ADR-0116) is refused for now: the product is the alias's.
 */
export class GetCustomerForm {
  constructor(
    private readonly catalogs: CustomFieldCatalogRepository,
    private readonly trees: TopicTreeRepository,
  ) {}

  async execute(query: GetCustomerFormQuery): Promise<Result<CustomerFormView, CustomerFormNotAllowedError | CustomerFormRequiresProductKeyError>> {
    const { actor } = query;
    if (actor.type !== 'CONTACT') return Err(new CustomerFormNotAllowedError());
    if (isGroupContact(actor)) return Err(new CustomerFormRequiresProductKeyError());
    const [catalog, tree] = await Promise.all([this.catalogs.findByProduct(actor.productId), this.trees.findByProduct(actor.productId)]);
    const active = catalog.isSome() ? catalog.unwrap().fields().filter((f) => !f.archived && f.fill === CustomFieldFill.MANUAL) : [];
    const ids = new Set(active.map((f) => f.id));
    const fields = active.map(({ id, key, label, help, type, options, defaultRule, visibleToCustomer, condition }) => ({ id, key, label, help, type, options, defaultRule, visibleToCustomer, condition }));
    const topics = tree.isSome()
      ? tree
          .unwrap()
          .topics()
          .filter((t) => !t.archived)
          .map((t) => ({ topicId: t.id, parentTopicId: t.parentTopicId, fieldRules: (t.fieldRules ?? []).filter((r) => ids.has(r.fieldId)) }))
      : [];
    return Ok({ fields, topics });
  }
}
