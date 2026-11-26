import type { MessageProductStamper } from '../../application/restamp-message-products.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { MessageDoc } from './message.schema.js';
import type { TicketDoc } from './ticket.schema.js';

/** Messages read per page: the backfill's own size (`2026-11-26-001-message-product-id`). */
const PAGE = 500;

/**
 * ADR-0104 §6: the stamping of the backfill, again, in the organization of the context: keyset pages by `_id` of the messages without a product, each with
 * ONE read of their tickets and one conditional `updateMany` per product (the field still absent), never a rewrite of the collection in one statement. A
 * message of a triage ticket or of a ticket that is gone is read again by every run (they are few) and keeps no product.
 */
export class MongoMessageProductStamper implements MessageProductStamper {
  constructor(
    private readonly messages: TenantScopedCollection<MessageDoc>,
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    private readonly page = PAGE,
  ) {}

  async stampMissing(): Promise<number> {
    let stamped = 0;
    let after: Binary | undefined;
    for (;;) {
      const filter = { productId: { $exists: false }, ...(after === undefined ? {} : { _id: { $gt: after } }) };
      const rows = await this.messages.driver.find(filter, { projection: { _id: 1, ticketId: 1 }, sort: { _id: 1 }, limit: this.page });
      if (rows.length === 0) break;
      after = rows[rows.length - 1]?._id;
      const ticketIds = [...new Map(rows.map((row) => [fromBinary(row.ticketId), row.ticketId])).values()];
      const owners = await this.tickets.find({ _id: { $in: ticketIds } }, { projection: { _id: 1, productId: 1 } });
      const productOf = new Map(owners.flatMap((ticket) => (ticket.productId === null || ticket.productId === undefined ? [] : [[fromBinary(ticket._id), ticket.productId] as const])));
      const byProduct = new Map<string, { productId: Binary; ids: Binary[] }>();
      for (const row of rows) {
        const productId = productOf.get(fromBinary(row.ticketId));
        if (productId === undefined) continue;
        const key = fromBinary(productId);
        const group = byProduct.get(key) ?? { productId, ids: [] };
        group.ids.push(row._id);
        byProduct.set(key, group);
      }
      for (const { productId, ids } of byProduct.values()) {
        const result = await this.messages.updateMany({ _id: { $in: ids }, productId: { $exists: false } }, { $set: { productId } });
        stamped += result.matchedCount; // the filter matches only messages still without the field
      }
      if (rows.length < this.page) break;
    }
    return stamped;
  }
}
