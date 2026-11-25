import { pageBounds } from '../../shared/application/page-query.js';
import { roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isEscalationState, OPEN_ESCALATION_STATES } from '../domain/escalation.js';
import type { Escalation, EscalationClosure, EscalationLeg, EscalationNote, EscalationState, InformationRequest, RelatedLinkSkip } from '../domain/escalation.js';
import { EscalatedTicketNotFoundError, EscalationNotFoundError, EscalationQueueNotAllowedError } from '../domain/escalation.errors.js';
import type { EscalationDeps } from './escalation-deps.js';
import { decodeClosedCursor, decodeHelpDeskCursor, decodeTeamQueueCursor, encodeClosedCursor, encodeHelpDeskCursor, encodeTeamQueueCursor } from './escalation-queue-cursor.js';
import type { HelpDeskView } from './escalation-queue-cursor.js';
import type { EscalationQueueRow } from './ports/escalation-queue.reader.js';
import type { EscalationTicketDigest } from './ports/escalation-ticket-digests.js';
import type { HelpDeskTickets } from './ports/help-desk-tickets.js';
import type { LevelSlaView } from './level-sla-views.js';
import type { LegSlaSnapshot } from '../domain/level-sla.js';

/**
 * A row of a list of escalations with what it shows of each of its tickets, in the order of `ticketIds` (a ticket ticketing does not answer is left out), and
 * the level SLA of its current leg as it stands now (ADR-0058 §6).
 */
export type EscalationSummaryRow = EscalationQueueRow & { readonly tickets: readonly EscalationTicketDigest[]; readonly sla: LevelSlaView | null };

/**
 * An escalation as the help desk, its target team and the product's supervisors read it: internal, never shown to a customer (golden rule 2). The texts are
 * what people wrote and may name the customer, so they are in this view only, never in a list, an event or a log line (golden rule 7).
 */
export interface EscalationView {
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
  readonly tickets: readonly EscalationTicketDigest[];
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
 * read are named; another one is left out of `tickets`, like a ticket ticketing does not answer (its id stays in `ticketIds`).
 */
async function withTickets<T extends { readonly ticketIds: readonly string[]; readonly productId: string; readonly levelSla: LegSlaSnapshot | null }>(
  deps: EscalationDeps,
  actor: ActorRef,
  rows: readonly T[],
): Promise<Array<T & { readonly tickets: readonly EscalationTicketDigest[]; readonly sla: LevelSlaView | null }>> {
  const ids = [...new Set(rows.flatMap((row) => row.ticketIds))];
  const readable: string[] = [];
  for (const id of ids) if (await readsTicket(deps, actor, id)) readable.push(id);
  const found = readable.length === 0 ? new Map<string, EscalationTicketDigest>() : await deps.ticketDigests.digestsOf(readable);
  const slas = await deps.slaViews.viewsOf(rows);
  return rows.map((row, index) => ({ ...row, tickets: row.ticketIds.flatMap((id) => found.get(id) ?? []), sla: slas[index] ?? null }));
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
    takerId: escalation.takerId,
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
    takerId: escalation.takerId,
    redirectCount: escalation.redirectCount,
    openedAt,
    legStartedAt: legs[legs.length - 1]?.startedAt ?? openedAt,
    levelSla: escalation.levelSla,
    levelSlaDueKey: escalation.levelSlaDueKey,
    closedAt: closure?.at ?? null,
  };
};

const partiesOf = (escalation: Escalation) => ({ productId: escalation.productId, ownerTeamId: escalation.ownerTeamId, teamId: escalation.teamId, takerId: escalation.takerId });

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
    return Ok(view);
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

export interface ListTeamEscalationsQuery {
  readonly actor: ActorRef;
  readonly teamId: string;
  /** One state; without it, the open ones (`PENDING`, `IN_PROGRESS`, `AWAITING_INFORMATION`): the work of the team. */
  readonly state?: string | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

/**
 * The queue of a team (ADR-0055 §1): the escalations whose current leg is at it, a page at a time. The nearest due instant of a running level clock of the
 * current leg first (product decision of 2026-10-16), then newest first; those without one (no clocks, paused, met, the product's SLA off) last, newest first.
 * The cursor carries the due key and the id of the last row (`escalation-queue-cursor`). Its members and the SUPERVISORs of its product read it; anybody else,
 * and a team that does not exist, get the same refusal.
 */
export class ListTeamEscalations {
  constructor(private readonly deps: EscalationDeps) {}

  async execute(query: ListTeamEscalationsQuery): Promise<Result<{ readonly items: readonly EscalationSummaryRow[]; readonly nextCursor: string | null }, EscalationQueueNotAllowedError | InvalidListQueryError>> {
    const teamId = canonicalUuid(query.teamId);
    const team = teamId === undefined ? undefined : await this.deps.teams.find(teamId);
    if (team === undefined || team.isNone() || !this.deps.policy.canReadQueue(query.actor, team.unwrap())) return Err(new EscalationQueueNotAllowedError());
    const bounds = pageBounds({ limit: query.limit });
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const after = query.cursor === undefined ? undefined : decodeTeamQueueCursor(query.cursor);
    if (after?.isNone() === true) return Err(new InvalidListQueryError('cursor'));
    const states = query.state === undefined ? OPEN_ESCALATION_STATES : isEscalationState(query.state) ? [query.state] : undefined;
    if (states === undefined) throw new Error('The state of an escalation queue is validated at the edge'); // the wire schema is an enum
    const rows = await this.deps.queue.page({ teamId: team.unwrap().id, states, limit: bounds.limit, after: after?.unwrap() });
    const items = rows.slice(0, bounds.limit);
    const last = items.at(-1);
    const nextCursor = rows.length > bounds.limit && last !== undefined ? encodeTeamQueueCursor({ dueKey: last.levelSlaDueKey, id: last.id }) : null;
    return Ok({ items: await withTickets(this.deps, query.actor, items), nextCursor });
  }
}

export interface ListMyHelpDeskEscalationsQuery {
  readonly actor: ActorRef;
  /**
   * ADR-0062 §1: `all` (the default, «Todas»): every ticket of the agent's help desk teams; `assigned`: the tickets assigned to the agent; `opened` («Derivé
   * yo»): the escalations the agent opened, whoever the ticket is assigned to now.
   */
  readonly scope?: HelpDeskView | undefined;
  /** ADR-0062 §2: only with `opened`: `open` (the default) or `closed` (`RESOLVED` and `RETURNED`). The wire schema refuses it with another view. */
  readonly state?: 'open' | 'closed' | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

type MyEscalationsPage = { readonly items: readonly EscalationSummaryRow[]; readonly nextCursor: string | null };

/**
 * «Mis derivaciones» (ADR-0056 §5, ADR-0062): the escalations of the tickets an agent works as help desk, a page at a time, in one of three views. The help desk
 * teams are the agent's CURRENT teams of level 1 in a product where they hold a role (`EscalationPolicy.isHelpDesk`), and every view is limited to the
 * escalations those teams own (`ownerTeamId`), in the query, never applied after reading a page: whoever leaves a help desk stops seeing what they escalated
 * for it. The open escalations go those waiting for the help desk first, then the others; in each group the nearest due instant of a running level clock of
 * the current leg first (product decision of 2026-10-16), then the oldest first, those without one last (the cursor carries the view, the group, the due key
 * and the id of the last row). The closed ones an agent opened go the most recently closed first, then the newest (the cursor carries the closing instant and
 * the id). An agent in no help desk team gets an empty page; anyone but an agent is refused.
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
    if (query.state !== undefined && view !== 'opened') return Err(new InvalidListQueryError('state')); // only «Derivé yo» has a state (ADR-0062 §3)
    const bounds = pageBounds({ limit: query.limit });
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const closed = view === 'opened' && query.state === 'closed';
    const openAfter = query.cursor === undefined || closed ? undefined : decodeHelpDeskCursor(view, query.cursor);
    const closedAfter = query.cursor === undefined || !closed ? undefined : decodeClosedCursor(query.cursor);
    if (openAfter?.isNone() === true || closedAfter?.isNone() === true) return Err(new InvalidListQueryError('cursor'));
    const empty = { items: [], nextCursor: null };

    const ownerTeamIds: string[] = [];
    for (const teamId of actor.teamIds) {
      const team = await this.deps.teams.find(teamId);
      if (team.isSome() && team.unwrap().level === 1 && this.deps.policy.isHelpDesk(actor, { productId: team.unwrap().productId, ownerTeamId: teamId })) ownerTeamIds.push(teamId);
    }
    if (ownerTeamIds.length === 0) return Ok(empty);

    if (closed) {
      const rows = await this.deps.queue.closedPage({ ownerTeamIds, openedBy: actor.agentId, limit: bounds.limit, after: closedAfter?.unwrap() });
      return Ok(await this.pageOf(actor, rows, bounds.limit, (last) => (last.closedAt === null ? null : encodeClosedCursor({ closedAt: last.closedAt, id: last.id }))));
    }
    const ticketIds = view === 'assigned' ? await this.tickets.openAssignedTo(actor) : undefined;
    if (ticketIds?.length === 0) return Ok(empty);
    const openedBy = view === 'opened' ? actor.agentId : undefined;
    const rows = await this.deps.queue.helpDeskPage({ ownerTeamIds, ticketIds, openedBy, limit: bounds.limit, after: openAfter?.unwrap() });
    return Ok(await this.pageOf(actor, rows, bounds.limit, (last) => encodeHelpDeskCursor(view, { awaiting: last.state === 'AWAITING_INFORMATION', dueKey: last.levelSlaDueKey, id: last.id })));
  }

  /** The first `limit` rows with their tickets; a cursor after the last one when the store answered one more. */
  private async pageOf(actor: ActorRef, rows: readonly EscalationQueueRow[], limit: number, cursorOf: (last: EscalationQueueRow) => string | null): Promise<MyEscalationsPage> {
    const items = rows.slice(0, limit);
    const last = items.at(-1);
    const nextCursor = rows.length > limit && last !== undefined ? cursorOf(last) : null;
    return { items: await withTickets(this.deps, actor, items), nextCursor };
  }
}
