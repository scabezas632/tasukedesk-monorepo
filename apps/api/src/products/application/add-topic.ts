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
import type { InvalidTopicDataError, TopicNameTakenError } from '../domain/topic.errors.js';
import { Topic } from '../domain/topic.js';
import type { TopicRepository } from '../domain/topic.repository.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface AddTopicCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly name: string;
  readonly correlationId?: string;
}

export type AddTopicError = ProductAdministrationNotAllowedError | ProductNotFoundError | InvalidTopicDataError | TopicNameTakenError | ConcurrencyError;

/**
 * ADR-0017: PRODUCT_ADMIN of the product adds a topic to its flat list (ADR-0020). Two active topics of a product never
 * share a name: the fast path is the repository's answer, and its unique index decides under a race.
 */
export class AddTopic {
  constructor(
    private readonly products: ProductRepository,
    private readonly topics: TopicRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: AddTopicCommand): Promise<Result<{ topicId: string }, AddTopicError>> {
    // Ids are canonical (lower case) text everywhere inside: another spelling of the same id is the same product, and a
    // value that is not an id never reaches the policy's comparison or the store (which would throw on it).
    const productId = canonicalUuid(command.productId) ?? command.productId;
    const allowed = this.policy.check(command.actor, productId);
    if (allowed.isErr()) return allowed;
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregate (id, state, pending events) is built per attempt.
    return this.unitOfWork.run(async (): Promise<Result<{ topicId: string }, AddTopicError>> => {
      if (!isCanonicalUuid(productId) || (await this.products.findById(productId)).isNone()) return Err(new ProductNotFoundError(productId));
      const created = Topic.create({ productId, name: command.name }, ctx);
      if (created.isErr()) return created;
      const topic = created.unwrap();
      const saved = await this.topics.save(topic);
      if (saved.isErr()) return saved;
      return Ok({ topicId: topic.id });
    });
  }
}
