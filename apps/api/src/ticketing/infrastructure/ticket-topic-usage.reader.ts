import type { TopicTicketUsageReader } from '../../products/application/ports/topic-ticket-usage.reader.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * Implements the products port `TopicTicketUsageReader` (ADR-0115 §1-2): how many tickets of the tenant of the context have a topic today, in any state (triage
 * tickets have no product, so none of them counts for a product's topic). Served by the index `{ tenantId, productId, topicId, createdAt, _id }`: the ids of at most
 * `limit` keys, never a document.
 */
export class TicketTopicUsageReader implements TopicTicketUsageReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async countWithTopic(productId: string, topicId: string, limit: number): Promise<number> {
    const [product, topic] = [canonicalUuid(productId), canonicalUuid(topicId)];
    if (product === undefined || topic === undefined || limit < 1) return 0; // not an id: no ticket has it, and BSON UUIDs would throw on it
    const rows = await this.tickets.find({ productId: toBinary(product), topicId: toBinary(topic) }, { projection: { _id: 1 }, limit });
    return rows.length;
  }
}
