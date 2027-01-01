import type { ExpiredTickets } from '../../../privacy/application/ports/expired-tickets.js';
import type { TicketCuts } from '../../../privacy/domain/data-retention.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

const DONE = { state: TicketStateType.PRODUCT, statusCategory: { $in: [StatusCategory.SOLVED, StatusCategory.CLOSED] } } as const;

/** One branch for each period, every one with the keys of the index `tenantId, erasedAt, retentionStartsAt, _id`. The state is asked too: a date left behind never reaches a ticket that somebody attends. */
function overFilter({ solvedBefore, discardedBefore, products }: TicketCuts, held: readonly string[]): Record<string, unknown> {
  const before = (instant: Date) => ({ erasedAt: null, retentionStartsAt: { $type: 'date', $lt: instant } });
  return {
    _id: { $nin: held.map(toBinary) },
    $or: [
      { ...before(discardedBefore), state: TicketStateType.DISCARDED },
      { ...before(solvedBefore), ...DONE, productId: { $nin: products.map(({ productId }) => toBinary(productId)) } },
      ...products.map((product) => ({ ...before(product.solvedBefore), ...DONE, productId: toBinary(product.productId) })),
    ],
  };
}

/** Implements the privacy port `ExpiredTickets` (ADR-0191 §6) over `retentionStartsAt`, which a ticket has while it is solved, closed or discarded and loses when it is opened again. */
export class MongoExpiredTickets implements ExpiredTickets {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async count(cuts: TicketCuts, held: readonly string[]): Promise<{ readonly tickets: number; readonly discarded: number }> {
    const rows = await this.tickets.driver.aggregate<{ _id: string; tickets: number }>(overFilter(cuts, held), [{ $group: { _id: '$state', tickets: { $sum: 1 } } }]);
    const of = (state: string): number => rows.find(({ _id }) => _id === state)?.tickets ?? 0;
    return { tickets: of(TicketStateType.PRODUCT) + of(TicketStateType.DISCARDED), discarded: of(TicketStateType.DISCARDED) };
  }
}
