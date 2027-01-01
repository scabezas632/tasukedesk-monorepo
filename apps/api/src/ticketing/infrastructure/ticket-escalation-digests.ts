import mongoose, { mongo } from 'mongoose';
import type { EscalationTicketCustomer, EscalationTicketDigest, EscalationTicketDigests, EscalationTicketPriority, EscalationTicketSlaFacts } from '../../escalations/application/ports/escalation-ticket-digests.js';
import { SlaReadUnavailableError } from '../../escalations/application/ports/sla-read-unavailable.error.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import { isFrozenData } from '../../shared/kernel/frozen-data.js';
import { isStatusCategory } from '../../shared/kernel/status-category.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { TicketDoc } from './persistence/ticket.schema.js';

/**
 * R3 review: a failure of the store or of a transport, never a bug: an error of the MongoDB driver (unreachable, timed out, refused), Mongoose finding no
 * server to select or giving up on an operation it buffered while disconnected (a plain `MongooseError`, told apart only by its message), or a failed fetch.
 * The adapter translates it into `SlaReadUnavailableError`, the one failure the level clocks degrade on; anything else (a cast or validation error of Mongoose
 * included) surfaces as it is.
 */
const isStoreFailure = (error: unknown): boolean =>
  error instanceof mongo.MongoError ||
  error instanceof mongoose.Error.MongooseServerSelectionError ||
  (error instanceof mongoose.Error && error.name === 'MongooseError' && /buffering timed out/.test(error.message)) ||
  (error instanceof TypeError && error.message === 'fetch failed');

/**
 * What a list of escalations shows of a ticket: its status category and whether it was discarded (ADR-0076 §3), its topic and tags (ADR-0155) and whether its data are frozen
 * (ADR-0191 §5), never its contact or a message.
 */
const PROJECTION = { number: 1, priority: 1, 'pii.subject': 1, 'pii.excerpt': 1, statusCategory: 1, 'discard.discardedAt': 1, topicId: 1, tagIds: 1, frozenAt: 1, erasedAt: 1 } as const;

/**
 * Implements the escalations context's `EscalationTicketDigests` over the tickets of the tenant of the context, in one read for a whole page (like
 * `TicketNotificationDirectory` does for the notifications). Who may read them is the escalations' policy: it asks only for the tickets of escalations the actor reads.
 */
export class TicketEscalationDigests implements EscalationTicketDigests {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async digestsOf(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketDigest>> {
    const ids = [...new Set(ticketIds.flatMap((id) => canonicalUuid(id) ?? []))]; // not an id: no ticket, and BSON UUIDs would throw on it
    if (ids.length === 0) return new Map();
    const docs = await this.tickets.find({ _id: { $in: ids.map(toBinary) } }, { projection: PROJECTION });
    const found = new Map(docs.map((doc) => [fromBinary(doc._id), doc] as const));
    // In the order asked; a ticket stored before ADR-0039 has no `pii`: no subject, no excerpt.
    return new Map(
      ids.flatMap((id) => {
        const doc = found.get(id);
        if (doc === undefined) return [];
        return [
          [
            id,
            {
              id,
              number: doc.number,
              subject: doc.pii?.subject ?? null,
              excerpt: doc.pii?.excerpt ?? '',
              priority: doc.priority as EscalationTicketPriority,
              statusCategory: doc.statusCategory !== null && isStatusCategory(doc.statusCategory) ? doc.statusCategory : null,
              discarded: doc.discard !== null && doc.discard !== undefined,
              topicId: doc.topicId === null || doc.topicId === undefined ? null : fromBinary(doc.topicId),
              tagIds: (doc.tagIds ?? []).map(fromBinary), // a ticket stored before ADR-0091 has none
              ...(isFrozenData(doc) ? { frozenAt: doc.frozenAt as Date } : {}),
            },
          ] as const,
        ];
      }),
    );
  }

  /**
   * ADR-0060: the priority and the company of the snapshot of one ticket, for the level clocks of its escalations; never the contact itself. A store that cannot
   * answer is `SlaReadUnavailableError` (R3 review).
   */
  async slaFactsOf(ticketId: string): Promise<EscalationTicketSlaFacts | undefined> {
    const id = canonicalUuid(ticketId);
    return id === undefined ? undefined : (await this.slaFactsOfMany([id])).get(id);
  }

  /** ADR-0066 §3: the SLA facts of several tickets in one read, by canonical id, in the order asked; unknown ids are left out. */
  async slaFactsOfMany(ticketIds: readonly string[]): Promise<ReadonlyMap<string, EscalationTicketSlaFacts>> {
    const ids = [...new Set(ticketIds.flatMap((id) => canonicalUuid(id) ?? []))]; // not an id: no ticket, and BSON UUIDs would throw on it
    if (ids.length === 0) return new Map();
    let docs: TicketDoc[];
    try {
      docs = await this.tickets.find({ _id: { $in: ids.map(toBinary) } }, { projection: { priority: 1, 'contact.companyId': 1 } });
    } catch (error) {
      if (isStoreFailure(error)) throw new SlaReadUnavailableError({ cause: error }); // the clocks degrade on it; anything else is a bug and surfaces
      throw error;
    }
    const found = new Map(docs.map((doc) => [fromBinary(doc._id), doc] as const));
    return new Map(
      ids.flatMap((id) => {
        const doc = found.get(id);
        if (doc === undefined) return [];
        // A stored ticket without a company in its snapshot (or without the snapshot, storage we did not write) has none: never a fault for the clocks.
        const companyId = (doc.contact as Partial<TicketDoc['contact']> | undefined)?.companyId ?? null;
        return [[id, { priority: doc.priority as EscalationTicketPriority, companyId: companyId === null ? null : fromBinary(companyId) }] as const];
      }),
    );
  }

  /** R3 review: the contact of the ticket and the company of its snapshot, ids only, for the escalation opened on it. */
  async customerOf(ticketId: string): Promise<EscalationTicketCustomer | undefined> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return undefined;
    const [doc] = await this.tickets.find({ _id: toBinary(id) }, { projection: { contactId: 1, 'contact.companyId': 1 } });
    if (doc === undefined) return undefined;
    const contactId = (doc as Partial<Pick<TicketDoc, 'contactId'>>).contactId ?? null;
    const companyId = (doc.contact as Partial<TicketDoc['contact']> | undefined)?.companyId ?? null;
    return { contactId: contactId === null ? null : fromBinary(contactId), companyId: companyId === null ? null : fromBinary(companyId) };
  }
}
