import type { BulletinTickets } from '../../../bulletins/application/ports/bulletin-tickets.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

/** Implements the bulletins port `BulletinTickets` (ADR-0173 §5) over `tickets`. `$type` repeats the filter of the partial index that serves it. */
export class MongoBulletinTickets implements BulletinTickets {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async linkedCounts(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const linked = { bulletinId: { $in: bulletinIds.map(toBinary), $type: 'binData' }, state: TicketStateType.PRODUCT };
    const rows = await this.tickets.driver.aggregate<{ _id: Binary; tickets: number }>(linked, [{ $group: { _id: '$bulletinId', tickets: { $sum: 1 } } }]);
    return new Map(rows.map(({ _id, tickets }) => [fromBinary(_id), tickets]));
  }
}
