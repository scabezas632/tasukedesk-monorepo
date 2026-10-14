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
} from './escalation.errors.js';
import type { EscalationField } from './escalation.errors.js';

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

export const isEscalationState = (value: string): value is EscalationState => (ESCALATION_STATES as readonly string[]).includes(value);
export const isOpenEscalationState = (state: EscalationState): boolean => OPEN_ESCALATION_STATES.includes(state);

/** ADR-0004, ADR-0055 §3: two redirects per escalation in the pilot, with no setting to change it. */
export const MAX_REDIRECTS = 2;
/** What one escalation document keeps at most: a bound on its size, far above what a real escalation needs. */
export const MAX_NOTES = 200;
export const MAX_INFORMATION_REQUESTS = 50;

const MAX_REASON = 1000;
const MAX_TEXT = 5000;

export const ESCALATION_OPENED = 'escalations.escalation-opened';
export const ESCALATION_TAKEN = 'escalations.escalation-taken';
export const INFORMATION_REQUESTED = 'escalations.information-requested';
export const INFORMATION_PROVIDED = 'escalations.information-provided';
export const ESCALATION_REDIRECTED = 'escalations.escalation-redirected';
export const ESCALATION_RESOLVED = 'escalations.escalation-resolved';
export const ESCALATION_RETURNED = 'escalations.escalation-returned';
export const ESCALATION_NOTE_ADDED = 'escalations.note-added';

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
 * from no open escalation to at least one. One ticket in the pilot; `ticketIds[]` from day one (ADR-0055 §8).
 */
export interface EscalationTicketLink {
  readonly ticketId: string;
  readonly windowKey: string;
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
      tickets: [{ ticketId: input.ticketId, windowKey: input.windowKey ?? id }],
      state: EscalationState.PENDING,
      reason,
      summary,
      openedBy,
      openedAt: ctx.now,
      legs: [{ teamId: input.target.id, level: input.target.level, startedAt: ctx.now, reason: null, takenBy: null, takenAt: null }],
      informationRequests: [],
      notes: [],
      closure: null,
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

  /** Who took the current leg; `null` while nobody did (a new leg starts without a taker). */
  get takerId(): string | null {
    return this.currentLeg().takenBy;
  }

  get redirectCount(): number {
    return this.data.legs.length - 1;
  }

  /** The escalation window of that linked ticket (ADR-0053 §4); `undefined` for a ticket it is not linked to. */
  windowKeyOf(ticketId: string): string | undefined {
    return this.data.tickets.find((link) => link.ticketId === ticketId)?.windowKey;
  }

  /** A member of the target team takes it (`PENDING` to `IN_PROGRESS`). Who may is the use case's: any active member of the team of the current leg. */
  take(ctx: DomainContext): Result<void, InvalidEscalationDataError | EscalationTransitionNotAllowedError> {
    const agentId = agentOf(ctx);
    if (agentId === undefined) return invalid('actor');
    const allowed = this.allowedFrom([EscalationState.PENDING]);
    if (allowed.isErr()) return allowed;
    this.replaceCurrentLeg({ ...this.currentLeg(), takenBy: agentId, takenAt: ctx.now });
    this.data = { ...this.data, state: EscalationState.IN_PROGRESS };
    this.emit(ESCALATION_TAKEN, { ticketIds: this.ticketIds, teamId: this.teamId, level: this.level, agentId }, ctx);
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

  /** The help desk answers the open question (ADR-0055 §4, `ProvideEscalationInformation`): back to `IN_PROGRESS`. */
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
    this.data = { ...this.data, state: EscalationState.IN_PROGRESS, informationRequests: requests };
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
      legs: [...this.data.legs, { teamId: target.id, level: target.level, startedAt: ctx.now, reason, takenBy: null, takenAt: null }],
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

  toSnapshot(): EscalationSnapshot {
    return copy({ ...this.data, version: this.version });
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

function copy(snapshot: EscalationSnapshot): EscalationSnapshot {
  return {
    ...snapshot,
    tickets: snapshot.tickets.map((link) => ({ ...link })),
    openedAt: new Date(snapshot.openedAt),
    legs: snapshot.legs.map((leg) => ({ ...leg, startedAt: new Date(leg.startedAt), takenAt: copyDate(leg.takenAt) })),
    informationRequests: snapshot.informationRequests.map((request) => ({ ...request, askedAt: new Date(request.askedAt), answeredAt: copyDate(request.answeredAt) })),
    notes: snapshot.notes.map((note) => ({ ...note, createdAt: new Date(note.createdAt) })),
    closure: snapshot.closure === null ? null : { ...snapshot.closure, at: new Date(snapshot.closure.at) },
  };
}
