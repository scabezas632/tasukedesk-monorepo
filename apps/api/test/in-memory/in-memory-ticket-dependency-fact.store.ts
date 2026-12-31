import { openIntervalsOf } from '../../src/analytics/application/internal-request-metrics.js';
import type { TicketDependencyFact, TicketDependencyFactIds, TicketDependencyFactStore, TicketDependencyTransition } from '../../src/analytics/application/ports/ticket-dependency-fact.store.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as `MongoTicketDependencyFactStore`: one row per dependency, per tenant, a transition once per version. */
export class InMemoryTicketDependencyFactStore implements TicketDependencyFactStore {
  private readonly rows = new TenantRows<TicketDependencyFact>();

  /** What the projection wrote, for a test to read. */
  get facts(): readonly TicketDependencyFact[] {
    return this.rows.values();
  }

  record(ids: TicketDependencyFactIds, transition: TicketDependencyTransition): Promise<void> {
    const known = this.rows.get(ids.dependencyId)?.transitions ?? [];
    const transitions = known.some((stored) => stored.version === transition.version) ? known : [...known, { ...transition }].sort((a, b) => a.version - b.version);
    this.rows.set(ids.dependencyId, { ...ids, transitions });
    return Promise.resolve();
  }

  listWaitingBetween(originProductId: string, from: Date, to: Date): Promise<readonly TicketDependencyFact[]> {
    const product = canonicalUuid(originProductId);
    if (product === undefined) return Promise.resolve([]);
    return Promise.resolve(
      this.rows.values().filter((fact) => {
        if (fact.originProductId !== product) return false;
        const intervals = openIntervalsOf(fact.transitions);
        const first = intervals[0];
        const last = intervals.at(-1);
        if (first === undefined || last === undefined) return false;
        return first.start < to && (last.end === null || last.end >= from);
      }),
    );
  }

  listReceivedBetween(dependentProductId: string, from: Date, to: Date, limit: number): Promise<readonly TicketDependencyFact[]> {
    const product = canonicalUuid(dependentProductId);
    const openedAtOf = (fact: TicketDependencyFact): Date | undefined => openIntervalsOf(fact.transitions)[0]?.start;
    const received = this.rows.values().filter((fact) => {
      const openedAt = openedAtOf(fact);
      return fact.dependentProductId === product && openedAt !== undefined && openedAt >= from && openedAt < to;
    });
    return Promise.resolve(received.sort((a, b) => (openedAtOf(a) as Date).getTime() - (openedAtOf(b) as Date).getTime()).slice(0, Math.max(limit, 0)));
  }

  firstOpenedAtOf(originProductId: string, originTicketIds: readonly string[]): Promise<ReadonlyMap<string, Date>> {
    const product = canonicalUuid(originProductId);
    const tickets = new Set(originTicketIds.flatMap((ticketId) => canonicalUuid(ticketId) ?? []));
    const first = new Map<string, Date>();
    for (const fact of this.rows.values()) {
      const openedAt = openIntervalsOf(fact.transitions)[0]?.start;
      if (fact.originProductId !== product || !tickets.has(fact.originTicketId) || openedAt === undefined) continue;
      const known = first.get(fact.originTicketId);
      if (known === undefined || openedAt < known) first.set(fact.originTicketId, openedAt);
    }
    return Promise.resolve(first);
  }

  requestedTo(originProductId: string, originTicketIds: readonly string[], dependentProductId: string): Promise<ReadonlySet<string>> {
    const origin = canonicalUuid(originProductId);
    const dependent = canonicalUuid(dependentProductId);
    const tickets = new Set(originTicketIds.flatMap((ticketId) => canonicalUuid(ticketId) ?? []));
    const asked = this.rows.values().filter((fact) => fact.originProductId === origin && fact.dependentProductId === dependent && tickets.has(fact.originTicketId));
    return Promise.resolve(new Set(asked.map((fact) => fact.originTicketId)));
  }
}
