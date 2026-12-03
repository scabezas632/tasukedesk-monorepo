import { SlaClockState } from '../../src/shared/kernel/sla-clock.js';
import { Escalation, isOpenEscalationState, levelSlaDueKeyOf } from '../../src/escalations/domain/escalation.js';
import type { EscalationSnapshot } from '../../src/escalations/domain/escalation.js';
import type { EscalationRepository } from '../../src/escalations/domain/escalation.repository.js';
import type { ClosedEscalationPage, ClosedEscalationQueuePage, EscalationQueuePage, EscalationQueueReader, EscalationQueueRow, HelpDeskCount, HelpDeskEscalationPage, QueueCount, QueuePosition, QueueScope, StateCount } from '../../src/escalations/application/ports/escalation-queue.reader.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { canonicalUuid } from '../../src/shared/kernel/uuid.js';
import { TenantRows } from './tenant-rows.js';

/** The row of a queue, as the Mongo reader projects it. */
export const queueRowOf = (snapshot: EscalationSnapshot): EscalationQueueRow => {
  const leg = snapshot.legs[snapshot.legs.length - 1]!;
  return {
    id: snapshot.id,
    productId: snapshot.productId,
    ticketIds: snapshot.tickets.map((link) => link.ticketId),
    ownerTeamId: snapshot.ownerTeamId,
    state: snapshot.state,
    teamId: leg.teamId,
    level: leg.level,
    takerId: leg.takenBy,
    redirectCount: snapshot.legs.length - 1,
    openedAt: snapshot.openedAt,
    legStartedAt: leg.startedAt,
    levelSla: leg.sla,
    levelSlaDueKey: levelSlaDueKeyOf(snapshot),
    closedAt: snapshot.closure?.at ?? null,
  };
};

/** The queues' order on the due key, the nearest first, then the id in `direction` (`-1`: newest first), as the store's keyset reads it. */
const byDueKey =
  (direction: 1 | -1) =>
  (a: EscalationQueueRow, b: EscalationQueueRow): number =>
    a.levelSlaDueKey.getTime() - b.levelSlaDueKey.getTime() || direction * a.id.localeCompare(b.id);

/** Whether the row comes after `after` in that order. */
const isAfter = (row: EscalationQueueRow, after: QueuePosition, direction: 1 | -1): boolean => {
  const [due, last] = [row.levelSlaDueKey.getTime(), after.dueKey.getTime()];
  return due > last || (due === last && direction * row.id.localeCompare(after.id) > 0);
};

/** Whether the row is at one of the teams of the scope, or at any team of its product (ADR-0129 §6). `teamIds` that are not UUIDs match nothing. */
const inScope = (row: EscalationQueueRow, scope: QueueScope): boolean => {
  if ('productId' in scope) return canonicalUuid(scope.productId) === row.productId;
  const teamIds = scope.teamIds.map((teamId) => canonicalUuid(teamId));
  return !teamIds.includes(undefined) && teamIds.includes(row.teamId); // one that is no id reads nothing, as in the store
};

/** ADR-0134 §1: whether the agent holds the current leg (assigned or taken); any row without a holder asked. One that is no id holds nothing, as in the store. */
const holds = (row: EscalationQueueRow, holderId: string | undefined): boolean => holderId === undefined || (canonicalUuid(holderId) !== undefined && row.takerId === canonicalUuid(holderId));

/** The newest closed first: when it closed, then the id. */
const closedAtOf = (row: EscalationQueueRow): number => row.closedAt?.getTime() ?? 0;
const byClosing = (a: EscalationQueueRow, b: EscalationQueueRow): number => closedAtOf(b) - closedAtOf(a) || b.id.localeCompare(a.id);
const isAfterClosing = (row: EscalationQueueRow, after: { readonly closedAt: Date; readonly id: string }): boolean =>
  closedAtOf(row) < after.closedAt.getTime() || (closedAtOf(row) === after.closedAt.getTime() && row.id < after.id);

/** Same contract as the Mongo repository and queue reader, in the tenant of the test context (ADR-0030). */
export class InMemoryEscalationRepository implements EscalationRepository, EscalationQueueReader {
  private readonly rows = new TenantRows<EscalationSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Escalation>> {
    const canonical = canonicalUuid(id);
    const row = canonical === undefined ? undefined : this.rows.get(canonical);
    return Promise.resolve(row === undefined ? None : Some(Escalation.fromSnapshot(row)));
  }

  findByTicket(ticketId: string): Promise<Escalation[]> {
    const id = canonicalUuid(ticketId);
    const rows = id === undefined ? [] : this.rows.values().filter((row) => row.tickets.some((link) => link.ticketId === id));
    return Promise.resolve(rows.sort((a, b) => a.id.localeCompare(b.id)).map((row) => Escalation.fromSnapshot(row)));
  }

  save(escalation: Escalation): Promise<Result<void, ConcurrencyError>> {
    const snapshot = escalation.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Escalation', snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...escalation.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  findIdsWithLevelSlaRunningSince(productId: string, before: Date, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return Promise.resolve([]);
    const runs = (row: EscalationSnapshot): boolean =>
      row.legs.some((leg) => leg.sla !== null && [leg.sla.take, leg.sla.resolve].some((clock) => clock !== null && clock.state === 'RUNNING' && clock.since < before));
    const ids = this.rows
      .values()
      .filter((row) => row.productId === id && (after === undefined || row.id > after) && runs(row))
      .map((row) => row.id)
      .sort();
    return Promise.resolve(ids.slice(0, limit));
  }

  findIdsTakenBy(agentId: string, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(agentId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return Promise.resolve([]);
    const worked = (row: EscalationSnapshot): boolean => row.state === 'PENDING' || row.state === 'IN_PROGRESS' || row.state === 'AWAITING_INFORMATION';
    const ids = this.rows
      .values()
      .filter((row) => (after === undefined || row.id > after) && worked(row) && row.legs.some((leg) => leg.takenBy === id))
      .map((row) => row.id)
      .sort()
      .slice(0, limit);
    return Promise.resolve(ids);
  }

  findIdsWithLevelSlaSwitchPending(productId: string, enabled: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return Promise.resolve([]);
    const pending = (row: EscalationSnapshot): boolean => isOpenEscalationState(row.state) && row.legs.some((leg) => leg.sla !== null) && row.levelSlaSuspended === enabled;
    const ids = this.rows
      .values()
      .filter((row) => row.productId === id && (after === undefined || row.id > after) && pending(row))
      .map((row) => row.id)
      .sort();
    return Promise.resolve(ids.slice(0, limit));
  }

  findIdsWithTakeSwitchPending(productId: string, unmeasuredTeamIds: readonly string[], limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return Promise.resolve([]);
    const off = new Set(unmeasuredTeamIds.flatMap((teamId) => canonicalUuid(teamId) ?? []));
    // The current leg only: the same condition as `Escalation.followTakeSwitch`.
    const pending = (row: EscalationSnapshot): boolean => {
      const leg = row.legs.at(-1);
      const take = leg?.sla?.take ?? null;
      if (!isOpenEscalationState(row.state) || leg === undefined || leg.sla === null || take === null || leg.takenAt !== null || take.metAt !== null || take.state === SlaClockState.STOPPED) return false;
      return off.has(leg.teamId) !== leg.sla.takeSuspended;
    };
    const ids = this.rows
      .values()
      .filter((row) => row.productId === id && (after === undefined || row.id > after) && pending(row))
      .map((row) => row.id)
      .sort();
    return Promise.resolve(ids.slice(0, limit));
  }

  page(query: EscalationQueuePage): Promise<EscalationQueueRow[]> {
    const afterId = query.after === undefined ? undefined : canonicalUuid(query.after.id);
    if (query.after !== undefined && afterId === undefined) return Promise.resolve([]);
    const after = query.after === undefined || afterId === undefined ? undefined : { dueKey: query.after.dueKey, id: afterId };
    const rows = this.rows
      .values()
      .map(queueRowOf)
      .filter((row) => inScope(row, query.scope) && holds(row, query.holderId) && query.states.includes(row.state) && (after === undefined || isAfter(row, after, -1)))
      .sort(byDueKey(-1));
    return Promise.resolve(rows.slice(0, query.limit + 1));
  }

  closedQueuePage(query: ClosedEscalationQueuePage): Promise<EscalationQueueRow[]> {
    const afterId = query.after === undefined ? undefined : canonicalUuid(query.after.id);
    if (query.after !== undefined && afterId === undefined) return Promise.resolve([]);
    const after = query.after === undefined || afterId === undefined ? undefined : { closedAt: query.after.closedAt, id: afterId };
    const rows = this.rows
      .values()
      .map(queueRowOf)
      .filter((row) => inScope(row, query.scope) && holds(row, query.holderId) && query.states.includes(row.state) && (after === undefined || isAfterClosing(row, after)))
      .sort(byClosing);
    return Promise.resolve(rows.slice(0, query.limit + 1));
  }

  countQueue(query: QueueCount): Promise<StateCount[]> {
    const rows = this.rows.values().map(queueRowOf).filter((row) => inScope(row, query.scope) && holds(row, query.holderId));
    return Promise.resolve(query.states.map((state) => ({ state, count: Math.min(rows.filter((row) => row.state === state).length, query.cap) })));
  }

  countHelpDesk(query: HelpDeskCount): Promise<StateCount[]> {
    const openedBy = query.openedBy === undefined ? undefined : canonicalUuid(query.openedBy);
    if (query.openedBy !== undefined && openedBy === undefined) return Promise.resolve(query.states.map((state) => ({ state, count: 0 })));
    const rows = this.rows
      .values()
      .filter((row) => openedBy === undefined || row.openedBy === openedBy)
      .map(queueRowOf)
      .filter((row) => query.ownerTeamIds.includes(row.ownerTeamId) && (query.ticketIds === undefined || row.ticketIds.some((id) => query.ticketIds?.includes(id))));
    return Promise.resolve(query.states.map((state) => ({ state, count: Math.min(rows.filter((row) => row.state === state).length, query.cap) })));
  }

  helpDeskPage(query: HelpDeskEscalationPage): Promise<EscalationQueueRow[]> {
    const rank = (row: EscalationQueueRow): number => (row.state === 'AWAITING_INFORMATION' ? 0 : 1);
    const afterRank = query.after === undefined ? -1 : query.after.awaiting ? 0 : 1;
    const openedBy = query.openedBy === undefined ? undefined : canonicalUuid(query.openedBy);
    if (query.openedBy !== undefined && openedBy === undefined) return Promise.resolve([]);
    const rows = this.rows
      .values()
      .filter((row) => openedBy === undefined || row.openedBy === openedBy)
      .map(queueRowOf)
      .filter((row) => query.ownerTeamIds.includes(row.ownerTeamId) && query.states.includes(row.state))
      .filter((row) => query.ticketIds === undefined || row.ticketIds.some((id) => query.ticketIds?.includes(id)))
      .filter((row) => query.after === undefined || rank(row) > afterRank || (rank(row) === afterRank && isAfter(row, query.after, 1)))
      .sort((a, b) => rank(a) - rank(b) || byDueKey(1)(a, b));
    return Promise.resolve(rows.slice(0, query.limit + 1));
  }

  closedPage(query: ClosedEscalationPage): Promise<EscalationQueueRow[]> {
    const openedBy = query.openedBy === undefined ? undefined : canonicalUuid(query.openedBy);
    const afterId = query.after === undefined ? undefined : canonicalUuid(query.after.id);
    if ((query.openedBy !== undefined && openedBy === undefined) || (query.after !== undefined && afterId === undefined)) return Promise.resolve([]);
    const after = query.after === undefined || afterId === undefined ? undefined : { closedAt: query.after.closedAt, id: afterId };
    const rows = this.rows
      .values()
      .filter((row) => openedBy === undefined || row.openedBy === openedBy)
      .map(queueRowOf)
      .filter((row) => query.ownerTeamIds.includes(row.ownerTeamId) && query.states.includes(row.state))
      .filter((row) => query.ticketIds === undefined || row.ticketIds.some((id) => query.ticketIds?.includes(id)))
      .filter((row) => after === undefined || isAfterClosing(row, after))
      .sort(byClosing);
    return Promise.resolve(rows.slice(0, query.limit + 1));
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }

  snapshots(): EscalationSnapshot[] {
    return this.rows.values().map((row) => Escalation.fromSnapshot(row).toSnapshot());
  }
}
