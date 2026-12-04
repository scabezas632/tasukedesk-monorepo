import type { NotifiedTicket, NotifiedTicketDirectory } from '../../notifications/application/ports/notified-ticket.directory.js';
import type { EscalatedTeamsReader } from '../application/ports/escalated-teams.reader.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { TicketAccessPolicy } from '../application/ticket-access.policy.js';
import { visibleBy } from './persistence/mongo-ticket-list.reader.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * What a notice needs of a ticket: never its subject, the personal data of its contact snapshot or a message (only the ids of the contact and the company, and the
 * due instants of the customer SLA clocks).
 */
const PROJECTION = { number: 1, productId: 1, ownerTeamId: 1, assigneeId: 1, contactId: 1, 'contact.companyId': 1, 'sla.firstResponse.dueAt': 1, 'sla.resolution.dueAt': 1 } as const;

/**
 * Implements the notifications context's `NotifiedTicketDirectory` (SP-17) over the tickets of the tenant of the context, like `TicketTeamOwnershipReader` does for
 * products: the other context asks, ticketing answers with its own rules. Which tickets an agent sees is `TicketAccessPolicy.listScopeOf` turned into the same clause
 * the inbox applies (`visibleBy`), so a notice is hidden exactly when its ticket is gone from the agent's lists; a contract test checks it against `readerOf`.
 */
export class TicketNotificationDirectory implements NotifiedTicketDirectory {
  private readonly policy = new TicketAccessPolicy();

  constructor(
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    /** ADR-0055 §6: the teams an escalation of a ticket is at read it, so their notices of it stay visible. Without it, only `visibleBy` decides. */
    private readonly escalations?: EscalatedTeamsReader,
  ) {}

  async find(ticketId: string): Promise<Option<NotifiedTicket>> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return None; // not an id: no ticket, and BSON UUIDs would throw on it
    const doc = await this.tickets.findOne({ _id: toBinary(id) }, { projection: PROJECTION });
    if (doc === null) return None;
    return Some({
      id,
      number: doc.number,
      productId: doc.productId === null ? null : fromBinary(doc.productId),
      ownerTeamId: doc.ownerTeamId === null ? null : fromBinary(doc.ownerTeamId),
      assigneeId: doc.assigneeId === null ? null : fromBinary(doc.assigneeId),
      contactId: fromBinary(doc.contactId),
      companyId: doc.contact.companyId == null ? null : fromBinary(doc.contact.companyId),
      slaDueAt: { FIRST_RESPONSE: doc.sla?.firstResponse?.dueAt ?? null, RESOLUTION: doc.sla?.resolution?.dueAt ?? null },
    });
  }

  async visibleTo(actor: Extract<ActorRef, { type: 'AGENT' }>, ticketIds: readonly string[]): Promise<ReadonlySet<string>> {
    const ids = [...new Set(ticketIds.flatMap((id) => canonicalUuid(id) ?? []))];
    if (ids.length === 0) return new Set();
    const scope = this.policy.listScopeOf(actor);
    const visible = scope === undefined ? undefined : visibleBy(scope);
    const seen = visible === undefined ? [] : await this.tickets.driver.find({ $and: [{ _id: { $in: ids.map(toBinary) } }, visible] }, { projection: { _id: 1 } });
    const found = new Set(seen.map((doc) => fromBinary(doc._id)));
    return new Set([...found, ...(await this.escalatedTo(actor, ids.filter((id) => !found.has(id))))]);
  }

  /** The tickets an escalation of which is at a team of the agent, among those of a product where they hold a role (`TicketAccessPolicy.readerOf`). */
  private async escalatedTo(actor: Extract<ActorRef, { type: 'AGENT' }>, ids: readonly string[]): Promise<readonly string[]> {
    const products = actor.memberships.map((membership) => membership.productId);
    if (this.escalations === undefined || ids.length === 0 || actor.teamIds.length === 0 || products.length === 0) return [];
    const escalated = [...(await this.escalations.ticketsEscalatedTo(actor.teamIds, ids))];
    if (escalated.length === 0) return [];
    const docs = await this.tickets.driver.find({ _id: { $in: escalated.map(toBinary) }, productId: { $in: products.map(toBinary) } }, { projection: { _id: 1 } });
    return docs.map((doc) => fromBinary(doc._id));
  }
}
