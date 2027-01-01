import { pageBounds } from '../../shared/application/page-query.js';
import { hasAtLeast, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CLOSED_ESCALATION_STATES, isEscalationState, OPEN_ESCALATION_STATES } from '../domain/escalation.js';
import type { Escalation, EscalationClosure, EscalationLeg, EscalationNote, EscalationState, InformationRequest, RelatedLinkSkip } from '../domain/escalation.js';
import { EscalatedTicketNotFoundError, EscalationNotFoundError, EscalationQueueNotAllowedError } from '../domain/escalation.errors.js';
import type { EscalationDeps } from './escalation-deps.js';
import { decodeClosedCursor, decodeClosedTeamQueueCursor, decodeHelpDeskCursor, decodeSortedCursor, decodeTeamQueueCursor, encodeClosedCursor, encodeClosedTeamQueueCursor, encodeHelpDeskCursor, encodeSortedCursor, encodeTeamQueueCursor } from './escalation-queue-cursor.js';
import type { HelpDeskView, SortedCursorList } from './escalation-queue-cursor.js';
import { shownDigest, shownEscalation, withoutPolicy } from './frozen-escalation.js';
import type { EscalationTicketView } from './frozen-escalation.js';
import { ESCALATION_SORTS } from './ports/escalation-queue.reader.js';
import type { EscalationQueueRow, EscalationSlaFilter, EscalationSort, EscalationSortDirection, QueueScope, SortedSource, StateCount } from './ports/escalation-queue.reader.js';
import type { EscalationTicketDigest } from './ports/escalation-ticket-digests.js';
import type { HelpDeskTickets } from './ports/help-desk-tickets.js';
import type { LevelSlaView } from './level-sla-views.js';
import type { LegSlaSnapshot } from '../domain/level-sla.js';

/**
 * A row of a list of escalations with what it shows of each of its tickets, in the order of `ticketIds` (a ticket ticketing does not answer is left out), and
 * the level SLA of its current leg as it stands now (ADR-0058 §6).
 */
export type EscalationSummaryRow = EscalationQueueRow & { readonly tickets: readonly EscalationTicketView[]; readonly sla: LevelSlaView | null };

/**
 * An escalation as the help desk, its target team and the product's supervisors read it: internal, never shown to a customer (golden rule 2). The texts are
 * what people wrote and may name the customer, so they are in this view only, never in a list, an event or a log line (golden rule 7). It is marked when the data of
 * the ticket it was opened for are frozen (ADR-0191 §5).
 */
export interface EscalationView extends FrozenMark {
  readonly id: string;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly ticketIds: readonly string[];
  /** ADR-0066 §5: the ticket the escalation was opened for, never unlinked. */
  readonly originTicketId: string;
  readonly state: EscalationState;
  readonly teamId: string;
  readonly level: number;
  readonly takerId: string | null;
  readonly redirectCount: number;
  readonly reason: string;
  readonly summary: string;
  readonly openedBy: string;
  readonly openedAt: Date;
  readonly legs: readonly EscalationLeg[];
  readonly informationRequests: readonly InformationRequest[];
  readonly notes: readonly EscalationNote[];
  readonly closure: EscalationClosure | null;
  readonly tickets: readonly EscalationTicketView[];
  /** The stored level clocks of the current leg (ADR-0058 §6), `null` without clocks; `sla` is how they stand now. */
  readonly levelSla: LegSlaSnapshot | null;
  /** The level SLA of the current leg as it stands now; `null` without clocks, or with the product's SLA off. */
  readonly sla: LevelSlaView | null;
  /** ADR-0076 §2: the related tickets left out when the origin ticket was escalated, with why. Shown to its help desk, which escalated; empty for anyone else. */
  readonly relatedLinkSkips: readonly RelatedLinkSkip[];
}

/**
 * Whether the actor may read the ticket, by ticketing's rule for reads (`TicketAccessPolicy.readerOf`): whoever sees it (its help desk, the product's
 * supervisors), or an agent with a role in its product who is a member of a team any escalation of the ticket passed through (ADR-0055 §6).
 */
async function readsTicket(deps: EscalationDeps, actor: ActorRef, ticketId: string): Promise<boolean> {
  if ((await deps.tickets.findFor(actor, ticketId)).isSome()) return true;
  return readsThroughEscalations(actor, await deps.escalations.findByTicket(ticketId));
}

/** ADR-0055 §6: an agent with a role in the product reads a ticket when they are a member of a team one of its escalations (these) passed through. */
export function readsThroughEscalations(actor: ActorRef, escalations: readonly Escalation[]): boolean {
  if (actor.type !== 'AGENT') return false;
  return escalations.some((escalation) => roleIn(actor, escalation.productId).isSome() && escalation.toSnapshot().legs.some((leg) => actor.teamIds.includes(leg.teamId)));
}

/**
 * Each row with the digests of its tickets, read in one batch for the whole list. A digest is personal data (subject, excerpt): only the tickets the actor may
 * read are named; another one is left out of `tickets`, like a ticket ticketing does not answer (its id stays in `ticketIds`). One whose data are frozen is named
 * without its content (ADR-0191 §5).
 */
async function withTickets<T extends { readonly ticketIds: readonly string[]; readonly productId: string; readonly teamId: string; readonly levelSla: LegSlaSnapshot | null }>(
  deps: EscalationDeps,
  actor: ActorRef,
  rows: readonly T[],
): Promise<Array<T & { readonly tickets: readonly EscalationTicketView[]; readonly sla: LevelSlaView | null }>> {
  const ids = [...new Set(rows.flatMap((row) => row.ticketIds))];
  const readable: string[] = [];
  for (const id of ids) if (await readsTicket(deps, actor, id)) readable.push(id);
  const found = readable.length === 0 ? new Map<string, EscalationTicketDigest>() : await deps.ticketDigests.digestsOf(readable);
  const slas = await deps.slaViews.viewsOf(rows);
  return rows.map((row, index) => {
    const tickets = row.ticketIds.flatMap((id) => found.get(id) ?? []).map((digest) => shownDigest(actor, digest));
    const sla = slas[index] ?? null;
    return { ...row, tickets, sla: tickets.some((ticket) => ticket.contentWithheld === true) ? withoutPolicy(sla) : sla };
  });
}

const viewOf = (escalation: Escalation, helpDesk: boolean): Omit<EscalationView, 'tickets' | 'sla'> => {
  const snapshot = escalation.toSnapshot();
  return {
    id: snapshot.id,
    productId: snapshot.productId,
    ownerTeamId: snapshot.ownerTeamId,
    ticketIds: escalation.ticketIds,
    originTicketId: escalation.originTicketId,
    state: snapshot.state,
    teamId: escalation.teamId,
    level: escalation.level,
    takerId: escalation.holderId,
    redirectCount: escalation.redirectCount,
    reason: snapshot.reason,
    summary: snapshot.summary,
    openedBy: snapshot.openedBy,
    openedAt: snapshot.openedAt,
    legs: snapshot.legs,
    informationRequests: snapshot.informationRequests,
    notes: snapshot.notes,
    closure: snapshot.closure,
    levelSla: escalation.levelSla,
    relatedLinkSkips: helpDesk ? escalation.relatedLinkSkips : [],
  };
};

const rowOf = (escalation: Escalation): EscalationQueueRow => {
  const { legs, openedAt, closure } = escalation.toSnapshot();
  return {
    id: escalation.id,
    productId: escalation.productId,
    ticketIds: escalation.ticketIds,
    ownerTeamId: escalation.ownerTeamId,
    state: escalation.state,
    teamId: escalation.teamId,
    level: escalation.level,
    takerId: escalation.holderId,
    redirectCount: escalation.redirectCount,
    openedAt,
    legStartedAt: legs[legs.length - 1]?.startedAt ?? openedAt,
    levelSla: escalation.levelSla,
    levelSlaDueKey: escalation.levelSlaDueKey,
    closedAt: closure?.at ?? null,
  };
};

const partiesOf = (escalation: Escalation) => ({ productId: escalation.productId, ownerTeamId: escalation.ownerTeamId, teamId: escalation.teamId, takerId: escalation.holderId });

/** One escalation, for whoever may read it (`EscalationPolicy.canRead`); anyone else, and an escalation that does not exist, get the same "not found". */
export class GetEscalation {
  constructor(private readonly deps: EscalationDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly escalationId: string }): Promise<Result<EscalationView, EscalationNotFoundError>> {
    const id = canonicalUuid(query.escalationId);
    const found = id === undefined ? undefined : await this.deps.escalations.findById(id);
    if (found === undefined || found.isNone() || !this.deps.policy.canRead(query.actor, partiesOf(found.unwrap()))) return Err(new EscalationNotFoundError());
    const escalation = found.unwrap();
    const [view] = await withTickets(this.deps, query.actor, [viewOf(escalation, this.deps.policy.isHelpDesk(query.actor, escalation))]);
    if (view === undefined) throw new Error('A view of one escalation is one row'); // our own list
    // Whoever reads the escalation may not read the ticket it was opened for: whether its texts are withheld is asked all the same.
    const origin = (await this.deps.ticketDigests.digestsOf([view.originTicketId])).get(view.originTicketId);
    return Ok(shownEscalation(query.actor, view, origin));
  }
}

/**
 * The escalations of a ticket, oldest first, that the actor may read: all of them for whoever sees the ticket and may read them (its help desk, the product's
 * supervisors), only those at their team for a specialist (ADR-0055 §6). Whoever sees neither the ticket nor any of its escalations is told the ticket does not exist.
 */
export class ListTicketEscalations {
  constructor(private readonly deps: EscalationDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly ticketId: string }): Promise<Result<readonly EscalationSummaryRow[], EscalatedTicketNotFoundError>> {
    const ticketId = canonicalUuid(query.ticketId);
    if (ticketId === undefined) return Err(new EscalatedTicketNotFoundError());
    const sees = (await this.deps.tickets.findFor(query.actor, ticketId)).isSome();
    const readable = (await this.deps.escalations.findByTicket(ticketId)).filter((escalation) => this.deps.policy.canRead(query.actor, partiesOf(escalation)));
    if (!sees && readable.length === 0) return Err(new EscalatedTicketNotFoundError());
    return Ok(await withTickets(this.deps, query.actor, readable.map(rowOf)));
  }
}

/**
 * ADR-0129 §6: what a list or a count of escalations may be limited to: `all` (every state), `open` (`PENDING`, `IN_PROGRESS`, `AWAITING_INFORMATION`), `closed`
 * (`RESOLVED`, `RETURNED`) or one state. The API says it always (its default is `all`); a caller that says nothing (Slack's Home, the MCP tools) gets the open ones.
 */
export type EscalationStateFilter = 'all' | 'open' | 'closed' | EscalationState;

/** The states of a filter, apart as open and closed (each group has its own order); `undefined` for text that is none (the wire schema is an enum). */
function statesOf(state: string): { readonly open: readonly EscalationState[]; readonly closed: readonly EscalationState[] } | undefined {
  if (state === 'all') return { open: OPEN_ESCALATION_STATES, closed: CLOSED_ESCALATION_STATES };
  if (state === 'open') return { open: OPEN_ESCALATION_STATES, closed: [] };
  if (state === 'closed') return { open: [], closed: CLOSED_ESCALATION_STATES };
  if (!isEscalationState(state)) return undefined;
  return OPEN_ESCALATION_STATES.includes(state) ? { open: [state], closed: [] } : { open: [], closed: [state] };
}

/** The open rows first, then, when they did not fill the page, the closed ones: one list of at most `limit + 1` rows (the extra one says there is a next page). */
async function openThenClosed(
  limit: number,
  open: (() => Promise<EscalationQueueRow[]>) | undefined,
  closed: ((limit: number) => Promise<EscalationQueueRow[]>) | undefined,
): Promise<EscalationQueueRow[]> {
  const rows = open === undefined ? [] : await open();
  if (rows.length > limit || closed === undefined) return rows;
  return [...rows, ...(await closed(limit - rows.length))];
}

/** The most a count of one state reads (ADR-0064 §5, ADR-0129 §6); `capped` says a count reached it. */
export const ESCALATION_COUNT_CAP = 1000;

/** The counts of the states asked in the order of the lifecycle, limited to the states of the filter; the states are those of `asked` that exist. */
function countedStatesOf(filter: string, asked: readonly string[] | undefined): Result<readonly EscalationState[], InvalidListQueryError> {
  const wanted = statesOf(filter);
  if (wanted === undefined || asked?.some((state) => !isEscalationState(state)) === true) return Err(new InvalidListQueryError('state'));
  const inFilter = [...OPEN_ESCALATION_STATES, ...CLOSED_ESCALATION_STATES].filter((state) => wanted.open.includes(state) || wanted.closed.includes(state));
  return Ok(asked === undefined ? inFilter : inFilter.filter((state) => asked.includes(state)));
}

const countsOf = (rows: readonly StateCount[]): { counts: Array<{ state: EscalationState; count: number; capped: boolean }> } => ({
  counts: rows.map(({ state, count }) => ({ state, count, capped: count >= ESCALATION_COUNT_CAP })),
});

/**
 * ADR-0161 §8: the SLA filter a request asks, with the instant of the request (the use case's `Clock`): `breached`, or `slaAtRiskOnly` (a running clock with a
 * quarter left or less and none breached). `false` is no filter. Both at once can match nothing: an at-risk escalation is not breached. Only an open escalation can
 * match, so a filter leaves the closed states out.
 */
function slaFilterOf(deps: EscalationDeps, query: { readonly breached?: boolean | undefined; readonly slaAtRiskOnly?: boolean | undefined }): { readonly sla: EscalationSlaFilter | undefined; readonly nothing: boolean } {
  if (query.breached === true && query.slaAtRiskOnly === true) return { sla: undefined, nothing: true };
  if (query.breached === true) return { sla: { kind: 'breached', now: deps.clock.now() }, nothing: false };
  if (query.slaAtRiskOnly === true) return { sla: { kind: 'atRisk', now: deps.clock.now() }, nothing: false };
  return { sla: undefined, nothing: false };
}

const COLLATOR = new Intl.Collator('es', { sensitivity: 'base' });

/** ADR-0161 §9: the ids in the order of their names (ignoring case and accents), a tie of two equal names by id so the position is total; an id with no name is left out. */
function inNameOrder(ids: readonly string[], names: ReadonlyMap<string, string>): string[] {
  return ids.flatMap((id) => (names.has(id) ? [id] : [])).sort((a, b) => COLLATOR.compare(names.get(a) ?? '', names.get(b) ?? '') || a.localeCompare(b));
}

/**
 * ADR-0161 §5, §9: a page of a list in the order of a column. The names of the teams or agents the column orders by are read now and turned into positions (the
 * store never holds them, the cursor never carries them). The cursor belongs to this list, view, sort and direction; a `subject` one carries only the id of the last
 * row, which the store reads again within the same scope: a row that is gone is a 422 `cursor`.
 */
async function sortedPage(
  deps: EscalationDeps,
  actor: ActorRef,
  request: { readonly list: SortedCursorList; readonly source: SortedSource; readonly states: readonly EscalationState[]; readonly sla: EscalationSlaFilter | undefined; readonly sort: EscalationSort; readonly direction: EscalationSortDirection; readonly limit: number; readonly cursor: string | undefined },
): Promise<Result<QueuePage, InvalidListQueryError>> {
  const { list, source, states, sla, sort, direction, limit } = request;
  const after = request.cursor === undefined ? undefined : decodeSortedCursor(list, sort, direction, request.cursor);
  if (after?.isNone() === true) return Err(new InvalidListQueryError('cursor'));
  let teamOrder: string[] = [];
  let holderOrder: string[] = [];
  if (sort === 'team') {
    const ids = await deps.queue.sortedParties({ source, states, sla, field: 'team' });
    teamOrder = inNameOrder(ids, await deps.names.teamNames(ids));
  } else if (sort === 'assignee') {
    const ids = await deps.queue.sortedParties({ source, states, sla, field: 'holder' });
    holderOrder = inNameOrder(ids, await deps.names.agentNames(ids));
  }
  const rows = await deps.queue.sortedPage({ source, states, sla, sort, direction, teamOrder, holderOrder, limit, after: after?.unwrap() });
  if (rows === undefined) return Err(new InvalidListQueryError('cursor'));
  const items = rows.slice(0, limit).map((row) => {
    const plain = { ...row };
    delete plain.order; // the position is for the cursor only, never an answer
    return plain;
  });
  const lastOrder = rows.slice(0, limit).at(-1)?.order;
  const nextCursor = rows.length > limit && lastOrder !== undefined ? encodeSortedCursor(list, sort, direction, lastOrder) : null;
  return Ok({ items: await withTickets(deps, actor, items), nextCursor });
}

/**
 * `sort` and `direction` of a request (ADR-0161 §9): `undefined` without `sort`. The wire schema is an enum, and refuses a `direction` without a `sort`, so what is
 * left here is a bug of the caller (Slack and the MCP tools ask no order), never input.
 */
function orderOf(query: { readonly sort?: string | undefined; readonly direction?: string | undefined }): { readonly sort: EscalationSort; readonly direction: EscalationSortDirection } | undefined {
  if (query.sort === undefined && query.direction === undefined) return undefined;
  if (query.sort === undefined || !(ESCALATION_SORTS as readonly string[]).includes(query.sort) || (query.direction !== undefined && query.direction !== 'asc' && query.direction !== 'desc')) {
    throw new Error('The order of an escalation list is validated at the edge');
  }
  return { sort: query.sort as EscalationSort, direction: query.direction === 'desc' ? 'desc' : 'asc' };
}

/**
 * Whose queue a request reads (ADR-0055 §1, ADR-0129 §6), decided before anything is read: the team asked, if the actor may read its queue (its members and the
 * SUPERVISORs of its product; anybody else, and a team that does not exist, get the same refusal); without a team, the product's (`productId`, which then is
 * required): every team of it for a SUPERVISOR or more, and for anybody else the teams of level 2 or more of that product they are a member of. `undefined`
 * when there is none: an empty queue, not a refusal.
 */
async function queueScopeOf(
  deps: EscalationDeps,
  query: { readonly actor: ActorRef; readonly teamId?: string | undefined; readonly productId?: string | undefined },
): Promise<Result<QueueScope | undefined, EscalationQueueNotAllowedError | InvalidListQueryError>> {
  const { actor } = query;
  if (query.teamId !== undefined) {
    const teamId = canonicalUuid(query.teamId);
    const team = teamId === undefined ? undefined : await deps.teams.find(teamId);
    if (team === undefined || team.isNone() || !deps.policy.canReadQueue(actor, team.unwrap())) return Err(new EscalationQueueNotAllowedError());
    return Ok({ teamIds: [team.unwrap().id] });
  }
  const productId = query.productId === undefined ? undefined : canonicalUuid(query.productId);
  if (productId === undefined) return Err(new InvalidListQueryError('productId'));
  if (actor.type !== 'AGENT') return Err(new EscalationQueueNotAllowedError());
  if (roleIn(actor, productId).map((role) => hasAtLeast(role, 'SUPERVISOR')).unwrapOr(false)) return Ok({ productId });
  const teamIds: string[] = [];
  for (const id of new Set(actor.teamIds)) {
    const team = await deps.teams.find(id);
    if (team.isSome() && team.unwrap().productId === productId && team.unwrap().level >= 2 && deps.policy.canReadQueue(actor, team.unwrap())) teamIds.push(team.unwrap().id);
  }
  return Ok(teamIds.length === 0 ? undefined : { teamIds });
}

export interface ListEscalationQueuesQuery {
  readonly actor: ActorRef;
  /** The team whose queue it is; without it, the queues of every team the actor may read in `productId`. */
  readonly teamId?: string | undefined;
  /** Required without `teamId` (422 `productId`); with it, the team decides. */
  readonly productId?: string | undefined;
  /** ADR-0129 §6: one state, `open`, `closed` or `all`; without it, the open ones: the work of the team (see `EscalationStateFilter`). */
  readonly state?: string | undefined;
  /** ADR-0134 §1: `me`, only the escalations the actor holds on their current leg (assigned or taken); without it, whoever holds them. */
  readonly assignee?: EscalationAssigneeFilter | undefined;
  /** ADR-0161 §8: only the escalations breached now. */
  readonly breached?: boolean | undefined;
  /** ADR-0161 §8: only those at risk now and not breached. */
  readonly slaAtRiskOnly?: boolean | undefined;
  /** ADR-0161 §9: the column to order by; without it, the order of the queue. */
  readonly sort?: string | undefined;
  readonly direction?: string | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

/** ADR-0134 §1: the only value of the queue's `assignee` filter. */
export type EscalationAssigneeFilter = 'me';

/**
 * Who the `assignee` filter asks for: the agent asking, for `me`. Only an agent holds an escalation, so anybody else asking for `me` is refused like a queue
 * they may not read; `undefined` without the filter.
 */
function holderOf(actor: ActorRef, assignee: EscalationAssigneeFilter | undefined): Result<string | undefined, EscalationQueueNotAllowedError> {
  if (assignee === undefined) return Ok(undefined);
  return actor.type === 'AGENT' ? Ok(actor.agentId) : Err(new EscalationQueueNotAllowedError());
}

/** The queue of ONE team: what Slack's Home and the MCP tools ask (a product's queues are `ListEscalationQueues`'s). */
export type ListTeamEscalationsQuery = Omit<ListEscalationQueuesQuery, 'teamId' | 'productId'> & { readonly teamId: string };

type QueuePage = { readonly items: readonly EscalationSummaryRow[]; readonly nextCursor: string | null };
type QueueError = EscalationQueueNotAllowedError | InvalidListQueryError;

/**
 * The queue of a team (ADR-0055 §1), or of every team the actor may read in a product (ADR-0129 §6), a page at a time. The open escalations go first: the nearest
 * due instant of a running level clock of the current leg first (product decision of 2026-10-16), then newest first; those without one (no clocks, paused, met,
 * the product's SLA off) last, newest first. The closed ones follow, the most recently closed first. The cursor carries the group, the instant and the id of the
 * last row (`escalation-queue-cursor`). Its members and the SUPERVISORs of its product read it; anybody else, and a team that does not exist, get the same refusal.
 */
async function listQueues(deps: EscalationDeps, query: ListEscalationQueuesQuery): Promise<Result<QueuePage, QueueError>> {
  const scope = await queueScopeOf(deps, query);
  if (scope.isErr()) return scope;
  const holder = holderOf(query.actor, query.assignee);
  if (holder.isErr()) return holder;
  const holderId = holder.unwrap();
  const bounds = pageBounds({ limit: query.limit });
  if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
  const wanted = statesOf(query.state ?? 'open');
  if (wanted === undefined) throw new Error('The state of an escalation queue is validated at the edge'); // the wire schema is an enum
  const filter = slaFilterOf(deps, query);
  const order = orderOf(query);
  const states = filter.nothing || filter.sla !== undefined ? { open: wanted.open, closed: [] } : wanted; // only an open escalation can be late
  const queueScope = scope.unwrap();
  if (order !== undefined) {
    const { sort, direction } = order;
    if (queueScope === undefined || filter.nothing || (states.open.length === 0 && states.closed.length === 0)) return query.cursor !== undefined && decodeSortedCursor('queue', sort, direction, query.cursor).isNone() ? Err(new InvalidListQueryError('cursor')) : Ok({ items: [], nextCursor: null });
    return sortedPage(deps, query.actor, { list: 'queue', source: { kind: 'queue', scope: queueScope, holderId }, states: [...states.open, ...states.closed], sla: filter.sla, sort, direction, limit: bounds.limit, cursor: query.cursor });
  }
  const openAfter = query.cursor === undefined ? undefined : decodeTeamQueueCursor(query.cursor);
  const closedAfter = query.cursor === undefined ? undefined : decodeClosedTeamQueueCursor(query.cursor);
  // A cursor of another queue, or of a group these states do not have, is a 422 like any other: it carries no filter, so this is what is left to refuse.
  if (query.cursor !== undefined && (openAfter?.isSome() === true ? states.open.length === 0 : closedAfter?.isSome() === true ? states.closed.length === 0 : true)) return Err(new InvalidListQueryError('cursor'));
  if (queueScope === undefined || filter.nothing) return Ok({ items: [], nextCursor: null });
  const [openFrom, closedFrom] = [openAfter?.isSome() === true ? openAfter.unwrap() : undefined, closedAfter?.isSome() === true ? closedAfter.unwrap() : undefined];
  const { limit } = bounds;
  const rows = await openThenClosed(
    limit,
    states.open.length > 0 && closedFrom === undefined ? () => deps.queue.page({ scope: queueScope, holderId, states: states.open, limit, after: openFrom, sla: filter.sla }) : undefined,
    states.closed.length > 0 ? (room) => deps.queue.closedQueuePage({ scope: queueScope, holderId, states: states.closed, limit: room, after: closedFrom }) : undefined,
  );
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  const cursorOf = (row: EscalationQueueRow): string | null =>
    OPEN_ESCALATION_STATES.includes(row.state) ? encodeTeamQueueCursor({ dueKey: row.levelSlaDueKey, id: row.id }) : row.closedAt === null ? null : encodeClosedTeamQueueCursor({ closedAt: row.closedAt, id: row.id });
  const nextCursor = rows.length > limit && last !== undefined ? cursorOf(last) : null;
  return Ok({ items: await withTickets(deps, query.actor, items), nextCursor });
}

/** `GET /v1/escalations` (ADR-0129 §6): one team's queue, or every queue the actor reads in a product, in any state. */
export class ListEscalationQueues {
  constructor(private readonly deps: EscalationDeps) {}

  execute(query: ListEscalationQueuesQuery): Promise<Result<QueuePage, QueueError>> {
    return listQueues(this.deps, query);
  }
}

/** The queue of one team (ADR-0055 §1), for Slack's Home and the MCP tools: the open escalations unless a state is asked. */
export class ListTeamEscalations {
  constructor(private readonly deps: EscalationDeps) {}

  execute(query: ListTeamEscalationsQuery): Promise<Result<QueuePage, QueueError>> {
    return listQueues(this.deps, query);
  }
}

export interface CountEscalationQueuesQuery {
  readonly actor: ActorRef;
  readonly teamId?: string | undefined;
  readonly productId?: string | undefined;
  /** The filter of the list (`all` by default): the counts are of the states it has. */
  readonly state?: string | undefined;
  /** The states to count, among those of the filter; without it, all of them. */
  readonly states?: readonly string[] | undefined;
  /** ADR-0134 §1: the `assignee` filter of the list. */
  readonly assignee?: EscalationAssigneeFilter | undefined;
  /** ADR-0161 §8: the SLA filters of the list. */
  readonly breached?: boolean | undefined;
  readonly slaAtRiskOnly?: boolean | undefined;
}

/**
 * ADR-0129 §6: how many escalations a queue has in each state, with the same scope as its list (`queueScopeOf`, in the query, never applied after reading), each
 * count stopping at the cap (`capped`). Nothing of an escalation is answered.
 */
export class CountEscalationQueuesByState {
  constructor(private readonly deps: EscalationDeps) {}

  async execute(query: CountEscalationQueuesQuery): Promise<Result<ReturnType<typeof countsOf>, EscalationQueueNotAllowedError | InvalidListQueryError>> {
    const scope = await queueScopeOf(this.deps, query);
    if (scope.isErr()) return scope;
    const holder = holderOf(query.actor, query.assignee);
    if (holder.isErr()) return holder;
    const states = countedStatesOf(query.state ?? 'all', query.states);
    if (states.isErr()) return states;
    const queueScope = scope.unwrap();
    const filter = slaFilterOf(this.deps, query);
    if (queueScope === undefined || filter.nothing) return Ok(countsOf(states.unwrap().map((state) => ({ state, count: 0 }))));
    return Ok(countsOf(await this.deps.queue.countQueue({ scope: queueScope, holderId: holder.unwrap(), states: states.unwrap(), cap: ESCALATION_COUNT_CAP, sla: filter.sla })));
  }
}

export interface ListMyHelpDeskEscalationsQuery {
  readonly actor: ActorRef;
  /**
   * ADR-0062 §1: `all` (the default, «Todas»): every ticket of the agent's help desk teams; `assigned`: the tickets assigned to the agent; `opened` («Derivé
   * yo»): the escalations the agent opened, whoever the ticket is assigned to now.
   */
  readonly scope?: HelpDeskView | undefined;
  /** ADR-0129 §6, in any view: one state, `open`, `closed` or `all`; without it, the open ones (see `EscalationStateFilter`). */
  readonly state?: string | undefined;
  /** ADR-0161 §8, §9: the SLA filters and the order of the list, as in the queue. */
  readonly breached?: boolean | undefined;
  readonly slaAtRiskOnly?: boolean | undefined;
  readonly sort?: string | undefined;
  readonly direction?: string | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

type MyEscalationsPage = { readonly items: readonly EscalationSummaryRow[]; readonly nextCursor: string | null };

/** What a view of «Mis derivaciones» reads: the help desk teams that own the tickets, and the tickets or the opener of the view. */
interface HelpDeskScope {
  readonly ownerTeamIds: readonly string[];
  readonly ticketIds: readonly string[] | undefined;
  readonly openedBy: string | undefined;
}

/**
 * The help desk teams are the agent's CURRENT teams of level 1 in a product where they hold a role (`EscalationPolicy.isHelpDesk`), and every view is limited to
 * the escalations those teams own (`ownerTeamId`), in the query, never applied after reading a page: whoever leaves a help desk stops seeing what they escalated
 * for it. `undefined` when the view has nothing to read (no help desk team, or no assigned ticket that can have an escalation).
 */
async function helpDeskScopeOf(deps: EscalationDeps, tickets: HelpDeskTickets, actor: Extract<ActorRef, { type: 'AGENT' }>, view: HelpDeskView): Promise<HelpDeskScope | undefined> {
  const ownerTeamIds: string[] = [];
  for (const teamId of actor.teamIds) {
    const team = await deps.teams.find(teamId);
    if (team.isSome() && team.unwrap().level === 1 && deps.policy.isHelpDesk(actor, { productId: team.unwrap().productId, ownerTeamId: teamId })) ownerTeamIds.push(teamId);
  }
  if (ownerTeamIds.length === 0) return undefined;
  const ticketIds = view === 'assigned' ? await tickets.openAssignedTo(actor) : undefined;
  if (ticketIds?.length === 0) return undefined;
  return { ownerTeamIds, ticketIds, openedBy: view === 'opened' ? actor.agentId : undefined };
}

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062, ADR-0129 §6): the escalations of the tickets an agent works as help desk, a page at a time, in one of three views and
 * any state. The open escalations go first, those waiting for the help desk first, then the others; in each group the nearest due instant of a running level clock
 * of the current leg first (product decision of 2026-10-16), then the oldest first, those without one last (the cursor carries the view, the group, the due key
 * and the id of the last row). The closed ones follow, the most recently closed first, then the newest (the cursor carries the view, the closing instant and the
 * id). An agent in no help desk team gets an empty page; anyone but an agent is refused.
 */
export class ListMyHelpDeskEscalations {
  constructor(
    private readonly deps: EscalationDeps,
    private readonly tickets: HelpDeskTickets,
  ) {}

  async execute(query: ListMyHelpDeskEscalationsQuery): Promise<Result<MyEscalationsPage, EscalationQueueNotAllowedError | InvalidListQueryError>> {
    const { actor } = query;
    if (actor.type !== 'AGENT') return Err(new EscalationQueueNotAllowedError());
    const view = query.scope ?? 'all';
    const bounds = pageBounds({ limit: query.limit });
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const wanted = statesOf(query.state ?? 'open');
    if (wanted === undefined) throw new Error('The state of an escalation list is validated at the edge'); // the wire schema is an enum
    const filter = slaFilterOf(this.deps, query);
    const order = orderOf(query);
    const states = filter.nothing || filter.sla !== undefined ? { open: wanted.open, closed: [] } : wanted; // only an open escalation can be late
    if (order !== undefined) {
      const { sort, direction } = order;
      const scope = await helpDeskScopeOf(this.deps, this.tickets, actor, view);
      if (scope === undefined || filter.nothing || (states.open.length === 0 && states.closed.length === 0)) return query.cursor !== undefined && decodeSortedCursor(view, sort, direction, query.cursor).isNone() ? Err(new InvalidListQueryError('cursor')) : Ok({ items: [], nextCursor: null });
      return sortedPage(this.deps, actor, { list: view, source: { kind: 'helpDesk', ...scope }, states: [...states.open, ...states.closed], sla: filter.sla, sort, direction, limit: bounds.limit, cursor: query.cursor });
    }
    const openAfter = query.cursor === undefined ? undefined : decodeHelpDeskCursor(view, query.cursor);
    const closedAfter = query.cursor === undefined ? undefined : decodeClosedCursor(view, query.cursor);
    // A cursor of another view, or of a group these states do not have, is a 422 `cursor` (ADR-0062 §3).
    if (query.cursor !== undefined && (openAfter?.isSome() === true ? states.open.length === 0 : closedAfter?.isSome() === true ? states.closed.length === 0 : true)) return Err(new InvalidListQueryError('cursor'));
    const scope = await helpDeskScopeOf(this.deps, this.tickets, actor, view);
    if (scope === undefined || filter.nothing) return Ok({ items: [], nextCursor: null });

    const { limit } = bounds;
    const [openFrom, closedFrom] = [openAfter?.isSome() === true ? openAfter.unwrap() : undefined, closedAfter?.isSome() === true ? closedAfter.unwrap() : undefined];
    const rows = await openThenClosed(
      limit,
      states.open.length > 0 && closedFrom === undefined ? () => this.deps.queue.helpDeskPage({ ...scope, states: states.open, limit, after: openFrom, sla: filter.sla }) : undefined,
      states.closed.length > 0 ? (room) => this.deps.queue.closedPage({ ...scope, states: states.closed, limit: room, after: closedFrom }) : undefined,
    );
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    const cursorOf = (row: EscalationQueueRow): string | null =>
      OPEN_ESCALATION_STATES.includes(row.state)
        ? encodeHelpDeskCursor(view, { awaiting: row.state === 'AWAITING_INFORMATION', dueKey: row.levelSlaDueKey, id: row.id })
        : row.closedAt === null
          ? null
          : encodeClosedCursor(view, { closedAt: row.closedAt, id: row.id });
    const nextCursor = rows.length > limit && last !== undefined ? cursorOf(last) : null;
    return Ok({ items: await withTickets(this.deps, actor, items), nextCursor });
  }
}

export interface CountMyHelpDeskEscalationsQuery {
  readonly actor: ActorRef;
  readonly scope?: HelpDeskView | undefined;
  readonly state?: string | undefined;
  readonly states?: readonly string[] | undefined;
  /** ADR-0161 §8: the SLA filters of the list. */
  readonly breached?: boolean | undefined;
  readonly slaAtRiskOnly?: boolean | undefined;
}

/** ADR-0129 §6: how many escalations each state has in a view of «Mis derivaciones», with the scope of its list (`helpDeskScopeOf`), each count stopping at the cap. */
export class CountMyHelpDeskEscalationsByState {
  constructor(
    private readonly deps: EscalationDeps,
    private readonly tickets: HelpDeskTickets,
  ) {}

  async execute(query: CountMyHelpDeskEscalationsQuery): Promise<Result<ReturnType<typeof countsOf>, EscalationQueueNotAllowedError | InvalidListQueryError>> {
    const { actor } = query;
    if (actor.type !== 'AGENT') return Err(new EscalationQueueNotAllowedError());
    const states = countedStatesOf(query.state ?? 'all', query.states);
    if (states.isErr()) return states;
    const scope = await helpDeskScopeOf(this.deps, this.tickets, actor, query.scope ?? 'all');
    const filter = slaFilterOf(this.deps, query);
    if (scope === undefined || filter.nothing) return Ok(countsOf(states.unwrap().map((state) => ({ state, count: 0 }))));
    return Ok(countsOf(await this.deps.queue.countHelpDesk({ ...scope, states: states.unwrap(), cap: ESCALATION_COUNT_CAP, sla: filter.sla })));
  }
}
