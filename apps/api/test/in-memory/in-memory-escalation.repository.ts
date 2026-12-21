import { NO_LEVEL_SLA_DUE } from '../../src/escalations/domain/level-sla.js';
import { SlaClockState } from '../../src/shared/kernel/sla-clock.js';
import { CLOSED_ESCALATION_STATES, Escalation, isOpenEscalationState, OPEN_ESCALATION_STATES, levelSlaAtRiskAtOf, levelSlaBreachAtOf, levelSlaDueKeyOf } from '../../src/escalations/domain/escalation.js';
import type { EscalationSnapshot } from '../../src/escalations/domain/escalation.js';
import type { EscalationRepository } from '../../src/escalations/domain/escalation.repository.js';
import { ESCALATION_STATE_ORDER } from '../../src/escalations/application/ports/escalation-queue.reader.js';
import type { EscalationOrderCopies, FirstTicketCopy } from '../../src/escalations/application/ports/escalation-order-copies.js';
import type { EscalationQueueOrderRepairs } from '../../src/escalations/application/ports/escalation-queue-order-repairs.js';
import type { SortedEscalationPage, SortedParties, SortedPosition, SortedSource } from '../../src/escalations/application/ports/escalation-queue.reader.js';
import type { ClosedEscalationPage, ClosedEscalationQueuePage, EscalationQueuePage, EscalationQueueReader, EscalationSlaFilter, EscalationQueueRow, HelpDeskCount, HelpDeskEscalationPage, QueueCount, QueuePosition, QueueScope, StateCount } from '../../src/escalations/application/ports/escalation-queue.reader.js';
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

/**
 * ADR-0161 §8: whether the escalation passes the SLA filter, with the very instants the Mongo store keeps (`levelSlaBreachAtOf`, `levelSlaAtRiskAtOf`): breached is a
 * breach instant at or before `now`; at risk an at-risk instant at or before it and no breach by then. Everything passes without a filter.
 */
const passesSla = (snapshot: EscalationSnapshot, filter: EscalationSlaFilter | undefined): boolean => {
  if (filter === undefined) return true;
  const [now, breach, risk] = [filter.now.getTime(), levelSlaBreachAtOf(snapshot)?.getTime(), levelSlaAtRiskAtOf(snapshot)?.getTime()];
  const breached = breach !== undefined && breach <= now;
  return filter.kind === 'breached' ? breached : risk !== undefined && risk <= now && !breached;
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

/** The tuple of the order of a sorted list (ADR-0161 §9). */
interface SortKey extends Omit<SortedPosition, 'value'> {
  readonly value: number | string | null;
}

/** Same contract as the Mongo repository and queue reader, in the tenant of the test context (ADR-0030). */
export class InMemoryEscalationRepository implements EscalationRepository, EscalationQueueReader, EscalationOrderCopies, EscalationQueueOrderRepairs {
  private readonly rows = new TenantRows<EscalationSnapshot>();
  private readonly copies = new TenantRows<FirstTicketCopy & { readonly id: string }>();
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
      .filter((row) => passesSla(row, query.sla))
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
    const rows = this.rows.values().filter((row) => passesSla(row, query.sla)).map(queueRowOf).filter((row) => inScope(row, query.scope) && holds(row, query.holderId));
    return Promise.resolve(query.states.map((state) => ({ state, count: Math.min(rows.filter((row) => row.state === state).length, query.cap) })));
  }

  countHelpDesk(query: HelpDeskCount): Promise<StateCount[]> {
    const openedBy = query.openedBy === undefined ? undefined : canonicalUuid(query.openedBy);
    if (query.openedBy !== undefined && openedBy === undefined) return Promise.resolve(query.states.map((state) => ({ state, count: 0 })));
    const rows = this.rows
      .values()
      .filter((row) => (openedBy === undefined || row.openedBy === openedBy) && passesSla(row, query.sla))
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
      .filter((row) => (openedBy === undefined || row.openedBy === openedBy) && passesSla(row, query.sla))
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


  /** The snapshots a sorted list reads: scope, states, SLA filter. */
  private sortedSource(source: SortedSource, states: readonly string[], sla: SortedEscalationPage['sla']): EscalationSnapshot[] {
    const openedBy = source.kind === 'helpDesk' && source.openedBy !== undefined ? canonicalUuid(source.openedBy) : undefined;
    if (source.kind === 'helpDesk' && ((source.openedBy !== undefined && openedBy === undefined) || source.ownerTeamIds.length === 0 || source.ticketIds?.length === 0)) return [];
    return this.rows.values().filter((snapshot) => {
      const row = queueRowOf(snapshot);
      if (!states.includes(row.state) || !passesSla(snapshot, sla)) return false;
      if (source.kind === 'queue') return inScope(row, source.scope) && holds(row, source.holderId);
      return (openedBy === undefined || snapshot.openedBy === openedBy) && source.ownerTeamIds.includes(row.ownerTeamId) && (source.ticketIds === undefined || row.ticketIds.some((id) => source.ticketIds?.includes(id)));
    });
  }

  /** ADR-0161 §9: the tuple an escalation sorts by (the same keys the Mongo aggregation computes), and the subject for the text order. */
  private keyOf(snapshot: EscalationSnapshot, query: Pick<SortedEscalationPage, 'source' | 'sort' | 'teamOrder' | 'holderOrder'>): SortKey {
    const row = queueRowOf(snapshot);
    const open = isOpenEscalationState(row.state);
    const group = query.source.kind === 'queue' ? (open ? 0 : 1) : row.state === 'AWAITING_INFORMATION' ? 0 : open ? 1 : 2;
    const tie = open ? row.levelSlaDueKey.getTime() : -(row.closedAt?.getTime() ?? 0);
    const copy = this.copies.get(snapshot.id);
    const position = (order: readonly string[], id: string): number => (order.includes(id) ? order.indexOf(id) : order.length);
    let value: number | string | null = null;
    switch (query.sort) {
      case 'priority':
        value = copy?.priorityRank ?? null;
        break;
      case 'subject':
        value = copy?.subject === undefined || copy.subject === null || copy.subject === '' ? null : copy.subject;
        break;
      case 'due':
        value = row.levelSlaDueKey.getTime() >= NO_LEVEL_SLA_DUE.getTime() ? null : row.levelSlaDueKey.getTime();
        break;
      case 'state':
        value = ESCALATION_STATE_ORDER.indexOf(row.state);
        break;
      case 'team':
        value = position(query.teamOrder, row.teamId);
        break;
      case 'assignee':
        value = row.takerId === null ? null : position(query.holderOrder, row.takerId);
        break;
      case 'opened':
        value = row.openedAt.getTime();
        break;
    }
    return { id: row.id, noValue: value === null, value, group, tie };
  }

  sortedPage(query: SortedEscalationPage): Promise<EscalationQueueRow[] | undefined> {
    const keys = this.sortedSource(query.source, query.states, query.sla).map((snapshot) => ({ snapshot, key: this.keyOf(snapshot, query) }));
    const text = new Intl.Collator('es', { sensitivity: 'base' });
    const direction = query.direction === 'asc' ? 1 : -1;
    const idAsc = (key: SortKey): boolean => query.source.kind === 'helpDesk' && key.group < 2;
    const compare = (a: SortKey, b: SortKey): number => {
      if (a.noValue !== b.noValue) return a.noValue ? 1 : -1;
      const byValue = a.noValue ? 0 : typeof a.value === 'string' || typeof b.value === 'string' ? text.compare(String(a.value), String(b.value)) : (a.value as number) - (b.value as number);
      if (byValue !== 0) return direction * byValue; // subjects that differ only in case or accents are a tie, as in the store's collation
      return a.group - b.group || a.tie - b.tie || (idAsc(a) ? 1 : -1) * a.id.localeCompare(b.id);
    };
    let rows = keys;
    if (query.after !== undefined) {
      const afterId = canonicalUuid(query.after.id);
      if (afterId === undefined) return Promise.resolve(undefined);
      let after: SortKey | undefined = { ...query.after, id: afterId };
      if (query.sort === 'subject') {
        // The subject is never in a cursor: the row is read again, within the same scope (any state, no SLA filter).
        const scope = this.sortedSource(query.source, [...OPEN_ESCALATION_STATES, ...CLOSED_ESCALATION_STATES], undefined).find((snapshot) => snapshot.id === afterId);
        after = scope === undefined ? undefined : this.keyOf(scope, query);
      }
      if (after === undefined) return Promise.resolve(undefined);
      const from = after;
      rows = keys.filter((entry) => compare(entry.key, from) > 0);
    }
    const page = [...rows].sort((a, b) => compare(a.key, b.key)).slice(0, query.limit + 1);
    return Promise.resolve(page.map(({ snapshot, key }) => ({ ...queueRowOf(snapshot), order: { id: key.id, noValue: key.noValue, value: query.sort === 'subject' || typeof key.value === 'string' ? null : key.value, group: key.group, tie: key.tie } })));
  }

  sortedParties(query: SortedParties): Promise<readonly string[]> {
    const ids = this.sortedSource(query.source, query.states, query.sla).flatMap((snapshot) => {
      const row = queueRowOf(snapshot);
      return query.field === 'team' ? [row.teamId] : row.takerId === null ? [] : [row.takerId];
    });
    return Promise.resolve([...new Set(ids)]);
  }

  idsWithFirstTicket(ticketId: string, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(ticketId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return Promise.resolve([]);
    const ids = this.rows.values().filter((row) => row.tickets[0]?.ticketId === id && (after === undefined || row.id > after)).map((row) => row.id).sort();
    return Promise.resolve(ids.slice(0, limit));
  }

  writeFirstTicket(escalationId: string, copy: FirstTicketCopy): Promise<boolean> {
    const id = canonicalUuid(escalationId);
    const ticketId = canonicalUuid(copy.ticketId);
    const row = id === undefined ? undefined : this.rows.get(id);
    if (id === undefined || ticketId === undefined || row === undefined || row.tickets[0]?.ticketId !== ticketId) return Promise.resolve(false);
    const held = this.copies.get(id);
    if (held !== undefined && held.ticketId === ticketId && held.version >= copy.version) return Promise.resolve(false);
    this.copies.set(id, { ...copy, ticketId, id });
    return Promise.resolve(true);
  }

  idsToRepair(limit: number, afterId?: string): Promise<readonly string[]> {
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (afterId !== undefined && after === undefined) return Promise.resolve([]);
    const ids = this.rows.values().filter((row) => (after === undefined || row.id > after) && (isOpenEscalationState(row.state) || this.copies.get(row.id) === undefined)).map((row) => row.id).sort();
    return Promise.resolve(ids.slice(0, limit));
  }

  /** The breach instant is computed when it is read here, so only the at-risk one can be behind. */
  writeSlaInstants(snapshot: EscalationSnapshot): Promise<boolean> {
    const row = this.rows.get(snapshot.id);
    const atRiskAt = levelSlaAtRiskAtOf(snapshot);
    if (row === undefined || row.version !== snapshot.version || levelSlaAtRiskAtOf(row)?.getTime() === atRiskAt?.getTime()) return Promise.resolve(false);
    this.rows.set(snapshot.id, { ...row, levelSlaAtRiskAt: atRiskAt });
    return Promise.resolve(true);
  }

  /** The copy an escalation holds, for a test to read (never part of its snapshot). */
  copyOf(escalationId: string): FirstTicketCopy | undefined {
    return this.copies.get(escalationId);
  }

  clear(): void {
    this.rows.clear();
    this.copies.clear();
    this.outbox.length = 0;
  }

  snapshots(): EscalationSnapshot[] {
    return this.rows.values().map((row) => Escalation.fromSnapshot(row).toSnapshot());
  }
}
