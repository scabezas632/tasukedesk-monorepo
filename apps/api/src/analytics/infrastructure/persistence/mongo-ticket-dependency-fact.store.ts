import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { openIntervalsOf } from '../../application/internal-request-metrics.js';
import type {
  TicketDependencyFact,
  TicketDependencyFactIds,
  TicketDependencyFactStore,
  TicketDependencyTransition,
  TicketDependencyTransitionKind,
} from '../../application/ports/ticket-dependency-fact.store.js';
import type { TicketDependencyFactDoc, TicketDependencyTransitionDoc } from './ticket-dependency-fact.schema.js';

const toTransition = (doc: TicketDependencyTransitionDoc): TicketDependencyTransition => ({ kind: doc.kind as TicketDependencyTransitionKind, at: new Date(doc.at), version: doc.version });

const toFact = (doc: TicketDependencyFactDoc): TicketDependencyFact => ({
  dependencyId: fromBinary(doc._id),
  originTicketId: fromBinary(doc.originTicketId),
  originProductId: fromBinary(doc.originProductId),
  dependentTicketId: fromBinary(doc.dependentTicketId),
  dependentProductId: fromBinary(doc.dependentProductId),
  transitions: doc.transitions.map(toTransition),
});

/** The dependencies of a period in the store's filter (the tenant is added by the chokepoint), served by the `tenantId + originProductId + openedAt` index. */
export const waitingFilter = (originProductId: string, from: Date, to: Date): Record<string, unknown> => ({
  originProductId: toBinary(originProductId),
  openedAt: { $lt: to },
  $or: [{ closedAt: null }, { closedAt: { $gte: from } }],
});

/** The dependencies on tickets of a product first opened in a period, served by the `tenantId + dependentProductId + openedAt` index (ADR-0192 §5). */
export const receivedFilter = (dependentProductId: string, from: Date, to: Date): Record<string, unknown> => ({
  dependentProductId: toBinary(dependentProductId),
  openedAt: { $gte: from, $lt: to },
});

/** The opened dependencies of some tickets of a product, served by the same index: a product has few internal requests, and `openedAt` leaves out the rows without one. */
export const openedOfTicketsFilter = (originProductId: string, originTicketIds: readonly string[]): Record<string, unknown> => ({
  originProductId: toBinary(originProductId),
  openedAt: { $type: 'date' },
  originTicketId: { $in: originTicketIds.map(toBinary) },
});

/** The dependencies of some tickets of a product on another one, served by the same index through its `originProductId` prefix. */
export const requestedToFilter = (originProductId: string, originTicketIds: readonly string[], dependentProductId: string): Record<string, unknown> => ({
  originProductId: toBinary(originProductId),
  originTicketId: { $in: originTicketIds.map(toBinary) },
  dependentProductId: toBinary(dependentProductId),
});

/** `ticket_dependency_facts` (ADR-0110 §6). Every write is keyed by the dependency id and a transition by its version, so a redelivered or reordered event converges on the same row. */
export class MongoTicketDependencyFactStore implements TicketDependencyFactStore {
  constructor(private readonly facts: TenantScopedCollection<TicketDependencyFactDoc>) {}

  async record(ids: TicketDependencyFactIds, transition: TicketDependencyTransition): Promise<void> {
    const _id = toBinary(ids.dependencyId);
    // The row first, so any event may be the first to arrive...
    await this.facts.updateOne(
      { _id },
      {
        $setOnInsert: {
          originTicketId: toBinary(ids.originTicketId),
          originProductId: toBinary(ids.originProductId),
          dependentTicketId: toBinary(ids.dependentTicketId),
          dependentProductId: toBinary(ids.dependentProductId),
          transitions: [],
          openedAt: null,
          closedAt: null,
        },
      },
      { upsert: true },
    );
    // ...then the transition, once per version, kept in version order...
    const doc = await this.facts.findOneAndUpdate(
      { _id, 'transitions.version': { $ne: transition.version } },
      { $push: { transitions: { $each: [{ kind: transition.kind, at: transition.at, version: transition.version }], $sort: { version: 1 } } } },
    );
    if (doc === null) return; // a redelivery: this version is already there
    // ...and the instants the index of a period reads, derived from all of them.
    const intervals = openIntervalsOf(doc.transitions.map(toTransition));
    await this.facts.updateOne({ _id }, { $set: { openedAt: intervals[0]?.start ?? null, closedAt: intervals.at(-1)?.end ?? null } });
  }

  async listWaitingBetween(originProductId: string, from: Date, to: Date): Promise<readonly TicketDependencyFact[]> {
    const product = canonicalUuid(originProductId);
    if (product === undefined) return [];
    return (await this.facts.find(waitingFilter(product, from, to))).map(toFact);
  }

  async listReceivedBetween(dependentProductId: string, from: Date, to: Date, limit: number): Promise<readonly TicketDependencyFact[]> {
    const product = canonicalUuid(dependentProductId);
    if (product === undefined || limit < 1) return [];
    return (await this.facts.find(receivedFilter(product, from, to), { sort: { openedAt: 1 }, limit })).map(toFact);
  }

  async firstOpenedAtOf(originProductId: string, originTicketIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
    const product = canonicalUuid(originProductId);
    const tickets = originTicketIds.flatMap((ticketId) => canonicalUuid(ticketId) ?? []);
    const first = new Map<string, Date>();
    if (product === undefined || tickets.length === 0) return first;
    const docs = await this.facts.find(openedOfTicketsFilter(product, tickets), { projection: { originTicketId: 1, openedAt: 1 } });
    for (const doc of docs) {
      if (doc.openedAt === null) continue;
      const ticketId = fromBinary(doc.originTicketId);
      const openedAt = new Date(doc.openedAt);
      const known = first.get(ticketId);
      if (known === undefined || openedAt < known) first.set(ticketId, openedAt);
    }
    return first;
  }

  async requestedTo(originProductId: string, originTicketIds: readonly string[], dependentProductId: string): Promise<ReadonlySet<string>> {
    const origin = canonicalUuid(originProductId);
    const dependent = canonicalUuid(dependentProductId);
    const tickets = originTicketIds.flatMap((ticketId) => canonicalUuid(ticketId) ?? []);
    if (origin === undefined || dependent === undefined || tickets.length === 0) return new Set();
    const docs = await this.facts.find(requestedToFilter(origin, tickets, dependent), { projection: { originTicketId: 1 } });
    return new Set(docs.map((doc) => fromBinary(doc.originTicketId)));
  }
}
