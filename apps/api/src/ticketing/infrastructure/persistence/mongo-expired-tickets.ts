import type { ExpiredTickets } from '../../../privacy/application/ports/expired-tickets.js';
import type { TicketCuts } from '../../../privacy/domain/data-retention.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { TicketStateType } from '../../domain/ticket-vocabulary.js';
import type { TicketDoc } from './ticket.schema.js';

const DONE = { state: TicketStateType.PRODUCT, statusCategory: { $in: [StatusCategory.SOLVED, StatusCategory.CLOSED] } } as const;

/**
 * The tickets whose period is over, that were not erased yet and whose data are not frozen (ADR-0191 §5). One branch for each period, every one with the keys of the index `tenantId, erasedAt, retentionStartsAt, _id`. The state is
 * asked too: a date left behind never reaches a ticket that somebody attends.
 */
export function whoseTimeIsOver({ solvedBefore, discardedBefore, products }: TicketCuts): { readonly $or: ReadonlyArray<Record<string, unknown>> } {
  const before = (instant: Date) => ({ erasedAt: null, frozenAt: null, retentionStartsAt: { $type: 'date', $lt: instant } });
  return {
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
    const rows = await this.tickets.driver.aggregate<{ _id: string; tickets: number }>({ _id: { $nin: held.map(toBinary) }, ...whoseTimeIsOver(cuts) }, [{ $group: { _id: '$state', tickets: { $sum: 1 } } }]);
    const of = (state: string): number => rows.find(({ _id }) => _id === state)?.tickets ?? 0;
    return { tickets: of(TicketStateType.PRODUCT) + of(TicketStateType.DISCARDED), discarded: of(TicketStateType.DISCARDED) };
  }

  async next(cuts: TicketCuts, held: readonly string[], limit: number): Promise<readonly string[]> {
    const found = await this.tickets.driver.find({ _id: { $nin: held.map(toBinary) }, ...whoseTimeIsOver(cuts) }, { projection: { _id: 1 }, sort: { retentionStartsAt: 1, _id: 1 }, limit });
    return found.map(({ _id }) => fromBinary(_id));
  }

  async stillDue(ticketIds: readonly string[], cuts: TicketCuts, held: readonly string[]): Promise<readonly string[]> {
    if (ticketIds.length === 0) return [];
    const over = { _id: { $nin: held.map(toBinary) }, ...whoseTimeIsOver(cuts) };
    const found = await this.tickets.driver.find({ _id: { $in: ticketIds.map(toBinary) }, $or: [{ erasedAt: { $type: 'date' } }, over] }, { projection: { _id: 1 } });
    return found.map(({ _id }) => fromBinary(_id));
  }

  async find(ticketId: string): Promise<{ readonly number: string; readonly erased: boolean } | undefined> {
    const found = await this.tickets.driver.findOne({ _id: toBinary(ticketId) }, { projection: { number: 1, erasedAt: 1 } });
    return found === null ? undefined : { number: found.number, erased: found.erasedAt instanceof Date };
  }

  /** Whether one that was erased by its period had been brought from another help desk with that `externalId`: the import does not bring it back (ADR-0191 §8). */
  async hasImport(externalId: string): Promise<boolean> {
    return (await this.tickets.driver.countDocuments({ erasedImport: { $type: 'string', $eq: externalId } })) > 0; // the type too: the index is only of the ones that have it
  }
}
