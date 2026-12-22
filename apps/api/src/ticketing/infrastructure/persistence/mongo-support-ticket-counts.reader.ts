import type { ImportedOpenTickets, SupportTicketCountsReader } from '../../../analytics/application/ports/support-ticket-counts.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

const OPEN_CATEGORIES = [StatusCategory.NEW, StatusCategory.OPEN, StatusCategory.WAITING_CUSTOMER, StatusCategory.ON_HOLD];

/**
 * The imported tickets of a product that were open at an instant: the ones open now, and the ones that left the queue at it or later. A ticket leaves the queue
 * when it is solved, closed or discarded: `retentionStartsAt` says when and stays when a solved ticket is closed (`solvedAt` does not). A ticket that came
 * resolved starts its retention at the import, so its `statusChangedAt`, the date of the source, must not be before the instant either.
 * Closing that ticket overwrites the date of the source, so a day before the import may count it as open (ADR-0164, «Consecuencias»).
 */
export const importedOpenAtFilter = (productId: string, instant: Date): Record<string, unknown> => ({
  productId: toBinary(productId),
  importedFrom: { $exists: true },
  createdAt: { $lt: instant },
  $or: [
    { state: TicketStateType.PRODUCT, statusCategory: { $in: OPEN_CATEGORIES } },
    { retentionStartsAt: { $gte: instant }, statusChangedAt: { $gte: instant } },
  ],
});

/** Implements the analytics port `SupportTicketCountsReader` (ADR-0164) over `tickets`, projecting the creation date alone. */
export class MongoSupportTicketCountsReader implements SupportTicketCountsReader {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async createdBetween(productId: string, from: Date, to: Date): Promise<number> {
    const product = canonicalUuid(productId);
    if (product === undefined) return 0;
    return this.tickets.countDocuments({ productId: toBinary(product), createdAt: { $gte: from, $lt: to }, state: { $ne: TicketStateType.DISCARDED } });
  }

  async importedOpenAt(productId: string, instant: Date, olderThan: Date): Promise<ImportedOpenTickets> {
    const product = canonicalUuid(productId);
    if (product === undefined) return { openCount: 0, olderCount: 0 };
    const open = await this.tickets.find(importedOpenAtFilter(product, instant), { projection: { createdAt: 1 } });
    return { openCount: open.length, olderCount: open.filter((ticket) => ticket.createdAt < olderThan).length };
  }
}
