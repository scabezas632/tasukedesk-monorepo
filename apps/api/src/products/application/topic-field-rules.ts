import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CustomFieldFill } from '../domain/custom-field-catalog.js';
import type { CustomFieldCatalogRepository } from '../domain/custom-field-catalog.repository.js';
import type { OrganizationCustomFieldCatalogRepository } from '../domain/organization-custom-field-catalog.repository.js';
import { CustomFieldArchivedError, CustomFieldNotFoundError, CustomFieldUnifyingError, InvalidCustomFieldDataError } from '../domain/custom-field.errors.js';
import type { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { TopicNotFoundError } from '../domain/topic.errors.js';
import type { InvalidTopicDataError, TopicArchivedError } from '../domain/topic.errors.js';
import type { TopicTree } from '../domain/topic-tree.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { fieldIdOf, loadCustomFieldCatalog } from './custom-field-administration.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface TopicFieldRuleCommand {
  readonly actor: ActorRef;
  /** The caller's text, all three: they arrive in a path. */
  readonly productId: string;
  readonly topicId: string;
  readonly fieldId: string;
  readonly correlationId?: string;
}

export interface SetTopicFieldRuleCommand extends TopicFieldRuleCommand {
  /** `HIDDEN`, `OPTIONAL` or `REQUIRED`; anything else is refused by the tree. */
  readonly rule: string;
}

type Common = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidCustomFieldDataError | CustomFieldNotFoundError | CustomFieldUnifyingError | TopicNotFoundError | ConcurrencyError;
export type SetTopicFieldRuleError = Common | CustomFieldArchivedError | TopicArchivedError | InvalidTopicDataError;
export type ClearTopicFieldRuleError = Common;

/**
 * The rules a topic fixes for custom fields (ADR-0118 §4, §9): the PRODUCT_ADMIN of the product (ADR-0017). The rule lives on the topic tree; which fields exist is the
 * catalog's, read in the same unit of work. The topic must be of the product in the path: another product's topic is a 404, as an unknown one.
 */
abstract class TopicFieldRuleWrite {
  constructor(
    protected readonly products: ProductRepository,
    protected readonly catalogs: CustomFieldCatalogRepository,
    protected readonly organizations: OrganizationCustomFieldCatalogRepository,
    protected readonly trees: TopicTreeRepository,
    protected readonly policy: ProductConfigurationPolicy,
    protected readonly unitOfWork: UnitOfWork,
    protected readonly contexts: DomainContextFactory,
  ) {}

  protected write<E>(
    command: TopicFieldRuleCommand,
    decide: (tree: TopicTree, topicId: string, fieldId: string, ctx: ReturnType<DomainContextFactory['create']>, archived: boolean) => Result<void, E>,
  ): Promise<Result<void, E | Common>> {
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return Promise.resolve(allowed);
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return retryOnTreeConflict(() =>
      this.unitOfWork.run(async (): Promise<Result<void, E | Common>> => {
        const loaded = await loadCustomFieldCatalog(this.products, this.catalogs, productId);
        if (loaded.isErr()) return loaded;
        const fieldId = fieldIdOf(command.fieldId);
        if (fieldId.isErr()) return fieldId;
        const field = loaded.unwrap().field(fieldId.unwrap(), await this.organizations.currentDefinitions()); // ADR-0120 §3: an adopted field as the product reads it
        if (field === undefined) return Err(new CustomFieldNotFoundError());
        if (field.fill === CustomFieldFill.CONTEXT) return Err(new InvalidCustomFieldDataError('fill')); // §4: a CONTEXT field has no topic rule
        if (field.unifyingInto !== undefined) return Err(new CustomFieldUnifyingError()); // ADR-0120 §5: read only while it is unified
        const topicId = canonicalUuid(command.topicId);
        const found = topicId === undefined ? undefined : await this.trees.findByProduct(productId);
        if (topicId === undefined || found === undefined || found.isNone() || found.unwrap().topic(topicId) === undefined) return Err(new TopicNotFoundError());
        const tree = found.unwrap();
        const decided = decide(tree, topicId, field.id, ctx, field.archived);
        if (decided.isErr()) return decided;
        if (tree.peekEvents().length === 0) return Ok(undefined); // idempotent: nothing changed, nothing written
        return this.trees.save(tree);
      }),
    );
  }
}

/** ADR-0118 §4: the topic fixes the rule of an ACTIVE MANUAL or SUGGESTED field of the product, for itself and the subtopics that inherit it. */
export class SetTopicFieldRule extends TopicFieldRuleWrite {
  execute(command: SetTopicFieldRuleCommand): Promise<Result<void, SetTopicFieldRuleError>> {
    return this.write(command, (tree, topicId, fieldId, ctx, archived): Result<void, SetTopicFieldRuleError> => {
      if (archived) return Err(new CustomFieldArchivedError());
      return tree.setFieldRule(topicId, fieldId, command.rule, ctx);
    });
  }
}

/** ADR-0118 §9 «Volver a heredar»: the topic stops fixing the rule of the field. Idempotent (204 either way). */
export class ClearTopicFieldRule extends TopicFieldRuleWrite {
  execute(command: TopicFieldRuleCommand): Promise<Result<void, ClearTopicFieldRuleError>> {
    return this.write(command, (tree, topicId, fieldId, ctx) => tree.clearFieldRule(topicId, fieldId, ctx));
  }
}
