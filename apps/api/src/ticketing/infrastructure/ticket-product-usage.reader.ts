import type { ProductTicketUsageReader } from '../../products/application/ports/product-ticket-usage.reader.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * Implements the products port `ProductTicketUsageReader` (ADR-0114 §1, §3): how many tickets of the tenant of the context have a product today, in any state.
 * Served by the index `{ tenantId, productId, createdAt, _id }`: the ids of at most `limit` keys, never a document.
 */
export class TicketProductUsageReader implements ProductTicketUsageReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async countOfProduct(productId: string, limit: number): Promise<number> {
    const product = canonicalUuid(productId);
    if (product === undefined || limit < 1) return 0;
    return (await this.tickets.find({ productId: toBinary(product) }, { projection: { _id: 1 }, limit })).length;
  }
}
