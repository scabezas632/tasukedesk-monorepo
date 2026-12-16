import { MCP_OAUTH_CLIENT_IDS } from '@tasuke/contracts';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { isPermanentWriteError } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { safeErrorCode } from '../../../shared/infrastructure/safe-error-code.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { isPageLimit } from '../../application/ports/ticket-activity.store.js';
import type { TicketActivityPageCriteria, TicketActivityStore } from '../../application/ports/ticket-activity.store.js';
import { escalationOf } from '../../application/ticket-activity.js';
import type { TicketActivityActor, TicketActivityEntry, TicketActivityFact } from '../../application/ticket-activity.js';
import type { TicketActivityDoc } from './ticket-activity.schema.js';

/** Every value of a filter is an id; one that is not (a bug or a stray value) matches nothing instead of throwing in BSON. */
const binaryOf = (value: string) => {
  const id = canonicalUuid(value);
  return id === undefined ? undefined : toBinary(id);
};

/**
 * The fields a line written before they existed reads as: an SLA mark stored before its target travelled has none, and a release stored before ADR-0071 was
 * the system's (nobody released it).
 */
function defaultsOf(type: string): Record<string, null> {
  if (type === 'SLA_AT_RISK' || type === 'SLA_BREACHED') return { targetMinutes: null };
  return type === 'ESCALATION_RELEASED' ? { releasedBy: null } : {};
}

/** A stored client id that is no longer a known OAuth client reads as no mark, so the page still validates (ADR-0156 §11). */
const knownClientOf = (stored: string | undefined) => MCP_OAUTH_CLIENT_IDS.find((client) => client === stored);

const toDomain = (doc: TicketActivityDoc): TicketActivityEntry => {
  const via = knownClientOf(doc.actor.viaMcpClient);
  return {
    ticketId: fromBinary(doc.ticketId),
    eventId: fromBinary(doc.eventId),
    occurredAt: doc.occurredAt,
    actor: { type: doc.actor.type as TicketActivityActor['type'], id: doc.actor.id ?? null, ...(via === undefined ? {} : { viaMcpClient: via }) }, // written from a TicketActivityActor; none before ADR-0156
    fact: { type: doc.type, ...defaultsOf(doc.type), ...doc.facts } as TicketActivityFact, // written from a TicketActivityFact
  };
};

/** The fields of a fact but its type, as the document keeps them: ids, codes, numbers, `null`, and for `SATISFACTION_RATED` only the enriched strings ADR-0086 §8 allows in activity. */
const factsOf = (fact: TicketActivityFact): Record<string, string | number | null | string[]> =>
  Object.fromEntries(Object.entries(fact).filter(([key]) => key !== 'type'));

/**
 * `ticket_activity` in MongoDB, always through the tenant chokepoint (ADR-0030). Appends join the ambient transaction (the inbox's of the projection), so a line
 * and the inbox row of its event commit together. The page goes through the driver collection: Mongoose cannot compare a BSON UUID with `$lt`, and the keyset
 * needs it on `eventId`.
 */
export class MongoTicketActivityStore implements TicketActivityStore {
  constructor(private readonly lines: TenantScopedCollection<TicketActivityDoc>) {}

  /**
   * An upsert on (ticket, event) per line: a redelivered event matches and inserts nothing, and the unique index makes a concurrent duplicate fail (then the
   * retry matches). A write the server will reject on every attempt becomes a `PermanentHandlerError`, so the dispatcher fails the event at once instead of
   * retrying a poison event up to its limit.
   */
  async append(entries: readonly TicketActivityEntry[]): Promise<void> {
    try {
      for (const entry of entries) {
        const escalationId = escalationOf(entry.fact);
        await this.lines.updateOne(
          { ticketId: toBinary(entry.ticketId), eventId: toBinary(entry.eventId) },
          {
            $setOnInsert: {
              type: entry.fact.type,
              occurredAt: entry.occurredAt,
              actor: { type: entry.actor.type, id: entry.actor.id, ...(entry.actor.viaMcpClient === undefined ? {} : { viaMcpClient: entry.actor.viaMcpClient }) },
              escalationId: escalationId === null ? null : toBinary(escalationId),
              facts: factsOf(entry.fact),
            },
          },
          { upsert: true },
        );
      }
    } catch (error) {
      if (!isPermanentWriteError(error)) throw error;
      throw new PermanentHandlerError('The ticket activity line was rejected by storage', safeErrorCode(error), { cause: error });
    }
  }

  async page(criteria: TicketActivityPageCriteria): Promise<readonly TicketActivityEntry[]> {
    const ticketId = binaryOf(criteria.ticketId);
    const after = criteria.after === undefined ? undefined : binaryOf(criteria.after.eventId);
    // A limit of 0 is "no limit" to the driver and a negative one is a single batch: neither may ever reach it.
    if (!isPageLimit(criteria.limit) || ticketId === undefined || (criteria.after !== undefined && after === undefined)) return [];
    // ADR-0067 §4: the visibility is part of the filter, never applied after reading a page.
    const readable = [null, ...criteria.escalationIds.flatMap((id) => binaryOf(id) ?? [])];
    const older = criteria.after === undefined || after === undefined ? [] : [{ $or: [{ occurredAt: { $lt: criteria.after.occurredAt } }, { occurredAt: criteria.after.occurredAt, eventId: { $lt: after } }] }];
    const docs = await this.lines.driver.find({ ticketId, $and: [{ escalationId: { $in: readable } }, ...older] }, { sort: { occurredAt: -1, eventId: -1 }, limit: criteria.limit });
    return docs.map(toDomain);
  }

  async escalationIdsOf(ticketId: string): Promise<readonly string[]> {
    const id = binaryOf(ticketId);
    if (id === undefined) return [];
    // A ticket's history names a handful of escalations: its lines that name one are read by the ticket's index, projecting the escalation only.
    const docs = await this.lines.driver.find({ ticketId: id, escalationId: { $ne: null } }, { projection: { escalationId: 1 } });
    return [...new Set(docs.flatMap((doc) => (doc.escalationId === null ? [] : [fromBinary(doc.escalationId)])))];
  }
}
