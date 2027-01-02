import type { TicketFreezer } from '../../../privacy/application/ports/freezers.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { OPEN_TICKET } from './mongo-person-tickets.js';
import type { TicketDoc } from './ticket.schema.js';

const UNMARKED = { frozenAt: null, freezesAtEnd: { $ne: true } } as const;

/**
 * Implements the privacy port `TicketFreezer` (ADR-0191 §5). It writes straight on the tickets, as an erasure does: a CLOSED one takes no change through the domain. Whether a ticket
 * is open is asked in the write itself, and each one raises the version, so whoever had read it before loses and reads the mark.
 */
export class MongoTicketFreezer implements TicketFreezer {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async freeze(ticketIds: readonly string[], at: Date): Promise<void> {
    await this.mark(ticketIds, { frozenAt: null }, at);
  }

  async goOn(ticketIds: readonly string[], at: Date): Promise<void> {
    await this.letGoOn(ticketIds, { freezesAtEnd: { $ne: true } });
    await this.mark(ticketIds, { frozenAt: null, $nor: [OPEN_TICKET] }, at);
  }

  async freezeMissing(ticketIds: readonly string[], at: Date): Promise<void> {
    await this.letGoOn(ticketIds, UNMARKED);
    await this.mark(ticketIds, { ...UNMARKED, $nor: [OPEN_TICKET] }, at);
  }

  async unfreeze(ticketIds: readonly string[]): Promise<void> {
    await this.change(ticketIds, { $or: [{ frozenAt: { $type: 'date' } }, { freezesAtEnd: true }] }, { $unset: { frozenAt: 1, freezesAtEnd: 1 } });
  }

  private mark(ticketIds: readonly string[], which: Record<string, unknown>, at: Date): Promise<void> {
    return this.change(ticketIds, which, { $set: { frozenAt: at }, $unset: { freezesAtEnd: 1 } });
  }

  private letGoOn(ticketIds: readonly string[], which: Record<string, unknown>): Promise<void> {
    return this.change(ticketIds, { ...which, ...OPEN_TICKET }, { $set: { freezesAtEnd: true }, $unset: { frozenAt: 1 } });
  }

  private async change(ticketIds: readonly string[], which: Record<string, unknown>, update: Record<string, unknown>): Promise<void> {
    if (ticketIds.length === 0) return;
    await this.tickets.updateMany({ _id: { $in: ticketIds.map(toBinary) }, erasedAt: null, ...which }, { ...update, $inc: { version: 1 } });
  }
}
