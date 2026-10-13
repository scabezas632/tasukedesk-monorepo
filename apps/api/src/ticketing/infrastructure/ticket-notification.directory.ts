import type { NotifiedTicket, NotifiedTicketDirectory } from '../../notifications/application/ports/notified-ticket.directory.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TicketAccessPolicy } from '../application/ticket-access.policy.js';
import { visibleBy } from './persistence/mongo-ticket-list.reader.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/** What a notice needs of a ticket: never its subject, its contact snapshot or a message. */
const PROJECTION = { number: 1, productId: 1, assigneeId: 1 } as const;

/**
 * Implements the notifications context's `NotifiedTicketDirectory` (SP-17) over the tickets of the tenant of the context, like `TicketTeamOwnershipReader` does for
 * products: the other context asks, ticketing answers with its own rules. Which tickets an agent sees is `TicketAccessPolicy.listScopeOf` turned into the same clause
 * the inbox applies (`visibleBy`), so a notice is hidden exactly when its ticket is gone from the agent's lists; a contract test checks it against `viewerOf`.
 */
export class TicketNotificationDirectory implements NotifiedTicketDirectory {
  private readonly policy = new TicketAccessPolicy();

  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async find(ticketId: string): Promise<Option<NotifiedTicket>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None; // not an id: no ticket, and BSON UUIDs would throw on it
    const doc = await this.tickets.findOne({ _id: toBinary(id) }, { projection: PROJECTION });
    if (doc === null) return None;
    return Some({ id, number: doc.number, productId: doc.productId === null ? null : fromBinary(doc.productId), assigneeId: doc.assigneeId === null ? null : fromBinary(doc.assigneeId) });
  }

  async visibleTo(actor: Extract<ActorRef, { type: 'AGENT' }>, ticketIds: readonly string[]): Promise<ReadonlySet<string>> {
    const ids = [...new Set(ticketIds.flatMap((id) => canonicalUuid(id) ?? []))];
    const scope = this.policy.listScopeOf(actor);
    const visible = scope === undefined ? undefined : visibleBy(scope);
    if (ids.length === 0 || visible === undefined) return new Set();
    const docs = await this.tickets.driver.find({ $and: [{ _id: { $in: ids.map(toBinary) } }, visible] }, { projection: { _id: 1 } });
    return new Set(docs.map((doc) => fromBinary(doc._id)));
  }
}
