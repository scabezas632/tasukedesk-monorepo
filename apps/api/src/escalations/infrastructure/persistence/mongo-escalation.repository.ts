import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ESCALATION_STATE_ORDER } from '../../application/ports/escalation-queue.reader.js';
import type { EscalationOrderCopies, FirstTicketCopy } from '../../application/ports/escalation-order-copies.js';
import type { EscalationQueueOrderRepairs } from '../../application/ports/escalation-queue-order-repairs.js';
import type { SortedEscalationPage, SortedParties, SortedPosition, SortedSource } from '../../application/ports/escalation-queue.reader.js';
import type { ClosedEscalationPage, ClosedEscalationQueuePage, ClosedPagePosition, EscalationQueuePage, EscalationSlaFilter, EscalationQueueReader, EscalationQueueRow, HelpDeskCount, HelpDeskEscalationPage, QueueCount, QueuePosition, QueueScope, StateCount } from '../../application/ports/escalation-queue.reader.js';
import { CLOSED_ESCALATION_STATES, EscalationState, isEscalationState, isOpenEscalationState, levelSlaAtRiskAtOf, levelSlaBreachAtOf, OPEN_ESCALATION_STATES } from '../../domain/escalation.js';
import type { Escalation, EscalationSnapshot } from '../../domain/escalation.js';
import type { EscalationRepository } from '../../domain/escalation.repository.js';
import { NO_LEVEL_SLA_DUE } from '../../domain/level-sla.js';
import { legSlaOf, toAggregate, toDocument } from './escalation.mapper.js';
import type { EscalationDoc, LegSlaDoc } from './escalation.schema.js';

/** What a row of a queue reads: never a text (`pii`), never the notes or the questions; of the closure only its instant, never its text (ADR-0062 §3). */
export const QUEUE_PROJECTION = {
  productId: 1, ticketIds: 1, ownerTeamId: 1, state: 1, teamId: 1, openedAt: 1, levelSlaDueKey: 1, 'legs.teamId': 1, 'legs.level': 1, 'legs.startedAt': 1, 'legs.takenBy': 1, 'legs.sla': 1,
  'closure.at': 1,
} as const;

/** The queue of a team (product decision of 2026-10-16): the nearest due instant of a running level clock first, then newest first. */
export const TEAM_QUEUE_SORT = { levelSlaDueKey: 1, _id: -1 } as const;
/** Each group of «Mis derivaciones» (ADR-0056 §5): the nearest due instant first, then oldest first. */
export const HELP_DESK_QUEUE_SORT = { levelSlaDueKey: 1, _id: 1 } as const;
/** The closed escalations an agent opened (ADR-0062 §2): the most recently closed first, then newest first. */
export const CLOSED_QUEUE_SORT = { 'closure.at': -1, _id: -1 } as const;

/** The rows after `after` in the order of the due key (ascending) and then the id (`-1`: descending), as an exact keyset: a tie on the key goes on by the id. */
function afterPosition(after: QueuePosition & { readonly canonicalId: string }, direction: 1 | -1): Record<string, unknown> {
  const id = toBinary(after.canonicalId);
  return { $or: [{ levelSlaDueKey: { $gt: after.dueKey } }, { levelSlaDueKey: after.dueKey, _id: direction === 1 ? { $gt: id } : { $lt: id } }] };
}

/**
 * Whose queue a scope reads (ADR-0129 §6): the current leg at one of the teams, or at any team of the product. `undefined` when an id is not one (BSON UUIDs
 * would throw on it); a team that is not one is left out of the others. Any spelling of a UUID reads the same page.
 */
function scopeClause(scope: QueueScope): Record<string, unknown> | undefined {
  if ('productId' in scope) {
    const productId = canonicalUuid(scope.productId);
    return productId === undefined ? undefined : { productId: toBinary(productId) };
  }
  const teamIds = scope.teamIds.map((teamId) => canonicalUuid(teamId));
  return teamIds.length === 0 || teamIds.some((teamId) => teamId === undefined) ? undefined : { teamId: { $in: (teamIds as string[]).map(toBinary) } };
}

/**
 * ADR-0134 §1: the escalations whose CURRENT leg the agent holds (assigned and not taken, or taken). The holder is the `takenBy` of the last leg; `legs.takenBy`
 * (any leg, multikey) narrows the documents and `$expr` keeps the last leg only, a residual filter over the scope's own index: the queue an agent reads is
 * bounded by their teams. `{}` without a holder asked, `undefined` when the id is not one.
 */
function holderClause(holderId: string | undefined): Record<string, unknown> | undefined {
  if (holderId === undefined) return {};
  const id = canonicalUuid(holderId);
  if (id === undefined) return undefined;
  return { 'legs.takenBy': toBinary(id), $expr: { $eq: [{ $arrayElemAt: ['$legs.takenBy', -1] }, toBinary(id)] } };
}

/**
 * ADR-0161 §8: what the SLA filter asks the store, part of the query like the scope: `breached` is a stored breach instant at or before `now`; `atRisk` a stored
 * at-risk instant at or before it and no breach by then (the stored instants are `null` for a closed escalation, a suspended SLA and a leg with no live running clock,
 * which no date comparison matches). `{}` without a filter, so every other query stays as it was.
 */
export function slaClause(filter: EscalationSlaFilter | undefined): Record<string, unknown> {
  if (filter === undefined) return {};
  if (filter.kind === 'breached') return { levelSlaBreachAt: { $lte: filter.now } };
  return { levelSlaAtRiskAt: { $lte: filter.now }, levelSlaBreachAt: { $not: { $lte: filter.now } } };
}

/** A closed escalation is neither breached nor at risk, whatever instants a replica of an older version left on it (ADR-0161 §10): the lists refuse it the same way. */
const neverPasses = (state: EscalationState, filter: EscalationSlaFilter | undefined): boolean => filter !== undefined && !isOpenEscalationState(state);

/** What the queue of the teams of a scope asks the store; `undefined` when an id is not one. Exported for the plan tests. */
export function teamQueueFilter(query: Omit<EscalationQueuePage, 'limit'>): Record<string, unknown> | undefined {
  const scope = scopeClause(query.scope);
  const holder = holderClause(query.holderId);
  const afterId = query.after === undefined ? undefined : canonicalUuid(query.after.id);
  if (scope === undefined || holder === undefined || (query.after !== undefined && afterId === undefined)) return undefined;
  return {
    ...scope,
    ...holder,
    state: { $in: [...query.states] },
    ...slaClause(query.sla),
    ...(query.after === undefined || afterId === undefined ? {} : afterPosition({ ...query.after, canonicalId: afterId }, -1)),
  };
}

/** The rows after `after` in the order of `CLOSED_QUEUE_SORT`, as an exact keyset: a tie on the closing instant goes on by the id. */
const afterClosing = (after: ClosedPagePosition, afterId: string): Record<string, unknown> => ({
  $or: [{ 'closure.at': { $lt: after.closedAt } }, { 'closure.at': after.closedAt, _id: { $lt: toBinary(afterId) } }],
});

/** ADR-0129 §6: what the CLOSED escalations at the teams of a scope ask the store, after `after`. `undefined` when an id is not one. Exported for the plan tests. */
export function closedQueueFilter(query: Omit<ClosedEscalationQueuePage, 'limit'>): Record<string, unknown> | undefined {
  const scope = scopeClause(query.scope);
  const holder = holderClause(query.holderId);
  const afterId = query.after === undefined ? undefined : canonicalUuid(query.after.id);
  if (scope === undefined || holder === undefined || (query.after !== undefined && afterId === undefined)) return undefined;
  return { ...scope, ...holder, state: { $in: [...query.states] }, ...(query.after === undefined || afterId === undefined ? {} : afterClosing(query.after, afterId)) };
}

/**
 * What one group of «Mis derivaciones» asks the store, after `after` when it ended in this group. Exported for the plan tests. `openedBy` must be an id already
 * (`helpDeskPage` checks it); the help desk teams are a residual filter of «Derivé yo» (ADR-0062 §4).
 */
export function helpDeskGroupFilter(query: Pick<HelpDeskEscalationPage, 'ownerTeamIds' | 'ticketIds' | 'openedBy' | 'sla'>, states: readonly EscalationState[], after: QueuePosition | undefined): Record<string, unknown> {
  const afterId = after === undefined ? undefined : canonicalUuid(after.id);
  const openedBy = query.openedBy === undefined ? undefined : canonicalUuid(query.openedBy);
  return {
    ...(openedBy === undefined ? {} : { openedBy: toBinary(openedBy) }),
    ownerTeamId: { $in: query.ownerTeamIds.map(toBinary) },
    ...(query.ticketIds === undefined ? {} : { ticketIds: { $in: query.ticketIds.map(toBinary) } }),
    state: { $in: [...states] },
    ...slaClause(query.sla),
    ...(after === undefined || afterId === undefined ? {} : afterPosition({ ...after, canonicalId: afterId }, 1)),
  };
}

/**
 * What the closed escalations of the tickets of some help desk teams ask the store (ADR-0062 §2, §4, ADR-0129 §6): the help desk teams, the tickets and the
 * opener when given (in «Derivé yo» the teams are a residual filter of the opener's index), after `after` in the order of `CLOSED_QUEUE_SORT` as an exact
 * keyset. `undefined` when an id is not one (BSON UUIDs would throw on it). Exported for the plan tests.
 */
export function closedFilter(query: Omit<ClosedEscalationPage, 'limit'>): Record<string, unknown> | undefined {
  const afterId = query.after === undefined ? undefined : canonicalUuid(query.after.id);
  if ((query.openedBy !== undefined && canonicalUuid(query.openedBy) === undefined) || (query.after !== undefined && afterId === undefined)) return undefined;
  const base = helpDeskGroupFilter(query, query.states, undefined);
  return { ...base, ...(query.after === undefined || afterId === undefined ? {} : afterClosing(query.after, afterId)) };
}

function queueRowOf(doc: EscalationDoc, unreadable: () => void): EscalationQueueRow {
  const leg = doc.legs[doc.legs.length - 1];
  if (leg === undefined || !isEscalationState(doc.state)) throw new Error(`The escalation ${fromBinary(doc._id)} is not one the model wrote`);
  return {
    id: fromBinary(doc._id),
    productId: fromBinary(doc.productId),
    ticketIds: doc.ticketIds.map(fromBinary),
    ownerTeamId: fromBinary(doc.ownerTeamId),
    state: doc.state,
    teamId: fromBinary(doc.teamId),
    level: leg.level,
    takerId: leg.takenBy === null || leg.takenBy === undefined ? null : fromBinary(leg.takenBy),
    redirectCount: doc.legs.length - 1,
    openedAt: doc.openedAt,
    legStartedAt: leg.startedAt,
    levelSla: legSlaOf(fromBinary(doc._id), leg.sla, unreadable),
    levelSlaDueKey: doc.levelSlaDueKey ?? NO_LEVEL_SLA_DUE,
    closedAt: doc.closure?.at ?? null,
  };
}

/**
 * ADR-0065 §3: the escalations an agent took on any leg that are still being worked, after an id. The taker is the equality of the takers' index
 * (`tenantId, legs.takenBy, _id`, multikey; the tenant added by the chokepoint) and the cursor a range on its last key, so the planner reads the agent's
 * escalations in id order and stops at the limit (checked with explain). Canonical ids only.
 */
export const takenByFilter = (agentId: string, afterId?: string): Record<string, unknown> => ({
  'legs.takenBy': toBinary(agentId),
  state: { $in: [EscalationState.PENDING, EscalationState.IN_PROGRESS, EscalationState.AWAITING_INFORMATION] },
  ...(afterId === undefined ? {} : { _id: { $gt: toBinary(afterId) } }),
});


type Expr = unknown;
const OPEN_STATES: readonly string[] = OPEN_ESCALATION_STATES;
const NO_DUE_MS = NO_LEVEL_SLA_DUE.getTime();
const EPOCH = new Date(0);
const SUBJECT_COLLATION = { locale: 'es', strength: 1 } as const;

/** The position of an id among the ids in the order of their names; one that is not there goes after them all. */
const positionIn = (order: readonly string[], id: Expr): Expr => ({ $let: { vars: { at: { $indexOfArray: [{ $literal: order.map(toBinary) }, id] } }, in: { $cond: [{ $gte: ['$$at', 0] }, '$$at', order.length] } } });

/** What a sorted list filters by: the scope, states and SLA filter, as the page of that list reads them, with no position. `undefined` when an id is not one. */
function sourceFilter(source: SortedSource, states: readonly EscalationState[], sla: EscalationSlaFilter | undefined): Record<string, unknown> | undefined {
  if (source.kind === 'queue') return teamQueueFilter({ scope: source.scope, holderId: source.holderId, states, after: undefined, sla });
  if (source.ownerTeamIds.length === 0 || source.ticketIds?.length === 0) return undefined;
  if (source.openedBy !== undefined && canonicalUuid(source.openedBy) === undefined) return undefined;
  return helpDeskGroupFilter({ ownerTeamIds: source.ownerTeamIds, ticketIds: source.ticketIds, openedBy: source.openedBy, sla }, states, undefined);
}

/**
 * ADR-0161 §9: the stages that compute, for each escalation, the key of the order: `_g` and `_tk` (the group and the key of the default order of the list: open first by
 * due key, then closed by closing instant, newest first; in «Mis derivaciones» the ones waiting for information first), `_ia`/`_idd` (the id, ascending or descending by
 * group), `_nv` (1 when it has no value of the column: last in both directions) and `_sk` (the value: rank, position, instant, or the subject itself).
 */
function orderStages(query: Pick<SortedEscalationPage, 'source' | 'sort' | 'teamOrder' | 'holderOrder'>): Record<string, unknown>[] {
  const open = { $in: ['$state', [...OPEN_STATES]] };
  const dueMs = { $toLong: { $ifNull: ['$levelSlaDueKey', NO_LEVEL_SLA_DUE] } };
  const group: Expr = query.source.kind === 'queue' ? { $cond: [open, 0, 1] } : { $cond: [{ $eq: ['$state', 'AWAITING_INFORMATION'] }, 0, { $cond: [open, 1, 2] }] };
  const holder = { $arrayElemAt: ['$legs.takenBy', -1] };
  const missing = (value: Expr): Expr => ({ $cond: [{ $eq: [{ $ifNull: [value, null] }, null] }, 1, 0] });
  let value: Expr;
  let noValue: Expr = 0;
  switch (query.sort) {
    case 'priority':
      value = { $ifNull: ['$firstTicket.priorityRank', null] };
      noValue = missing('$firstTicket.priorityRank');
      break;
    case 'subject':
      value = { $ifNull: ['$firstTicket.pii.subject', null] };
      noValue = { $cond: [{ $in: [{ $ifNull: ['$firstTicket.pii.subject', ''] }, ['']] }, 1, 0] };
      break;
    case 'due':
      value = dueMs;
      noValue = { $cond: [{ $gte: [dueMs, NO_DUE_MS] }, 1, 0] };
      break;
    case 'state':
      value = { $indexOfArray: [[...ESCALATION_STATE_ORDER], '$state'] };
      break;
    case 'team':
      value = positionIn(query.teamOrder, '$teamId');
      break;
    case 'assignee':
      value = { $cond: [{ $eq: [{ $ifNull: [holder, null] }, null] }, null, positionIn(query.holderOrder, holder)] };
      noValue = missing(holder);
      break;
    case 'opened':
      value = { $toLong: '$openedAt' };
      break;
  }
  const helpDesk = query.source.kind === 'helpDesk';
  return [
    { $addFields: { _g: group, _nv: noValue } },
    {
      $addFields: {
        _sk: { $cond: [{ $eq: ['$_nv', 1] }, null, value] },
        _tk: { $cond: [open, dueMs, { $multiply: [-1, { $toLong: { $ifNull: ['$closure.at', EPOCH] } }] }] },
        _ia: helpDesk ? { $cond: [{ $lt: ['$_g', 2] }, '$_id', null] } : null,
        _idd: helpDesk ? { $cond: [{ $lt: ['$_g', 2] }, null, '$_id'] } : '$_id',
      },
    },
  ];
}

/** The rows after a position in the tuple of the order, as an exact keyset (every field of the tuple, a prefix equal and the next one past it). */
function afterOrder(after: SortedPosition, query: Pick<SortedEscalationPage, 'source' | 'direction'>, value: unknown): Record<string, unknown> {
  const binary = toBinary(after.id);
  const idAscending = query.source.kind === 'helpDesk' && after.group < 2;
  const valueDirection = query.direction === 'asc' ? 1 : -1;
  const fields: Array<{ field: string; direction: 1 | -1; value: unknown }> = [
    { field: '_nv', direction: 1, value: after.noValue ? 1 : 0 },
    { field: '_sk', direction: valueDirection, value: after.noValue ? null : value },
    { field: '_g', direction: 1, value: after.group },
    { field: '_tk', direction: 1, value: after.tie },
    { field: '_ia', direction: 1, value: idAscending ? binary : null },
    { field: '_idd', direction: -1, value: idAscending ? null : binary },
  ];
  const branches = fields.flatMap((current, index) => {
    if (current.value === null) return []; // all the rows of the prefix hold null here: none is after
    const equal = fields.slice(0, index).map((previous) => ({ [previous.field]: previous.value }));
    return [{ $and: [...equal, { [current.field]: { [current.direction === 1 ? '$gt' : '$lt']: current.value } }] }];
  });
  return branches.length === 0 ? { _id: { $exists: false } } : { $or: branches };
}

const sortOf = (direction: 1 | -1): Record<string, 1 | -1> => ({ _nv: 1, _sk: direction, _g: 1, _tk: 1, _ia: 1, _idd: -1 });

/** The `escalations` collection behind the tenant chokepoint (ADR-0030): the aggregate with its outbox rows in one transaction, and the queue of a team. */
export class MongoEscalationRepository implements EscalationRepository, EscalationQueueReader, EscalationOrderCopies, EscalationQueueOrderRepairs {
  constructor(
    private readonly escalations: TenantScopedCollection<EscalationDoc>,
    private readonly writer: AggregateWriter,
    /** Where stored level clocks it cannot read are reported (ids only); none in a test that does not ask. */
    private readonly logger?: AppLogger,
  ) {}

  /**
   * B5: the stored clocks of the legs of a loaded escalation that it could not read, by the position of the leg, as stored. `save` writes them back, so a
   * change of the escalation never overwrites them (the aggregate starts no clocks over them either).
   */
  private readonly unreadableClocks = new WeakMap<Escalation, ReadonlyMap<number, LegSlaDoc>>();

  /** R3 review: a stored escalation whose level clocks it cannot read is read without them; the warning names the escalation only. */
  private unreadable(doc: EscalationDoc): () => void {
    return () => this.logger?.warn('escalation_level_sla_unreadable', { escalationId: fromBinary(doc._id) });
  }

  private aggregateOf(doc: EscalationDoc): Escalation {
    const escalation = toAggregate(doc, this.unreadable(doc));
    const kept = new Map<number, LegSlaDoc>();
    escalation.toSnapshot().legs.forEach((leg, index) => {
      const stored = doc.legs[index]?.sla;
      if (leg.slaUnreadable === true && stored !== null && stored !== undefined) kept.set(index, stored);
    });
    if (kept.size > 0) this.unreadableClocks.set(escalation, kept);
    return escalation;
  }

  async findById(id: string): Promise<Option<Escalation>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.escalations.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(this.aggregateOf(doc));
  }

  async findByTicket(ticketId: string): Promise<Escalation[]> {
    const id = canonicalUuid(ticketId);
    if (id === undefined) return [];
    const docs = await this.escalations.find({ ticketIds: toBinary(id) }, { sort: { _id: 1 } }); // joins the unit of work: it reads what that work wrote
    return docs.map((doc) => this.aggregateOf(doc));
  }

  save(escalation: Escalation): Promise<Result<void, ConcurrencyError>> {
    const snapshot = escalation.toSnapshot();
    const document = toDocument(snapshot);
    const kept = this.unreadableClocks.get(escalation);
    const legs = kept === undefined ? document.legs : document.legs.map((leg, index) => (snapshot.legs[index]?.slaUnreadable === true ? { ...leg, sla: kept.get(index) ?? leg.sla ?? null } : leg));
    return this.writer.saveAggregate(this.escalations, escalation, { aggregateType: 'Escalation', document: { ...document, legs } });
  }

  async findIdsWithLevelSlaRunningSince(productId: string, before: Date, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const runningBefore = (clock: 'take' | 'resolve') => ({ [`sla.${clock}.state`]: 'RUNNING', [`sla.${clock}.since`]: { $lt: before } });
    // Only an open escalation has a running clock (on its current leg); the product's open escalations are read in id order (a calendar change is rare).
    const filter = {
      productId: toBinary(id),
      state: { $in: [...OPEN_ESCALATION_STATES] },
      // ADR-0136 §3: a suspended take keeps counting, so it is rebased like a live one; a missing take (`null`) never matches its state.
      legs: { $elemMatch: { $or: [runningBefore('take'), runningBefore('resolve')] } },
      ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }),
    };
    const docs = await this.escalations.driver.find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findIdsTakenBy(agentId: string, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(agentId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const docs = await this.escalations.driver.find(takenByFilter(id, after), { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findIdsWithLevelSlaSwitchPending(productId: string, enabled: boolean, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    // An escalation stored before the switch has no `levelSlaSuspended`: it is not suspended. The product's open escalations in id order, as the calendar walk.
    const filter = {
      productId: toBinary(id),
      state: { $in: [...OPEN_ESCALATION_STATES] },
      'legs.sla': { $type: 'object' },
      levelSlaSuspended: enabled ? true : { $ne: true },
      ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }),
    };
    const docs = await this.escalations.driver.find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async findIdsWithTakeSwitchPending(productId: string, unmeasuredTeamIds: readonly string[], limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    const off = unmeasuredTeamIds.flatMap((teamId) => canonicalUuid(teamId) ?? []).map((teamId) => toBinary(teamId));
    // ADR-0136 §3: only the LAST leg counts (an earlier one may keep a stale suspension). A leg stored before the switch has no `takeSuspended`: not suspended.
    const unfollowed = {
      $expr: {
        $let: {
          vars: { leg: { $last: '$legs' }, off: { $literal: off } },
          in: {
            $and: [
              { $eq: [{ $type: '$$leg.sla.take' }, 'object'] },
              { $eq: [{ $ifNull: ['$$leg.sla.take.metAt', null] }, null] },
              { $ne: ['$$leg.sla.take.state', 'STOPPED'] },
              { $eq: [{ $ifNull: ['$$leg.takenAt', null] }, null] },
              {
                $or: [
                  { $and: [{ $in: ['$$leg.teamId', '$$off'] }, { $ne: [{ $ifNull: ['$$leg.sla.takeSuspended', false] }, true] }] },
                  { $and: [{ $not: [{ $in: ['$$leg.teamId', '$$off'] }] }, { $eq: [{ $ifNull: ['$$leg.sla.takeSuspended', false] }, true] }] },
                ],
              },
            ],
          },
        },
      },
    };
    const filter = {
      productId: toBinary(id),
      state: { $in: [...OPEN_ESCALATION_STATES] },
      'legs.sla.take': { $type: 'object' },
      ...unfollowed,
      ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }),
    };
    const docs = await this.escalations.driver.find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  /** Through the driver collection: Mongoose cannot compare a BSON UUID with `$lt`. */
  async page(query: EscalationQueuePage): Promise<EscalationQueueRow[]> {
    const filter = teamQueueFilter(query);
    if (filter === undefined) return [];
    const docs = await this.escalations.driver.find(filter, { projection: QUEUE_PROJECTION, sort: TEAM_QUEUE_SORT, limit: query.limit + 1 });
    return docs.map((doc) => queueRowOf(doc, this.unreadable(doc)));
  }

  /** ADR-0129 §6: the closed escalations of a queue, the most recently closed first, through the index of the team (or product) and the closing instant. */
  async closedQueuePage(query: ClosedEscalationQueuePage): Promise<EscalationQueueRow[]> {
    const filter = closedQueueFilter(query);
    if (filter === undefined) return [];
    const docs = await this.escalations.driver.find(filter, { projection: QUEUE_PROJECTION, sort: CLOSED_QUEUE_SORT, limit: query.limit + 1 });
    return docs.map((doc) => queueRowOf(doc, this.unreadable(doc)));
  }

  /** ADR-0064 §5, ADR-0129 §6: one capped count per state, with the filter of the page and no position; no row is read. */
  async countQueue(query: QueueCount): Promise<StateCount[]> {
    return Promise.all(
      query.states.map(async (state) => {
        const filter = teamQueueFilter({ scope: query.scope, holderId: query.holderId, states: [state], after: undefined, sla: query.sla });
        return { state, count: filter === undefined || neverPasses(state, query.sla) ? 0 : await this.escalations.driver.countDocuments(filter, { limit: query.cap }) };
      }),
    );
  }

  async countHelpDesk(query: HelpDeskCount): Promise<StateCount[]> {
    const unreadable = query.ownerTeamIds.length === 0 || query.ticketIds?.length === 0 || (query.openedBy !== undefined && canonicalUuid(query.openedBy) === undefined);
    return Promise.all(
      query.states.map(async (state) => ({ state, count: unreadable || neverPasses(state, query.sla) ? 0 : await this.escalations.driver.countDocuments(helpDeskGroupFilter(query, [state], undefined), { limit: query.cap }) })),
    );
  }

  /** ADR-0056 §5: the waiting group first, then the others, each by due key then oldest first; the second group is read only when the first does not fill the page. */
  async helpDeskPage(query: HelpDeskEscalationPage): Promise<EscalationQueueRow[]> {
    if (query.ownerTeamIds.length === 0 || query.ticketIds?.length === 0) return [];
    const { after } = query;
    if (after !== undefined && canonicalUuid(after.id) === undefined) return [];
    if (query.openedBy !== undefined && canonicalUuid(query.openedBy) === undefined) return [];
    const want = query.limit + 1;
    const group = async (states: readonly EscalationState[], from: QueuePosition | undefined, limit: number): Promise<EscalationQueueRow[]> => {
      if (states.length === 0) return [];
      const docs = await this.escalations.driver.find(helpDeskGroupFilter(query, states, from), { projection: QUEUE_PROJECTION, sort: HELP_DESK_QUEUE_SORT, limit });
      return docs.map((doc) => queueRowOf(doc, this.unreadable(doc)));
    };
    const waiting = after === undefined || after.awaiting ? await group(query.states.filter((state) => state === EscalationState.AWAITING_INFORMATION), after, want) : [];
    if (waiting.length >= want) return waiting;
    const others = query.states.filter((state) => state !== EscalationState.AWAITING_INFORMATION);
    const rest = await group(others, after !== undefined && !after.awaiting ? after : undefined, want - waiting.length);
    return [...waiting, ...rest];
  }

  /** ADR-0062 §2, ADR-0129 §6: one list, the most recently closed first, through the index of the opener (or of the help desk team). */
  async closedPage(query: ClosedEscalationPage): Promise<EscalationQueueRow[]> {
    const filter = query.ownerTeamIds.length === 0 || query.ticketIds?.length === 0 ? undefined : closedFilter(query);
    if (filter === undefined) return [];
    const docs = await this.escalations.driver.find(filter, { projection: QUEUE_PROJECTION, sort: CLOSED_QUEUE_SORT, limit: query.limit + 1 });
    return docs.map((doc) => queueRowOf(doc, this.unreadable(doc)));
  }

  /** ADR-0161 §9: ONE aggregation: the escalations that pass scope, states and filter, the key of the order computed, sorted, `limit + 1` rows. */
  async sortedPage(query: SortedEscalationPage): Promise<EscalationQueueRow[] | undefined> {
    const filter = sourceFilter(query.source, query.states, query.sla);
    if (filter === undefined) return [];
    const options = { allowDiskUse: true, ...(query.sort === 'subject' ? { collation: SUBJECT_COLLATION } : {}) }; // ignoring case and accents; only the text order needs it
    if (query.after !== undefined && canonicalUuid(query.after.id) === undefined) return undefined;
    let keyset: Record<string, unknown> | undefined;
    if (query.after !== undefined && query.sort === 'subject') {
      // The subject is never in a cursor: the row of the cursor is read again, WITHIN THE SAME SCOPE (its states and filter may have changed since: it still positions).
      const scope = sourceFilter(query.source, [...OPEN_ESCALATION_STATES, ...CLOSED_ESCALATION_STATES], undefined);
      if (scope === undefined) return undefined;
      const [again] = await this.escalations.driver.aggregate<{ _nv: number; _sk: string | null; _g: number; _tk: number }>(
        { ...scope, _id: toBinary(query.after.id) },
        [...orderStages(query), { $project: { _nv: 1, _sk: 1, _g: 1, _tk: 1 } }],
        options,
      );
      if (again === undefined) return undefined;
      keyset = afterOrder({ id: query.after.id, noValue: again._nv === 1, value: null, group: again._g, tie: again._tk }, query, again._sk);
    } else if (query.after !== undefined) {
      keyset = afterOrder(query.after, query, query.after.value);
    }
    const project = { ...QUEUE_PROJECTION, _nv: 1, _g: 1, _tk: 1, ...(query.sort === 'subject' ? {} : { _sk: 1 }) }; // never the subject
    const docs = await this.escalations.driver.aggregate<EscalationDoc & { _nv: number; _g: number; _tk: number; _sk?: number | null }>(
      filter,
      [...orderStages(query), ...(keyset === undefined ? [] : [{ $match: keyset }]), { $sort: sortOf(query.direction === 'asc' ? 1 : -1) }, { $limit: query.limit + 1 }, { $project: project }],
      options,
    );
    return docs.map((doc) => ({
      ...queueRowOf(doc, this.unreadable(doc)),
      order: { id: fromBinary(doc._id), noValue: doc._nv === 1, value: query.sort === 'subject' || doc._nv === 1 ? null : (doc._sk ?? null), group: doc._g, tie: doc._tk },
    }));
  }

  /** ADR-0161 §9: the distinct teams (of the current leg) or holders (the `takenBy` of the last leg) of what a sorted list reads, whose names the use case asks. */
  async sortedParties(query: SortedParties): Promise<readonly string[]> {
    const filter = sourceFilter(query.source, query.states, query.sla);
    if (filter === undefined) return [];
    const key = query.field === 'team' ? '$teamId' : { $arrayElemAt: ['$legs.takenBy', -1] };
    const rows = await this.escalations.driver.aggregate<{ _id: Binary | null }>(filter, [{ $group: { _id: key } }]);
    return rows.flatMap((row) => (row._id === null || row._id === undefined ? [] : [fromBinary(row._id)]));
  }

  async idsWithFirstTicket(ticketId: string, limit: number, afterId?: string): Promise<readonly string[]> {
    const id = canonicalUuid(ticketId);
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (id === undefined || (afterId !== undefined && after === undefined)) return [];
    // `ticketIds` (multikey index) narrows to the ticket's escalations; the position is a residual filter.
    const filter = { ticketIds: toBinary(id), 'ticketIds.0': toBinary(id), ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }) };
    const docs = await this.escalations.driver.find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  /** ADR-0161 §9: one conditional update: the ticket is the first one now, and the copy is absent, of another ticket or of an older version. Nothing else of the document changes. */
  async writeFirstTicket(escalationId: string, copy: FirstTicketCopy): Promise<boolean> {
    const id = canonicalUuid(escalationId);
    const ticketId = canonicalUuid(copy.ticketId);
    if (id === undefined || ticketId === undefined) return false;
    const filter = {
      _id: toBinary(id),
      'ticketIds.0': toBinary(ticketId),
      $or: [{ firstTicket: { $exists: false } }, { 'firstTicket.ticketId': { $ne: toBinary(ticketId) } }, { 'firstTicket.version': { $lt: copy.version } }],
    };
    const { matchedCount } = await this.escalations.updateOne(filter, { $set: { firstTicket: { ticketId: toBinary(ticketId), version: copy.version, priorityRank: copy.priorityRank, pii: { subject: copy.subject } } } });
    return matchedCount > 0;
  }

  /** ADR-0161 §10: in `_id` order; a closed one with an instant is one an older replica closed. */
  async idsToRepair(limit: number, afterId?: string): Promise<readonly string[]> {
    const after = afterId === undefined ? undefined : canonicalUuid(afterId);
    if (afterId !== undefined && after === undefined) return [];
    const filter = {
      $or: [{ state: { $in: [...OPEN_ESCALATION_STATES] } }, { firstTicket: { $exists: false } }, { levelSlaBreachAt: { $type: 'date' } }, { levelSlaAtRiskAt: { $type: 'date' } }],
      ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }),
    };
    const docs = await this.escalations.driver.find(filter, { projection: { _id: 1 }, sort: { _id: 1 }, limit });
    return docs.map((doc) => fromBinary(doc._id));
  }

  /** ADR-0161 §10: one conditional update on the version it was read with; an instant that is absent reads as `null`, so it is no difference. */
  async writeSlaInstants(snapshot: EscalationSnapshot): Promise<boolean> {
    const instants = { levelSlaBreachAt: levelSlaBreachAtOf(snapshot), levelSlaAtRiskAt: levelSlaAtRiskAtOf(snapshot) };
    const differ = [{ levelSlaBreachAt: { $ne: instants.levelSlaBreachAt } }, { levelSlaAtRiskAt: { $ne: instants.levelSlaAtRiskAt } }];
    const { matchedCount } = await this.escalations.updateOne({ _id: toBinary(snapshot.id), version: snapshot.version, $or: differ }, { $set: instants });
    return matchedCount > 0;
  }
}
