import type { BulletinTickets, LinkedProductTickets } from '../../../bulletins/application/ports/bulletin-tickets.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

const RESOLVED = [StatusCategory.SOLVED, StatusCategory.CLOSED];

/** The tickets linked to any of them, without the discarded ones. `$type` repeats the filter of the partial index that serves it. */
const linkedTo = (bulletinIds: readonly string[]) => ({ bulletinId: { $in: bulletinIds.map(toBinary), $type: 'binData' }, state: TicketStateType.PRODUCT });

/** Implements the bulletins port `BulletinTickets` (ADR-0173 §5) over `tickets`. */
export class MongoBulletinTickets implements BulletinTickets {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async linkedCounts(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const rows = await this.tickets.driver.aggregate<{ _id: Binary; tickets: number }>(linkedTo(bulletinIds), [{ $group: { _id: '$bulletinId', tickets: { $sum: 1 } } }]);
    return new Map(rows.map(({ _id, tickets }) => [fromBinary(_id), tickets]));
  }

  async linkedByProduct(bulletinId: string): Promise<readonly LinkedProductTickets[]> {
    const openCount = { $sum: { $cond: [{ $in: ['$statusCategory', RESOLVED] }, 0, 1] } };
    const rows = await this.tickets.driver.aggregate<{ _id: Binary; count: number; openCount: number }>(linkedTo([bulletinId]), [{ $group: { _id: '$productId', count: { $sum: 1 }, openCount } }]);
    return rows.map(({ _id, ...counts }) => ({ productId: fromBinary(_id), ...counts }));
  }
}
