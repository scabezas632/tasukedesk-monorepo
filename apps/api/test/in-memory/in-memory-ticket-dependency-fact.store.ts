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
}
