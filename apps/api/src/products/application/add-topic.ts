import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid, isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { InvalidTopicDataError, TopicDepthExceededError, TopicNameTakenError, TopicParentNotAvailableError } from '../domain/topic.errors.js';
import { TopicTree } from '../domain/topic-tree.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';
import { retryOnTreeConflict } from './retry-on-tree-conflict.js';

export interface AddTopicCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly name: string;
  /** The topic it hangs from, as the caller typed it; absent or `null` for a root topic (ADR-0042). */
  readonly parentTopicId?: string | null;
  readonly correlationId?: string;
}

export type AddTopicError =
  | ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidTopicDataError | TopicParentNotAvailableError | TopicDepthExceededError | TopicNameTakenError | ConcurrencyError;

/**
 * ADR-0017: PRODUCT_ADMIN of the product adds a topic to its tree (ADR-0020, ADR-0042). The first topic of a product plants its tree. The rules across topics
 * (a name unique among active siblings) are the tree's, and its version decides under a race.
 */
export class AddTopic {
  constructor(
    private readonly products: ProductRepository,
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddTopicCommand): Promise<Result<{ topicId: string }, AddTopicError>> {
    // Ids are canonical (lower case) text everywhere inside: another spelling of the same id is the same product, and a
    // value that is not an id never reaches the policy's comparison or the store (which would throw on it).
    const productId = canonicalUuid(command.productId) ?? command.productId;
    // A parent that is not an id is no topic of the tree: the tree answers "not available" without the store ever seeing it.
    const parentTopicId = command.parentTopicId === undefined || command.parentTopicId === null ? null : (canonicalUuid(command.parentTopicId) ?? command.parentTopicId);
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregate (id, state, pending events) is built per attempt.
    return retryOnTreeConflict(() => this.unitOfWork.run(async (): Promise<Result<{ topicId: string }, AddTopicError>> => {
      if (!isCanonicalUuid(productId) || (await this.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(productId));
      const found = await this.trees.findByProduct(productId);
      const planted = found.isSome() ? Ok(found.unwrap()) : TopicTree.plant(productId);
      if (planted.isErr()) return planted;
      const tree = planted.unwrap();
      const added = tree.addTopic({ name: command.name, parentTopicId }, ctx);
      if (added.isErr()) return added;
      const saved = await this.trees.save(tree);
      if (saved.isErr()) return saved;
      return Ok({ topicId: added.unwrap() });
    }));
  }
}
