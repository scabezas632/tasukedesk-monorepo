import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { TopicNameTakenError, TopicNotFoundError } from '../domain/topic.errors.js';
import type { TopicRepository } from '../domain/topic.repository.js';
import { loadTopic } from './load-topic.js';
import type { ProductConfigurationPolicy } from './product-configuration.policy.js';

export interface ArchiveTopicCommand {
  readonly actor: ActorRef;
  readonly topicId: string;
  readonly correlationId?: string;
}

export type ArchiveTopicError = ProductAdministrationNotAllowedError | TopicNotFoundError | TopicNameTakenError | ConcurrencyError;

/** ADR-0017: PRODUCT_ADMIN of the topic's product archives it. Topics are never deleted (ADR-0020): tickets keep pointing at them. */
export class ArchiveTopic {
  constructor(
    private readonly topics: TopicRepository,
    private readonly policy: ProductConfigurationPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
  ) {}

  async execute(command: ArchiveTopicCommand): Promise<Result<void, ArchiveTopicError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<void, ArchiveTopicError>> => {
      const loaded = await loadTopic(this.topics, command.topicId);
      if (loaded.isErr()) return loaded;
      const topic = loaded.unwrap();
      const allowed = this.policy.check(command.actor, topic.productId);
      if (allowed.isErr()) return allowed;
      const archived = topic.archive(ctx);
      if (archived.isErr()) return archived;
      return this.topics.save(topic);
    });
  }
}
