import type { TopicCannedResponseReference, TopicCannedResponseReferences } from '../../products/application/ports/topic-canned-response-references.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CannedResponseRepository } from '../domain/canned-response.repository.js';
import type { CannedResponseDoc } from './persistence/canned-response.schema.js';

/**
 * Implements the products port `TopicCannedResponseReferences` (ADR-0114 §2): the quick replies of a product, of every scope and archived ones included, whose
 * `topicIds` name a topic. A product keeps a bounded number of replies (ADR-0080 §6), found by the index that starts with the product. A delete removes the topic
 * from each through the aggregate and its repository, so every change writes its version and its event in the unit of work it is called in.
 */
export class CannedResponseTopicReferences implements TopicCannedResponseReferences {
  constructor(
    private readonly docs: TenantScopedCollection<CannedResponseDoc>,
    private readonly replies: CannedResponseRepository,
  ) {}

  async listNaming(productId: string, topicId: string): Promise<readonly TopicCannedResponseReference[]> {
    return (await this.naming(productId, topicId, { _id: 1, title: 1, scope: 1 })).map((doc) => ({ id: fromBinary(doc._id), title: doc.title, scope: doc.scope }));
  }

  async forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    const topic = canonicalUuid(topicId);
    if (topic === undefined) return Ok(undefined);
    for (const doc of await this.naming(productId, topic, { _id: 1 })) {
      const id = fromBinary(doc._id);
      const found = await this.replies.findById(id);
      if (found.isNone()) return Err(new ConcurrencyError('CannedResponse', id)); // deleted since it was listed: the attempt is decided again
      const reply = found.unwrap();
      reply.forgetTopic(topic, ctx);
      const saved = await this.replies.save(reply);
      if (saved.isErr()) {
        const error = saved.unwrapErr();
        if (error instanceof ConcurrencyError) return Err(error);
        throw error; // a title or a shortcut taken: impossible, the change touches neither
      }
    }
    return Ok(undefined);
  }

  private async naming(productId: string, topicId: string, projection: Record<string, 1>): Promise<CannedResponseDoc[]> {
    const [product, topic] = [canonicalUuid(productId), canonicalUuid(topicId)];
    if (product === undefined || topic === undefined) return [];
    return this.docs.find({ productId: toBinary(product), topicIds: toBinary(topic) }, { projection });
  }
}
