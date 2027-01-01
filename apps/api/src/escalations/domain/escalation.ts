import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import {
  EscalationLimitReachedError,
  EscalationTransitionNotAllowedError,
  InvalidEscalationDataError,
  InvalidEscalationTargetError,
  RedirectLimitReachedError,
  TicketNotUnlinkableError,
} from './escalation.errors.js';
import type { EscalationField } from './escalation.errors.js';
import { copyLegSla, keptLegSla, levelAtRiskAtOf, levelBreachAtOf, liveLevelClocksOf, nearestRunningDueOf, NO_LEVEL_SLA_DUE, rebasedLegSla, retargetedLegSla, startedLegSla } from './level-sla.js';
import type { LegPlace, LegSlaSnapshot, LegSlaTerms } from './level-sla.js';
import { SlaClockState } from '../../shared/kernel/sla-clock.js';
import type { ClockCalendar } from '../../shared/kernel/sla-clock.js';

/** The states of an escalation (docs/03). Open while `PENDING`, `IN_PROGRESS` or `AWAITING_INFORMATION`; `RESOLVED` and `RETURNED` are terminal (ADR-0055 §5). */
export const EscalationState = {
  PENDING: 'PENDING',
  IN_PROGRESS: 'IN_PROGRESS',
  AWAITING_INFORMATION: 'AWAITING_INFORMATION',
  RESOLVED: 'RESOLVED',
  RETURNED: 'RETURNED',
} as const;
export type EscalationState = (typeof EscalationState)[keyof typeof EscalationState];

export const ESCALATION_STATES: readonly EscalationState[] = Object.freeze(Object.values(EscalationState));
export const OPEN_ESCALATION_STATES: readonly EscalationState[] = Object.freeze([EscalationState.PENDING, EscalationState.IN_PROGRESS, EscalationState.AWAITING_INFORMATION]);

/** The open states from which a holder is let go (ADR-0065 §2, ADR-0130 §4: a `PENDING` assigned escalation too). */
const RELEASABLE_STATES: readonly EscalationState[] = Object.freeze([EscalationState.PENDING, EscalationState.IN_PROGRESS, EscalationState.AWAITING_INFORMATION]);

/** The terminal states (ADR-0055 §5): what «Derivé yo» lists as closed (ADR-0062 §2). */
export const CLOSED_ESCALATION_STATES: readonly EscalationState[] = Object.freeze([EscalationState.RESOLVED, EscalationState.RETURNED]);
export const isEscalationState = (value: string): value is EscalationState => (ESCALATION_STATES as readonly string[]).includes(value);
export const isOpenEscalationState = (state: EscalationState): boolean => OPEN_ESCALATION_STATES.includes(state);

/** ADR-0004, ADR-0055 §3: two redirects per escalation in the pilot, with no setting to change it. */
export const MAX_REDIRECTS = 2;
/** What one escalation document keeps at most: a bound on its size, far above what a real escalation needs. */
export const MAX_NOTES = 200;
export const MAX_INFORMATION_REQUESTS = 50;
/** ADR-0066 §2: the tickets one escalation is linked to, at most. */
export const MAX_TICKETS = 50;

const MAX_REASON = 1000;
const MAX_TEXT = 5000;

export const ESCALATION_OPENED = 'escalations.escalation-opened';
export const ESCALATION_TAKEN = 'escalations.escalation-taken';
export const ESCALATION_ASSIGNED = 'escalations.escalation-assigned';
export const INFORMATION_REQUESTED = 'escalations.information-requested';
export const INFORMATION_PROVIDED = 'escalations.information-provided';
export const ESCALATION_REDIRECTED = 'escalations.escalation-redirected';
export const ESCALATION_RESOLVED = 'escalations.escalation-resolved';
export const ESCALATION_RETURNED = 'escalations.escalation-returned';
export const ESCALATION_NOTE_ADDED = 'escalations.note-added';
export const ESCALATION_RELEASED = 'escalations.escalation-released';
export const TICKET_LINKED = 'escalations.ticket-linked';
export const TICKET_UNLINKED = 'escalations.ticket-unlinked';

/** A team an escalation can be sent to, as the use case read it from the products context: its product and its level (ADR-0019). */
export interface EscalationTarget {
  readonly id: string;
  readonly productId: string;
  readonly level: number;
}

/**
 * One stretch of the escalation at one team (ADR-0019, ADR-0055 §3): the team, a snapshot of its level when the leg started, why it was redirected there
 * (`null` for the first leg) and who took it. Every leg starts without a taker: the time to take is a target of each level.
 */
export interface EscalationLeg {
  readonly teamId: string;
  readonly level: number;
  readonly startedAt: Date;
  readonly reason: string | null;
  readonly takenBy: string | null;
  readonly takenAt: Date | null;
  /**
   * The level clocks of the leg (ADR-0058 §6), `null` when it has none: its product's SLA was off, or the escalation was opened before it was turned on
   * (ADR-0059 §1). A leg that ended keeps its stopped clocks, for the reports by level.
   */
  readonly sla: LegSlaSnapshot | null;
  /**
   * B5: the leg has stored clocks the store could not read (`sla` is `null` for this model). It never starts fresh clocks over them, so the store can keep
   * what it has instead of overwriting it with new clocks. Absent on every leg the model wrote.
   */
  readonly slaUnreadable?: boolean;
}

/**
 * R3 review, ADR-0066 §3: the customer of a linked ticket, by id, for the history of a customer or a company (ADR-0057 §4): the contact of the ticket (fixed: a
 * contact change never rewrites a ticket's snapshot) and the company of its snapshot, kept current with the ticket. Never shown by an escalation.
 */
export interface EscalationCustomer {
  readonly contactId: string | null;
  readonly companyId: string | null;
}

/** A question of the target team to the help desk and its answer (ADR-0055 §4). Never sent to the customer. */
export interface InformationRequest {
  readonly id: string;
  readonly question: string;
  readonly askedBy: string;
  readonly askedAt: Date;
  readonly answer: string | null;
  readonly answeredBy: string | null;
  readonly answeredAt: Date | null;
}

export interface EscalationNote {
  readonly id: string;
  readonly authorId: string;
  readonly body: string;
  readonly createdAt: Date;
}

/** How the escalation ended: resolved with a note, or returned with a reason (ADR-0055 §2). */
export interface EscalationClosure {
  readonly kind: 'RESOLVED' | 'RETURNED';
  readonly text: string;
  readonly by: string;
  readonly at: Date;
}

/**
 * A linked ticket and the escalation window of that ticket the escalation belongs to (ADR-0053 §4, ADR-0055 §5): the id of the escalation that took the ticket
 * from no open escalation to at least one. The first link is the origin ticket, the one the escalation was opened for (ADR-0066 §5).
 */
export interface EscalationTicketLink {
  readonly ticketId: string;
  readonly windowKey: string;
  /** The customer of that ticket (ADR-0066 §3), ids only. Absent when it was never recorded (an escalation of before, a ticket ticketing could not read). */
  readonly customer?: EscalationCustomer;
}

/** A ticket to link (ADR-0066 §3): its window as it joins or opens it, and its customer when ticketing answered it. */
export interface LinkTicketInput {
  readonly ticketId: string;
  readonly windowKey: string;
  readonly customer?: EscalationCustomer | undefined;
}

/**
 * PERSONAL DATA: the reason, the summary, the questions and answers, the notes and the closure text are what people wrote, and may name the customer. They never
 * leave the escalation by an event, a log line or a span (golden rule 7), and the store keeps them apart under `pii`.
 */
export interface EscalationSnapshot {
  id: string;
  version: number;
  productId: string;
  /** The help desk that escalated: the owner team of the ticket (ADR-0025), which never changes. */
  ownerTeamId: string;
  tickets: EscalationTicketLink[];
  state: EscalationState;
  reason: string;
  summary: string;
  openedBy: string;
  openedAt: Date;
  /** At least one; the last one is the current team. */
  legs: EscalationLeg[];
  informationRequests: InformationRequest[];
  notes: EscalationNote[];
  closure: EscalationClosure | null;
  /**
   * ADR-0058 §8 (product decision of 2026-10-15): the product's SLA is off, so the level clocks keep counting but give no due key to the queues. Followed on
   * every change of the escalation and by the walk that runs when the product's SLA is configured.
   */
  levelSlaSuspended: boolean;
  /**
   * ADR-0161 §8: when a live running clock of the current leg first has a quarter of its target left (`levelAtRiskAtOf`), which depends on the product's calendar,
   * so the aggregate computes it whenever it is given one (`keepLevelSla` and the methods that call it). Read it through `levelSlaAtRiskAtOf`, which leaves it out
   * where it does not apply (closed, suspended, no running clock): what is stored is never stale.
   */
  levelSlaAtRiskAt: Date | null;
  /**
   * ADR-0076 §2: the related tickets of the origin ticket that the link after escalating left out, with why (ids and closed words only). Replaced by every run
   * of that link; empty when every related ticket was linked, or the origin ticket had none.
   */
  relatedLinkSkips: RelatedLinkSkip[];
}

/**
 * Why a related ticket was not linked when its related ticket was escalated (ADR-0076 §2): the reasons of `TICKET_NOT_LINKABLE` (ADR-0066 §2), the cap of
 * tickets of an escalation, the agent who escalated may no longer link (deactivated, or out of the help desk), the ticket is gone, or the escalation closed
 * before the link ran.
 */
export const RELATED_LINK_SKIP_REASONS = ['PENDING_TRIAGE', 'DISCARDED', 'FROZEN', 'SOLVED', 'CLOSED', 'OTHER_PRODUCT', 'ESCALATION_LIMIT_REACHED', 'NOT_ALLOWED', 'NOT_FOUND', 'ESCALATION_CLOSED'] as const;
export type RelatedLinkSkipReason = (typeof RELATED_LINK_SKIP_REASONS)[number];

export interface RelatedLinkSkip {
  readonly ticketId: string;
  readonly reason: RelatedLinkSkipReason;
}

/**
 * The due key of the queues of escalations (product decision of 2026-10-16): the nearest due instant of a running level clock of the CURRENT leg of an open
 * escalation, or `NO_LEVEL_SLA_DUE` when none runs (no clocks, paused, met or stopped, closed) or the product's SLA is off. Stored with the escalation on
 * every save, so a page reads in that order.
 */
export function levelSlaDueKeyOf(snapshot: EscalationSnapshot): Date {
  const sla = snapshot.legs.at(-1)?.sla ?? null;
  if (!isOpenEscalationState(snapshot.state) || snapshot.levelSlaSuspended || sla === null) return NO_LEVEL_SLA_DUE;
  return nearestRunningDueOf(sla) ?? NO_LEVEL_SLA_DUE;
}

/**
 * ADR-0161 §8, the «Vencidas» filter: when the current leg of an open escalation is breached, or will be if nothing changes (`levelBreachAtOf`); `null` for a
 * closed escalation, a suspended SLA (the product's), no clocks, and no live clock that runs or waits. Stored with the escalation on every save, next to the due key.
 */
export function levelSlaBreachAtOf(snapshot: EscalationSnapshot): Date | null {
  const sla = snapshot.legs.at(-1)?.sla ?? null;
  if (!isOpenEscalationState(snapshot.state) || snapshot.levelSlaSuspended || sla === null) return null;
  return levelBreachAtOf(sla);
}

/**
 * ADR-0161 §8, the «En riesgo» filter: the instant the aggregate computed (`levelSlaAtRiskAt`), or `null` where it does not apply: a closed escalation, a
 * suspended SLA, and a current leg with no live running clock, so a change whose SLA could not be read never leaves an instant for a clock that no longer runs.
 */
export function levelSlaAtRiskAtOf(snapshot: EscalationSnapshot): Date | null {
  const sla = snapshot.legs.at(-1)?.sla ?? null;
  if (!isOpenEscalationState(snapshot.state) || snapshot.levelSlaSuspended || sla === null) return null;
  return liveLevelClocksOf(sla).some((clock) => clock.state === SlaClockState.RUNNING) ? snapshot.levelSlaAtRiskAt : null;
}

export interface OpenEscalationInput {
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly ticketId: string;
  /** The window the ticket is in when another escalation of it is open; `null` when this one opens it (its key is then its own id). */
  readonly windowKey: string | null;
  readonly target: EscalationTarget;
  readonly reason: string;
  readonly summary: string;
  /** The customer of the ticket (R3 review), when ticketing answered it: kept on its link. */
  readonly customer?: EscalationCustomer | undefined;
}

/** A text in the one form an escalation keeps it, or `undefined`: trimmed, in NFC, 1 to `max` characters. Line breaks are allowed: people explain things. */
function cleanText(raw: string, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = raw.trim().normalize('NFC');
  return text === '' || characterCount(text) > max ? undefined : text;
}

const invalid = (field: EscalationField): Result<never, InvalidEscalationDataError> => Err(new InvalidEscalationDataError(field));

/** The agent behind the context: every action on an escalation is a person's (the ticket's sync is the system's, and lives in ticketing). */
const agentOf = (ctx: DomainContext): string | undefined => (ctx.actor.type === 'AGENT' ? ctx.actor.agentId : undefined);

/**
 * "Derivación" (docs/03, ADR-0003, ADR-0004, ADR-0019, ADR-0055): an internal request from the help desk that owns a ticket to a specialist team of the same
 * product. A separate aggregate, linked to one or more tickets; the specialists never talk to the customer. It moves through its state machine:
 *
 * ```
 * PENDING ──take──▶ IN_PROGRESS ──resolve(note)──▶ RESOLVED
 *    │                 │    ▲
 *    │                 │    └──provide information──┐
 *    │                 └──request information──▶ AWAITING_INFORMATION
 *    ├──redirect(team, reason)──▶ PENDING (a new leg; also from IN_PROGRESS)
 *    └──return(reason)──▶ RETURNED (also from IN_PROGRESS)
 * ```
 *
 * The system releases what a deactivated agent took (ADR-0065), and an agent may release it too (ADR-0071 §9): `IN_PROGRESS` back to `PENDING` on the same leg;
 * `AWAITING_INFORMATION` keeps waiting without a taker, and the answer then puts it `PENDING` instead of `IN_PROGRESS`. Who holds the current leg can also be
 * chosen (`assign`, ADR-0071 §2), on the same leg.
 *
 * Who may do each thing is the use cases' (policies over the actor and the teams); what must stay true of the escalation itself is here. Its events carry ids,
 * the team and the level of the leg, and the instant (`occurredAt`), which is what the per-level targets of Phase 4 need (ADR-0019, ADR-0055 §8).
 */
export class Escalation extends AggregateRoot<string> {
  private constructor(private data: EscalationSnapshot) {
    super(data.id, data.version);
  }

  static open(input: OpenEscalationInput, ctx: DomainContext): Result<Escalation, InvalidEscalationDataError | InvalidEscalationTargetError> {
    if (!isCanonicalUuid(input.productId)) return invalid('productId');
    if (!isCanonicalUuid(input.ownerTeamId)) return invalid('ownerTeamId');
    if (!isCanonicalUuid(input.ticketId) || (input.windowKey !== null && !isCanonicalUuid(input.windowKey))) return invalid('ticketIds');
    const openedBy = agentOf(ctx);
    if (openedBy === undefined) return invalid('actor');
    const target = checkTarget(input.target, input.productId, [input.ownerTeamId]);
    if (target.isErr()) return target;
    const reason = cleanText(input.reason, MAX_REASON);
    if (reason === undefined) return invalid('reason');
    const summary = cleanText(input.summary, MAX_TEXT);
    if (summary === undefined) return invalid('summary');

    const id = ctx.nextId();
    const escalation = new Escalation({
      id,
      version: 0,
      productId: input.productId,
      ownerTeamId: input.ownerTeamId,
      tickets: [linkOf({ ticketId: input.ticketId, windowKey: input.windowKey ?? id, customer: input.customer })],
      state: EscalationState.PENDING,
      reason,
      summary,
      openedBy,
      openedAt: ctx.now,
      legs: [{ teamId: input.target.id, level: input.target.level, startedAt: ctx.now, reason: null, takenBy: null, takenAt: null, sla: null }],
      informationRequests: [],
      notes: [],
      closure: null,
      levelSlaSuspended: false,
      levelSlaAtRiskAt: null,
      relatedLinkSkips: [],
    });
    escalation.emit(ESCALATION_OPENED, { ticketIds: escalation.ticketIds, ownerTeamId: input.ownerTeamId, teamId: input.target.id, level: input.target.level }, ctx);
    return Ok(escalation);
  }

  static fromSnapshot(snapshot: EscalationSnapshot): Escalation {
    return new Escalation(copy(snapshot));
  }

  get productId(): string {
    return this.data.productId;
  }

  get ownerTeamId(): string {
    return this.data.ownerTeamId;
  }

  get ticketIds(): string[] {
    return this.data.tickets.map((link) => link.ticketId);
  }

  /** ADR-0066 §5: the ticket the escalation was opened for, its first link, which is never unlinked. */
  get originTicketId(): string {
    const origin = this.data.tickets[0];
    if (origin === undefined) throw new Error(`The escalation ${this.id} has no ticket`); // `open` always links one and the origin is never unlinked
    return origin.ticketId;
  }

  get state(): EscalationState {
    return this.data.state;
  }

  get isOpen(): boolean {
    return isOpenEscalationState(this.data.state);
  }

  /** The team of the current leg. */
  get teamId(): string {
    return this.currentLeg().teamId;
  }

  /** The level of the current leg, as it was when the leg started (ADR-0019). */
  get level(): number {
    return this.currentLeg().level;
  }

  /**
   * Who holds the current leg; `null` while nobody does (a new leg starts without a holder). ADR-0130 §5: in `PENDING` it is who the escalation is assigned to
   * (`takenAt` stays `null`); once taken, or while it is worked, it is who took it or was assigned it.
   */
  get holderId(): string | null {
    return this.currentLeg().takenBy;
  }

  /** ADR-0065 §2, ADR-0071 §9, ADR-0130 §4: whether `release` lets go of a holder now: someone holds the current leg and it is open (`PENDING` assigned, `IN_PROGRESS`, `AWAITING_INFORMATION`). */
  get isReleasable(): boolean {
    return this.holderId !== null && RELEASABLE_STATES.includes(this.data.state);
  }

  get redirectCount(): number {
    return this.data.legs.length - 1;
  }

  /** The escalation window of that linked ticket (ADR-0053 §4); `undefined` for a ticket it is not linked to. */
  windowKeyOf(ticketId: string): string | undefined {
    return this.data.tickets.find((link) => link.ticketId === ticketId)?.windowKey;
  }

  /**
   * A member of the target team takes it (`PENDING` to `IN_PROGRESS`). Who may is the use case's: any active member of the team of the current leg. ADR-0130 §2:
   * also when it is assigned, to anyone: the assignment is a reservation. The event names the assignee it had (`previousAgentId`, `null` when nobody).
   */
  take(ctx: DomainContext): Result<void, InvalidEscalationDataError | EscalationTransitionNotAllowedError> {
    const agentId = agentOf(ctx);
    if (agentId === undefined) return invalid('actor');
    const allowed = this.allowedFrom([EscalationState.PENDING]);
    if (allowed.isErr()) return allowed;
    const previousAgentId = this.holderId;
    this.replaceCurrentLeg({ ...this.currentLeg(), takenBy: agentId, takenAt: ctx.now });
    this.data = { ...this.data, state: EscalationState.IN_PROGRESS };
    this.emit(ESCALATION_TAKEN, { ticketIds: this.ticketIds, teamId: this.teamId, level: this.level, agentId, previousAgentId }, ctx);
    return Ok(undefined);
  }

  /**
   * ADR-0071 §2, ADR-0130 §1: who holds the current leg, chosen. A `PENDING` escalation stays `PENDING` and untaken (`takenAt` stays `null`): it is assigned, the
   * time to take keeps running, and taking it stays a step of its own (`take`), also when the agent assigns it to themselves. One being worked (`IN_PROGRESS`,
   * `AWAITING_INFORMATION`, held or released while it waited) changes holder and keeps its state and when the leg was first taken. Always the same leg. The event
   * names the new holder and the one it had (`null` when nobody). `false`, with no change and no event, for the agent who holds it already. Which agents may hold
   * it and who may choose is the use case's.
   */
  assign(assigneeId: string, ctx: DomainContext): Result<boolean, InvalidEscalationDataError | EscalationTransitionNotAllowedError> {
    const actorId = agentOf(ctx);
    if (actorId === undefined) return invalid('actor');
    if (!isCanonicalUuid(assigneeId)) return invalid('agentId');
    const allowed = this.allowedFrom(OPEN_ESCALATION_STATES);
    if (allowed.isErr()) return allowed;
    const previousAgentId = this.holderId;
    if (previousAgentId === assigneeId) return Ok(false);
    const leg = this.currentLeg();
    this.replaceCurrentLeg({ ...leg, takenBy: assigneeId, takenAt: this.data.state === EscalationState.PENDING ? leg.takenAt : (leg.takenAt ?? ctx.now) });
    this.emit(ESCALATION_ASSIGNED, { ticketIds: this.ticketIds, teamId: this.teamId, level: this.level, agentId: assigneeId, previousAgentId }, ctx);
    return Ok(true);
  }

  /**
   * ADR-0065 §2, ADR-0071 §9, ADR-0130 §4: lets go of the current leg's holder, back to the queue of the team, untaken: the system for a deactivated agent, or
   * an agent who releases it. `IN_PROGRESS` goes back to `PENDING` on the same leg (no new leg, no redirect), a `PENDING` assigned one stays `PENDING` without
   * a holder, and `AWAITING_INFORMATION` keeps waiting for the help desk without a holder. The clocks keep their history: the time to take was met when it was taken (the use case brings the clocks in line before this) and stays
   * met. Refused from any other state and when nobody holds it. Whose taker it releases and who may is the use case's to check. The event names the agent who
   * had it and the agent who released it (`releasedBy`, `null` for the system), by id.
   */
  release(ctx: DomainContext): Result<void, InvalidEscalationDataError | EscalationTransitionNotAllowedError> {
    if (ctx.actor.type !== 'SYSTEM' && ctx.actor.type !== 'AGENT') return invalid('actor');
    const releasedBy = agentOf(ctx) ?? null;
    const agentId = this.holderId;
    if (agentId === null || !this.isReleasable) return Err(new EscalationTransitionNotAllowedError(this.data.state)); // nobody holds it, or closed
    this.replaceCurrentLeg({ ...this.currentLeg(), takenBy: null, takenAt: null });
    if (this.data.state === EscalationState.IN_PROGRESS) this.data = { ...this.data, state: EscalationState.PENDING };
    this.emit(ESCALATION_RELEASED, { ticketIds: this.ticketIds, teamId: this.teamId, level: this.level, agentId, releasedBy }, ctx);
    return Ok(undefined);
  }

  /** The target team asks the help desk (ADR-0055 §4): `IN_PROGRESS` to `AWAITING_INFORMATION`. Answers the id of the question. */
  requestInformation(
    rawQuestion: string,
    ctx: DomainContext,
  ): Result<string, InvalidEscalationDataError | EscalationTransitionNotAllowedError | EscalationLimitReachedError> {
    const agentId = agentOf(ctx);
    if (agentId === undefined) return invalid('actor');
    const question = cleanText(rawQuestion, MAX_TEXT);
    if (question === undefined) return invalid('question');
    const allowed = this.allowedFrom([EscalationState.IN_PROGRESS]);
    if (allowed.isErr()) return allowed;
    if (this.data.informationRequests.length >= MAX_INFORMATION_REQUESTS) return Err(new EscalationLimitReachedError('informationRequests'));
    const requestId = ctx.nextId();
    this.data = {
      ...this.data,
      state: EscalationState.AWAITING_INFORMATION,
      informationRequests: [...this.data.informationRequests, { id: requestId, question, askedBy: agentId, askedAt: ctx.now, answer: null, answeredBy: null, answeredAt: null }],
    };
    this.emit(INFORMATION_REQUESTED, { ticketIds: this.ticketIds, ownerTeamId: this.data.ownerTeamId, teamId: this.teamId, level: this.level, requestId }, ctx);
    return Ok(requestId);
  }

  /**
   * The help desk answers the open question (ADR-0055 §4, `ProvideEscalationInformation`): back to `IN_PROGRESS`, or to `PENDING` when the escalation was released
   * while it waited (ADR-0065 §2: nobody holds it).
   */
  provideInformation(rawAnswer: string, ctx: DomainContext): Result<void, InvalidEscalationDataError | EscalationTransitionNotAllowedError> {
    const agentId = agentOf(ctx);
    if (agentId === undefined) return invalid('actor');
    const answer = cleanText(rawAnswer, MAX_TEXT);
    if (answer === undefined) return invalid('answer');
    const allowed = this.allowedFrom([EscalationState.AWAITING_INFORMATION]);
    if (allowed.isErr()) return allowed;
    const requests = [...this.data.informationRequests];
    const open = requests.at(-1);
    if (open === undefined || open.answer !== null) throw new Error(`The escalation ${this.id} waits for information nobody asked for`); // our own invariant
    requests[requests.length - 1] = { ...open, answer, answeredBy: agentId, answeredAt: ctx.now };
    // ADR-0065 §2: an escalation released while it waited has nobody to work it: back to the queue of the team, to be taken again.
    const state = this.holderId === null ? EscalationState.PENDING : EscalationState.IN_PROGRESS;
    this.data = { ...this.data, state, informationRequests: requests };
    this.emit(INFORMATION_PROVIDED, { ticketIds: this.ticketIds, teamId: this.teamId, level: this.level, requestId: open.id }, ctx);
    return Ok(undefined);
  }

  /** Closes it as `RESOLVED` with a resolution note (docs/03: the validator of resolving). Only from `IN_PROGRESS`. */
  resolve(rawNote: string, ctx: DomainContext): Result<void, InvalidEscalationDataError | EscalationTransitionNotAllowedError> {
    const agentId = agentOf(ctx);
    if (agentId === undefined) return invalid('actor');
    const text = cleanText(rawNote, MAX_TEXT);
    if (text === undefined) return invalid('resolution');
    const allowed = this.allowedFrom([EscalationState.IN_PROGRESS]);
    if (allowed.isErr()) return allowed;
    this.data = { ...this.data, state: EscalationState.RESOLVED, closure: { kind: 'RESOLVED', text, by: agentId, at: ctx.now } };
    this.emit(ESCALATION_RESOLVED, { ticketIds: this.ticketIds, teamId: this.teamId, level: this.level }, ctx);
    return Ok(undefined);
  }

  /** Gives it back to the help desk (ADR-0055 §2): `RETURNED`, terminal, with a reason. From `PENDING` or `IN_PROGRESS`. */
  returnToHelpDesk(rawReason: string, ctx: DomainContext): Result<void, InvalidEscalationDataError | EscalationTransitionNotAllowedError> {
    const agentId = agentOf(ctx);
    if (agentId === undefined) return invalid('actor');
    const text = cleanText(rawReason, MAX_REASON);
    if (text === undefined) return invalid('reason');
    const allowed = this.allowedFrom([EscalationState.PENDING, EscalationState.IN_PROGRESS]);
    if (allowed.isErr()) return allowed;
    this.data = { ...this.data, state: EscalationState.RETURNED, closure: { kind: 'RETURNED', text, by: agentId, at: ctx.now } };
    this.emit(ESCALATION_RETURNED, { ticketIds: this.ticketIds, teamId: this.teamId, level: this.level }, ctx);
    return Ok(undefined);
  }

  /**
   * Moves the escalation to another team of the product, within the same escalation (ADR-0004, ADR-0055 §3): a new leg that starts `PENDING`, with the level of
   * that team. From `PENDING` or `IN_PROGRESS`; at most `MAX_REDIRECTS` times. The target is of level 2 or more, of the same product, and neither the team it
   * is at nor the help desk that escalated.
   */
  redirect(
    target: EscalationTarget,
    rawReason: string,
    ctx: DomainContext,
  ): Result<void, InvalidEscalationDataError | EscalationTransitionNotAllowedError | RedirectLimitReachedError | InvalidEscalationTargetError> {
    if (agentOf(ctx) === undefined) return invalid('actor');
    const reason = cleanText(rawReason, MAX_REASON);
    if (reason === undefined) return invalid('reason');
    const allowed = this.allowedFrom([EscalationState.PENDING, EscalationState.IN_PROGRESS]);
    if (allowed.isErr()) return allowed;
    if (this.redirectCount >= MAX_REDIRECTS) return Err(new RedirectLimitReachedError());
    const checked = checkTarget(target, this.data.productId, [this.data.ownerTeamId, this.teamId]);
    if (checked.isErr()) return checked;
    const fromTeamId = this.teamId;
    this.data = {
      ...this.data,
      state: EscalationState.PENDING,
      legs: [...this.data.legs, { teamId: target.id, level: target.level, startedAt: ctx.now, reason, takenBy: null, takenAt: null, sla: null }],
    };
    this.emit(ESCALATION_REDIRECTED, { ticketIds: this.ticketIds, fromTeamId, teamId: target.id, level: target.level, redirectCount: this.redirectCount }, ctx);
    return Ok(undefined);
  }

  /**
   * A note on an open escalation (ADR-0056 §1). Answers its id; the text stays here and the event names ids only: the note, the tickets and the team of the
   * current leg (the threads a mirror goes to).
   */
  addNote(rawBody: string, ctx: DomainContext): Result<string, InvalidEscalationDataError | EscalationTransitionNotAllowedError | EscalationLimitReachedError> {
    const authorId = agentOf(ctx);
    if (authorId === undefined) return invalid('actor');
    const body = cleanText(rawBody, MAX_TEXT);
    if (body === undefined) return invalid('note');
    const allowed = this.allowedFrom(OPEN_ESCALATION_STATES);
    if (allowed.isErr()) return allowed;
    if (this.data.notes.length >= MAX_NOTES) return Err(new EscalationLimitReachedError('notes'));
    const noteId = ctx.nextId();
    this.data = { ...this.data, notes: [...this.data.notes, { id: noteId, authorId, body, createdAt: ctx.now }] };
    this.emit(ESCALATION_NOTE_ADDED, { ticketIds: this.ticketIds, teamId: this.teamId, noteId }, ctx);
    return Ok(noteId);
  }

  /**
   * ADR-0066: links a ticket to the open escalation, with the window it joins or opens and its customer. `false`, with no event and no change, when it is linked
   * already (idempotent, even at the limit); refused once closed (its history does not change) and beyond `MAX_TICKETS`. Which tickets may be linked (the same
   * product, one that takes escalations) and who may link is the use case's. The event names ids only.
   */
  linkTicket(
    input: LinkTicketInput,
    ctx: DomainContext,
  ): Result<boolean, InvalidEscalationDataError | EscalationTransitionNotAllowedError | EscalationLimitReachedError> {
    if (agentOf(ctx) === undefined) return invalid('actor');
    if (!isCanonicalUuid(input.ticketId) || !isCanonicalUuid(input.windowKey)) return invalid('ticketIds');
    const allowed = this.allowedFrom(OPEN_ESCALATION_STATES);
    if (allowed.isErr()) return allowed;
    if (this.windowKeyOf(input.ticketId) !== undefined) return Ok(false);
    if (this.data.tickets.length >= MAX_TICKETS) return Err(new EscalationLimitReachedError('tickets'));
    this.data = { ...this.data, tickets: [...this.data.tickets, linkOf(input)] };
    this.emit(TICKET_LINKED, { ticketId: input.ticketId, windowKey: input.windowKey, teamId: this.teamId }, ctx);
    return Ok(true);
  }

  /**
   * ADR-0066 §5: unlinks a ticket from the open escalation, to correct a link made by mistake. The origin ticket is never unlinked; `false`, with no event, for a
   * ticket it is not linked to (idempotent); refused once closed. The event names ids only, with the window the ticket had in it.
   */
  unlinkTicket(ticketId: string, ctx: DomainContext): Result<boolean, InvalidEscalationDataError | EscalationTransitionNotAllowedError | TicketNotUnlinkableError> {
    if (agentOf(ctx) === undefined) return invalid('actor');
    const allowed = this.allowedFrom(OPEN_ESCALATION_STATES);
    if (allowed.isErr()) return allowed;
    if (ticketId === this.originTicketId) return Err(new TicketNotUnlinkableError('ORIGIN'));
    const windowKey = this.windowKeyOf(ticketId);
    if (windowKey === undefined) return Ok(false);
    this.data = { ...this.data, tickets: this.data.tickets.filter((link) => link.ticketId !== ticketId) };
    this.emit(TICKET_UNLINKED, { ticketId, windowKey, teamId: this.teamId }, ctx);
    return Ok(true);
  }

  /** The level clocks of the current leg (ADR-0058 §6), as a copy; `null` when it has none. */
  get levelSla(): LegSlaSnapshot | null {
    return copyLegSla(this.currentLeg().sla);
  }

  /** Where the escalation goes in the queues: `levelSlaDueKeyOf`. */
  get levelSlaDueKey(): Date {
    return levelSlaDueKeyOf(this.data);
  }

  /** ADR-0161 §8: when the escalation is breached, or will be (`levelSlaBreachAtOf`); `null` where it does not apply. */
  get levelSlaBreachAt(): Date | null {
    return levelSlaBreachAtOf(this.data);
  }

  /** ADR-0161 §8: when the escalation enters risk (`levelSlaAtRiskAtOf`); `null` where it does not apply. */
  get levelSlaAtRiskAt(): Date | null {
    return levelSlaAtRiskAtOf(this.data);
  }

  /**
   * ADR-0136 §3: the team of the current leg measures the time to take (`measured`) or not now. Off suspends the take clock of the current leg (it keeps
   * counting and is not shown, notified or queued by); on resumes it with the time it counted. Only an open escalation whose current leg has a take clock that
   * is not met or stopped, and whose leg nobody took, changes: a taken (even before the clocks were kept) or ended leg, a leg without a take clock and a closed escalation do not (`false`, and so when nothing changes).
   * The caller keeps the clocks afterwards (`keepLevelSla`), as for every change.
   */
  followTakeSwitch(measured: boolean): boolean {
    const leg = this.currentLeg();
    const take = leg.sla?.take ?? null;
    if (!this.isOpen || leg.sla === null || take === null || leg.takenAt !== null || take.metAt !== null || take.state === SlaClockState.STOPPED || leg.sla.takeSuspended === !measured) return false;
    this.replaceCurrentLeg({ ...leg, sla: { ...leg.sla, takeSuspended: !measured } });
    return true;
  }

  /**
   * ADR-0058 §8 (product decision of 2026-10-15): the product's SLA is on or off now. Off suspends the level clocks for the queues (they keep counting and
   * come back with their due instant when it is on again). `false` when nothing changes, without clocks, or once closed.
   */
  followLevelSlaSwitch(enabled: boolean): boolean {
    if (!this.isOpen || !this.hasLevelSla || this.data.levelSlaSuspended === !enabled) return false;
    this.data = { ...this.data, levelSlaSuspended: !enabled };
    return true;
  }

  get openedAt(): Date {
    return new Date(this.data.openedAt);
  }

  /** Whether any leg has level clocks (ADR-0058 §6). */
  get hasLevelSla(): boolean {
    return this.data.legs.some((leg) => leg.sla !== null);
  }

  /** The position of the current leg among the legs (0 for the first): its clocks are told apart from those of another leg by it. */
  get legIndex(): number {
    return this.data.legs.length - 1;
  }

  /**
   * The escalation reached the level of its current leg (its opening, or a redirect) while the product's SLA is on: both level clocks of the leg start
   * (the time to resolve alone with `terms.measureTake === false`, ADR-0136 §2),
   * counting from the start of the leg with `terms` (the targets in force now for its level and the ticket's priority, ADR-0059 §2), and are brought in line
   * with where it is. Whether the clocks are due (the SLA on, and on when the escalation was opened: ADR-0059 §1) is the caller's to know. A leg that has clocks
   * already, stored clocks that could not be read (B5), or a closed escalation, gets none (`false`).
   */
  startLevelSla(terms: LegSlaTerms, ctx: DomainContext): boolean {
    const leg = this.currentLeg();
    if (!this.isOpen || leg.sla !== null || leg.slaUnreadable === true) return false;
    this.replaceCurrentLeg({ ...leg, sla: startedLegSla(leg.startedAt, terms) });
    this.keepLevelSla(terms.calendar, ctx);
    return true;
  }

  /**
   * Brings the level clocks of every leg in line with the escalation at `ctx.now` (ADR-0058 §6, `keptLegSla`): the time to take is met when the leg is
   * taken, the time to resolve when the escalation is resolved; a leg that ended (a redirect, a return) stops its clocks at its end; the time to resolve pauses
   * while the escalation waits for information. Each clock keeps its target (ADR-0059 §2). Every use case that changes the escalation calls it before it saves.
   */
  keepLevelSla(calendar: ClockCalendar, ctx: DomainContext): void {
    const legs = this.data.legs.map((leg, index) => (leg.sla === null ? leg : { ...leg, sla: keptLegSla(leg.sla, this.placeOf(index), ctx.now, calendar) }));
    if (legs.some((leg, index) => leg.sla !== this.data.legs[index]?.sla)) this.data = { ...this.data, legs };
    this.followAtRisk(calendar);
  }

  /** ADR-0161 §8: when the live running clocks of the current leg enter risk, with the calendar the caller counts with (`null` without clocks). */
  private followAtRisk(calendar: ClockCalendar): void {
    const sla = this.data.legs.at(-1)?.sla ?? null;
    const levelSlaAtRiskAt = sla === null ? null : levelAtRiskAtOf(sla, calendar);
    if (levelSlaAtRiskAt?.getTime() !== this.data.levelSlaAtRiskAt?.getTime()) this.data = { ...this.data, levelSlaAtRiskAt };
  }

  /**
   * ADR-0059 §2: the priority of the ticket changed, an explicit act of an agent, or its company did (ADR-0060 §5): the clocks of the current leg of an open
   * escalation take `terms` (the targets in force now for the priority, of the policy of the ticket's company), keeping their elapsed time. `false`, and nothing
   * changes, without clocks, once closed, or for the priority and the policy they have.
   */
  recalculateLevelSla(terms: LegSlaTerms, ctx: DomainContext): boolean {
    const leg = this.currentLeg();
    if (!this.isOpen || leg.sla === null || (leg.sla.priority === terms.priority && leg.sla.policyId === terms.policyId)) return false;
    this.keepLevelSla(terms.calendar, ctx); // the elapsed time it keeps is the one the escalation's history says
    const kept = this.currentLeg();
    if (kept.sla === null) return false; // kept above: still there
    this.replaceCurrentLeg({ ...kept, sla: retargetedLegSla(kept.sla, terms, ctx.now) });
    this.keepLevelSla(terms.calendar, ctx);
    return true;
  }

  /**
   * ADR-0059 §3: the product's calendar changed at `changedAt`: each clock of the current leg running since before the change counts the time still to run
   * with `calendar` from `ctx.now`. `false` when none does (idempotent: a rebased clock runs since after the change).
   */
  rescheduleLevelSla(calendar: ClockCalendar, changedAt: Date, ctx: DomainContext): boolean {
    if (!this.isOpen || this.currentLeg().sla === null) return false;
    this.keepLevelSla(calendar, ctx); // a clock that should be paused is not rebased as if it ran
    const leg = this.currentLeg();
    if (leg.sla === null) return false;
    const sla = rebasedLegSla(leg.sla, calendar, changedAt, ctx.now);
    if (sla === leg.sla) return false;
    this.replaceCurrentLeg({ ...leg, sla });
    this.followAtRisk(calendar);
    return true;
  }

  /**
   * R3 review: the company of a linked ticket's snapshot changed (`ticketing.ticket-company-changed`): the escalation, open or closed, keeps the new one on that
   * ticket's link for the history of the company (ADR-0066 §3). `false` when it is the same, the ticket is not linked or its link has no customer. No event: a
   * fact of the ticket, recorded by ticketing.
   */
  followTicketCompany(ticketId: string, companyId: string | null): boolean {
    const customer = this.data.tickets.find((link) => link.ticketId === ticketId)?.customer;
    if (customer === undefined || customer.companyId === companyId) return false;
    this.data = { ...this.data, tickets: this.data.tickets.map((link) => (link.ticketId === ticketId ? { ...link, customer: { ...customer, companyId } } : link)) };
    return true;
  }

  /** ADR-0076 §2: the related tickets the link after escalating left out, with why. */
  get relatedLinkSkips(): readonly RelatedLinkSkip[] {
    return this.data.relatedLinkSkips.map((skip) => ({ ...skip }));
  }

  /**
   * ADR-0076 §2: the related tickets a run of the link after escalating left out, in place of what an earlier run recorded (a run links every related ticket
   * it can, so its list is the whole answer). Open or closed: it is a fact about the link, not a change of the escalation. `false` when it is the same list. No
   * event: each link that was made has its own.
   */
  recordRelatedLinkSkips(skips: readonly RelatedLinkSkip[]): boolean {
    const same = skips.length === this.data.relatedLinkSkips.length && skips.every((skip, index) => skip.ticketId === this.data.relatedLinkSkips[index]?.ticketId && skip.reason === this.data.relatedLinkSkips[index]?.reason);
    if (same) return false;
    this.data = { ...this.data, relatedLinkSkips: skips.map((skip) => ({ ticketId: skip.ticketId, reason: skip.reason })) };
    return true;
  }

  toSnapshot(): EscalationSnapshot {
    return copy({ ...this.data, version: this.version });
  }

  /** Where the leg at `index` is, as its clocks follow it: taken or not, ended by a redirect or with the escalation, waiting for information. */
  private placeOf(index: number): LegPlace {
    const leg = this.data.legs[index];
    if (leg === undefined) throw new Error(`The escalation ${this.id} has no leg ${index}`); // our own index
    const next = this.data.legs[index + 1];
    const { closure } = this.data;
    const end = next !== undefined ? { kind: 'REDIRECTED' as const, at: next.startedAt } : closure === null ? null : { kind: closure.kind, at: closure.at };
    const waits = this.data.informationRequests
      .filter((request) => request.askedAt >= leg.startedAt && (next === undefined || request.askedAt < next.startedAt))
      .map((request) => ({ from: request.askedAt, to: request.answeredAt }));
    return { takenAt: leg.takenAt, end, awaitingInformation: next === undefined && this.data.state === EscalationState.AWAITING_INFORMATION, waits };
  }

  private allowedFrom(states: readonly EscalationState[]): Result<void, EscalationTransitionNotAllowedError> {
    return states.includes(this.data.state) ? Ok(undefined) : Err(new EscalationTransitionNotAllowedError(this.data.state));
  }

  private currentLeg(): EscalationLeg {
    const leg = this.data.legs.at(-1);
    if (leg === undefined) throw new Error(`The escalation ${this.id} has no leg`); // `open` always makes one: a bug of ours
    return leg;
  }

  private replaceCurrentLeg(leg: EscalationLeg): void {
    this.data = { ...this.data, legs: [...this.data.legs.slice(0, -1), leg] };
  }

  private emit(type: string, facts: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(type, { type: 'Escalation', id: this.id, productId: this.data.productId }, { escalationId: this.id, productId: this.data.productId, ...facts }, ctx));
  }
}

/** ADR-0004, ADR-0019: a team of the same product, of level 2 or more, and none of `excluded` (the help desk that escalated, the team it is at). */
function checkTarget(target: EscalationTarget, productId: string, excluded: readonly string[]): Result<void, InvalidEscalationDataError | InvalidEscalationTargetError> {
  if (!isCanonicalUuid(target.id)) return invalid('teamId');
  if (!Number.isSafeInteger(target.level) || target.level < 1) return invalid('level');
  if (target.productId !== productId) return Err(new InvalidEscalationTargetError('OTHER_PRODUCT'));
  if (target.level < 2) return Err(new InvalidEscalationTargetError('HELP_DESK_LEVEL'));
  if (excluded.includes(target.id)) return Err(new InvalidEscalationTargetError('SAME_TEAM'));
  return Ok(undefined);
}

const copyDate = (date: Date | null): Date | null => (date === null ? null : new Date(date));

/** A link as the escalation keeps it: the customer only when recorded, and as its own copy. */
const linkOf = (input: LinkTicketInput): EscalationTicketLink => ({
  ticketId: input.ticketId,
  windowKey: input.windowKey,
  ...(input.customer === undefined ? {} : { customer: { contactId: input.customer.contactId, companyId: input.customer.companyId } }),
});

function copy(snapshot: EscalationSnapshot): EscalationSnapshot {
  return {
    ...snapshot,
    tickets: snapshot.tickets.map(linkOf),
    openedAt: new Date(snapshot.openedAt),
    levelSlaAtRiskAt: copyDate(snapshot.levelSlaAtRiskAt),
    legs: snapshot.legs.map((leg) => ({ ...leg, startedAt: new Date(leg.startedAt), takenAt: copyDate(leg.takenAt), sla: copyLegSla(leg.sla) })),
    informationRequests: snapshot.informationRequests.map((request) => ({ ...request, askedAt: new Date(request.askedAt), answeredAt: copyDate(request.answeredAt) })),
    notes: snapshot.notes.map((note) => ({ ...note, createdAt: new Date(note.createdAt) })),
    closure: snapshot.closure === null ? null : { ...snapshot.closure, at: new Date(snapshot.closure.at) },
    relatedLinkSkips: snapshot.relatedLinkSkips.map((skip) => ({ ...skip })),
  };
}
